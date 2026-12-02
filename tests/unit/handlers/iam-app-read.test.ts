import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { DISCOVERY_WITHOUT_SERVER_DRIVEN, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const collection = '/sap/bc/adt/aps/cloud/iam/sia6';
const mime = 'application/vnd.sap.adt.blues.v1+xml';
const name = 'ZARC1_IAM_READ_TEST';
const definition = readFileSync(new URL('../../fixtures/sia6/definition.xml', import.meta.url), 'utf8');
const discovery = `<app:service xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom">
  <app:workspace><app:collection href="${collection}"><app:accept>${mime}</app:accept>
    <atom:category scheme="http://www.sap.com/aps/cloud/iam" term="sia6"/>
  </app:collection></app:workspace></app:service>`;

function discovered() {
  return mockResponse(200, discovery, { 'content-type': 'application/atomsvc+xml' });
}

function definitionResponse(body: string) {
  return mockResponse(200, body, { 'content-type': `${mime}; charset=utf-8` });
}

const config = { ...DEFAULT_CONFIG, allowWrites: true, minimalErrors: false };

describe('SAPRead SIA6', () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([undefined, 'auto', 'active'])(
    'returns metadata and the verbatim nested definition, version=%s',
    async (version) => {
      mockFetch.mockResolvedValueOnce(discovered()).mockResolvedValueOnce(definitionResponse(definition));

      const result = await handleToolCall(createClient(), { ...config, systemType: 'btp' }, 'SAPRead', {
        type: 'SIA6',
        name,
        version,
      });

      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]?.text ?? '')).toEqual({
        type: 'SIA6',
        name,
        package: 'ZDEMO_IAM_PKG',
        appType: 'EXT',
        definition,
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const [url, options] = mockFetch.mock.calls[1]!;
      expect(new URL(String(url)).pathname).toBe(`${collection}/zarc1_iam_read_test`);
      expect(new URL(String(url)).searchParams.has('version')).toBe(false);
      expect(new Headers(options?.headers).get('accept')).toBe(mime);
    },
  );

  it.each([`${collection}/`, `https://adt.example.invalid${collection}`])(
    'accepts the advertised collection spelling %s without following its URL',
    async (href) => {
      mockFetch.mockResolvedValueOnce(mockResponse(200, discovery.replace(collection, href)));
      mockFetch.mockResolvedValueOnce(definitionResponse(definition));

      const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name });

      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]?.text ?? '').definition).toBe(definition);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const objectUrl = new URL(String(mockFetch.mock.calls[1]?.[0]));
      expect(objectUrl.origin).toBe('http://sap:8000');
      expect(objectUrl.pathname).toBe(`${collection}/zarc1_iam_read_test`);
    },
  );

  it('uses one encoded segment and preserves empty containers and absent content fields', async () => {
    const body = `<sia6:sia6 xmlns:sia6="http://www.sap.com/iam/sia6" xmlns:adtcore="http://www.sap.com/adt/core"
        adtcore:type="SIA6" adtcore:name="/ARC1/DEMO_IAM"><sia6:content><sia6:services/>
        <sia6:auths/></sia6:content></sia6:sia6>`;
    mockFetch.mockResolvedValueOnce(discovered()).mockResolvedValueOnce(definitionResponse(body));

    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name: '/ARC1/DEMO_IAM' });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]?.text ?? '')).toEqual({
      type: 'SIA6',
      name: '/ARC1/DEMO_IAM',
      package: null,
      appType: null,
      definition: body,
    });
    expect(new URL(String(mockFetch.mock.calls[1]?.[0])).pathname).toContain(`${collection}/%2Farc1%2Fdemo_iam`);
  });

  it('returns the entire definition just below the response limit', async () => {
    const padding = 'x'.repeat(2 * 1024 * 1024 - Buffer.byteLength(definition) - 1024);
    const body = definition.replace('</sia6:content>', `<!--${padding}--></sia6:content>`);
    mockFetch.mockResolvedValueOnce(discovered()).mockResolvedValueOnce(definitionResponse(body));

    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]?.text ?? '').definition).toBe(body);
  });

  it.each([
    [{ version: 'inactive' }, 'active definition only'],
    [{ name: '../ZTEST' }, 'exact IAM app name'],
    [{ name: 'A'.repeat(121) }, 'exact IAM app name'],
    [{ action: 'diff' }, 'does not support action'],
    [{ format: 'editable' }, 'Omit format or use text'],
  ])('refuses %j without talking to SAP', async (input, message) => {
    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name, ...input });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    DISCOVERY_WITHOUT_SERVER_DRIVEN,
    discovery.replace('term="sia6"', 'term="other"'),
    discovery.replace(collection, 'https://adt.example.invalid/sap/bc/adt/other'),
  ])('requires the matching category on successful discovery', async (body) => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, body));

    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('does not advertise the IAM app collection');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('reports discovery overflow before requesting the definition', async () => {
    const body = discovery.replace('</app:service>', `<!--${'x'.repeat(2 * 1024 * 1024)}--></app:service>`);
    mockFetch.mockResolvedValueOnce(mockResponse(200, body, { 'content-type': 'application/atomsvc+xml' }));

    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Ask your SAP administrator to check the ADT discovery response.');
    expect(result.content[0]?.text).toContain('No IAM app definition was requested.');
    expect(result.content[0]?.text).not.toContain('Inspect the IAM app in SAP ADT');
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/sap/bc/adt/discovery']);
  });

  it.each([
    ['discovery', 403],
    ['object', 403],
    ['object', 404],
  ])('preserves %s HTTP %s separately from missing capability', async (stage, status) => {
    if (stage === 'object') mockFetch.mockResolvedValueOnce(discovered());
    mockFetch.mockResolvedValueOnce(mockResponse(status, 'SAP rejected this request'));

    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(String(status));
    expect(result.content[0]?.text).not.toContain('does not advertise');
    expect(mockFetch).toHaveBeenCalledTimes(stage === 'object' ? 2 : 1);
  });

  it.each([
    [mockResponse(200, '<html/>', { 'content-type': 'text/html' }), 'status 401'],
    [mockResponse(200, definition, { 'content-type': 'application/xml' }), 'Unexpected media type'],
    [definitionResponse('<sia6>'), 'Invalid XML'],
    [definitionResponse(definition.replace(name, 'ZOTHER_IAM')), 'identity does not match'],
    [
      definitionResponse('x'.repeat(2 * 1024 * 1024 + 1)),
      'Inspect the IAM app in SAP ADT. No partial definition was returned.',
    ],
  ])('refuses an unsuitable definition: %s', async (response, message) => {
    mockFetch.mockResolvedValueOnce(discovered()).mockResolvedValueOnce(response);

    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA6', name });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(message);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    { action: 'create', type: 'SIA6', name, package: '$TMP', source: definition },
    { action: 'update', type: 'SIA6', name, source: definition },
    { action: 'delete', type: 'SIA6', name },
    { action: 'batch_create', package: '$TMP', objects: [{ type: 'SIA6', name, source: definition }] },
  ])('rejects unsupported IAM app writes before SAP I/O ($action)', async (args) => {
    const result = await handleToolCall(createClient(), config, 'SAPWrite', args);

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(
      /Invalid arguments for SAPWrite|single-object create only|does not support source/,
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('SAPRead SIA1', () => {
  const cat = '/EXAMPLE/CAT_A';
  const catCollection = collection.replace('sia6', 'sia1');
  const catDiscovery = discovery.replaceAll('sia6', 'sia1');
  const xml = `<sia1:sia1 xmlns:sia1="http://www.sap.com/iam/sia1" xmlns:adtcore="http://www.sap.com/adt/core"
    adtcore:type="SIA1" adtcore:name="${cat}"><adtcore:packageRef adtcore:name="ZCAT"/>
    <sia1:content><sia1:businessCatalogID>${cat}</sia1:businessCatalogID><sia1:restrictions/>
    <sia1:publishStatus>u</sia1:publishStatus></sia1:content></sia1:sia1>`;
  beforeEach(() => vi.resetAllMocks());

  it.each([undefined, 'auto', 'active'])('reads one catalog definition, version=%s', async (version) => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, catDiscovery)).mockResolvedValueOnce(definitionResponse(xml));
    const r = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA1', name: cat, version });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(r.content[0]!.text)).toEqual({ type: 'SIA1', name: cat, package: 'ZCAT', definition: xml });
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/sap/bc/adt/discovery',
      `${catCollection}/%2Fexample%2Fcat_a`,
    ]);
    expect(new URL(String(mockFetch.mock.calls[1]![0])).searchParams.has('version')).toBe(false);
  });

  it.each([
    [discovery, undefined, 'does not advertise the business catalog'],
    [catDiscovery, definition, 'identity does not match'],
    [catDiscovery, xml.replace(cat, 'OTHER'), 'identity does not match'],
  ])('refuses a different collection or object', async (body, object, reason) => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, body));
    if (object) mockFetch.mockResolvedValueOnce(definitionResponse(object));
    const r = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA1', name: cat });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain(reason);
    expect(mockFetch).toHaveBeenCalledTimes(object ? 2 : 1);
  });

  it.each([
    ['SAPRead', { version: 'inactive' }],
    ['SAPRead', { name: '../CAT' }],
    ['SAPRead', { action: 'diff' }],
    ['SAPWrite', { action: 'create', package: '$TMP' }],
    ['SAPWrite', { action: 'update', source: xml }],
    ['SAPWrite', { action: 'delete' }],
    ['SAPWrite', { action: 'batch_create', package: '$TMP', objects: [{ type: 'SIA1', name: cat }] }],
  ] as const)('rejects %s %j before SAP I/O', async (tool, args) => {
    const r = await handleToolCall(createClient(), config, tool, { type: 'SIA1', name: cat, ...args });
    expect(r.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('SAPRead SIA7', () => {
  const name = '/ARC/CAT_0001';
  const advertised = discovery.replaceAll('sia6', 'sia7');
  const xml = `<sia7:sia7 xmlns:sia7="http://www.sap.com/iam/sia7" xmlns:adtcore="http://www.sap.com/adt/core"
     adtcore:type="SIA7" adtcore:name="${name}"><adtcore:packageRef adtcore:name="ZASSIGN"/>
     <sia7:content><sia7:businessCatalogAppAssignmentID>${name}</sia7:businessCatalogAppAssignmentID>
     <sia7:businessCatalogID>/ARC/CAT</sia7:businessCatalogID><sia7:appID>ZAPP_EXT</sia7:appID>
     <sia7:chipID>0007</sia7:chipID></sia7:content></sia7:sia7>`;
  beforeEach(() => vi.resetAllMocks());

  it('returns the IDs and package from the stored assignment', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, advertised)).mockResolvedValueOnce(definitionResponse(xml));
    const r = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA7', name });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(r.content[0]!.text)).toEqual({
      type: 'SIA7',
      name,
      assignmentId: name,
      catalogId: '/ARC/CAT',
      appId: 'ZAPP_EXT',
      package: 'ZASSIGN',
      definition: xml,
    });
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/sap/bc/adt/discovery',
      '/sap/bc/adt/aps/cloud/iam/sia7/%2Farc%2Fcat_0001',
    ]);
  });

  it.each([
    xml.replace('ZAPP_EXT', ''),
    xml.replace('>/ARC/CAT<', '><'),
    xml.replace(`>${name}<`, '>ANOTHER_ASSIGNMENT<'),
  ])('refuses incomplete or mismatched assignment content', async (body) => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, advertised)).mockResolvedValueOnce(definitionResponse(body));
    const r = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA7', name });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('missing or inconsistent assignment IDs');
  });

  it('requires its own discovery category', async () => {
    mockFetch.mockResolvedValueOnce(discovered());
    const r = await handleToolCall(createClient(), config, 'SAPRead', { type: 'SIA7', name });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain('does not advertise');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['SAPRead', { version: 'inactive' }],
    ['SAPRead', { name: '../ASSIGNMENT' }],
    ['SAPWrite', { action: 'create', package: '$TMP' }],
    ['SAPWrite', { action: 'update', source: xml }],
    ['SAPWrite', { action: 'delete' }],
    ['SAPWrite', { action: 'batch_create', package: '$TMP', objects: [{ type: 'SIA7', name }] }],
  ] as const)('rejects %s %j before SAP I/O', async (tool, args) => {
    const r = await handleToolCall(createClient(), config, tool, { type: 'SIA7', name, ...args });
    expect(r.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
