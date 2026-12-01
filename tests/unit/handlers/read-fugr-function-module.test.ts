/**
 * SAPRead FUGR handed a function module name (tracker A25): the hint must name the real group.
 * The undici mock + AdtClient + createClient live in ./setup-undici-mock.ts — keep src-module imports dynamic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { handleSAPRead } = await import('../../../src/handlers/read.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

function sapException(type: string, message: string, id: string, number: string, value?: string): string {
  return (
    '<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">' +
    `<namespace id="com.sap.adt"/><type id="${type}"/><message lang="EN">${message}</message>` +
    `<properties><entry key="T100KEY-ID">${id}</entry><entry key="T100KEY-NO">${number}</entry>` +
    (value ? `<entry key="T100KEY-V1">${value}</entry>` : '') +
    '</properties></exc:exception>'
  );
}

const groupMissing = sapException(
  'ExceptionUnprocessableEntity',
  'Function group  not found',
  '00',
  '001',
  'Function group  not found',
);
const moduleSourceFailure = sapException('FUNCTION', 'An exception was raised', 'SY', '530');
const moduleMissing = (name: string) =>
  sapException('ExceptionResourceNotFound', 'Function module does not exist', 'FL', '110', name);

beforeEach(() => {
  vi.restoreAllMocks();
  mockFetch.mockReset();
  resetCachedFeatures();
});

describe('SAPRead Function Builder absence', () => {
  const config = (abapRelease?: string) => ({ ...DEFAULT_CONFIG, abapRelease });
  const readGroup = (release?: string) =>
    handleToolCall(createClient(), config(release), 'SAPRead', { type: 'FUGR', name: 'ZGROUP' });
  const readModule = (release = '758', layer?: CachingLayer) =>
    handleToolCall(
      createClient(),
      config(release),
      'SAPRead',
      { type: 'FUNC', name: '/NS/MODULE', group: '/NS/GROUP', extensions: 'none' },
      undefined,
      undefined,
      layer,
    );

  it.each(['758', '816'])('reports the verified FUGR structure response as not found on %s', async (release) => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(422, groupMissing))
      .mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
    const result = await readGroup(release);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Object "ZGROUP" (type FUGR) was not found');
  });

  it('qualifies the FUGR response when the startup feature probe is still pending', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(422, groupMissing))
      .mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'))
      .mockResolvedValueOnce(
        mockResponse(
          200,
          '<atom:feed><atom:entry><atom:id>SAP_BASIS</atom:id><atom:title>758;SAPK-75802INSAPBASIS;0002;SAP Basis Component</atom:title></atom:entry></atom:feed>',
        ),
      );
    const result = await readGroup();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Object "ZGROUP" (type FUGR) was not found');
    expect(new URL(String(mockFetch.mock.calls[2]?.[0])).pathname).toBe('/sap/bc/adt/system/components');
  });

  it('keeps the existing wrong-type hint when the FUGR marker belongs to a function module name', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(422, groupMissing))
      .mockResolvedValueOnce(
        mockResponse(
          200,
          '<objectReferences><objectReference type="FUGR/FF" name="ZGROUP" uri="/sap/bc/adt/functions/groups/owner/fmodules/zgroup"/></objectReferences>',
        ),
      );
    const result = await readGroup('758');
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('"ZGROUP" is a function module in function group OWNER');
  });

  it.each([
    [
      '758',
      sapException(
        'ExceptionUnprocessableEntity',
        'Function group type I not supported',
        '00',
        '001',
        'Function group type I not supported',
      ),
    ],
    ['750', groupMissing],
  ])('keeps an unqualified FUGR 422 on %s', async (release, body) => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(422, body))
      .mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
    const result = await readGroup(release);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('status 422');
    expect(result.content[0]?.text).not.toContain('was not found');
  });

  it.each(['758', '816'])('uses exact FUNC metadata absence after the source failure on %s', async (release) => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(500, moduleSourceFailure))
      .mockResolvedValueOnce(mockResponse(404, moduleMissing('/NS/MODULE')));
    const result = await readModule(release);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Object "/NS/MODULE" (type FUNC) was not found');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[0]?.[0])).toContain(
      '/groups/%2FNS%2FGROUP/fmodules/%2FNS%2FMODULE/source/main?version=active',
    );
    expect(new URL(String(mockFetch.mock.calls[1]?.[0])).pathname).toBe(
      '/sap/bc/adt/functions/groups/%2Fns%2Fgroup/fmodules/%2Fns%2Fmodule',
    );
  });

  it.each([
    [200, '<fmodule:abapFunctionModule/>'],
    [403, 'Forbidden'],
    [404, 'No suitable resource found'],
    [404, moduleMissing('/NS/OTHER')],
    [500, 'Internal server error'],
  ])('keeps the FUNC source error if metadata HTTP %s does not prove absence', async (status, body) => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(500, moduleSourceFailure))
      .mockResolvedValueOnce(mockResponse(status, body));
    const result = await readModule();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('status 500');
    expect(result.content[0]?.text).not.toContain('was not found');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['758', 403, 'Forbidden'],
    ['758', 500, 'Internal server error'],
    ['750', 500, moduleSourceFailure],
  ])(
    'makes no FUNC metadata request after an unqualified source error on %s (HTTP %s)',
    async (release, status, body) => {
      mockFetch.mockResolvedValueOnce(mockResponse(status, body));
      const result = await readModule(release);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(`status ${status}`);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    },
  );

  it('evicts cached FUNC source only when the metadata confirms the object is absent', async () => {
    const cache = new MemoryCache();
    cache.putSource('FUNC', '/NS/MODULE', 'FUNCTION /ns/module.\nENDFUNCTION.', { version: 'active', etag: '"e1"' });
    mockFetch
      .mockResolvedValueOnce(mockResponse(200, '<inactiveObjects/>'))
      .mockResolvedValueOnce(mockResponse(500, moduleSourceFailure))
      .mockResolvedValueOnce(mockResponse(404, 'No suitable resource found'))
      .mockResolvedValueOnce(mockResponse(500, moduleSourceFailure))
      .mockResolvedValueOnce(mockResponse(404, moduleMissing('/NS/MODULE')));
    const layer = new CachingLayer(cache);
    expect((await readModule('758', layer)).content[0]?.text).toContain('status 500');
    expect(cache.getSource('FUNC', '/NS/MODULE')).not.toBeNull();
    expect((await readModule('758', layer)).content[0]?.text).toContain('was not found');
    expect(cache.getSource('FUNC', '/NS/MODULE')).toBeNull();
  });
});

describe('FUGR read given a function module name (A25)', () => {
  const notFound = (status: number, path: string) => new AdtApiError('not found', status, path);

  it.each([
    ['plain read (422 from objectstructure)', {}, 422, '/sap/bc/adt/functions/groups/Z_MY_FUNC/objectstructure'],
    [
      'expand_includes (404 from source/main)',
      { expand_includes: true },
      404,
      '/sap/bc/adt/functions/groups/Z_MY_FUNC/source/main',
    ],
    ['grep (404 from source/main)', { grep: 'FUNCTION' }, 404, '/sap/bc/adt/functions/groups/Z_MY_FUNC/source/main'],
  ])('names the real group when the name is a function module: %s', async (_label, extra, status, path) => {
    mockFetch.mockReset();
    mockFetch.mockRejectedValueOnce(notFound(status, path));
    mockFetch.mockResolvedValueOnce(
      mockResponse(
        200,
        '<objectReferences><objectReference type="FUGR/FF" name="Z_MY_FUNC" uri="/sap/bc/adt/functions/groups/zgroup/fmodules/z_my_func" packageName="ZTEST" description="x"/></objectReferences>',
      ),
    );
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
      type: 'FUGR',
      name: 'Z_MY_FUNC',
      ...extra,
    });
    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('"Z_MY_FUNC" is a function module in function group ZGROUP');
    expect(text).toContain('SAPRead(type="FUNC", group="ZGROUP", name="Z_MY_FUNC")');
  });

  // NW 7.50: no per-group objectstructure (404), the generic fallback answers 200 with an empty
  // tree for a name that is no group, and quick search is case-sensitive. Live-verified on npl.
  const EMPTY_TREE =
    '<projectexplorer:objectstructure xmlns:projectexplorer="http://www.sap.com/adt/projectexplorer"/>';

  it.each([
    [
      'names the group for a lowercase function module name',
      '<objectReferences><objectReference type="FUGR/FF" name="Z_MY_FUNC" uri="/sap/bc/adt/functions/groups/zgroup/fmodules/z_my_func"/></objectReferences>',
      '"z_my_func" is a function module in function group ZGROUP',
    ],
    [
      'reports a missing group instead of an empty one',
      '<objectReferences/>',
      'Hint: Object "z_my_func" (type FUGR) was not found.',
    ],
  ])('7.50 plain read: %s', async (_label, searchXml, expected) => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValueOnce(mockResponse(404, 'No suitable resource found'));
    mockFetch.mockResolvedValueOnce(mockResponse(200, EMPTY_TREE));
    mockFetch.mockResolvedValueOnce(mockResponse(200, searchXml));
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'FUGR', name: 'z_my_func' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(expected);
    expect(result.content[0]?.text).not.toContain('SICF');
    expect(String(mockFetch.mock.calls[2]?.[0])).toContain('query=Z_MY_FUNC');
  });

  it('reads an empty 7.50 group from its generated includes', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(404, 'No suitable resource found'));
    mockFetch.mockResolvedValueOnce(
      mockResponse(
        200,
        '<projectexplorer:objectstructure xmlns:projectexplorer="http://www.sap.com/adt/projectexplorer">' +
          '<projectexplorer:node isfolder="false" objecttype="FUGR/I" objectname="LZGROUPTOP"/>' +
          '<projectexplorer:node isfolder="false" objecttype="FUGR/I" objectname="LZGROUPUXX"/>' +
          '</projectexplorer:objectstructure>',
      ),
    );
    expect(await createClient().getFunctionGroup('ZGROUP')).toEqual({
      name: 'ZGROUP',
      functions: [],
      includes: ['LZGROUPTOP', 'LZGROUPUXX'],
    });
  });

  const read = (client: ReturnType<typeof createClient>, extra = {}) =>
    handleSAPRead(client, { type: 'FUGR', name: 'Z_MY_FUNC', ...extra }, undefined, { isPerUserClient: false }, false);

  it.each([403, 500])('does not resolve a module after HTTP %i', async (status) => {
    const client = createClient();
    const error = new AdtApiError(
      'Original group error',
      status,
      '/sap/bc/adt/functions/groups/Z_MY_FUNC/objectstructure',
    );
    vi.spyOn(client, 'getFunctionGroup').mockRejectedValue(error);
    const lookup = vi.spyOn(client, 'resolveFunctionGroup');

    await expect(read(client)).rejects.toBe(error);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('does not resolve a module after a non-API error', async () => {
    const client = createClient();
    const error = new Error('Connection unavailable');
    vi.spyOn(client, 'getFunctionGroupExpanded').mockRejectedValue(error);
    const lookup = vi.spyOn(client, 'resolveFunctionGroup');

    await expect(read(client, { expand_includes: true })).rejects.toBe(error);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each(['missing', 'same name', 'lookup failed'])(
    'preserves the original error when resolution is %s',
    async (outcome) => {
      const client = createClient();
      const error = notFound(422, '/sap/bc/adt/functions/groups/Z_MY_FUNC/objectstructure');
      vi.spyOn(client, 'getFunctionGroup').mockRejectedValue(error);
      const lookup = vi.spyOn(client, 'resolveFunctionGroup');
      if (outcome === 'lookup failed') lookup.mockRejectedValue(new Error('Search unavailable'));
      else lookup.mockResolvedValue(outcome === 'same name' ? 'z_my_func' : null);

      await expect(read(client)).rejects.toBe(error);
      expect(lookup).toHaveBeenCalledExactlyOnceWith('Z_MY_FUNC');
    },
  );
});
