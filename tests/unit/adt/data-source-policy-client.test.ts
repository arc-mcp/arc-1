import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { requestContext } from '../../../src/server/context.js';
import { logger } from '../../../src/server/logger.js';
import { mockResponse } from '../../helpers/mock-fetch.js';

const mockFetch = vi.fn();
vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: mockFetch,
}));
const { AdtClient } = await import('../../../src/adt/client.js');
const fixture = (name: string) => readFileSync(new URL(`../../fixtures/xml/${name}.xml`, import.meta.url), 'utf8');
const data = fixture('table-contents');
const catalog = fixture('replacement-catalog-scarr');
const replacement = fixture('replacement-catalog-demo_sumdist');
const graph = fixture('cds-dependency-graph-750');
const viewSources: Record<string, string> = {
  DEMO_CDS_SUMDIST:
    'define view DEMO_CDS_SUMDIST as select from SCARR inner join SPFLI on SCARR.carrid = SPFLI.carrid { key SCARR.carrid }',
  DEMO_CDS_SPFLI_ENTITY: 'define view entity DEMO_CDS_SPFLI_ENTITY as select from SPFLI { key carrid }',
  DEMO_MANAGED_ROOT_PROJ:
    'define root view entity DEMO_MANAGED_ROOT_PROJ as projection on DEMO_MANAGED_ROOT_WAS { key id }',
  DEMO_MANAGED_ROOT_WAS: 'define root view entity DEMO_MANAGED_ROOT_WAS as select from DEMO_TAB_ROOT_3 { key id }',
  ZARC1_SET_LEGACY_DEMO:
    'define view ZARC1_SET_LEGACY_DEMO as select from SCARR { carrid } union select from SPFLI { carrid } union select from SFLIGHT { carrid }',
};
const calls = [
  ['SAPQuery', (c: InstanceType<typeof AdtClient>) => c.runQuery('SELECT * FROM SCARR')],
  ['TABLE_QUERY', (c: InstanceType<typeof AdtClient>) => c.runTableQuery('SCARR')],
  ['TABLE_CONTENTS', (c: InstanceType<typeof AdtClient>) => c.getTableContents('SCARR')],
] as const;
const posts = () => mockFetch.mock.calls.filter(([, opts]) => opts.method === 'POST');
const appPosts = () => posts().filter(([, opts]) => !String(opts.body).includes('FROM DD02L AS d'));
function client(blockedDataSources = ['USR02'], maxDataPreviewResponseBytes = 2 * 1024 * 1024) {
  const c = new AdtClient({
    baseUrl: 'http://sap:8000',
    safety: { ...unrestrictedSafetyConfig(), blockedDataSources },
    maxDataPreviewResponseBytes,
  });
  // 750 discovery has structures but lacks the canonical table source collection.
  c.http.setDiscoveryMap(new Map([['/sap/bc/adt/ddic/structures', ['text/plain']]]));
  return c;
}

let catalogBody: string;
let catalogStatus: number;
let graphBody: string;
let activeDdlBody: string | undefined;
let activeDdlStatus: number;
let activeDdlMetadataLink: string;
beforeEach(() => {
  catalogBody = catalog;
  catalogStatus = 200;
  graphBody = graph;
  activeDdlBody = undefined;
  activeDdlStatus = 200;
  activeDdlMetadataLink = '';
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (url: string, opts: RequestInit) => {
    const path = String(url);
    if (path.includes('/repository/informationsystem/search')) {
      const name = new URL(path).searchParams.get('query') ?? 'SCARR';
      return mockResponse(
        200,
        `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="/sap/bc/adt/ddic/tables/${name}" adtcore:type="TABL/DT" adtcore:name="${name} (Database Table)"/></adtcore:objectReferences>`,
      );
    }
    if (path.includes('/graphdata')) return mockResponse(200, graphBody);
    if (path.includes('/ddic/ddl/sources/') && path.includes('?version=active') && !path.includes('/source/main')) {
      const name = new URL(path).pathname.split('/').at(-1)?.toUpperCase();
      return mockResponse(
        200,
        `<ddl:ddlSource xmlns:ddl="http://www.sap.com/adt/ddic/ddlsources" xmlns:adtcore="http://www.sap.com/adt/core" xmlns:atom="http://www.w3.org/2005/Atom" adtcore:name="${name}" adtcore:type="DDLS/DF" adtcore:version="active">${activeDdlMetadataLink}</ddl:ddlSource>`,
      );
    }
    if (path.includes('/ddic/ddl/sources/') && path.includes('/source/main')) {
      const name = decodeURIComponent(new URL(path).pathname.split('/').at(-3)!);
      const body = activeDdlBody ?? viewSources[name.toUpperCase()];
      return mockResponse(body === undefined ? 404 : activeDdlStatus, body ?? '');
    }
    if (opts.method === 'POST') {
      const isCatalog = String(opts.body).includes('FROM DD02L AS d');
      const requestedTable = String(opts.body).match(/d~TABNAME = '([^']+)'/)?.[1];
      const body =
        isCatalog && catalogBody === replacement && requestedTable !== 'DEMO_SUMDIST'
          ? catalog.replaceAll('SCARR', requestedTable ?? '')
          : catalogBody;
      return mockResponse(isCatalog ? catalogStatus : 200, isCatalog ? body : data);
    }
    return mockResponse(200, '', { 'x-csrf-token': 'TOKEN' });
  });
});

describe('catalog replacement policy through the real client', () => {
  it.each(calls)('authorizes %s without the 752 table-source resource', async (_, call) => {
    const audit = vi.spyOn(logger, 'emitAudit');
    await expect(call(client())).resolves.toMatchObject({ columns: ['MANDT', 'MTEXT', 'LOGSYS'] });
    expect(posts()).toHaveLength(2);
    expect(String(posts()[0]?.[0])).toContain('rowNumber=2');
    expect(posts()[0]?.[1].body).toContain("d~TABNAME = 'SCARR' AND d~AS4LOCAL = 'A'");
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/source/main'))).toBe(false);
    const decisions = audit.mock.calls.filter(([event]) => event.event === 'data_source_policy_decision');
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.[0]).toMatchObject({ decision: 'allow' });
    expect(decisions[0]?.[0]).not.toHaveProperty('executed');
    audit.mockRestore();
  });

  it('permits fixed catalog metadata under Query without granting FreeSQL', async () => {
    const c = new AdtClient({
      baseUrl: 'http://sap:8000',
      safety: { ...unrestrictedSafetyConfig(), allowFreeSQL: false, blockedDataSources: ['USR02'] },
    });
    await expect(c.runTableQuery('SCARR')).resolves.toBeDefined();
    await expect(c.runQuery('SELECT * FROM SCARR')).rejects.toThrow();
    expect(posts()).toHaveLength(2);
  });

  it('caps TABLE_QUERY rows locally when SAP includes a lookahead row', async () => {
    const result = await client().runTableQuery('SCARR', { maxRows: 1 });
    expect(result.rows).toEqual([{ MANDT: '001', MTEXT: 'Production', LOGSYS: 'PRODCLNT001' }]);
    expect(posts()).toHaveLength(2);
    expect(String(appPosts()[0]?.[0])).toContain('rowNumber=1');
  });

  it.each([['SCARR'], ['DD02L'], ['DDLDEPENDENCY']])('does not read blocked catalog or root %s', async (blocked) => {
    const audit = vi.spyOn(logger, 'emitAudit');
    try {
      await expect(client([blocked]).runTableQuery('SCARR')).rejects.toMatchObject({
        code: 'DATA_SOURCE_BLOCKED',
        matchedSource: blocked,
      });
      expect(posts()).toHaveLength(0);
      if (blocked === 'SCARR') expect(mockFetch).not.toHaveBeenCalled();
      const decisions = audit.mock.calls.filter(([event]) => event.event === 'data_source_policy_decision');
      expect(decisions).toHaveLength(1);
      expect(decisions[0]?.[0]).toMatchObject({ decision: 'deny', executed: false });
    } finally {
      audit.mockRestore();
    }
  });

  it('does not claim data submission when the application POST fails after an allow decision', async () => {
    const audit = vi.spyOn(logger, 'emitAudit');
    const originalFetch = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation(async (url: string, opts: RequestInit) => {
      if (opts.method === 'POST' && !String(opts.body).includes('FROM DD02L AS d')) {
        return mockResponse(400, 'SAP rejected the application query');
      }
      return originalFetch(url, opts);
    });
    try {
      await expect(client().runTableQuery('SCARR')).rejects.toBeInstanceOf(AdtApiError);
      expect(appPosts()).toHaveLength(1);
      const decisions = audit.mock.calls.filter(([event]) => event.event === 'data_source_policy_decision');
      expect(decisions).toHaveLength(1);
      expect(decisions[0]?.[0]).toMatchObject({ decision: 'allow' });
      expect(decisions[0]?.[0]).not.toHaveProperty('executed');
    } finally {
      audit.mockRestore();
    }
  });

  it('audits every parsed batch root when a later root is blocked', async () => {
    const audit = vi.spyOn(logger, 'emitAudit');
    try {
      await expect(
        client(['USR02']).runQueryBatch(['SELECT * FROM SCARR', 'SELECT * FROM USR02']),
      ).rejects.toMatchObject({ code: 'DATA_SOURCE_BLOCKED' });
      expect(posts()).toHaveLength(0);
      const decision = audit.mock.calls.find(([event]) => event.event === 'data_source_policy_decision')?.[0];
      expect(decision).toMatchObject({ decision: 'deny', directRoots: ['SCARR', 'USR02'], executed: false });
    } finally {
      audit.mockRestore();
    }
  });

  it.each([
    [403, 'DATA_LINEAGE_UNRESOLVED'],
    [404, 'DATA_POLICY_UNAVAILABLE'],
  ])('refuses catalog HTTP %s before the requested query', async (status, code) => {
    catalogStatus = Number(status);
    catalogBody = 'SECRET SAP diagnostic';
    const result = client().runTableQuery('SCARR');
    await expect(result).rejects.toMatchObject({ code });
    await expect(result).rejects.not.toThrow(/SECRET/);
    expect(appPosts()).toHaveLength(0);
  });

  it('follows the SQL-view -> DDLS mapping into the 750 dependency graph', async () => {
    catalogBody = replacement;
    await expect(client(['SPFLI']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      matchedSource: 'SPFLI',
    });
    expect(mockFetch.mock.calls.find(([url]) => String(url).includes('/graphdata'))?.[0]).toContain(
      'ddlsourceName=DEMO_CDS_SUMDIST',
    );
    expect(appPosts()).toHaveLength(0);
  });

  it('refuses a conversion function found in the active CDS source', async () => {
    catalogBody = replacement;
    activeDdlBody = 'define view DEMO_CDS_SUMDIST as select from SCARR { currency_conversion( amount => 1 ) }';
    await expect(client(['TCURR']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('implicit data dependencies'),
    });
    expect(appPosts()).toHaveLength(0);
  });

  it('refuses an unreviewed CDS scalar function before application data is read', async () => {
    catalogBody = replacement;
    activeDdlBody = 'define view DEMO_CDS_SUMDIST as select from SCARR { z_read_hidden_table( CARRID ) }';
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('unverified function Z_READ_HIDDEN_TABLE'),
    });
    expect(appPosts()).toHaveLength(0);
  });

  it('accepts a legacy CDS field-list declaration on 750', async () => {
    catalogBody = replacement;
    activeDdlBody =
      'define view DEMO_CDS_SUMDIST (client, carrname, distid, sum_distance) as select from SCARR { key CARRID }';
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).resolves.toBeDefined();
    expect(appPosts()).toHaveLength(1);
  });

  it.each([
    ['whitespace', ' \r\n '],
    ['comment', '// define view DEMO_CDS_SUMDIST as select from SCARR { key CARRID }'],
    ['annotation literal', "@EndUserText.label: 'define view DEMO_CDS_SUMDIST as select from SCARR'"],
    ['metadata XML', '<ddlSource name="DEMO_CDS_SUMDIST"/>'],
    ['another view', 'define view ZOTHER as select from SCARR { key CARRID }'],
    ['generated SQL name', 'define view DEMO_CDS_SUDI as select from SCARR { key CARRID }'],
    ['extension', 'extend view DEMO_CDS_SUMDIST with ZEXTRA { CARRID }'],
    ['incomplete identifier', 'define view DEMO_CDS_SUMDISTAS'],
    [
      'unbalanced annotation',
      '@ObjectModel.usageType: [{] define view DEMO_CDS_SUMDIST as select from SCARR { key CARRID }',
    ],
  ])('refuses a source response containing %s before the application query', async (_, source) => {
    catalogBody = replacement;
    activeDdlBody = source;
    await expect(client().runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      executed: false,
    });
    expect(appPosts()).toHaveLength(0);
  });

  it('refuses a partial HTTP source response even when it contains the expected declaration', async () => {
    catalogBody = replacement;
    activeDdlStatus = 206;
    await expect(client().runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({ code: 'DATA_LINEAGE_UNRESOLVED' });
    expect(appPosts()).toHaveLength(0);
  });

  it('matches a namespaced classic entity independently of its DDLS and SQL view names', async () => {
    catalogBody = replacement;
    graphBody = graph.replace('key="ENTITY_NAME">demo_cds_sumdist', 'key="ENTITY_NAME">/ARC/Flights');
    activeDdlBody = [
      "@EndUserText.label: 'Flights (demo)'",
      '@UI.presentationVariant: [{',
      "  sortOrder: [{ by: 'Carrier', direction: #ASC }]",
      '}]',
      'view /arc/Flights (carrier) as select from SCARR { key CARRID }',
    ].join('\n');
    await expect(client().runTableQuery('DEMO_SUMDIST')).resolves.toBeDefined();
    expect(appPosts()).toHaveLength(1);
    activeDdlBody = 'define view DEMO_CDS_SUMDIST as select from SCARR { key CARRID }';
    await expect(client().runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({ code: 'DATA_LINEAGE_UNRESOLVED' });
    expect(appPosts()).toHaveLength(1);
  });

  it('requires the graph to identify its CDS entity separately from the DDLS name', async () => {
    catalogBody = replacement;
    graphBody = graph.replace('key="ENTITY_NAME">demo_cds_sumdist', 'key="ENTITY_NAME">');
    await expect(client().runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({ code: 'DATA_LINEAGE_UNRESOLVED' });
    expect(appPosts()).toHaveLength(0);
  });

  it('accepts grouped CDS conditions as syntax rather than callable functions', async () => {
    catalogBody = replacement;
    activeDdlBody =
      "define view DEMO_CDS_SUMDIST as select from SCARR { key CARRID } where ( CARRID = 'LH' and ( MANDT = '001' or MANDT = '002' ) )";
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).resolves.toBeDefined();
    expect(appPosts()).toHaveLength(1);
  });

  it('accepts parenthesized CASE branches as syntax', async () => {
    catalogBody = replacement;
    activeDdlBody =
      "define view DEMO_CDS_SUMDIST as select from SCARR { key CARRID, case when ( CARRID = 'LH' ) then ( 'X' ) else ( 'Y' ) end as flag }";
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).resolves.toBeDefined();
    expect(appPosts()).toHaveLength(1);
  });

  it('accepts a grouped UNION ALL branch as syntax', async () => {
    catalogBody = replacement;
    activeDdlBody =
      'define view DEMO_CDS_SUMDIST as select from SCARR { key CARRID } union all ( select from SPFLI { key CARRID } )';
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).resolves.toBeDefined();
    expect(appPosts()).toHaveLength(1);
  });

  it('ignores inactive CDS comments and literals but sees a call split by a comment', async () => {
    catalogBody = replacement;
    activeDdlBody =
      "// currency_conversion(\ndefine view DEMO_CDS_SUMDIST as select from SCARR { 'z_read_hidden_table(' as note, lower( CARRID ) as id }";
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).resolves.toBeDefined();
    expect(appPosts()).toHaveLength(1);
    activeDdlBody =
      'define view DEMO_CDS_SUMDIST as select from SCARR { z_read_hidden_table /*hidden*/ ( CARRID ) as id }';
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('Z_READ_HIDDEN_TABLE'),
    });
    expect(appPosts()).toHaveLength(1);
  });

  it('rejects a namespaced scalar call even when its suffix is a safe built-in name', async () => {
    catalogBody = replacement;
    activeDdlBody = 'define view DEMO_CDS_SUMDIST as select from SCARR { /123/LOWER( CARRID ) as id }';
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('/123/LOWER'),
    });
    expect(appPosts()).toHaveLength(0);
  });

  it('refuses CDS extensions advertised by active DDLS metadata', async () => {
    catalogBody = replacement;
    activeDdlMetadataLink =
      '<atom:link rel="http://www.sap.com/adt/relations/ddic/ddl/extendedView" href="source/main#name=DEMO_CDS_SUMDIST"/>';
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('extension outside the SQL graph'),
    });
    expect(appPosts()).toHaveLength(0);
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/source/main'))).toBe(false);
  });

  it('refuses a CDS graph whose DDLS URI does not identify its node', async () => {
    catalogBody = replacement;
    graphBody = graph.replace('/sources/demo_cds_sumdist/', '/sources/other_ddls/');
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('no verified DDLS source identity'),
    });
    expect(appPosts()).toHaveLength(0);
  });

  it('refuses unavailable active CDS source content', async () => {
    catalogBody = replacement;
    activeDdlStatus = 403;
    await expect(client(['USR02']).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
    });
    expect(appPosts()).toHaveLength(0);
  });

  it('selects the physical container in the one catalog query', async () => {
    await client().runTableQuery('SCARR');
    expect(posts()[0]?.[1].body).toContain('d~SQLTAB');
  });

  it('authorizes a cluster table through its unblocked container', async () => {
    catalogBody = fixture('replacement-catalog-bseg-cluster');
    await expect(client(['BSEC']).runTableQuery('BSEG')).resolves.toBeDefined();
    expect(posts()).toHaveLength(2);
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/graphdata'))).toBe(false);
  });

  it('denies a cluster table whose container is blocked before the application query', async () => {
    catalogBody = fixture('replacement-catalog-bseg-cluster');
    await expect(client(['RFBLG']).runTableQuery('BSEG')).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      matchedSource: 'RFBLG',
      sourcePath: ['BSEG', 'RFBLG'],
    });
    expect(appPosts()).toHaveLength(0);
  });

  it('stops at an oversized repository search response before reading the catalog', async () => {
    await expect(client(['USR02'], 128).runTableQuery('SCARR')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
    });
    expect(mockFetch.mock.calls.at(-1)?.[0]).toContain('/informationsystem/search');
    expect(posts()).toHaveLength(0);
  });

  it('counts repository search and CDS graph bytes together before reading active DDLS', async () => {
    catalogBody = replacement;
    // The graph alone fits exactly. The earlier search makes the policy responses exceed the limit.
    graphBody = graph.padEnd(10_000);
    await expect(client(['USR02'], 10_000).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
    });
    expect(mockFetch.mock.calls.at(-1)?.[0]).toContain('/graphdata');
    expect(appPosts()).toHaveLength(0);
  });

  it.each(['/informationsystem/search', '/graphdata'])('observes cancellation before sending %s', async (endpoint) => {
    catalogBody = replacement;
    const c = client();
    const controller = new AbortController();
    const get = c.http.get.bind(c.http);
    vi.spyOn(c.http, 'get').mockImplementation((path, headers, options) => {
      if (path.includes(endpoint)) controller.abort();
      return get(path, headers, options);
    });
    const query = requestContext.run({ requestId: 'policy-test', signal: controller.signal }, () =>
      c.runTableQuery('DEMO_SUMDIST'),
    );
    await expect(query).rejects.toMatchObject({ code: 'DATA_LINEAGE_UNRESOLVED' });
    expect(controller.signal.aborted).toBe(true);
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes(endpoint))).toBe(false);
    expect(appPosts()).toHaveLength(0);
  });

  it('keeps search, graph and active DDLS reads out of the caller result budget', async () => {
    catalogBody = replacement;
    // Exactly enough for the replacement, the equal-sized SCARR and SPFLI catalog responses and the data.
    const resultBytes = Buffer.byteLength(replacement + catalog + catalog + data);
    await expect(client(['USR02'], resultBytes).runTableQuery('DEMO_SUMDIST')).resolves.toBeDefined();
    expect(appPosts()).toHaveLength(1);
    await expect(client(['USR02'], resultBytes - 1).runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_RESPONSE_TOO_LARGE',
      observedBytes: resultBytes,
    });
  });

  it('counts catalog and application bytes in one cumulative budget', async () => {
    const limit = Math.max(Buffer.byteLength(catalog), Buffer.byteLength(data)) + 1;
    await expect(client(['USR02'], limit).runTableQuery('SCARR')).rejects.toThrow(/limit|budget|large/i);
    expect(posts()).toHaveLength(2);
  });

  it('fails closed on malformed catalog XML without running the application query', async () => {
    catalogBody = '<broken/>';
    await expect(client().runTableQuery('SCARR')).rejects.toMatchObject({ code: 'DATA_LINEAGE_UNRESOLVED' });
    expect(appPosts()).toHaveLength(0);
  });

  it.each([
    ['SAPQuery', (c: InstanceType<typeof AdtClient>) => c.runQuery('SELECT * FROM DEMO_ANALYTICAL_QUERY', 1)],
    ['TABLE_QUERY', (c: InstanceType<typeof AdtClient>) => c.runTableQuery('DEMO_ANALYTICAL_QUERY', { maxRows: 1 })],
    ['TABLE_CONTENTS', (c: InstanceType<typeof AdtClient>) => c.getTableContents('DEMO_ANALYTICAL_QUERY', 1)],
  ] as const)('denies a live empty DB_EXISTS before any %s data POST', async (_, call) => {
    const c = client();
    vi.spyOn(c, 'searchObject').mockResolvedValue([
      {
        objectName: 'DEMO_ANALYTICAL_QUERY',
        objectType: 'STOB/DO',
        uri: '/sap/bc/adt/ddic/ddl/sources/demo_analytical_query/source/main#name=DEMO_ANALYTICAL_QUERY',
        packageName: 'SABAP_DEMOS_SALES',
        description: '',
      },
    ]);
    const fallback = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation(async (url: string, opts: RequestInit) =>
      String(url).includes('/graphdata')
        ? mockResponse(200, fixture('cds-dependency-graph-758-analytical-query'))
        : fallback(url, opts),
    );
    await expect(call(c)).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: 'dependency DEMO_ANALYTICAL_QUERY is not active in the database',
    });
    expect(posts()).toHaveLength(0);
  });
});

describe.each([
  ['DEMO_CDS_SPFLI_ENTITY', 'SPFLI', 'cds-dependency-graph-758-view-entity', ['DEMO_CDS_SPFLI_ENTITY', 'SPFLI']],
  [
    'DEMO_MANAGED_ROOT_PROJ',
    'DEMO_TAB_ROOT_3',
    'cds-dependency-graph-758-projection',
    ['DEMO_MANAGED_ROOT_PROJ', 'DEMO_MANAGED_ROOT_WAS', 'DEMO_TAB_ROOT_3'],
  ],
] as const)('view-entity lineage through the real client: %s', (name, table, graphFixture, sourcePath) => {
  beforeEach(() => {
    const fallback = mockFetch.getMockImplementation()!;
    catalogBody = catalog.replaceAll('SCARR', table);
    mockFetch.mockImplementation(async (url: string, opts: RequestInit) => {
      if (String(url).includes('/repository/informationsystem/search')) {
        const uri = `/sap/bc/adt/ddic/ddl/sources/${name.toLowerCase()}`;
        return mockResponse(
          200,
          `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">` +
            `<adtcore:objectReference adtcore:uri="${uri}/source/main#name=${name.toLowerCase()}" adtcore:type="STOB/DO" adtcore:name="${name}"/>` +
            `<adtcore:objectReference adtcore:uri="${uri}" adtcore:type="DDLS/DF" adtcore:name="${name}"/>` +
            `<adtcore:objectReference adtcore:uri="/sap/bc/adt/acm/dcl/sources/${name.toLowerCase()}" adtcore:type="DCLS/DL" adtcore:name="${name}"/>` +
            `</adtcore:objectReferences>`,
        );
      }
      if (String(url).includes('/graphdata')) return mockResponse(200, fixture(graphFixture));
      return fallback(url, opts);
    });
  });

  it('authorizes one query after traversing the graph and checking its terminal table', async () => {
    const audit = vi.spyOn(logger, 'emitAudit');
    try {
      await expect(client().runQuery(`SELECT * FROM ${name}`, 1)).resolves.toBeDefined();
      expect(posts()).toHaveLength(2);
      expect(appPosts()).toHaveLength(1);
      expect(appPosts()[0]?.[1].body).toBe(`SELECT * FROM ${name}`);
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'data_source_policy_decision',
          decision: 'allow',
          metadataRequests: sourcePath.length * 2 + 1,
          graphNodes: sourcePath.length,
        }),
      );
      // No advertised graph MIME: the existing v3 probe still works unchanged.
      expect(mockFetch.mock.calls.find(([url]) => String(url).includes('/graphdata'))?.[0]).toContain(
        'addMetrics=false',
      );
    } finally {
      audit.mockRestore();
    }
  });

  if (name === 'DEMO_MANAGED_ROOT_PROJ') {
    it('refuses conflicting entity identities for an already inspected DDLS in the same graph', async () => {
      const conflicting = fixture(graphFixture)
        .replace('/sources/demo_managed_root_was"', '/sources/demo_managed_root_proj"')
        .replace('adtcore:name="DEMO_MANAGED_ROOT_WAS"', 'adtcore:name="DEMO_MANAGED_ROOT_PROJ"');
      const fallback = mockFetch.getMockImplementation()!;
      mockFetch.mockImplementation(async (url: string, opts: RequestInit) =>
        String(url).includes('/graphdata') ? mockResponse(200, conflicting) : fallback(url, opts),
      );
      await expect(client().runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
        code: 'DATA_LINEAGE_UNRESOLVED',
        reason: expect.stringContaining('consistent entity'),
      });
      expect(mockFetch.mock.calls.filter(([url]) => String(url).includes('/source/main?version=active'))).toHaveLength(
        1,
      );
      expect(appPosts()).toHaveLength(0);
    });

    it('does not misclassify a graph-proven parameterized FROM operand as a scalar function', async () => {
      const fallback = mockFetch.getMockImplementation()!;
      mockFetch.mockImplementation(async (url: string, opts: RequestInit) =>
        String(url).includes('/sources/DEMO_MANAGED_ROOT_PROJ/source/main')
          ? mockResponse(
              200,
              'define view entity DEMO_MANAGED_ROOT_PROJ as select from DEMO_MANAGED_ROOT_WAS ( p_distance_l: 12 ) { key ID }',
            )
          : fallback(url, opts),
      );
      await expect(client().runQuery('SELECT * FROM DEMO_MANAGED_ROOT_PROJ', 1)).resolves.toBeDefined();
      expect(appPosts()).toHaveLength(1);
    });
  }

  it('denies a blocked descendant before any catalog or application POST', async () => {
    const audit = vi.spyOn(logger, 'emitAudit');
    try {
      await expect(client([table]).runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
        code: 'DATA_SOURCE_BLOCKED',
        matchedSource: table,
        sourcePath,
      });
      expect(posts()).toHaveLength(0);
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'data_source_policy_decision',
          decision: 'deny',
          graphNodes: sourcePath.length,
        }),
      );
    } finally {
      audit.mockRestore();
    }
  });

  if (name === 'DEMO_MANAGED_ROOT_PROJ') {
    it('inspects a nested CDS source and refuses its implicit dependency', async () => {
      const fallback = mockFetch.getMockImplementation()!;
      mockFetch.mockImplementation(async (url: string, opts: RequestInit) =>
        String(url).includes('/sources/DEMO_MANAGED_ROOT_WAS/source/main')
          ? mockResponse(
              200,
              'define view entity DEMO_MANAGED_ROOT_WAS as select from DEMO_TAB_ROOT_3 { unit_conversion( quantity => 1 ) }',
            )
          : fallback(url, opts),
      );
      await expect(client(['T006']).runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
        code: 'DATA_LINEAGE_UNRESOLVED',
        reason: expect.stringContaining('implicit data dependencies'),
      });
      expect(
        mockFetch.mock.calls.some(([url]) => String(url).includes('/sources/DEMO_MANAGED_ROOT_WAS/source/main')),
      ).toBe(true);
      expect(appPosts()).toHaveLength(0);
    });
  }
});

it.each([
  ['SAPQuery', (c: InstanceType<typeof AdtClient>) => c.runQuery('SELECT * FROM ZARC1_SET_DEMO', 1)],
  ['TABLE_QUERY', (c: InstanceType<typeof AdtClient>) => c.runTableQuery('ZARC1_SET_DEMO', { maxRows: 1 })],
  ['TABLE_CONTENTS', (c: InstanceType<typeof AdtClient>) => c.getTableContents('ZARC1_SET_DEMO', 1)],
] as const)('denies a source in the nested right operand before any %s data POST', async (_, call) => {
  const c = client(['SFLIGHT']);
  vi.spyOn(c, 'searchObject').mockResolvedValue([
    {
      objectName: 'ZARC1_SET_DEMO',
      objectType: 'STOB/DO',
      uri: '/sap/bc/adt/ddic/ddl/sources/zarc1_set_demo/source/main#name=ZARC1_SET_DEMO',
      packageName: '$TMP',
      description: '',
    },
  ]);
  const fallback = mockFetch.getMockImplementation()!;
  mockFetch.mockImplementation(async (url: string, opts: RequestInit) =>
    String(url).includes('/graphdata')
      ? mockResponse(200, fixture('cds-dependency-graph-758-union-nested-view'))
      : fallback(url, opts),
  );
  await expect(call(c)).rejects.toMatchObject({
    code: 'DATA_SOURCE_BLOCKED',
    matchedSource: 'SFLIGHT',
    sourcePath: ['ZARC1_SET_DEMO', 'DEMO_CDS_INTERSECT', 'SFLIGHT'],
  });
  expect(posts()).toHaveLength(0);
});

describe('750 classic UNION graph negotiation', () => {
  const name = 'ZARC1_SET_LEGACY_DEMO';
  const graphPath = '/sap/bc/adt/ddic/ddl/dependencies/graphdata';
  const v3 = 'application/vnd.sap.adt.ddl.SQLDependencyModel.v3+xml';
  const legacy = 'application/vnd.sap.adt.elementinfo+xml';
  const legacyGraph = fixture('cds-dependency-graph-750-classic-union');
  const graphRequests = () =>
    mockFetch.mock.calls
      .filter(([url]) => String(url).includes(graphPath))
      .map(([url, opts]) => ({ url: String(url), accept: new Headers(opts.headers).get('accept') }));

  function legacyClient(blocked: string[]) {
    const c = client(blocked);
    vi.spyOn(c, 'searchObject').mockResolvedValue([
      {
        objectName: `${name} (Entity)`,
        objectType: 'STOB/DO',
        uri: '/sap/bc/adt/ddic/ddl/sources/zarc1_set_legacy_demo/source/main#start=3,12',
        packageName: '$TMP',
        description: '',
      },
    ]);
    const fallback = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation(async (url: string, opts: RequestInit) => {
      if (!String(url).includes(graphPath)) return fallback(url, opts);
      return new Headers(opts.headers).get('accept') === legacy
        ? mockResponse(200, legacyGraph)
        : mockResponse(406, `Supported media type: ${legacy}`);
    });
    return c;
  }

  it.each([
    ['SAPQuery', (c: InstanceType<typeof AdtClient>) => c.runQuery(`SELECT * FROM ${name}`, 1)],
    ['TABLE_QUERY', (c: InstanceType<typeof AdtClient>) => c.runTableQuery(name, { maxRows: 1 })],
    ['TABLE_CONTENTS', (c: InstanceType<typeof AdtClient>) => c.getTableContents(name, 1)],
  ] as const)('denies the last operand in %s after the HTTP retry on the same URL', async (_, call) => {
    await expect(call(legacyClient(['SFLIGHT']))).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      matchedSource: 'SFLIGHT',
      sourcePath: [name, 'SFLIGHT'],
    });
    const requests = graphRequests();
    expect(requests.map(({ accept }) => accept)).toEqual([v3, legacy]);
    expect(requests[0]?.url).toContain('addMetrics=false');
    expect(requests[1]?.url).toBe(requests[0]?.url);
    expect(posts()).toHaveLength(0);
  });

  it('reaches the catalog with an unrelated blocklist after the HTTP retry', async () => {
    catalogStatus = 404;
    await expect(legacyClient(['USR02']).runTableQuery(name, { maxRows: 1 })).rejects.toMatchObject({
      code: 'DATA_POLICY_UNAVAILABLE',
      sourcePath: [name, 'SCARR'],
    });
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[1].body).toContain("d~TABNAME = 'SCARR' AND d~AS4LOCAL = 'A'");
    expect(appPosts()).toHaveLength(0);
  });
});
