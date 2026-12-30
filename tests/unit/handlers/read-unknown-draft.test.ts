/** SAPRead version="inactive"/"auto" when the list of inactive objects cannot be read. */
import { describe, expect, it } from 'vitest';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const SOURCE = 'FUNCTION z_demo.\nENDFUNCTION.';

async function read(args: Record<string, unknown>): Promise<string> {
  const layer = new CachingLayer(new MemoryCache());
  const target = { type: 'FUNC', name: 'Z_DEMO', group: 'ZDEMO', ...args };
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', target, undefined, undefined, layer);
  return result.content[0]?.text ?? '';
}

describe('SAPRead when the list of inactive objects cannot be read', () => {
  it.each([
    ['no authorization', () => Promise.resolve(mockResponse(403, 'Forbidden'))],
    ['no such service', () => Promise.resolve(mockResponse(404, 'Not Found'))],
    ['network error', () => Promise.reject(new TypeError('fetch failed'))],
    ['broken XML', () => Promise.resolve(mockResponse(200, '<ioc:inactiveObjects><ioc:entry'))],
  ])('keeps auto on active and honors explicit inactive requests: %s', async (_reason, list) => {
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: string | URL) =>
      String(url).includes('/activation/inactiveobjects') ? list() : Promise.resolve(mockResponse(200, SOURCE)),
    );

    for (const version of ['inactive', 'auto']) {
      const [note, source] = (await read({ version })).split('\n\n');
      expect(note).toContain(
        version === 'auto' ? 'selected the active version' : 'either the active version or an inactive draft',
      );
      expect(source).toBe(SOURCE);
      expect(JSON.parse(await read({ version, includeSignature: true }))).toMatchObject({ warning: note, source });
    }
    expect(await read({ version: 'active' })).toBe(SOURCE);

    const sourceReads = mockFetch.mock.calls
      .map(([url]) => new URL(String(url)))
      .filter((url) => url.pathname.endsWith('/source/main'));
    expect(sourceReads.map((url) => url.searchParams.get('version'))).toEqual([
      'inactive',
      'inactive',
      'active',
      'active',
      'active',
    ]);
  });

  it.each([{ grep: 'draft_only' }, { method: '*' }])(
    'flags filtered active results and recovers when the list is available again: %j',
    async (filter) => {
      mockFetch.mockReset();
      const layer = new CachingLayer(new MemoryCache());
      let available = false;
      mockFetch.mockImplementation(async (input: string | URL) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/inactiveobjects')) {
          return available
            ? mockResponse(
                200,
                '<inactiveObjects><entry><object><ref type="CLAS/OC" name="ZCL_DEMO"/></object></entry></inactiveObjects>',
              )
            : mockResponse(403, 'Forbidden');
        }
        const method = url.searchParams.get('version') === 'inactive' ? 'draft_only' : 'active_only';
        return mockResponse(
          200,
          `CLASS zcl_demo DEFINITION PUBLIC.\n PUBLIC SECTION.\n METHODS ${method}.\nENDCLASS.\nCLASS zcl_demo IMPLEMENTATION.\n METHOD ${method}.\n ENDMETHOD.\nENDCLASS.`,
        );
      });
      const readFiltered = async () => {
        const result = await handleToolCall(
          createClient(),
          DEFAULT_CONFIG,
          'SAPRead',
          { type: 'CLAS', name: 'ZCL_DEMO', version: 'auto', ...filter },
          { token: 'test', clientId: 'test', scopes: ['read'], extra: { sub: 'reader' } },
          undefined,
          layer,
          true,
        );
        expect(result.isError).toBeUndefined();
        return result.content[0]!.text;
      };
      const first = await readFiltered();
      expect(first).toContain('selected the active version');
      expect(first).toMatch('grep' in filter ? /No matches found/ : /active_only/i);
      available = true;
      const second = await readFiltered();
      expect(second).toMatch(/draft_only/i);
      expect(second).not.toMatch(/No matches found|selected the active version/);
      expect(layer.inactiveLists.getCached('test:sub:reader')).toHaveLength(1);
    },
  );

  it('keeps the freshly activated source when auto cannot read the list', async () => {
    mockFetch.mockReset();
    mockFetch.mockImplementation(() => Promise.resolve(mockResponse(403, 'Forbidden')));
    const layer = new CachingLayer(new MemoryCache());
    layer.markActivated('CLAS', 'ZCL_DEMO', 'promoted source');
    const result = await handleToolCall(
      createClient(),
      DEFAULT_CONFIG,
      'SAPRead',
      { type: 'CLAS', name: 'ZCL_DEMO', version: 'auto', extensions: 'none' },
      undefined,
      undefined,
      layer,
    );
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('promoted source');
    expect(result.content[0]?.text).toContain('selected the active version');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
