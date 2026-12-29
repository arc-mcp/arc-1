import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError, AdtSafetyError } from '../../../src/adt/errors.js';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import type { CachingLayer } from '../../../src/cache/caching-layer.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, createClient, mockFetch } from './setup-undici-mock.js';

const { resolveCreateTransport } = await import('../../../src/handlers/write/create-transport.js');
const transportModule = await import('../../../src/adt/transport.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const allowed = 'A4HK900001';
/** A known package was echoed in DEVCLASS on 7.50, 7.58 and 8.16. */
const checked = (data: string, devclass = 'ZTEAM') =>
  mockResponse(200, `<DATA><DEVCLASS>${devclass}</DEVCLASS><OPERATION>I</OPERATION><RESULT>S</RESULT>${data}</DATA>`);
const lock = (transport: string) => `<LOCKS><HEADER><TRKORR>${transport}</TRKORR></HEADER></LOCKS>`;
const config = {
  ...DEFAULT_CONFIG,
  targetId: 'A4H/001',
  multiTargetEndpoints: true,
  multiTargetWrite: {
    target: 'A4H/001',
    enabled: true,
    allowedPackages: ['*'],
    allowedTransports: [allowed, 'A4HK900002'],
    serverAllowedTransports: [allowed, 'A4HK900003'],
  },
  allowWrites: true,
  allowedPackages: ['*'],
  ppEnabled: true,
  ppStrict: true,
  lintBeforeWrite: false,
  minimalErrors: true,
};
const pinnedClient = () =>
  new AdtClient({ baseUrl: 'http://sap:8000', safety: { ...defaultSafetyConfig(), ...config } });
function write(args: Record<string, unknown>, cache?: CachingLayer) {
  return handleToolCall(pinnedClient(), config, 'SAPWrite', args, undefined, undefined, cache);
}
const program = (name: string) => ({ type: 'PROG', name, source: `REPORT ${name.toLowerCase()}.` });
const create = (pkg: string) => write({ action: 'create', package: pkg, ...program('ZFIRST') });
const batch = () => write({ action: 'batch_create', package: 'ZTEAM', objects: [program('ZFIRST'), program('ZNEXT')] });

let preflight: Response;
let created: Response;
const checks: string[] = [];
const creates: string[] = [];
const saves: string[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  preflight = mockResponse(500, 'private details');
  created = mockResponse(201, '');
  checks.length = creates.length = saves.length = 0;
  mockFetch.mockImplementation(async (url: string, opts: { method?: string } = {}) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/transportchecks')) {
      checks.push(url);
      return preflight;
    }
    if (opts.method === 'POST' && !url.includes('_action=') && !pathname.endsWith('/activation')) {
      creates.push(url);
      return created;
    }
    if (opts.method === 'PUT') saves.push(url);
    return mockResponse(200, '<DATA><LOCK_HANDLE>LH</LOCK_HANDLE></DATA>', { 'x-csrf-token': 'T' });
  });
});

describe('pinned create transport checks', () => {
  it.each([
    ['a failed check', () => mockResponse(500, 'private details')],
    ['a missing endpoint', () => mockResponse(404, 'private details')],
    ['an empty answer', () => mockResponse(200, '')],
    ['an empty DATA row', () => mockResponse(200, '<DATA/>')],
    ['an unknown package', () => checked('<DLVUNIT/><RECORDING/>', '')],
    ['a different package', () => checked(lock(allowed), 'ZOTHER')],
    ['an incomplete answer', () => mockResponse(200, '<DATA><DEVCLASS>ZTEAM</DEVCLASS><RESULT>S</RESULT></DATA>')],
    [
      'a missing operation',
      () =>
        mockResponse(
          200,
          '<DATA><DEVCLASS>ZTEAM</DEVCLASS><RESULT>S</RESULT><DLVUNIT>LOCAL</DLVUNIT><RECORDING/></DATA>',
        ),
    ],
  ])('creates nothing after %s', async (_label, answer) => {
    preflight = answer();
    const result = await create('ZTEAM');
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('did not confirm how package "ZTEAM" records');
    expect(result.content[0].text).not.toContain('private details');
    expect(result.content[0].text).not.toContain('HTTP status');

    preflight = answer();
    const failed = await batch();
    expect(failed.isError).toBe(true);
    expect(JSON.parse(failed.content[1].text).batch).toMatchObject({ phase: 'preflight', failed: 2, created: 0 });
    expect(checks).toHaveLength(2); // One lookup for the single create, one for both batch entries.
    expect(creates).toHaveLength(0);
  });

  it('includes only the HTTP status when errors are detailed', async () => {
    const { error } = await resolveCreateTransport(pinnedClient(), '/obj', 'ZTEAM', false);
    expect(error).toContain('HTTP status 500');
    expect(error).not.toContain('private details');
  });

  it.each(['ZTEAM', 'ZLOCAL'])('asks for a request when SAP records package %s', async (pkg) => {
    preflight = checked('<DLVUNIT>HOME</DLVUNIT><RECORDING>X</RECORDING>', pkg);
    const result = await create(pkg);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('requires a transport number');
    expect(creates).toHaveLength(0);
  });

  it.each(['$TMP', '$ZLOCAL'])('skips the lookup for %s', async (pkg) => {
    const result = await create(pkg);
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(checks).toHaveLength(0);
    expect(creates).toHaveLength(1);
  });

  it.each([
    new AdtApiError('Denied', 401, '/transportchecks'),
    new AdtApiError('Denied', 403, '/transportchecks'),
    new AdtSafetyError('Blocked'),
  ])('propagates a transport-check refusal unchanged', async (error) => {
    const probe = vi.spyOn(transportModule, 'getTransportInfo').mockRejectedValueOnce(error);
    try {
      await expect(resolveCreateTransport(pinnedClient(), '/obj', 'ZTEAM', true)).rejects.toBe(error);
    } finally {
      probe.mockRestore();
    }
  });

  it('retains the single-target fallback on an older release', async () => {
    preflight = mockResponse(404, '');
    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, lintBeforeWrite: false }, 'SAPWrite', {
      action: 'create',
      package: 'ZTEAM',
      ...program('ZFIRST'),
    });
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(checks).toHaveLength(1);
    expect(creates).toHaveLength(1);
  });

  it('does not trust arbitrary $ packages', async () => {
    const result = await create('$OTHER');
    expect(checks).toHaveLength(1);
    expect(creates).toHaveLength(0);
    expect(result.isError).toBe(true);
  });

  it('refuses a later package’s off-list lock before creating the first local object', async () => {
    preflight = checked(lock('A4HK900002'));
    const result = await write({
      action: 'batch_create',
      package: 'ZTEAM',
      objects: [{ ...program('ZFIRST'), package: '$TMP' }, program('ZNEXT')],
    });
    expect(creates).toHaveLength(0);
    expect(checks).toHaveLength(1);
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[1].text).batch).toMatchObject({
      phase: 'preflight',
      failed: 1,
      skipped: 1,
      created: 0,
    });
  });

  it.each(['LOCAL', 'ZLOCAL'])('reuses a successful lookup for the same package (%s)', async (unit) => {
    preflight = checked(`<DLVUNIT>${unit}</DLVUNIT><RECORDING/>`);
    const result = await batch();
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(checks).toHaveLength(1);
    expect(creates).toHaveLength(2);
  });

  it('sends an allowed auto-resolved request on every create in the package', async () => {
    preflight = checked(lock(allowed));
    const result = await batch();
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(checks).toHaveLength(1);
    expect(creates.map((url) => new URL(url).searchParams.get('corrNr'))).toEqual([allowed, allowed]);
  });

  it.each([
    ['off-list lock', lock('A4HK900002')],
    ['conflicting locks', lock(allowed) + lock('A4HK900003')],
    ['unknown locality', '<DLVUNIT>HOME</DLVUNIT><RECORDING/>'],
    ['recording required', '<DLVUNIT>HOME</DLVUNIT><RECORDING>X</RECORDING>'],
    ['conflicting locality', '<DLVUNIT>LOCAL</DLVUNIT><RECORDING>X</RECORDING>'],
    ['recorded ZLOCAL delivery unit', '<DLVUNIT>ZLOCAL</DLVUNIT><RECORDING>X</RECORDING>'],
    ['missing recording', '<DLVUNIT>LOCAL</DLVUNIT>'],
    ['malformed recording', '<DLVUNIT>LOCAL</DLVUNIT><RECORDING>?</RECORDING>'],
    ['duplicate recording', '<DLVUNIT>LOCAL</DLVUNIT><RECORDING>X</RECORDING><RECORDING/>'],
  ])('refuses %s before the first batch create', async (_label, data) => {
    preflight = checked(data);
    const result = await batch();
    expect(result.isError).toBe(true);
    expect(creates).toHaveLength(0);
    expect(JSON.parse(result.content[1].text).batch).toMatchObject({ phase: 'preflight', failed: 2 });
  });

  // The tested 7.58/8.16 creates returned no request. Simulate backends that expose corrNr.
  it('records the confirmed creation and stops the batch on an off-list response', async () => {
    preflight = checked(lock(allowed));
    created = mockResponse(201, '', { Location: '/sap/bc/adt/obj?corrNr=A4HK900001&CORRNR=A4HK900003' });
    const result = await batch();
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[1].text).batch).toMatchObject({
      created: 1,
      failed: 1,
      skipped: 1,
      results: [
        { name: 'ZFIRST', creation: 'confirmed', failedPhase: 'create', write: 'not_attempted' },
        { name: 'ZNEXT', creation: 'not_attempted' },
      ],
    });
    expect(creates).toHaveLength(1);
    expect(saves).toHaveLength(0);
  });

  it.each(['APLO', 'UIAD'])('also preflights server-driven type %s', async (type) => {
    const result = await write({ action: 'create', type, name: 'ZFIRST', package: 'ZTEAM' });
    expect(result.isError).toBe(true);
    expect(checks).toHaveLength(1);
    expect(creates).toHaveLength(0);
  });

  it.each(['APLO', 'UIAD', 'SOD1'])('checks %s response transports after explicit transport approval', async (type) => {
    created = mockResponse(201, '<obj corrNr="A4HK900003"/>');
    const result = await write({
      action: 'create',
      type,
      name: 'ZFIRST',
      package: 'ZTEAM',
      transport: allowed,
      ...(type === 'SOD1' ? { source: '{"abbreviation":"ZX","alias":"demo"}' } : {}),
    });
    expect(checks).toHaveLength(0);
    expect(creates).toHaveLength(1);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/created.*transport/i);
    if (type === 'UIAD')
      expect(JSON.parse(result.content[0].text)).toMatchObject({ metadata: 'created', source: 'notAttempted' });
    expect(saves).toHaveLength(0);
  });

  it.each([
    mockResponse(201, '<DATA><CORRNR>A4HK900001</CORRNR><CORRNR>A4HK900002</CORRNR></DATA>'),
    mockResponse(201, '<obj adtcore:corrNr="A4HK900003"/>'),
    mockResponse(201, '', { corrNr: 'A4HK900002' }),
    mockResponse(201, '{"metadata":[{"corrNr":"A4HK900003"}]}'),
    mockResponse(
      201,
      '<obj xmlns:adtcore="http://www.sap.com/adt/core" adtcore:corrNr="A4HK900003" corrNr="A4HK900001"/>',
    ),
    mockResponse(201, '{"corrNr":"private details"'),
  ])('stops after creation for a returned request outside either list', async (response) => {
    created = response;
    const result = await create('$TMP');
    expect(creates).toHaveLength(1);
    expect(saves).toHaveLength(0);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/created/i);
    expect(result.content[0].text).toContain('ZFIRST');
    expect(result.content[0].text).not.toContain('private details');
    expect(result.content[0].text).toMatch(/transport/i);
  });

  it.each([202, 302])('preserves uncertainty after an off-list HTTP %i response', async (status) => {
    const cache = { invalidate: vi.fn(), inactiveLists: { invalidate: vi.fn() } } as unknown as CachingLayer;
    created = mockResponse(status, '', { corrNr: 'A4HK900003' });
    const result = await write({ action: 'create', package: '$TMP', ...program('ZFIRST') }, cache);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/ZFIRST.*unconfirmed.*transport/i);
    expect(cache.invalidate).toHaveBeenCalledWith('PROG', 'ZFIRST', 'all');
    expect(saves).toHaveLength(0);
  });

  it('allows a response transport on both lists', async () => {
    created = mockResponse(201, `<DATA><CORRNR type="request">${allowed}</CORRNR></DATA>`);
    const result = await create('$TMP');
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(saves).toHaveLength(1);
  });
});
