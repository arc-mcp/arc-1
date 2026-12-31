import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { isDiscoveryRequest, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { getCachedDiscovery, resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

const collection = '/sap/bc/adt/functions/groups';
const v1 = 'application/vnd.sap.adt.functions.groups.v1+xml';
const v2 = 'application/vnd.sap.adt.functions.groups.v2+xml';
const v3 = 'application/vnd.sap.adt.functions.groups.v3+xml';
const config = { ...DEFAULT_CONFIG, allowWrites: true, allowedPackages: ['$TMP'] };
const group = { type: 'FUGR', name: '/TEST/FG', description: 'Namespaced group' };
const single = { action: 'create', package: '$TMP', ...group };
const batch = { action: 'batch_create', package: '$TMP', objects: [group, { ...group, name: 'ZFG2' }] };

function mockSap(discoveryStatus = 200, createStatus = 201) {
  const posts: { contentType: string | null; body: string }[] = [];
  let discoveryGets = 0;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (init.method === 'HEAD') return mockResponse(200, '', { 'x-csrf-token': 'T' });
    if (init.method === 'GET' && isDiscoveryRequest(url)) {
      discoveryGets++;
      const xml = `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace>
        <app:collection href="${collection}/"><app:accept>${v2}</app:accept></app:collection>
      </app:workspace></app:service>`;
      return mockResponse(discoveryStatus, discoveryStatus === 200 ? xml : '');
    }
    if (init.method === 'POST' && new URL(url).pathname === collection) {
      posts.push({ contentType: new Headers(init.headers).get('content-type'), body: String(init.body) });
      return mockResponse(
        createStatus,
        createStatus === 400
          ? '<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><namespace id="com.sap.adt"/><type id="ExceptionInvalidData"/><message lang="EN">Data is invalid and could not be converted</message></exc:exception>'
          : '',
      );
    }
    if (init.method === 'POST' && new URL(url).pathname === '/sap/bc/adt/activation') return mockResponse(200, '');
    throw new Error(`Unexpected ${init.method} ${url}`);
  });
  return { posts, discoveryGets: () => discoveryGets };
}

describe('FUGR create Content-Type', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    resetCachedFeatures();
  });

  it.each([
    { types: [v2], expected: v2 },
    { types: [v1, v2], expected: v2 },
    { types: [`${v2.toUpperCase()}; charset=utf-8`], expected: v2 },
    { types: [v2, v3], expected: v3 },
    { types: [v3, v2], expected: v3 },
    { types: [v1, v3], expected: v3 },
    { types: [v1], expected: v3 },
    { types: ['application/xml', 'text/html'], expected: v3 },
    { types: [], expected: v3 },
  ])('uses $expected for advertised $types', async ({ types, expected }) => {
    const { posts, discoveryGets } = mockSap();
    const client = createClient();
    client.http.setDiscoveryMap(new Map([[collection, types]]));
    const result = await handleToolCall(client, config, 'SAPWrite', single);
    expect(result.isError).toBeUndefined();
    expect(discoveryGets()).toBe(0);
    expect(posts).toEqual([{ contentType: expected, body: expect.stringContaining('adtcore:name="/TEST/FG"') }]);
    expect(posts[0]?.body).toContain('<group:abapFunctionGroup');
  });

  it('ignores a parent collection type even if the group collection is empty', async () => {
    const { posts } = mockSap();
    const client = createClient();
    client.http.setDiscoveryMap(
      new Map([
        ['/sap/bc/adt/functions', [v2]],
        [collection, []],
      ]),
    );
    const result = await handleToolCall(client, config, 'SAPWrite', single);
    expect(result.isError).toBeUndefined();
    expect(posts.map((p) => p.contentType)).toEqual([v3]);
  });

  it.each([
    { types: [v2], expected: v2 },
    { types: [v2, v3], expected: v3 },
  ])('uses cached $types across a batch', async ({ types, expected }) => {
    const { posts, discoveryGets } = mockSap();
    const client = createClient();
    client.http.setDiscoveryMap(new Map([[collection, types]]));
    const result = await handleToolCall(client, config, 'SAPWrite', batch);
    expect(result.isError).toBeUndefined();
    expect(discoveryGets()).toBe(0);
    expect(posts.map((p) => p.contentType)).toEqual([expected, expected]);
    expect(posts[0]?.body).toContain('adtcore:name="/TEST/FG"');
  });

  it.each([single, batch])('fetches discovery once for $action without mutating shared caches', async (args) => {
    const { posts, discoveryGets } = mockSap();
    const client = createClient();
    const result = await handleToolCall(client, config, 'SAPWrite', args);
    expect(result.isError).toBeUndefined();
    expect(discoveryGets()).toBe(1);
    expect(posts.map((p) => p.contentType)).toEqual(args.action === 'create' ? [v2] : [v2, v2]);
    expect(client.http.hasDiscoveryData()).toBe(false);
    expect(getCachedDiscovery().size).toBe(0);
  });

  it('keeps v3 if discovery is unavailable, including for the next group in the same batch', async () => {
    const { posts, discoveryGets } = mockSap(404);
    const result = await handleToolCall(createClient(), config, 'SAPWrite', batch);
    expect(result.isError).toBeUndefined();
    expect(discoveryGets()).toBe(1);
    expect(posts.map((p) => p.contentType)).toEqual([v3, v3]);
  });

  it.each([single, batch])('stops $action after a rejected login during cold discovery', async (args) => {
    const { posts, discoveryGets } = mockSap(401);
    const result = await handleToolCall(createClient(), config, 'SAPWrite', args);
    expect(discoveryGets()).toBe(2); // Initial request and the HTTP client's one session reset.
    expect(posts).toEqual([]);
    expect(result.isError).toBe(true);
  });

  it('never retries a rejected create with a different version on HTTP 400', async () => {
    const { posts } = mockSap(200, 400);
    const result = await handleToolCall(createClient(), config, 'SAPWrite', single);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Data is invalid and could not be converted');
    expect(posts.map((p) => p.contentType)).toEqual([v2]);
  });
});
