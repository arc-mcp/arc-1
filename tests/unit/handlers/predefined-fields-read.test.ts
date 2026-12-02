import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const collection = '/sap/bc/adt/predefinedfields/objects';
const accept = 'application/vnd.sap.adt.blues.v1+xml';
const name = '/EXAMPLE/ENABLING';
const objectPath = `${collection}/%2Fexample%2Fenabling`;
const source = {
  formatVersion: '1',
  header: { description: 'Example enabling' },
  persistence: { databaseTable: 'ZEXAMPLE_TABLE', persistenceInclude: '', fieldPrefix: '' },
  predefinedFields: [{ name: 'ZZ_EXAMPLE', type: 'character', length: 10 }],
  relatedViewEntities: [{ viewEntity: 'ZEXAMPLE_VIEW', baseObjectAlias: 'BASE', viewExtension: 'ZEXAMPLE_EXT' }],
  serviceConsumptionModels: [{ modelName: 'ZEXAMPLE_MODEL', entitySetName: 'Examples' }],
};

function metadata(version: string) {
  return `<blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="${name}" adtcore:type="PCFN/PCF" adtcore:version="${version}">
    <adtcore:packageRef adtcore:name="ZEXAMPLE_PACKAGE"/>
  </blue:blueSource>`;
}

function backend({
  href = collection,
  metadataBody = metadata('inactive'),
  metadataHeaders = {},
  sourceBody = JSON.stringify(source),
  sourceMedia = 'application/json; charset=utf-8',
  metadataStatus = 200,
} = {}) {
  mockFetch.mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/sap/bc/adt/discovery') {
      return mockResponse(
        200,
        `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace><app:collection href="${href}"><app:accept>${accept}</app:accept></app:collection></app:workspace></app:service>`,
      );
    }
    if (path === objectPath) return mockResponse(metadataStatus, metadataBody, metadataHeaders);
    if (path === `${objectPath}/source/main`) return mockResponse(200, sourceBody, { 'content-type': sourceMedia });
    throw new Error('Unexpected ADT request');
  });
}

const read = (args: Record<string, unknown> = {}) =>
  handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PCFN', name, ...args });

beforeEach(() => vi.resetAllMocks());

it.each([
  { type: 'PCFN', version: 'active' as const },
  { type: 'PCFN/PCF', version: 'inactive' as const },
  { type: 'PCFN', version: 'auto' as const },
  { type: 'PCFN', version: undefined },
])('keeps native metadata and source for $type version=$version', async ({ type, version }) => {
  const expectedVersion = version === 'active' ? 'active' : 'inactive';
  backend({ metadataBody: metadata(expectedVersion) });
  const result = await read({ type, version });
  expect(result.isError).toBeUndefined();
  expect(JSON.parse(result.content[0]!.text!)).toEqual({
    name,
    type: 'PCFN/PCF',
    version: expectedVersion,
    package: 'ZEXAMPLE_PACKAGE',
    source,
  });
  const requests = mockFetch.mock.calls.map(([url, opts]) => ({
    path: new URL(url).pathname,
    version: new URL(url).searchParams.get('version'),
    method: opts.method,
    accept: opts.headers.Accept,
  }));
  const selection = version === 'auto' || version === undefined ? null : version;
  expect(requests).toEqual([
    { path: '/sap/bc/adt/discovery', version: null, method: 'GET', accept: 'application/atomsvc+xml' },
    { path: objectPath, version: selection, method: 'GET', accept },
    { path: `${objectPath}/source/main`, version: selection, method: 'GET', accept: 'application/json' },
  ]);
});

it('refuses a release that omits the collection', async () => {
  backend({ href: '/sap/bc/adt/ddic/desd' });
  const result = await read();
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('does not advertise ADT support');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('refuses a substituted version before fetching source', async () => {
  backend({ metadataBody: metadata('active') });
  const result = await read({ version: 'inactive' });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('Cannot confirm inactive version');
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it('refuses the generic diff action before resolving an ADT path', async () => {
  const result = await read({ action: 'diff' });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('read version="active" and version="inactive" separately');
  expect(mockFetch).not.toHaveBeenCalled();
});

it.each([
  { fixture: { metadataStatus: 404 }, error: '404', requests: 2 },
  { fixture: { metadataBody: '<html/>' }, error: 'unexpected metadata', requests: 2 },
  {
    fixture: { metadataBody: metadata('inactive').replace(name, '/EXAMPLE/OTHER') },
    error: 'name or type',
    requests: 2,
  },
  {
    fixture: { metadataBody: metadata('inactive').replace('ZEXAMPLE_PACKAGE', '') },
    error: 'valid package',
    requests: 2,
  },
  {
    fixture: { metadataBody: metadata('inactive').replace('ZEXAMPLE_PACKAGE', 'Z/EXAMPLE') },
    error: 'valid package',
    requests: 2,
  },
  { fixture: { metadataBody: metadata('current') }, error: 'active or inactive version', requests: 2 },
  { fixture: { sourceBody: '<html/>' }, error: 'invalid JSON source', requests: 3 },
  { fixture: { sourceMedia: 'text/plain' }, error: 'unexpected media type', requests: 3 },
  { fixture: { sourceBody: '{"arbitrary":true}' }, error: 'unexpected JSON source structure', requests: 3 },
  {
    fixture: { sourceBody: JSON.stringify({ ...source, persistence: {} }) },
    error: 'unexpected JSON source structure',
    requests: 3,
  },
])('refuses $error without returning backend content', async ({ fixture, error, requests }) => {
  backend(fixture);
  const result = await read();
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain(error);
  expect(result.content[0]?.text).not.toContain('<html/>');
  expect(mockFetch).toHaveBeenCalledTimes(requests);
});

it('blocks an oversized metadata response before fetching source', async () => {
  backend({ metadataHeaders: { 'content-length': String(2 * 1024 * 1024 + 1) } });
  const result = await read();
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('response exceeded');
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it('shares a cumulative decoded byte limit across metadata and source', async () => {
  const documentBytes = 1100 * 1024;
  backend({
    metadataBody: metadata('inactive').padEnd(documentBytes),
    sourceBody: JSON.stringify(source).padEnd(documentBytes),
  });
  const result = await read();
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('response exceeded');
  expect(result.content[0]?.text).toContain('Inspect the predefined field enabling in SAP ADT');
  expect(result.content[0]?.text).not.toContain('maxRows');
  expect(mockFetch).toHaveBeenCalledTimes(3);
});

it.each(['', '..', 'Z*', 'Z'.repeat(31), 'ZEXAMPLE\n'])(
  'rejects invalid object name %j before ADT I/O',
  async (invalidName) => {
    const result = await read({ name: invalidName });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('requires an exact ABAP object name');
    expect(mockFetch).not.toHaveBeenCalled();
  },
);

it.each([
  { type: 'PCFN', systemType: 'onprem' as const },
  { type: 'PCFN/PCF', systemType: 'btp' as const },
])('keeps $type out of mutations including mixed batches on $systemType', async ({ type, systemType }) => {
  const client = createClient();
  const config = { ...DEFAULT_CONFIG, allowWrites: true, systemType };
  const object = { type, name: 'ZEXAMPLE' };
  for (const action of ['create', 'update', 'delete']) {
    const result = await handleToolCall(client, config, 'SAPWrite', { action, ...object, source: '{}' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Invalid arguments for SAPWrite');
  }
  const batchWrite = await handleToolCall(client, config, 'SAPWrite', {
    action: 'batch_create',
    objects: [{ type: 'CLAS', name: 'ZCL_EXAMPLE' }, object],
  });
  expect(batchWrite.isError).toBe(true);
  expect(batchWrite.content[0]?.text).toContain('Invalid arguments for SAPWrite');
  for (const input of [object, { objects: [{ type: 'DESD', name: 'ZEXAMPLE_SCHEMA' }, object] }]) {
    const result = await handleToolCall(client, config, 'SAPActivate', input);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('does not support object type');
  }
  expect(mockFetch).not.toHaveBeenCalled();
});
