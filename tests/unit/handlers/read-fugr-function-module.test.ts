/**
 * SAPRead FUGR handed a function module name (tracker A25): the hint must name the real group.
 * The undici mock + AdtClient + createClient live in ./setup-undici-mock.ts — keep src-module imports dynamic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { handleSAPRead } = await import('../../../src/handlers/read.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

beforeEach(() => {
  vi.restoreAllMocks();
  mockFetch.mockReset();
  resetCachedFeatures();
});

describe('FUNC read without a group', () => {
  it.each(['/', '/source/main', '?version=active', '#start=1,0'])(
    'uses the first exact function-module URI before %s',
    async (suffix) => {
      const functions = '/sap/bc/adt/functions/groups';
      const modulePath = `${functions}/%2fns%2fgroup/fmodules/%2fns%2fmodule`;
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<objectReferences>
            <objectReference type="FUGR/FF" name="/NS/MODULE" uri="${functions}/wrong/fmodules/other"/>
            <objectReference type="FUGR/I" name="/NS/MODULE" uri="${functions}/wrong/includes/%2fns%2fmodule"/>
            <objectReference type="FUGR/I" name="LZGROUPU01" uri="${modulePath}${suffix}"/>
            <objectReference type="FUGR/FF" name="/NS/MODULE" uri="${functions}/second/fmodules/%2fns%2fmodule"/>
          </objectReferences>`,
        ),
      );
      const source = 'FUNCTION /ns/module.\nENDFUNCTION.';
      mockFetch.mockResolvedValueOnce(mockResponse(200, source));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'FUNC',
        name: '/ns/module',
        version: 'active',
      });

      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toBe(source);
      expect(String(mockFetch.mock.calls[0]?.[0])).toContain('query=%2FNS%2FMODULE');
      expect(String(mockFetch.mock.calls[1]?.[0]).toLowerCase()).toContain(`${modulePath}/source/main`);
    },
  );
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

  // SAP_BASIS 750 returns folder IDs at the root. Only open the module and include folders.
  const tree = (folders: string, nodes = '') =>
    `<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><TREE_CONTENT>${nodes}</TREE_CONTENT>` +
    `<OBJECT_TYPES>${folders}</OBJECT_TYPES></DATA></asx:values></asx:abap>`;
  const folder = (type: string, id: string) =>
    `<SEU_ADT_OBJECT_TYPE_INFO><OBJECT_TYPE>${type}</OBJECT_TYPE><NODE_ID>${id}</NODE_ID></SEU_ADT_OBJECT_TYPE_INFO>`;
  const node = (type: string, name: string) =>
    `<SEU_ADT_REPOSITORY_OBJ_NODE><OBJECT_TYPE>${type}</OBJECT_TYPE><OBJECT_NAME>${name}</OBJECT_NAME>` +
    '<OBJECT_URI/></SEU_ADT_REPOSITORY_OBJ_NODE>';
  function legacyGroup() {
    mockFetch.mockResolvedValueOnce(mockResponse(404, 'No suitable resource found'));
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'test-token' }));
  }

  it('lists a 750 group without mapping local classes through generic objectstructure (#1496)', async () => {
    const requests: string[] = [];
    const bodies: string[] = [];
    mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
      const { pathname, searchParams } = new URL(url);
      requests.push(`${init.method} ${pathname}`);
      if (pathname === '/sap/bc/adt/repository/objectstructure')
        return mockResponse(500, "Access using a 'ZERO' object reference is not possible.");
      if (pathname === '/sap/bc/adt/core/discovery') return mockResponse(200, '', { 'x-csrf-token': 'token' });
      if (pathname !== '/sap/bc/adt/repository/nodestructure') return mockResponse(404, 'No suitable resource found');
      expect(searchParams.get('parent_type')).toBe('FUGR/F');
      expect(searchParams.get('parent_name')).toBe('/NS/GROUP');
      expect(searchParams.get('parent_tech_name')).toBe('/NS/GROUP');
      bodies.push(String(init.body));
      return mockResponse(
        200,
        bodies.length === 1
          ? tree(
              folder('FUGR/FF', '000002') +
                folder('FUGR/PL', '000051') +
                folder('FUGR/I', '000143') +
                folder('PROG/I', '000143'),
            )
          : tree('', node('FUGR/FF', '/NS/FM') + node('FUGR/I', '/NS/LGROUPTOP') + node('PROG/I', 'OTHER')),
      );
    });
    const result = await handleToolCall(createClient().withSafety(defaultSafetyConfig()), DEFAULT_CONFIG, 'SAPRead', {
      type: 'FUGR',
      name: '/NS/GROUP',
    });
    expect(result.content[0]?.text).not.toContain('ZERO');
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      name: '/NS/GROUP',
      functions: ['/NS/FM'],
      includes: ['/NS/LGROUPTOP'],
    });
    expect(requests.filter((r) => r.includes('structure') || r.includes('discovery'))).toEqual([
      'GET /sap/bc/adt/functions/groups/%2FNS%2FGROUP/objectstructure',
      'HEAD /sap/bc/adt/core/discovery',
      'POST /sap/bc/adt/repository/nodestructure',
      'POST /sap/bc/adt/repository/nodestructure',
    ]);
    expect(bodies[0]).toContain('<DATA><TV_NODEKEY>000000</TV_NODEKEY></DATA>');
    expect(bodies[1]).toContain('<DATA><TV_NODEKEY>000002</TV_NODEKEY><TV_NODEKEY>000143</TV_NODEKEY></DATA>');
  });

  it.each(['objectstructure', 'nodestructure'])(
    'offers source expansion instead of a retry on %s 500',
    async (endpoint) => {
      if (endpoint === 'nodestructure') legacyGroup();
      mockFetch.mockResolvedValueOnce(mockResponse(500, "Access using a 'ZERO' object reference is not possible."));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'FUGR', name: 'ZGROUP' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('500');
      expect(result.content[0]?.text).toContain('expand_includes=true');
      expect(result.content[0]?.text).not.toMatch(/retry|transient/i);
      expect(mockFetch).toHaveBeenCalledTimes(endpoint === 'nodestructure' ? 3 : 1);
    },
  );

  it('does not offer source expansion on BTP, which refuses it', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(500, 'Internal error'));
    const config = { ...DEFAULT_CONFIG, systemType: 'btp' as const };
    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'FUGR', name: 'ZGROUP' });
    expect(result.content[0]?.text).toContain('500');
    expect(result.content[0]?.text).not.toContain('expand_includes');
  });

  it('does not suggest table options when the tree of a group is too large', async () => {
    legacyGroup();
    mockFetch.mockResolvedValueOnce(mockResponse(200, 'x'.repeat(2 * 1024 * 1024 + 1)));
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'FUGR', name: 'ZGROUP' });
    expect(result.content[0]?.text).toContain('Inspect the function group in SAP ADT');
    expect(result.content[0]?.text).not.toContain('maxRows');
  });

  it('keeps the syntax-error hint for a structure 500', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(500, 'Syntax error in program SAPLZGROUP'));
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'FUGR', name: 'ZGROUP' });
    expect(result.content[0]?.text).toContain('The program "SAPLZGROUP" has syntax errors');
  });

  it('lists a group on a slow 7.50 system beyond the 10-second package limit', async () => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const slow = (body: string) => async () => {
      now += 15_000;
      return mockResponse(200, body);
    };
    legacyGroup();
    mockFetch.mockImplementationOnce(slow(tree(folder('FUGR/I', '000143'))));
    mockFetch.mockImplementationOnce(slow(tree('', node('FUGR/I', 'LZGROUPTOP'))));
    await expect(createClient().getFunctionGroup('ZGROUP')).resolves.toMatchObject({ includes: ['LZGROUPTOP'] });
  });

  it.each([
    ['no include folder', tree(folder('FUGR/FF', '000002')), undefined],
    ['failed folder', tree(folder('FUGR/I', '000143')), tree('', node('', 'Error loading node'))],
    [
      'missing modules',
      tree(folder('FUGR/FF', '000002') + folder('FUGR/I', '000143')),
      tree('', node('FUGR/I', 'LZGROUPTOP')),
    ],
  ])('does not present an invalid 750 tree as a missing or partial group: %s', async (_label, root, expansion) => {
    legacyGroup();
    mockFetch.mockResolvedValueOnce(mockResponse(200, root));
    if (expansion) mockFetch.mockResolvedValueOnce(mockResponse(200, expansion));
    await expect(createClient().getFunctionGroup('ZGROUP')).rejects.toThrow('Invalid native repository tree');
    expect(mockFetch).toHaveBeenCalledTimes(expansion ? 4 : 3);
  });

  // 750 returned an empty body. An empty, well-formed tree also has no group evidence.
  const moduleSearch =
    '<objectReferences><objectReference type="FUGR/FF" name="Z_MY_FUNC" uri="/sap/bc/adt/functions/groups/zgroup/fmodules/z_my_func"/></objectReferences>';
  const moduleHint = '"z_my_func" is a function module in function group ZGROUP';
  it.each([
    ['names the group for a lowercase function module name', '', moduleSearch, moduleHint],
    ['keeps the module hint for an empty tree', tree(''), moduleSearch, moduleHint],
    [
      'reports a missing group instead of an empty one',
      '',
      '<objectReferences/>',
      'Hint: Object "z_my_func" (type FUGR) was not found.',
    ],
  ])('7.50 plain read: %s', async (_label, root, searchXml, expected) => {
    legacyGroup();
    mockFetch.mockResolvedValueOnce(mockResponse(200, root));
    mockFetch.mockResolvedValueOnce(mockResponse(200, searchXml));
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'FUGR', name: 'z_my_func' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(expected);
    expect(result.content[0]?.text).not.toContain('SICF');
    expect(String(mockFetch.mock.calls[3]?.[0])).toContain('query=Z_MY_FUNC');
  });

  it('reads an empty 7.50 group from its generated includes', async () => {
    legacyGroup();
    mockFetch.mockResolvedValueOnce(mockResponse(200, tree(folder('FUGR/I', '000006'))));
    mockFetch.mockResolvedValueOnce(
      mockResponse(200, tree('', node('FUGR/I', 'LZGROUPTOP') + node('FUGR/I', 'LZGROUPUXX'))),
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
    vi.spyOn(client, 'getFunctionGroupSource').mockRejectedValue(error);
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
