import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdtSafetyError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { featuresOff } from './handler-test-config.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { resetCachedFeatures, setCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const crud = await import('../../../src/adt/crud.js');
const catalog = await import('../../../src/adt/api-packages.js');
const git = await import('../../../src/adt/abapgit.js');
const sdo = await import('../../../src/adt/server-driven.js');
const { changePackage } = await import('../../../src/adt/refactoring.js');
const { updateTableSettings } = await import('../../../src/adt/table-settings.js');
const { writeTextElementPart } = await import('../../../src/adt/text-elements.js');
const { runGenerator } = await import('../../../src/adt/service-generator.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const safety = { ...unrestrictedSafetyConfig(), allowedTransports: ['DEVK9*'], allowTransportWrites: false };
const config = { ...DEFAULT_CONFIG, ...safety, lintBeforeWrite: false };
const transport = 'QASK900001';
const allowed = 'DEVK900001';
const uri = '/sap/bc/adt/oo/classes/%2fns%2fzcl_test';
const move = {
  objectUri: uri,
  objectType: 'CLAS/OC',
  objectName: '/NS/ZCL_TEST',
  oldPackage: 'ZOLD',
  newPackage: 'ZNEW',
};
const repo = { package: 'ZNEW', url: 'https://example.org/repo.git', transportRequest: transport };
const endpoint = { path: '/sap/bc/adt/rap/generators/ui/test', mediaType: 'application/json' };
const generator = {
  id: 'test',
  endpoints: { generator: endpoint, content: endpoint, validation: endpoint, preview: endpoint },
};
// A per-user safety clone shares the original client's HTTP session. Only the clone restricts CTS.
const client = () => createClient().withSafety(safety);
const paths = () =>
  mockFetch.mock.calls
    .filter(([, init]) => ['POST', 'PUT', 'DELETE'].includes(init?.method))
    .map(([url]) => new URL(url));

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockImplementation(async () => mockResponse(200, '', { 'x-csrf-token': 'token' }));
});

describe('single-target object transport ceiling', () => {
  afterEach(resetCachedFeatures);
  const { http } = client();
  it.each([
    ['create', () => crud.createObject(http, safety, uri, 'xml', 'application/xml', transport)],
    ['source', () => crud.updateSource(http, safety, uri, 'src', 'L', transport)],
    ['metadata', () => crud.updateObject(http, safety, uri, 'xml', 'L', 'application/xml', transport)],
    ['delete', () => crud.deleteObject(http, safety, uri, 'L', transport)],
    ['class include', () => crud.initClassInclude(http, safety, uri, 'L', transport)],
    ['locked source', () => crud.safeUpdateSource(http, safety, uri, uri, 'src', transport)],
    ['locked metadata', () => crud.safeUpdateObject(http, safety, uri, 'xml', 'application/xml', transport)],
    ['locked include', () => crud.safeUpdateClassInclude(http, safety, uri, uri, 'src', transport)],
    ['text pool', () => writeTextElementPart(http, safety, 'CLAS', 'ZC', 'symbols', '', transport)],
    ['technical settings', () => updateTableSettings(http, safety, 'ZT', { loggingEnabled: true }, transport)],
    ['service generator', () => runGenerator(http, safety, generator, 'ZT', {}, transport)],
    [
      'SDO create',
      () =>
        sdo.createServerDrivenObject(http, safety, 'EVTB', 'ZE', { package: 'ZNEW', description: 'test', transport }),
    ],
    ['SDO save', () => sdo.updateServerDrivenObjectSource(http, safety, 'EVTB', 'ZE', '{}', { transport })],
    ['SDO delete', () => sdo.deleteServerDrivenObject(http, safety, 'EVTB', 'ZE', { transport })],
    ['API release', () => client().setApiReleaseState(uri, { transport })],
    ['change package', () => changePackage(http, safety, { ...move, transport })],
    ['abapGit clone', () => git.createRepo(http, safety, repo)],
    ['abapGit pull', () => git.pullRepo(http, safety, 'id', repo)],
  ] as const)('rejects an explicit request before %s', async (_, write) => {
    await expect(write()).rejects.toThrow(AdtSafetyError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(['SOD1', 'SOD2'] as const)('guards all %s writes and the deletion check result', async (type) => {
    const name = 'ZAPI';
    await expect(
      catalog.createApiCatalogObject(http, safety, type, name, {
        package: 'ZNEW',
        description: 'test',
        definition: {},
        transport,
      }),
    ).rejects.toThrow(AdtSafetyError);
    await expect(catalog.updateApiCatalogObject(http, safety, type, name, {}, transport, false)).rejects.toThrow(
      AdtSafetyError,
    );
    await expect(catalog.deleteApiCatalogObject(http, safety, type, name, transport)).rejects.toThrow(AdtSafetyError);
    expect(mockFetch).not.toHaveBeenCalled();
    const url = catalog.apiCatalogObjectUrl(type, name);
    mockFetch.mockImplementation(async () =>
      mockResponse(
        200,
        `<checkResponse><object uri="${url}" isDeletable="true"><lockingTransport><lockingTransport><trkorr>${transport}</trkorr></lockingTransport></lockingTransport></object></checkResponse>`,
        { 'x-csrf-token': 'T' },
      ),
    );
    await expect(catalog.deleteApiCatalogObject(http, safety, type, name)).rejects.toThrow(AdtSafetyError);
    await expect(catalog.deleteApiCatalogObject(http, safety, type, name, allowed)).rejects.toThrow(AdtSafetyError);
    expect(paths().map((p) => p.pathname)).toEqual(['/sap/bc/adt/deletion/check', '/sap/bc/adt/deletion/check']);
  });

  it.each([undefined, allowed])(
    'unlocks without saving when the lock is off-list, explicit request %s',
    async (explicit) => {
      mockFetch.mockImplementation(async () =>
        mockResponse(200, `<DATA><LOCK_HANDLE>LH</LOCK_HANDLE><CORRNR>${transport}</CORRNR></DATA>`, {
          'x-csrf-token': 'T',
        }),
      );
      await expect(
        crud.safeUpdateSource(client().http, safety, uri, `${uri}/source/main`, 'src', explicit),
      ).rejects.toThrow(AdtSafetyError);
      expect(paths().map((p) => p.searchParams.get('_action'))).toEqual(['LOCK', 'UNLOCK']);
    },
  );

  it.each([undefined, allowed])(
    'refuses an off-list package move preview with explicit request %s',
    async (explicit) => {
      mockFetch.mockImplementation(async () =>
        mockResponse(200, `<transport>${transport}</transport>`, { 'x-csrf-token': 'T' }),
      );
      await expect(changePackage(client().http, safety, { ...move, transport: explicit })).rejects.toThrow(
        AdtSafetyError,
      );
      expect(paths()).toHaveLength(1);
      expect(paths()[0].searchParams.get('step')).toBe('preview');
    },
  );

  it.each(['devk900001', 'DEVK9*', '*', undefined])(
    'allows a matching request with transport management off (%j)',
    async (rule) => {
      const allowedTransports = rule ? [rule] : [];
      await crud.updateSource(client().http, { ...safety, allowedTransports }, uri, 'src', 'L', allowed);
      expect(paths().map((p) => p.searchParams.get('corrNr'))).toEqual([allowed]);
    },
  );

  it('does not interpret a supplied star as an unrestricted configuration', async () => {
    await expect(crud.deleteObject(http, safety, uri, 'L', '*')).rejects.toThrow(AdtSafetyError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    { action: 'create_package', name: 'ZNEW', description: 'new', superPackage: 'ZOLD' },
    { action: 'delete_package', name: 'ZOLD' },
    { action: 'change_package', objectType: 'CLAS', objectName: 'ZCL_TEST', oldPackage: 'ZOLD', newPackage: 'ZNEW' },
    { action: 'set_api_state', objectUri: uri },
  ])('refuses SAPManage $action before mutation', async (args) => {
    const result = await handleToolCall(client(), config, 'SAPManage', { ...args, transport });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/transport.*(allowed|blocked)/i);
    expect(paths()).toHaveLength(0);
  });

  const program = (name: string) => ({ type: 'PROG', name, source: `REPORT ${name.toLowerCase()}.` });
  it.each([
    ['SAPWrite', { action: 'create', ...program('ZNEW'), package: 'ZDEV' }],
    ['SAPWrite', { action: 'update', ...program('ZOLD') }],
    ['SAPWrite', { action: 'delete', type: 'SOD1', name: 'ZAPI' }],
    ['SAPGit', { action: 'clone', url: repo.url, package: 'ZNEW' }],
    ['SAPGit', { action: 'pull', repoId: '000000000001' }],
  ])('refuses %s %j before any SAP call', async (tool, args) => {
    const result = await handleToolCall(client(), config, tool, { ...args, transport });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('SAP_ALLOWED_TRANSPORTS');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('keeps read-only Git actions independent of incidental transport arguments', async () => {
    setCachedFeatures(featuresOff({ abapGit: true }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, '<repositories/>'));
    const result = await handleToolCall(client(), config, 'SAPGit', { action: 'list_repos', transport });
    expect(result.isError, result.content[0].text).toBeUndefined();
    expect(paths()).toHaveLength(0);
  });

  it('uses the effective user policy for the request returned by package preflight', async () => {
    mockFetch.mockImplementation(async () =>
      mockResponse(200, `<DATA><LOCKS><HEADER><TRKORR>${transport}</TRKORR></HEADER></LOCKS></DATA>`, {
        'x-csrf-token': 'T',
      }),
    );
    const result = await handleToolCall(client(), config, 'SAPManage', {
      action: 'create_package',
      name: 'ZNEW',
      description: 'new',
      superPackage: 'ZOLD',
      responsible: 'TEST',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('SAP_ALLOWED_TRANSPORTS');
    expect(paths().map((url) => url.pathname)).toEqual(['/sap/bc/adt/cts/transportchecks']);
  });

  it('uses the request from an allowed lock when saving source', async () => {
    mockFetch.mockImplementation(async () =>
      mockResponse(200, `<DATA><LOCK_HANDLE>LH</LOCK_HANDLE><CORRNR>${allowed}</CORRNR></DATA>`, {
        'x-csrf-token': 'T',
      }),
    );
    await crud.safeUpdateSource(client().http, safety, uri, `${uri}/source/main`, 'src');
    expect(paths().map((p) => p.searchParams.get('corrNr') ?? p.searchParams.get('_action'))).toEqual([
      'LOCK',
      allowed,
      'UNLOCK',
    ]);
  });

  it.each(['explicit', 'preflight'])('refuses the whole batch for a later %s transport', async (kind) => {
    mockFetch.mockImplementation(async () =>
      mockResponse(200, `<DATA><LOCKS><HEADER><TRKORR>${transport}</TRKORR></HEADER></LOCKS></DATA>`, {
        'x-csrf-token': 'T',
      }),
    );
    const result = await handleToolCall(client(), config, 'SAPWrite', {
      action: 'batch_create',
      package: 'ZTEAM',
      objects: [
        { ...program('ZFIRST'), transport: allowed },
        { ...program('ZNEXT'), transport: kind === 'explicit' ? transport : undefined },
      ],
    });
    expect(JSON.parse(result.content[1].text).batch).toMatchObject({
      phase: 'preflight',
      failed: 1,
      skipped: 1,
      created: 0,
    });
    expect(paths().filter((p) => !p.pathname.endsWith('/transportchecks'))).toHaveLength(0);
  });
});
