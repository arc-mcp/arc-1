import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures, setCachedDiscovery } = await import('../../../src/handlers/feature-cache.js');

describe('TABL source routing with discovery', () => {
  const tables = '/sap/bc/adt/ddic/tables';
  const structures = '/sap/bc/adt/ddic/structures';
  const legacyStructureMime = 'application/vnd.sap.adt.blues.v1+xml';
  const args = { type: 'TABL', name: '/NS/LEGACY', extensions: 'none', version: 'active' };
  const structureSource = 'define type /ns/legacy { field : abap.int4; }';

  beforeEach(() => {
    mockFetch.mockReset();
    resetCachedFeatures();
  });

  afterEach(() => resetCachedFeatures());

  it('reads the legacy structure source directly and preserves conditional reads', async () => {
    setCachedDiscovery(new Map([[structures, [legacyStructureMime]]]));
    mockFetch
      .mockResolvedValueOnce(mockResponse(200, '<inactiveObjects/>'))
      .mockResolvedValueOnce(mockResponse(200, structureSource, { etag: '"legacy-etag"' }))
      .mockResolvedValueOnce(mockResponse(304, ''));
    const client = createClient();
    const cache = new CachingLayer(new MemoryCache());
    for (let read = 0; read < 2; read++) {
      const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', args, undefined, undefined, cache);
      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toContain(structureSource);
    }
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/sap/bc/adt/activation/inactiveobjects',
      `${structures}/%2FNS%2FLEGACY/source/main`,
      `${structures}/%2FNS%2FLEGACY/source/main`,
    ]);
    expect(new URL(String(mockFetch.mock.calls[2]?.[0])).searchParams.get('version')).toBe('active');
    expect(mockFetch.mock.calls[2]?.[1]?.headers['If-None-Match']).toBe('"legacy-etag"');
  });

  it.each([
    [
      'a table collection without MIME data',
      [
        [tables, []],
        [structures, [legacyStructureMime]],
      ],
      false,
    ],
    ['a modern structure collection alone', [[structures, ['application/vnd.sap.adt.structures.v2+xml']]], false],
    ['an unprobed cache', [], false],
    ['a PP deployment with target-level discovery', [[structures, [legacyStructureMime]]], true],
  ] satisfies [string, [string, string[]][], boolean][])(
    'keeps table-first routing for %s',
    async (_label, entries, ppEnabled) => {
      setCachedDiscovery(new Map(entries));
      mockFetch.mockResolvedValueOnce(mockResponse(200, 'define table /ns/legacy {}'));
      const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, ppEnabled }, 'SAPRead', args);
      expect(result.isError).toBeUndefined();
      expect(mockFetch.mock.calls).toHaveLength(1);
      expect(new URL(String(mockFetch.mock.calls[0]?.[0])).pathname).toBe(`${tables}/%2FNS%2FLEGACY/source/main`);
    },
  );

  it.each([404, 403])('handles HTTP %s from the legacy structure route', async (status) => {
    setCachedDiscovery(new Map([[structures, [legacyStructureMime]]]));
    mockFetch
      .mockResolvedValueOnce(mockResponse(status, 'SAP error'))
      .mockResolvedValueOnce(mockResponse(200, 'define table /ns/legacy {}'));
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', args);
    expect(result.isError).toBe(status === 403 ? true : undefined);
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      `${structures}/%2FNS%2FLEGACY/source/main`,
      ...(status === 404 ? [`${tables}/%2FNS%2FLEGACY/source/main`] : []),
    ]);
  });

  it('preserves the structure diagnostic when both legacy source routes return 404', async () => {
    setCachedDiscovery(new Map([[structures, [legacyStructureMime]]]));
    mockFetch
      .mockResolvedValueOnce(mockResponse(404, 'The fixture structure is missing'))
      .mockResolvedValueOnce(mockResponse(404, 'The fixture table service is missing'));
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', args);

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('The fixture structure is missing');
    expect(result.content[0]?.text).not.toContain('The fixture table service is missing');
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      `${structures}/%2FNS%2FLEGACY/source/main`,
      `${tables}/%2FNS%2FLEGACY/source/main`,
    ]);
  });

  it('ignores a shared discovery cache for a request with an explicit target ID', async () => {
    const targetId = 'SYS:001';
    setCachedDiscovery(new Map([[structures, [legacyStructureMime]]]), targetId);
    mockFetch.mockResolvedValueOnce(mockResponse(200, 'define table /ns/legacy {}'));
    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, targetId }, 'SAPRead', args);
    expect(result.isError).toBeUndefined();
    expect(mockFetch.mock.calls).toHaveLength(1);
    expect(new URL(String(mockFetch.mock.calls[0]?.[0])).pathname).toBe(`${tables}/%2FNS%2FLEGACY/source/main`);
  });
});
