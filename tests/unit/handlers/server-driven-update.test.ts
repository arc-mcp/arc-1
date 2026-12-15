import { beforeEach, expect, it, vi } from 'vitest';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { isDiscoveryRequest, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const collection = '/sap/bc/adt/fiori/uipgtyp';
const args = { action: 'update', type: 'UIPG', name: 'ZPAGE', source: '{"formatVersion":"1"}' };
const userKey = 'issuer:userName:ALICE';
const otherUserKey = 'issuer:userName:BOB';
const authInfo = { token: 'test', clientId: 'issuer', scopes: ['write'], extra: { userName: 'ALICE' } };

beforeEach(() => vi.resetAllMocks());

function backend(putStatus: 200 | 202 | 204 | 304 | 400, unlockStatus: 204 | 404) {
  const steps: string[] = [];
  mockFetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const response = (status: number, body = '') => mockResponse(status, body, { 'x-csrf-token': 'T' });
    if (isDiscoveryRequest(url))
      return response(
        200,
        `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace><app:collection href="${collection}"><app:accept>application/vnd.sap.adt.blues.v2+xml</app:accept></app:collection></app:workspace></app:service>`,
      );
    if (init?.method === 'HEAD') return response(200);
    if (url.pathname === `${collection}/zpage/schema`)
      return response(200, '{"type":"object","properties":{"formatVersion":{"type":"string"}}}');
    const action = url.searchParams.get('_action');
    if (url.pathname === `${collection}/zpage` && action === 'LOCK') {
      steps.push('LOCK');
      return response(200, '<a><LOCK_HANDLE>L1</LOCK_HANDLE></a>');
    }
    if (url.pathname === `${collection}/zpage/source/main` && init?.method === 'PUT') {
      steps.push('PUT');
      return response(putStatus, putStatus === 400 ? 'Original source write failure' : '');
    }
    if (url.pathname === `${collection}/zpage` && action === 'UNLOCK') {
      steps.push('UNLOCK');
      return response(unlockStatus, unlockStatus === 404 ? 'Original unlock failure' : '');
    }
    return response(404);
  });
  return steps;
}

async function setup() {
  const client = createClient();
  const store = new MemoryCache();
  const cache = new CachingLayer(store);
  store.putSource('UIPG', 'ZPAGE', 'previous active source');
  store.putSource('UIPG', 'ZPAGE', 'previous draft', { version: 'inactive' });
  store.putSource('UIPG', 'ZOTHER', 'unrelated source');
  vi.spyOn(client, 'getInactiveObjects').mockResolvedValue([]);
  await cache.inactiveLists.getOrFetch(client, userKey);
  await cache.inactiveLists.getOrFetch(client, otherUserKey);
  const write = (minimalErrors: boolean) =>
    handleToolCall(client, { ...DEFAULT_CONFIG, minimalErrors }, 'SAPWrite', args, authInfo, undefined, cache, true);
  return { cache, store, write };
}

it.each([
  { putStatus: 200, minimal: false },
  { putStatus: 204, minimal: false },
  { putStatus: 204, minimal: true },
] as const)(
  'reports a confirmed HTTP $putStatus save after unlock fails with minimalErrors=$minimal',
  async ({ putStatus, minimal }) => {
    const steps = backend(putStatus, 404);
    const { cache, store, write } = await setup();
    const result = await write(minimal);
    const message = result.content[0]?.text;
    expect(result.isError).toBe(true);
    expect(message).toContain('SAP confirmed the source save for UIPG ZPAGE');
    expect(message).toContain('Unlock failed (HTTP 404)');
    expect(message).toContain('a SAP lock may remain');
    expect(message).not.toContain('was not found');
    expect(message).not.toMatch(/Original unlock failure|lockHandle=/);
    expect(steps).toEqual(['LOCK', 'PUT', 'UNLOCK']);
    expect(store.getSource('UIPG', 'ZPAGE', 'active')).toBeNull();
    expect(store.getSource('UIPG', 'ZPAGE', 'inactive')).toBeNull();
    expect(store.getSource('UIPG', 'ZOTHER')?.source).toBe('unrelated source');
    expect(cache.inactiveLists.getCached(userKey)).toBeNull();
    expect(cache.inactiveLists.getCached(otherUserKey)).toEqual([]);
  },
);

it.each([
  { putStatus: 202, unlockStatus: 404 },
  { putStatus: 304, unlockStatus: 404 },
  { putStatus: 202, unlockStatus: 204 },
] as const)(
  'reports HTTP $putStatus as unconfirmed when unlock returns HTTP $unlockStatus',
  async ({ putStatus, unlockStatus }) => {
    const steps = backend(putStatus, unlockStatus);
    const { cache, store, write } = await setup();
    const result = await write(false);
    const message = result.content[0]?.text;
    expect(result.isError).toBe(true);
    expect(message).toContain(putStatus === 202 ? 'SAP accepted the source update (HTTP 202)' : 'HTTP 304');
    expect(message).toContain('The source save is unconfirmed');
    expect(message).toContain('Read the object before editing again');
    expect(message).not.toMatch(/confirmed the source save|was not found|Original unlock failure|lockHandle=/);
    if (unlockStatus === 404) expect(message).toContain('Unlock failed (HTTP 404) and a SAP lock may remain');
    else expect(message).not.toContain('Unlock failed');
    expect(steps).toEqual(['LOCK', 'PUT', 'UNLOCK']);
    expect(store.getSource('UIPG', 'ZPAGE', 'active')?.source).toBe('previous active source');
    expect(store.getSource('UIPG', 'ZPAGE', 'inactive')?.source).toBe('previous draft');
    expect(cache.inactiveLists.getCached(userKey)).toEqual([]);
  },
);

it('preserves the confirmed save and clears the draft list if source cache invalidation fails', async () => {
  backend(204, 404);
  const { cache, store, write } = await setup();
  vi.spyOn(store, 'invalidateSource').mockImplementation(() => {
    throw new Error('SQLITE_BUSY');
  });
  const result = await write(false);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('SAP confirmed the source save');
  expect(result.content[0]?.text).toContain('Unlock failed');
  expect(result.content[0]?.text).not.toContain('SQLITE_BUSY');
  expect(cache.inactiveLists.getCached(userKey)).toBeNull();
});

it('preserves the original PUT error when SAP also rejects unlock', async () => {
  const steps = backend(400, 404);
  const { cache, store, write } = await setup();
  const result = await write(false);
  const message = result.content[0]?.text;
  expect(result.isError).toBe(true);
  expect(message).toContain('Original source write failure');
  expect(message).not.toMatch(/Original unlock failure|confirmed the source save/);
  expect(steps).toEqual(['LOCK', 'PUT', 'UNLOCK']);
  expect(store.getSource('UIPG', 'ZPAGE', 'active')?.source).toBe('previous active source');
  expect(store.getSource('UIPG', 'ZPAGE', 'inactive')?.source).toBe('previous draft');
  expect(cache.inactiveLists.getCached(userKey)).toEqual([]);
});

it('keeps the normal success result and invalidates caches when SAP unlocks', async () => {
  const steps = backend(204, 204);
  const { cache, store, write } = await setup();
  const result = await write(false);
  expect(result.isError, result.content[0]?.text).toBeUndefined();
  expect(result.content[0]?.text).toBe(
    'Updated source of UIPG ZPAGE.\nNext step: SAPActivate(type="UIPG", name="ZPAGE").',
  );
  expect(steps).toEqual(['LOCK', 'PUT', 'UNLOCK']);
  expect(store.getSource('UIPG', 'ZPAGE', 'active')).toBeNull();
  expect(store.getSource('UIPG', 'ZPAGE', 'inactive')).toBeNull();
  expect(cache.inactiveLists.getCached(userKey)).toBeNull();
});

const SFPF_LOCK_HANDLE = 'SFPF-LOCK-7F3A';

/** SFPF backend: `inactiveLookup` is what SAP 816 reports for ?version=inactive (the active version when no draft exists). */
function sfpfBackend(
  inactiveLookup: 'active' | 'inactive',
  activeLookup: 'active' | 'inactive' = 'active',
  metadataPutStatus = 200,
  unlockStatus = 200,
) {
  const collection = '/sap/bc/adt/formobjects/sfpf5f';
  const steps: string[] = [];
  const bodies: string[] = [];
  mockFetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const action = url.searchParams.get('_action');
    if (isDiscoveryRequest(url))
      return mockResponse(
        200,
        `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace><app:collection href="${collection}"><app:accept>application/vnd.sap.adt.blues.v1+xml</app:accept></app:collection></app:workspace></app:service>`,
        { 'x-csrf-token': 'T' },
      );
    if (init?.method === 'HEAD') return mockResponse(200, '', { 'x-csrf-token': 'T' });
    if (url.pathname === collection && init?.method === 'POST') {
      steps.push('CREATE');
      return mockResponse(201, '');
    }
    if (url.pathname.endsWith('/source/main') && init?.method === 'GET') return mockResponse(200, '{}');
    if (url.pathname.includes('/actions/')) {
      steps.push(url.pathname.split('/actions/')[1]);
      bodies.push(String(init.body));
      const file = Buffer.from('form file').toString('base64');
      const content = Buffer.from(JSON.stringify({ file })).toString('base64');
      return mockResponse(
        200,
        `<actionResult status="OK"><uiInfo><content><content>${content}</content></content></uiInfo></actionResult>`,
      );
    }
    if (action === 'LOCK' || action === 'UNLOCK') {
      steps.push(action);
      return action === 'LOCK'
        ? mockResponse(200, `<a><LOCK_HANDLE>${SFPF_LOCK_HANDLE}</LOCK_HANDLE></a>`)
        : mockResponse(unlockStatus, '');
    }
    if (init?.method === 'PUT') {
      const source = url.pathname.endsWith('/source/main');
      steps.push(source ? 'PUT source' : 'PUT metadata');
      bodies.push(String(init.body));
      return mockResponse(source ? 200 : metadataPutStatus, '');
    }
    const version = url.searchParams.get('version') === 'active' ? activeLookup : inactiveLookup;
    return mockResponse(
      200,
      `<blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="Old" adtcore:name="ZFORM_TEST" adtcore:type="SFPF/5F" adtcore:version="${version}"><adtcore:packageRef adtcore:name="$TMP"/></blue:blueSource>`,
    );
  });
  return { steps, bodies };
}

const sfpfUpdate = (source: string) =>
  handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    action: 'update',
    type: 'SFPF',
    name: 'ZFORM_TEST',
    source,
  });

it.each([
  ['layout', undefined, 'inactive', 'download'],
  ['layout', 'auto', 'inactive', 'download'],
  ['schema', undefined, 'inactive', 'downloadxsd'],
  ['schema', 'auto', 'inactive', 'downloadxsd'],
  ['layout', 'auto', 'active', 'download'],
] as const)('reads SFPF %s with version %s from the available %s form', async (include, version, available, action) => {
  const { steps, bodies } = sfpfBackend('inactive', available);
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
    type: 'SFPF',
    name: 'ZFORM_TEST',
    include,
    version,
  });
  expect(result.content[0]?.text).toBe('form file');
  expect(steps).toEqual([action]);
  expect(bodies[0]).toContain(`key="model_version" value="${available}"`);
});

it('keeps an explicit active SFPF read strict on an inactive-only form', async () => {
  const { steps } = sfpfBackend('inactive', 'inactive');
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
    type: 'SFPF',
    name: 'ZFORM_TEST',
    include: 'layout',
    version: 'active',
  });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('Cannot confirm active version');
  expect(steps).toEqual([]);
});

it('guides a new SFPF through layout upload before activation', async () => {
  const { steps } = sfpfBackend('inactive', 'inactive');
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    type: 'SFPF',
    name: 'ZFORM_TEST',
    action: 'create',
    package: '$TMP',
    source: '{"formatVersion":"1","generalInformation":{"dataprovider":"ZSRVD"}}',
  });
  expect(result.content[0]?.text).not.toContain('generalInformation.dataprovider');
  expect(result.content[0]?.text).toMatch(/include="layout".*SAPActivate/s);
  expect(steps).toEqual(['CREATE', 'LOCK', 'PUT source', 'UNLOCK']);
});

it.each([undefined, '{"formatVersion":"1"}'])(
  'guides SFPF creation without a provider (%s) through the source step first',
  async (source) => {
    const { steps } = sfpfBackend('inactive', 'inactive');
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      type: 'SFPF',
      name: 'ZFORM_TEST',
      action: 'create',
      package: '$TMP',
      source,
    });
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toMatch(
      /action="update".*generalInformation\.dataprovider.*include="layout".*SAPActivate/s,
    );
    expect(steps).toEqual(source ? ['CREATE', 'LOCK', 'PUT source', 'UNLOCK'] : ['CREATE']);
  },
);

it('refuses a dry run of an SFPF layout upload before sending the action to SAP', async () => {
  const { steps } = sfpfBackend('active');
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    type: 'SFPF',
    name: 'ZFORM_TEST',
    action: 'update',
    include: 'layout',
    dryRun: true,
    source: '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>',
  });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toMatch(/dryRun.*No write was made/);
  expect(steps).toEqual([]);
});

it('never sends AFF JSON as a layout through SAPWrite', async () => {
  const { steps } = sfpfBackend('active');
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    type: 'SFPF',
    name: 'ZFORM_TEST',
    action: 'update',
    include: 'layout',
    source: '{"formatVersion":"1"}',
  });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('Omit include');
  expect(steps).toEqual([]);
});

it('invalidates cached form state even if the uploaded layout fails verification', async () => {
  const { steps } = sfpfBackend('active');
  const cache = new CachingLayer(new MemoryCache());
  const invalidate = vi.spyOn(cache, 'invalidate');
  const result = await handleToolCall(
    createClient(),
    DEFAULT_CONFIG,
    'SAPWrite',
    {
      type: 'SFPF',
      name: 'ZFORM_TEST',
      action: 'update',
      include: 'layout',
      source: '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>',
    },
    undefined,
    undefined,
    cache,
  );
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('layout read back differs');
  expect(steps).toEqual(['upload', 'download']);
  expect(invalidate).toHaveBeenCalledWith('SFPF', 'ZFORM_TEST', 'all');
});

it('saves an active SFPF form like ADT: source, then the active metadata with the new description', async () => {
  const { steps, bodies } = sfpfBackend('active');
  const result = await sfpfUpdate('{"header":{"description":"A & B $&"},"generalInformation":{"fontEmbed":true}}');
  expect(result.isError).toBeFalsy();
  expect(steps).toEqual(['LOCK', 'PUT source', 'PUT metadata', 'UNLOCK']);
  expect(bodies[0]).toContain('"fontEmbed":true');
  expect(bodies[1]).toContain('adtcore:description="A &amp; B $&amp;"');
  expect(bodies[1]).not.toContain('Old');
  expect(bodies[1]).toContain('adtcore:version="active"');
});

it.each([undefined, '', '   '])(
  'keeps the stored SFPF description for an absent or blank description (%s)',
  async (description) => {
    const { steps, bodies } = sfpfBackend('active');
    const source = JSON.stringify({ header: { description }, generalInformation: { fontEmbed: true } });
    expect((await sfpfUpdate(source)).isError).toBeFalsy();
    expect(steps).toEqual(['LOCK', 'PUT source', 'PUT metadata', 'UNLOCK']);
    expect(bodies[1]).toContain('adtcore:description="Old"');
  },
);

it('saves only the source of an SFPF form that was never activated', async () => {
  const { steps } = sfpfBackend('inactive', 'inactive');
  const result = await sfpfUpdate('{"generalInformation":{"dataprovider":"ZSRVD"}}');
  expect(result.isError).toBeFalsy();
  expect(result.content[0]?.text).toMatch(/no layout.*include="layout".*SAPActivate/);
  expect(steps).toEqual(['LOCK', 'PUT source', 'UNLOCK']);
});

it('refuses an SFPF source update while an active form has a pending inactive version', async () => {
  const { steps } = sfpfBackend('inactive', 'active');
  const result = await sfpfUpdate('{"generalInformation":{"fontEmbed":true}}');
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toMatch(/pending inactive version/);
  expect(result.content[0]?.text).toContain('SAPActivate');
  expect(steps).toEqual(['LOCK', 'UNLOCK']);
});

it.each([
  [200, false],
  [404, true],
])(
  'reports a failed SFPF metadata save (HTTP 400) after the source was saved, unlock HTTP %i',
  async (unlockStatus, unlockFails) => {
    const { steps } = sfpfBackend('active', 'active', 400, unlockStatus);
    const result = await sfpfUpdate('{"generalInformation":{"fontEmbed":true}}');
    const text = result.content[0]?.text ?? '';
    expect(result.isError).toBe(true);
    expect(steps).toEqual(['LOCK', 'PUT source', 'PUT metadata', 'UNLOCK']);
    expect(text).toMatch(/source was saved, but the metadata save failed \(HTTP 400\)/);
    expect(text).toMatch(/may have no layout/);
    expect(/Unlock failed \(HTTP 404\) and a SAP lock may remain/.test(text)).toBe(unlockFails);
    expect(text).not.toContain(SFPF_LOCK_HANDLE);
    expect(text).not.toMatch(/lockHandle/i);
  },
);
