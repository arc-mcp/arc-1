import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError, AdtNetworkError, AdtSafetyError } from '../../../src/adt/errors.js';
import type { AdtRequestOptions } from '../../../src/adt/http-deadline.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { mockResponse } from '../../helpers/mock-fetch.js';

const mockFetch = vi.fn();
vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: mockFetch,
}));

const { AdtClient } = await import('../../../src/adt/client.js');
const createClient = () => new AdtClient({ baseUrl: 'http://sap:8000', safety: unrestrictedSafetyConfig() });

type SearchEntry = { type: string; name: string; uri: string };

const xmlRefs = (entries: SearchEntry[]) =>
  `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">${entries
    .map((e) => `<adtcore:objectReference adtcore:type="${e.type}" adtcore:name="${e.name}" adtcore:uri="${e.uri}"/>`)
    .join('')}</adtcore:objectReferences>`;

const mixedTypeCollisions = (name: string): SearchEntry[] => {
  const slug = name.toLowerCase();
  return [
    { type: 'PROG/P', name, uri: `/sap/bc/adt/programs/programs/${slug}` },
    { type: 'TRAN/T', name, uri: `/sap/bc/adt/vit/wb/object_type/trant/object_name/${name}` },
    { type: 'IWPR', name, uri: `/sap/bc/adt/vit/wb/object_type/iwpr/object_name/${name}` },
    { type: 'XSLT/VT', name, uri: `/sap/bc/adt/xslt/transformations/${slug}` },
    { type: 'SFPI/5I', name, uri: `/sap/bc/adt/vit/wb/object_type/sfpi5i/object_name/${name}` },
    { type: 'DEVC/K', name, uri: `/sap/bc/adt/packages/${slug}` },
    { type: 'DDLS/DF', name, uri: `/sap/bc/adt/ddic/ddl/sources/${slug}` },
    { type: 'WDYN/YC', name, uri: `/sap/bc/adt/wdy/componentcontrollers/${slug}` },
    { type: 'WDYA/YY', name, uri: `/sap/bc/adt/wdy/applications/${slug}` },
    { type: 'DOMA/DD', name, uri: `/sap/bc/adt/ddic/domains/${slug}` },
    { type: 'DTEL/DE', name, uri: `/sap/bc/adt/ddic/dataelements/${slug}` },
    { type: 'TABL/DT', name, uri: `/sap/bc/adt/ddic/tables/${slug}` },
  ];
};

const mockTruncatingSearch = (entries: SearchEntry[]) => {
  mockFetch.mockImplementation(async (url) => {
    const parsed = new URL(String(url));
    const limit = Number(parsed.searchParams.get('maxResults'));
    return mockResponse(200, xmlRefs(entries.slice(0, limit)));
  });
};

describe('AdtClient.resolveFunctionGroup', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it.each(['', '   ', '\t\n'])('returns null without SAP I/O for blank name %j', async (blank) => {
    expect(await createClient().resolveFunctionGroup(blank)).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('resolves a function module ranked past the old 10-result cutoff', async () => {
    const entries: SearchEntry[] = [
      ...mixedTypeCollisions('Z_SAMPLE_FM'),
      {
        type: 'FUGR/FF',
        name: 'Z_SAMPLE_FM',
        uri: '/sap/bc/adt/functions/groups/z_sample_fg/fmodules/z_sample_fm',
      },
    ];
    mockTruncatingSearch(entries);

    const group = await createClient().resolveFunctionGroup('Z_SAMPLE_FM');

    expect(group).toBe('Z_SAMPLE_FG');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const url = new URL(String(mockFetch.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/sap/bc/adt/repository/informationsystem/search');
    expect(url.searchParams.get('operation')).toBe('quickSearch');
    expect(url.searchParams.get('query')).toBe('Z_SAMPLE_FM');
    expect(url.searchParams.get('maxResults')).toBe('100');
    expect(url.searchParams.get('objectType')).toBeNull();
  });

  it('trims surrounding whitespace and uppercases the query for case-sensitive search backends', async () => {
    mockFetch.mockResolvedValueOnce(
      mockResponse(
        200,
        xmlRefs([
          {
            type: 'FUGR/FF',
            name: 'Z_SAMPLE_FM',
            uri: '/sap/bc/adt/functions/groups/z_sample_fg/fmodules/z_sample_fm',
          },
        ]),
      ),
    );

    const group = await createClient().resolveFunctionGroup('  z_sample_fm  ');

    expect(group).toBe('Z_SAMPLE_FG');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const url = new URL(String(mockFetch.mock.calls[0]?.[0]));
    expect(url.searchParams.get('query')).toBe('Z_SAMPLE_FM');
  });

  it('resolves namespaced function modules and decorated 7.50 labels by URI', async () => {
    mockFetch.mockResolvedValueOnce(
      mockResponse(
        200,
        xmlRefs([
          {
            type: 'FUGR/F',
            name: '/NS/SAMPLE_FM',
            uri: '/sap/bc/adt/functions/groups/%2fns%2fsample_fm',
          },
          {
            type: 'FUGR/I',
            name: '/NS/SAMPLE_FM',
            uri: '/sap/bc/adt/functions/groups/wrong/includes/%2fns%2fsample_fm',
          },
          {
            type: 'FUGR/FF',
            name: '/NS/SAMPLE_FM_OTHER',
            uri: '/sap/bc/adt/functions/groups/other_fg/fmodules/%2fns%2fsample_fm_other',
          },
          {
            type: 'FUGR/FF',
            name: '/NS/SAMPLE_FM (Function Module)',
            uri: '/sap/bc/adt/functions/groups/%2fns%2fsample_fg/fmodules/%2fns%2fsample_fm',
          },
        ]),
      ),
    );

    const group = await createClient().resolveFunctionGroup('/ns/sample_fm');

    expect(group).toBe('/NS/SAMPLE_FG');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('resolves a function module at the 100th result boundary and stays bounded past 100', async () => {
    const filler = Array.from({ length: 99 }, (_, i) => ({
      type: 'PROG/P',
      name: `Z_OTHER_${i}`,
      uri: `/sap/bc/adt/programs/programs/z_other_${i}`,
    }));
    const target: SearchEntry = {
      type: 'FUGR/FF',
      name: 'Z_BOUNDARY_FM',
      uri: '/sap/bc/adt/functions/groups/z_boundary_fg/fmodules/z_boundary_fm',
    };

    mockTruncatingSearch([...filler, target]);
    expect(await createClient().resolveFunctionGroup('Z_BOUNDARY_FM')).toBe('Z_BOUNDARY_FG');
    expect(mockFetch).toHaveBeenCalledTimes(1);

    mockFetch.mockReset();
    mockTruncatingSearch([
      ...filler,
      { type: 'PROG/P', name: 'Z_OTHER_99', uri: '/sap/bc/adt/programs/programs/z_other_99' },
      target,
    ]);
    expect(await createClient().resolveFunctionGroup('Z_BOUNDARY_FM')).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['HTTP 400', new AdtApiError('bad request', 400, '/search')],
    ['HTTP 401', new AdtApiError('unauthorized', 401, '/search')],
    ['HTTP 403', new AdtApiError('forbidden', 403, '/search')],
    ['HTTP 406', new AdtApiError('not acceptable', 406, '/search')],
    ['HTTP 500', new AdtApiError('server error', 500, '/search')],
    ['safety error', new AdtSafetyError('blocked')],
    ['network error', new AdtNetworkError('unreachable')],
  ])('propagates %s from quickSearch without retrying', async (_label, error) => {
    const client = createClient();
    const searchSpy = vi.spyOn(client, 'searchObject').mockRejectedValueOnce(error);

    await expect(client.resolveFunctionGroup('Z_SAMPLE_FM')).rejects.toBe(error);
    expect(searchSpy).toHaveBeenCalledTimes(1);
  });

  it('forwards AdtRequestOptions to searchObject', async () => {
    const client = createClient();
    const request: AdtRequestOptions = { deadline: Date.now() + 5000 };
    const searchSpy = vi.spyOn(client, 'searchObject').mockResolvedValueOnce([]);

    expect(await client.resolveFunctionGroup('Z_MISSING', request)).toBeNull();
    expect(searchSpy).toHaveBeenCalledExactlyOnceWith('Z_MISSING', 100, undefined, request);
  });
});
