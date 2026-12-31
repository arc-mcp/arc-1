import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG as BASE_CONFIG, type ServerConfig } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { resolveDiscoveryTypes } = await import('../../../src/adt/discovery.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { getCachedDiscovery, resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const { createContentTypeForType } = await import('../../../src/handlers/write-helpers.js');

const FUGR_COLLECTION = '/sap/bc/adt/functions/groups';
const FUGR_V2 = 'application/vnd.sap.adt.functions.groups.v2+xml';
const FUGR_V3 = 'application/vnd.sap.adt.functions.groups.v3+xml';
const DISCOVERY_V2_XML = `<?xml version="1.0" encoding="utf-8"?>
<app:service xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom">
  <app:workspace>
    <atom:title>ABAP Development</atom:title>
    <app:collection href="/sap/bc/adt/functions/groups">
      <atom:title>Function Groups</atom:title>
      <app:accept>application/vnd.sap.adt.functions.groups.v2+xml</app:accept>
    </app:collection>
  </app:workspace>
</app:service>`;

const WRITE_CONFIG: ServerConfig = {
  ...BASE_CONFIG,
  allowWrites: true,
  allowedPackages: ['$TMP'],
};

interface CapturedCall {
  method: string;
  url: string;
  contentType?: string;
  body?: string;
}

function captureFetch(
  options: { postResponse?: () => ReturnType<typeof mockResponse>; discoveryXml?: string } = {},
): CapturedCall[] {
  const { postResponse = () => mockResponse(201, '', { 'x-csrf-token': 'T' }), discoveryXml } = options;
  const calls: CapturedCall[] = [];
  mockFetch.mockImplementation((url: string | URL, init?: RequestInit) => {
    const urlStr = String(url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      method,
      url: urlStr,
      contentType: headers['Content-Type'] ?? headers['content-type'],
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    if (method === 'HEAD') {
      return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
    }
    if (method === 'GET' && /\/sap\/bc\/adt\/discovery(?:\?|$)/.test(urlStr)) {
      return Promise.resolve(
        mockResponse(discoveryXml ? 200 : 404, discoveryXml ?? '', { 'content-type': 'application/atomsvc+xml' }),
      );
    }
    if (method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(urlStr)) {
      return Promise.resolve(postResponse());
    }
    return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
  });
  return calls;
}

describe('FUGR create Content-Type negotiation', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    resetCachedFeatures();
  });

  describe('createContentTypeForType (FUGR)', () => {
    it('defaults to v3+xml when discovery is unavailable or empty', () => {
      expect(createContentTypeForType('FUGR')).toBe(FUGR_V3);
      expect(createContentTypeForType('FUGR', false, false, [])).toBe(FUGR_V3);
    });

    it('uses v2+xml when discovery advertises only v2+xml (SAP_BASIS 754)', () => {
      expect(createContentTypeForType('FUGR', false, false, [FUGR_V2])).toBe(FUGR_V2);
    });

    it('strips media-type parameters and matches case-insensitively', () => {
      expect(
        createContentTypeForType('FUGR', false, false, [
          'APPLICATION/VND.SAP.ADT.FUNCTIONS.GROUPS.V2+XML; charset=utf-8',
        ]),
      ).toBe(FUGR_V2);
    });

    it('prefers v3+xml when discovery advertises multiple versions including v3+xml', () => {
      expect(
        createContentTypeForType('FUGR', false, false, ['application/vnd.sap.adt.functions.groups.v1+xml', FUGR_V3]),
      ).toBe(FUGR_V3);
      expect(createContentTypeForType('FUGR', false, false, [FUGR_V2, FUGR_V3])).toBe(FUGR_V3);
      expect(
        createContentTypeForType('FUGR', false, false, [FUGR_V3, 'application/vnd.sap.adt.functions.groups.v4+xml']),
      ).toBe(FUGR_V3);
    });

    it('selects v2+xml when discovery advertises v1 and v2 without v3', () => {
      expect(
        createContentTypeForType('FUGR', false, false, ['application/vnd.sap.adt.functions.groups.v1+xml', FUGR_V2]),
      ).toBe(FUGR_V2);
    });

    it('keeps default v3+xml when discovery advertises only unverified or generic types', () => {
      expect(createContentTypeForType('FUGR', false, false, ['application/xml', 'text/html'])).toBe(FUGR_V3);
      expect(createContentTypeForType('FUGR', false, false, ['application/vnd.sap.adt.functions.groups.v1+xml'])).toBe(
        FUGR_V3,
      );
    });
  });

  describe('resolveDiscoveryTypes & AdtHttpClient.discoveryAcceptsFor', () => {
    it('returns all advertised types for exact and shallow paths, and undefined for deep sub-resources', () => {
      const map = new Map<string, string[]>([
        [FUGR_COLLECTION, ['application/vnd.sap.adt.functions.groups.v1+xml', FUGR_V3]],
      ]);
      expect(resolveDiscoveryTypes(map, FUGR_COLLECTION)).toEqual([
        'application/vnd.sap.adt.functions.groups.v1+xml',
        FUGR_V3,
      ]);
      expect(resolveDiscoveryTypes(map, `${FUGR_COLLECTION}/zfg1`)).toEqual([
        'application/vnd.sap.adt.functions.groups.v1+xml',
        FUGR_V3,
      ]);
      expect(resolveDiscoveryTypes(map, `${FUGR_COLLECTION}/zfg1/source/main`)).toBeUndefined();
      expect(resolveDiscoveryTypes(map, `${FUGR_COLLECTION}/?corrNr=DEVK900001`)).toEqual([
        'application/vnd.sap.adt.functions.groups.v1+xml',
        FUGR_V3,
      ]);
      expect(resolveDiscoveryTypes(new Map([[FUGR_COLLECTION, []]]), FUGR_COLLECTION)).toBeUndefined();

      const client = createClient();
      expect(client.http.discoveryAcceptsFor(FUGR_COLLECTION)).toBeUndefined();
      client.http.setDiscoveryMap(map);
      expect(client.http.discoveryAcceptsFor(FUGR_COLLECTION)).toEqual([
        'application/vnd.sap.adt.functions.groups.v1+xml',
        FUGR_V3,
      ]);
    });
  });

  describe('SAPWrite create & batch_create', () => {
    it('sends v2+xml on single FUGR create when discovery advertises only v2+xml', async () => {
      const calls = captureFetch();
      const client = createClient();
      client.http.setDiscoveryMap(new Map([[FUGR_COLLECTION, [FUGR_V2]]]));

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'create',
        type: 'FUGR',
        name: 'ZTEST_FG_V2',
        package: '$TMP',
        description: 'v2 fg',
      });

      expect(result.isError).toBeUndefined();
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
      expect(posts[0]?.contentType).toBe(FUGR_V2);
      expect(posts[0]?.body).toContain('<group:abapFunctionGroup');
      expect(posts[0]?.body).toContain('adtcore:name="ZTEST_FG_V2"');
    });

    it('sends v2+xml for namespaced /NS/ FUGR names when discovery advertises only v2+xml', async () => {
      const calls = captureFetch();
      const client = createClient();
      client.http.setDiscoveryMap(new Map([[FUGR_COLLECTION, [FUGR_V2]]]));

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'create',
        type: 'FUGR',
        name: '/TEST/FG_V2',
        package: '$TMP',
        description: 'namespaced v2 fg',
      });

      expect(result.isError).toBeUndefined();
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
      expect(posts[0]?.contentType).toBe(FUGR_V2);
      expect(posts[0]?.body).toContain('adtcore:name="/TEST/FG_V2"');
    });

    it('preserves v3+xml on single FUGR create when discovery lists [v1+xml, v3+xml]', async () => {
      const calls = captureFetch();
      const client = createClient();
      client.http.setDiscoveryMap(
        new Map([[FUGR_COLLECTION, ['application/vnd.sap.adt.functions.groups.v1+xml', FUGR_V3]]]),
      );

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'create',
        type: 'FUGR',
        name: 'ZTEST_FG_V3',
        package: '$TMP',
        description: 'v3 fg',
      });

      expect(result.isError).toBeUndefined();
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
      expect(posts[0]?.contentType).toBe(FUGR_V3);
    });

    it('sends v2+xml on batch_create FUGR when discovery advertises only v2+xml', async () => {
      const calls = captureFetch();
      const client = createClient();
      client.http.setDiscoveryMap(new Map([[FUGR_COLLECTION, [FUGR_V2]]]));

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'batch_create',
        package: '$TMP',
        objects: [
          {
            type: 'FUGR',
            name: 'ZTEST_BATCH_FG',
            description: 'batch v2 fg',
          },
        ],
      });

      expect(result.isError).toBeUndefined();
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
      expect(posts[0]?.contentType).toBe(FUGR_V2);
    });

    it('sends v2+xml for namespaced /NS/ FUGR names in batch_create', async () => {
      const calls = captureFetch();
      const client = createClient();
      client.http.setDiscoveryMap(new Map([[FUGR_COLLECTION, [FUGR_V2]]]));

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'batch_create',
        package: '$TMP',
        objects: [
          {
            type: 'FUGR',
            name: '/TEST/BATCH_FG',
            description: 'namespaced batch v2 fg',
          },
        ],
      });

      expect(result.isError).toBeUndefined();
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
      expect(posts[0]?.contentType).toBe(FUGR_V2);
      expect(posts[0]?.body).toContain('adtcore:name="/TEST/BATCH_FG"');
    });

    it('fetches discovery request-locally when cold on single FUGR create without mutating shared cache', async () => {
      const calls = captureFetch({ discoveryXml: DISCOVERY_V2_XML });
      const client = createClient();
      expect(client.http.hasDiscoveryData()).toBe(false);

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'create',
        type: 'FUGR',
        name: 'ZTEST_FG_COLD',
        package: '$TMP',
        description: 'cold discovery fg',
      });

      expect(result.isError).toBeUndefined();
      const discoveryGets = calls.filter((c) => c.method === 'GET' && /\/sap\/bc\/adt\/discovery(?:\?|$)/.test(c.url));
      expect(discoveryGets).toHaveLength(1);
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
      expect(posts[0]?.contentType).toBe(FUGR_V2);
      expect(client.http.hasDiscoveryData()).toBe(false);
      expect(getCachedDiscovery().size).toBe(0);
    });

    it('fetches discovery at most once across multiple FUGRs in batch_create when cold', async () => {
      const calls = captureFetch({ discoveryXml: DISCOVERY_V2_XML });
      const client = createClient();

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'batch_create',
        package: '$TMP',
        objects: [
          { type: 'FUGR', name: 'ZTEST_COLD_FG1', description: 'cold batch 1' },
          { type: 'FUGR', name: 'ZTEST_COLD_FG2', description: 'cold batch 2' },
        ],
      });

      expect(result.isError).toBeUndefined();
      const discoveryGets = calls.filter((c) => c.method === 'GET' && /\/sap\/bc\/adt\/discovery(?:\?|$)/.test(c.url));
      expect(discoveryGets).toHaveLength(1);
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(2);
      expect(posts.every((p) => p.contentType === FUGR_V2)).toBe(true);
      expect(client.http.hasDiscoveryData()).toBe(false);
      expect(getCachedDiscovery().size).toBe(0);
    });

    it('preserves v3+xml on batch_create FUGR when discovery lists [v1+xml, v3+xml]', async () => {
      const calls = captureFetch();
      const client = createClient();
      client.http.setDiscoveryMap(
        new Map([[FUGR_COLLECTION, ['application/vnd.sap.adt.functions.groups.v1+xml', FUGR_V3]]]),
      );

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'batch_create',
        package: '$TMP',
        objects: [
          {
            type: 'FUGR',
            name: 'ZTEST_BATCH_FG3',
            description: 'batch v3 fg',
          },
        ],
      });

      expect(result.isError).toBeUndefined();
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
      expect(posts[0]?.contentType).toBe(FUGR_V3);
    });

    it('does not blindly retry HTTP 400 ExceptionInvalidData on FUGR create', async () => {
      const errorXml =
        '<?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><namespace id="com.sap.adt"/><type id="ExceptionInvalidData"/><message lang="EN">Data is invalid and could not be converted</message></exc:exception>';
      const calls = captureFetch({ postResponse: () => mockResponse(400, errorXml) });
      const client = createClient();

      const result = await handleToolCall(client, WRITE_CONFIG, 'SAPWrite', {
        action: 'create',
        type: 'FUGR',
        name: 'ZTEST_FG_ERR',
        package: '$TMP',
        description: 'invalid data error',
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Data is invalid and could not be converted');
      const posts = calls.filter((c) => c.method === 'POST' && /\/sap\/bc\/adt\/functions\/groups(?:\?|$)/.test(c.url));
      expect(posts).toHaveLength(1);
    });
  });
});
