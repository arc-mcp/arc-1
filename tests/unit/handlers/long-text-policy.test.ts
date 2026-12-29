import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import { escapeXmlAttr } from '../../../src/adt/xml-parser.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { createLongTextFixture } from '../../helpers/long-text-fixture.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const { logger } = await import('../../../src/server/logger.js');

const sources = ['STXH', 'STXL', 'TTXOB', 'TTXID', 'T002'];
const config = {
  ...DEFAULT_CONFIG,
  systemType: 'onprem' as const,
  allowDataPreview: true,
  allowWrites: false,
  allowFreeSQL: false,
};
const auth = { token: 'test', clientId: 'test', scopes: ['data'], expiresAt: 9_999_999_999 };

function tableXml(row: Record<string, string>): string {
  return (
    '<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">' +
    Object.entries(row)
      .map(
        ([name, value]) =>
          `<dataPreview:columns><dataPreview:metadata dataPreview:name="${escapeXmlAttr(name)}"/>` +
          `<dataPreview:dataSet><dataPreview:data>${escapeXmlAttr(value)}</dataPreview:data>` +
          '</dataPreview:dataSet></dataPreview:columns>',
      )
      .join('') +
    '</dataPreview:tableData>'
  );
}

function setup(blockedDataSources = ['USR02'], replacement = '', catalogStatus = 200) {
  const fixture = createLongTextFixture();
  const client = new AdtClient({
    baseUrl: 'https://sap.invalid',
    client: '001',
    safety: { ...defaultSafetyConfig(), allowDataPreview: true, blockedDataSources },
  });
  const catalogReads: string[] = [];
  const dataReads: string[] = [];
  mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/repository/informationsystem/search')) {
      const name = parsed.searchParams.get('query')!;
      return mockResponse(
        200,
        '<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
          `<adtcore:objectReference adtcore:uri="/sap/bc/adt/ddic/tables/${name}" ` +
          `adtcore:type="TABL/DT" adtcore:name="${name}"/></adtcore:objectReferences>`,
      );
    }
    if (parsed.pathname.endsWith('/ddl/dependencies/graphdata')) {
      const graph = new URL('../../fixtures/xml/cds-dependency-graph-758.xml', import.meta.url);
      return mockResponse(200, readFileSync(graph, 'utf8'));
    }
    if (options.method !== 'POST') return mockResponse(200, '', { 'x-csrf-token': 'TOKEN' });
    expect(parsed.pathname).toBe('/sap/bc/adt/datapreview/freestyle');
    const sql = String(options.body);
    if (sql.includes('FROM DD02L AS d')) {
      const name = /d~TABNAME = '([A-Z0-9_]+)'/u.exec(sql)![1];
      catalogReads.push(name);
      // Exercise TOBJ with a simulated replacement backed by the captured demo graph.
      if (name === 'TOBJ' && replacement === 'DEMO_CDS_SUMDIST') {
        const catalog = new URL('../../fixtures/xml/replacement-catalog-demo_sumdist.xml', import.meta.url);
        return mockResponse(200, readFileSync(catalog, 'utf8').replaceAll('DEMO_SUMDIST', 'TOBJ'));
      }
      return mockResponse(
        catalogStatus,
        tableXml({
          TABNAME: name,
          TABCLASS: name === 'STXL' && replacement ? 'CLUSTER' : 'TRANSP',
          VIEWREF: '',
          VIEWREF_ERR: '',
          SQLTAB: name === 'STXL' ? replacement : '',
          DDLNAME: '',
        }),
      );
    }
    const name = /\bFROM\s+([A-Z0-9_]+)\b/u.exec(sql)![1];
    dataReads.push(name);
    if (name === 'SUAUTHVALTRC') return mockResponse(200, tableXml({ OBJECT: 'S_TCODE', FIELD1: 'SU01', RC: '0' }));
    if (name === 'TOBJ') return mockResponse(200, tableXml({ OBJCT: 'S_TCODE', FIEL1: 'TCD' }));
    expect(sources).toContain(name);
    // The request reads one exact fixture key; the first row in each table is its data.
    return mockResponse(200, tableXml(fixture.tables[name][0]));
  });
  const args = { action: 'long_text', longText: { mode: 'read', keys: [fixture.keys.invoice] } };
  return { client, args, key: fixture.keys.invoice, catalogReads, dataReads };
}

beforeEach(() => {
  vi.resetAllMocks();
  resetCachedFeatures();
});
afterEach(() => {
  vi.restoreAllMocks();
  resetCachedFeatures();
});

describe('long_text through real table queries and data-source lineage', () => {
  it('reads and decodes permitted stored text while an unrelated source is blocked', async () => {
    const { client, args, key, catalogReads, dataReads } = setup();
    const audit = vi.spyOn(logger, 'emitAudit');
    const result = await handleToolCall(client, { ...config, blockedDataSources: ['USR02'] }, 'SAPQuery', args, auth);

    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({
      mode: 'read',
      items: [{ status: 'ok', key, lines: [{ format: '*', text: 'Payment within 30 days.' }] }],
    });
    expect(new Set(dataReads)).toEqual(new Set(sources));
    expect(catalogReads).toEqual([...sources, ...dataReads]);
    const searches = mockFetch.mock.calls
      .map(([url]) => new URL(String(url)))
      .filter((url) => url.pathname.endsWith('/repository/informationsystem/search'));
    expect(searches.map((url) => url.searchParams.get('query'))).toEqual(catalogReads);
    expect(audit.mock.calls.filter(([event]) => event.event === 'data_source_policy_decision')).toEqual([
      [expect.objectContaining({ decision: 'allow', directRoots: sources })],
      ...dataReads.map((name) => [expect.objectContaining({ decision: 'allow', directRoots: [name] })]),
    ]);
  });

  it.each([false, true])('explains a denied storage container with minimalErrors=%s', async (minimalErrors) => {
    const privateContainer = 'Z_PRIVATE_TEXT_STORE';
    const { client, args, dataReads } = setup([privateContainer], privateContainer);
    const result = await handleToolCall(
      client,
      { ...config, blockedDataSources: [privateContainer], minimalErrors },
      'SAPQuery',
      args,
      auth,
    );

    expect(result.isError).toBe(true);
    const message = result.content[0]!.text;
    expect(message).toContain('DATA_SOURCE_BLOCKED');
    expect(message).toContain('executed=false');
    expect(message).toContain('Affected: SAPQuery(action="long_text")');
    expect(message).toContain('application-specific released API');
    expect(message).toContain('do not bypass the policy with RFC, helpers, or free SQL');
    expect(dataReads).toEqual([]);
    if (minimalErrors) {
      expect(message).not.toContain(privateContainer);
      expect(message).not.toContain('Source path:');
      expect(message).not.toContain('SAP_BLOCKED_DATA_SOURCES');
    } else {
      expect(message).toContain(`STXL -> ${privateContainer}`);
    }
  });

  it('rejects invalid keys locally before requesting policy metadata', async () => {
    const { client, args, key } = setup();
    args.longText.keys = [{ ...key, name: ' ' }];
    const result = await handleToolCall(client, { ...config, blockedDataSources: ['USR02'] }, 'SAPQuery', args, auth);
    expect(JSON.parse(result.content[0]!.text).items[0]).toMatchObject({
      status: 'error',
      error: { code: 'INVALID_KEY' },
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('blocks a later direct source before any metadata or data in search mode', async () => {
    const { client, args, dataReads } = setup(['STXL']);
    const result = await handleToolCall(
      client,
      { ...config, blockedDataSources: ['STXL'] },
      'SAPQuery',
      {
        ...args,
        longText: { ...args.longText, mode: 'search', phrase: 'Payment' },
      },
      auth,
    );
    expect(result.content[0]!.text).toContain('DATA_SOURCE_BLOCKED');
    expect(dataReads).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('checks only STXH for discovery', async () => {
    const { client, key, catalogReads, dataReads } = setup(['STXL']);
    const result = await handleToolCall(
      client,
      { ...config, blockedDataSources: ['STXL'] },
      'SAPQuery',
      {
        action: 'long_text',
        longText: { mode: 'discover', object: key.object, namePrefix: key.name },
      },
      auth,
    );
    expect(result.isError).not.toBe(true);
    expect(catalogReads).toEqual(['STXH']);
    expect(dataReads).toEqual(['STXH']);
  });

  it('keeps stored-text guidance when required policy metadata is unavailable', async () => {
    const { client, args, dataReads } = setup(['USR02'], '', 404);
    const result = await handleToolCall(
      client,
      { ...config, blockedDataSources: ['USR02'], minimalErrors: true },
      'SAPQuery',
      args,
      auth,
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('DATA_POLICY_UNAVAILABLE');
    expect(result.content[0]!.text).toContain('Affected: SAPQuery(action="long_text")');
    expect(result.content[0]!.text).not.toContain('SAP_BLOCKED_DATA_SOURCES');
    expect(dataReads).toEqual([]);
  });
});

describe('authorization_trace through real table queries and data-source lineage', () => {
  const args = { action: 'authorization_trace' };

  it.each(['SUAUTHVALTRC', 'TOBJ', 'SCARR'])('stops before trace data when %s is blocked', async (blocked) => {
    const blockedDataSources = [blocked];
    const { client, dataReads } = setup(blockedDataSources, 'DEMO_CDS_SUMDIST');
    const audit = vi.spyOn(logger, 'emitAudit');
    const result = await handleToolCall(client, { ...config, blockedDataSources }, 'SAPDiagnose', args, auth);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('DATA_SOURCE_BLOCKED');
    expect(result.content[0]!.text).toContain('Affected: SAPDiagnose(action="authorization_trace")');
    expect(dataReads).toEqual([]);
    const decisions = audit.mock.calls
      .map(([event]) => event)
      .filter((event) => event.event === 'data_source_policy_decision');
    expect(decisions).toMatchObject([
      { decision: 'deny', executed: false, matchedSource: blocked, directRoots: ['SUAUTHVALTRC', 'TOBJ'] },
    ]);
    expect(result.content[0]!.text).toContain(decisions[0]!.decisionId);
    if (blocked === 'SCARR')
      expect(result.content[0]!.text).toContain('TOBJ -> DEMO_CDS_SUDI -> DEMO_CDS_SUMDIST -> SCARR');
    else expect(mockFetch).not.toHaveBeenCalled();
  });

  it('decodes the trace without policy metadata when the blocklist is off', async () => {
    const { client, catalogReads, dataReads } = setup([]);
    const result = await handleToolCall(client, config, 'SAPDiagnose', args, auth);
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0]!.text).entries[0].fields).toEqual({ TCD: 'SU01' });
    expect(dataReads).toEqual(['SUAUTHVALTRC', 'TOBJ']);
    expect(catalogReads).toEqual([]);
  });

  it.each([
    [{ user: 'X'.repeat(100_000) }, 'SQL_REQUEST_LIMIT_EXCEEDED'],
    [{ authObject: 'X'.repeat(256) }, 'Cannot fit freestyle SQL'],
  ] as const)('rejects invalid filters before policy metadata (%#)', async (filters, message) => {
    const { client } = setup();
    const result = await handleToolCall(client, config, 'SAPDiagnose', { ...args, ...filters }, auth);
    expect(result.content[0]!.text).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([{}, { user: 'X'.repeat(100_000) }, { authObject: 'X'.repeat(256) }])(
    'checks data-preview permission before validating SQL or requesting metadata (%#)',
    async (filters) => {
      const { client } = setup();
      const restricted = client.withSafety({ ...client.safety, allowDataPreview: false });
      const result = await handleToolCall(restricted, config, 'SAPDiagnose', { ...args, ...filters }, auth);
      expect(result.content[0]!.text).toContain('allowDataPreview=false');
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );
});
