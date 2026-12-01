import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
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

describe('SAPRead function group structure 422', () => {
  const config = { ...DEFAULT_CONFIG, abapRelease: '758' };
  const searchPath = '/sap/bc/adt/repository/informationsystem/search';
  const readGroup = (client = createClient()) =>
    handleToolCall(client, config, 'SAPRead', { type: 'FUGR', name: 'ZGROUP' });

  it('keeps 422 when the registered group is missing its generated program', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(422, groupMissing))
      .mockResolvedValueOnce(
        mockResponse(
          200,
          '<objectReferences><objectReference type="FUGR/F" name="ZGROUP" uri="/sap/bc/adt/functions/groups/zgroup"/></objectReferences>',
        ),
      )
      .mockResolvedValueOnce(mockResponse(200, '<group:abapFunctionGroup/>'));
    const result = await readGroup();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('status 422');
    expect(result.content[0]?.text).not.toContain('was not found');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(new URL(String(mockFetch.mock.calls[1]?.[0])).pathname).toBe(searchPath);
  });

  it('keeps 422 when a search has no hits', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(422, groupMissing))
      .mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
    const result = await readGroup();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('status 422');
    expect(result.content[0]?.text).not.toContain('was not found');
  });

  it.each([403, 503])('keeps 422 when the search fails with %s', async (status) => {
    const client = createClient();
    const search = vi
      .spyOn(client, 'searchObject')
      .mockRejectedValue(new AdtApiError('Search failed', status, searchPath));
    mockFetch.mockResolvedValueOnce(mockResponse(422, groupMissing));
    const result = await readGroup(client);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('status 422');
    expect(result.content[0]?.text).not.toContain('was not found');
    expect(search).toHaveBeenCalledOnce();
  });

  it('keeps the existing wrong-type hint when the name belongs to a function module', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(422, groupMissing))
      .mockResolvedValueOnce(
        mockResponse(
          200,
          '<objectReferences><objectReference type="FUGR/FF" name="ZGROUP" uri="/sap/bc/adt/functions/groups/owner/fmodules/zgroup"/></objectReferences>',
        ),
      );
    const result = await readGroup();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('"ZGROUP" is a function module in function group OWNER');
  });
});

describe('SAPRead function module absence', () => {
  const config = (abapRelease?: string) => ({ ...DEFAULT_CONFIG, abapRelease });
  const readModule = (release: string | null = '758', layer?: CachingLayer) =>
    handleToolCall(
      createClient(),
      config(release ?? undefined),
      'SAPRead',
      { type: 'FUNC', name: '/NS/MODULE', group: '/NS/GROUP', extensions: 'none' },
      undefined,
      undefined,
      layer,
    );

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

  it('qualifies the FUNC response when startup release detection is still pending', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(500, moduleSourceFailure))
      .mockResolvedValueOnce(
        mockResponse(
          200,
          '<atom:feed><atom:entry><atom:id>SAP_BASIS</atom:id><atom:title>758;SAPK-75802INSAPBASIS;0002;SAP Basis Component</atom:title></atom:entry></atom:feed>',
        ),
      )
      .mockResolvedValueOnce(mockResponse(404, moduleMissing('/NS/MODULE')));
    const result = await readModule(null);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Object "/NS/MODULE" (type FUNC) was not found');
    expect(new URL(String(mockFetch.mock.calls[1]?.[0])).pathname).toBe('/sap/bc/adt/system/components');
    expect(mockFetch).toHaveBeenCalledTimes(3);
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
