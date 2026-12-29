import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, createClient, mockFetch } from './setup-undici-mock.js';

const { resolveCreateTransport } = await import('../../../src/handlers/write/create-transport.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const allowed = 'A4HK900001';
/** SAP's answer to the check, as seen on 7.50, 7.58 and 8.16: a known package is repeated in DEVCLASS. */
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
const program = (name: string) => ({ type: 'PROG', name, source: `REPORT ${name.toLowerCase()}.` });
const create = (pkg = 'ZTEAM', client = pinnedClient(), cfg = config) =>
  handleToolCall(client, cfg, 'SAPWrite', { action: 'create', package: pkg, ...program('ZFIRST') });
const batch = () =>
  handleToolCall(pinnedClient(), config, 'SAPWrite', {
    action: 'batch_create',
    package: 'ZTEAM',
    objects: [program('ZFIRST'), program('ZNEXT')],
  });

let preflight: Response;
const checks: string[] = [];
const creates: string[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  checks.length = creates.length = 0;
  mockFetch.mockImplementation(async (url: string, opts: { method?: string } = {}) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/transportchecks')) {
      checks.push(url);
      return preflight;
    }
    if (opts.method === 'POST' && !url.includes('_action=') && !pathname.endsWith('/activation')) {
      creates.push(url);
      return mockResponse(201, '');
    }
    return mockResponse(200, '<DATA><LOCK_HANDLE>LH</LOCK_HANDLE></DATA>', { 'x-csrf-token': 'T' });
  });
});

describe('pinned create transport checks', () => {
  it.each([
    ['a failed check', () => mockResponse(500, 'private details')],
    ['a missing endpoint', () => mockResponse(404, 'private details')],
    ['an empty answer', () => mockResponse(200, '')],
    ['an unknown package', () => checked('<DLVUNIT/><RECORDING/>', '')],
    ['a different package', () => checked(lock(allowed), 'ZOTHER')],
    ['a missing recording flag', () => checked('<DLVUNIT>LOCAL</DLVUNIT>')],
    ['a malformed recording flag', () => checked('<RECORDING>?</RECORDING>')],
    ['contradictory recording flags', () => checked('<RECORDING>X</RECORDING><RECORDING/>')],
    ['conflicting locks', () => checked(lock(allowed) + lock('A4HK900002'))],
  ])('creates nothing after %s', async (_label, answer) => {
    preflight = answer();
    const single = await create();
    expect(single.isError).toBe(true);
    expect(single.content[0].text).toContain('did not confirm how package "ZTEAM" records');
    expect(single.content[0].text).not.toContain('private details');
    expect(single.content[0].text).not.toContain('HTTP status');

    preflight = answer();
    const result = await batch();
    expect(JSON.parse(result.content[1].text).batch).toMatchObject({ phase: 'preflight', failed: 2, created: 0 });
    expect(checks).toHaveLength(2); // One for the single create, one for both batch entries.
    expect(creates).toHaveLength(0);
  });

  it('adds only the HTTP status unless errors are minimal', async () => {
    preflight = mockResponse(500, 'lookup down');
    const { error } = await resolveCreateTransport(pinnedClient(), '/obj', 'ZTEAM', false);
    expect(error).toContain('status 500');
    expect(error).not.toContain('lookup down');
  });

  it.each(['HOME', 'LOCAL'])('asks for a request when SAP records the package (%s)', async (unit) => {
    preflight = checked(`<DLVUNIT>${unit}</DLVUNIT><RECORDING>X</RECORDING>`);
    const result = await create();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('requires a transport number');
    expect(creates).toHaveLength(0);
  });

  it.each(['LOCAL', 'ZLOCAL', 'OTHER'])(
    'accepts explicit non-recording after one check per package (%s)',
    async (unit) => {
      preflight = checked(`<DLVUNIT>${unit}</DLVUNIT><RECORDING/>`);
      const result = await batch();
      expect(result.isError, result.content[0].text).toBeUndefined();
      expect(checks).toHaveLength(1);
      expect(creates).toHaveLength(2);
    },
  );

  it('skips the lookup for $ packages', async () => {
    const result = await create('$OTHER');
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(checks).toHaveLength(0);
    expect(creates).toHaveLength(1);
  });

  it.each([
    [allowed, 2],
    ['A4HK900002', 0],
    ['A4HK900003', 0],
  ])('uses a request that already holds the object only when both lists allow it (%s)', async (request, count) => {
    preflight = checked(lock(request));
    const result = await batch();
    expect(result.isError).toBe(count ? undefined : true);
    expect(creates.map((url) => new URL(url).searchParams.get('corrNr'))).toEqual(Array(count).fill(request));
  });

  it('refuses an off-list request for a later package before creating the first local object', async () => {
    preflight = checked(lock('A4HK900002'));
    const result = await handleToolCall(pinnedClient(), config, 'SAPWrite', {
      action: 'batch_create',
      package: 'ZTEAM',
      objects: [{ ...program('ZFIRST'), package: '$TMP' }, program('ZNEXT')],
    });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[1].text).batch).toMatchObject({
      phase: 'preflight',
      failed: 1,
      skipped: 1,
      created: 0,
    });
    expect(creates).toHaveLength(0);
  });

  it('keeps the single-target fallback when the check is unavailable', async () => {
    preflight = mockResponse(404, '');
    const result = await create('ZTEAM', createClient(), {
      ...DEFAULT_CONFIG,
      lintBeforeWrite: false,
    } as typeof config);
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(checks).toHaveLength(1);
    expect(creates).toHaveLength(1);
  });
});
