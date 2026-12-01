import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { btp, onprem } from './handler-test-config.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/sdo/tran-${name}`, import.meta.url), 'utf8');
const discovery = fixture('discovery.xml');
const metadata = fixture('metadata.xml');
const source = fixture('source.json');
const discoveryPath = '/sap/bc/adt/discovery';
const collectionPath = '/sap/bc/adt/aps/iam/tran';
const objectPath = `${collectionPath}/zexample_tran`;
const args = { type: 'TRAN', name: 'ZEXAMPLE_TRAN', include: 'transaction_definition' };
const discoveryMedia = 'application/atomsvc+xml';
const bluesMedia = 'application/vnd.sap.adt.blues.v2+xml';
const jsonMedia = 'application/json';

const paths = () => mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname);
const respond = (body: string, media: string, status = 200) =>
  mockFetch.mockResolvedValueOnce(mockResponse(status, body, { 'content-type': media }));

beforeEach(() => vi.resetAllMocks());

it.each([
  collectionPath,
  `${collectionPath}/`,
  `https://backend.example.invalid${collectionPath}`,
  `https://backend.example.invalid${collectionPath}/`,
])('returns exact BTP JSON for advertised href %s on the configured target', async (href) => {
  respond(discovery.replace(collectionPath, href), discoveryMedia);
  respond(metadata, bluesMedia);
  respond(source, `${jsonMedia}; charset=utf-8`);

  const result = await handleToolCall(createClient(), btp(), 'SAPRead', { ...args, type: 'TRAN/T' });

  expect(result.isError, result.content[0]?.text).toBeUndefined();
  expect(JSON.parse(result.content[0]!.text!)).toEqual({
    name: 'ZEXAMPLE_TRAN',
    type: 'TRAN/T',
    description: 'Example dialog transaction',
    version: 'active',
    package: 'ZEXAMPLE_PACKAGE',
    source,
  });
  expect(paths()).toEqual([discoveryPath, objectPath, `${objectPath}/source/main`]);
  expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).origin)).toEqual(Array(3).fill('http://sap:8000'));
  expect(
    mockFetch.mock.calls.map(([url, opts]) => [
      opts.method,
      new Headers(opts.headers).get('accept'),
      new URL(String(url)).searchParams.has('version'),
    ]),
  ).toEqual([
    ['GET', discoveryMedia, false],
    ['GET', bluesMedia, false],
    ['GET', jsonMedia, false],
  ]);
});

it.each([
  discovery.replace('term="trant"', 'term="other"'),
  discovery.replace('http://www.sap.com/wbobj/trant', 'http://www.sap.com/wbobj/wrong'),
  discovery.replace(collectionPath, `https://backend.example.invalid${collectionPath}/schema`),
  discovery.replace(collectionPath, `https://backend.example.invalid/prefix${collectionPath}/`),
])('stops at discovery when collection path, scheme or category does not match', async (body) => {
  respond(body, discoveryMedia);
  const result = await handleToolCall(createClient(), onprem(), 'SAPRead', args);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toMatch(/trant/i);
  expect(paths()).toEqual([discoveryPath]);
});

it('refuses discovery that splits the TRAN path and category across collections', async () => {
  respond(fixture('discovery-split-collections.xml'), discoveryMedia);
  const result = await handleToolCall(createClient(), btp(), 'SAPRead', args);

  expect(paths()).toEqual([discoveryPath]);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('SAP ADT discovery does not advertise trant');
});

it.each([
  metadata.replace('type="TRAN/T"', 'type="PROG/P"'),
  metadata.replace('name="ZEXAMPLE_TRAN"', 'name="ZOTHER_TRAN"'),
  metadata.replace('version="active"', 'version="inactive"'),
  metadata.replaceAll('zexample_tran/source/main', 'zother_tran/source/main'),
  metadata.replaceAll('zexample_tran/source/main', '//example.invalid/zexample_tran/source/main'),
])('refuses unmatched native metadata or a link outside the confirmed transaction', async (body) => {
  respond(discovery, discoveryMedia);
  respond(body, bluesMedia);
  const result = await handleToolCall(createClient(), btp(), 'SAPRead', args);
  expect(result.isError).toBe(true);
  expect(paths()).toEqual([discoveryPath, objectPath]);
});

it.each([
  ['{}', 'text/html'],
  ['{', jsonMedia],
  ['[]', jsonMedia],
  [' '.repeat(1024 * 1024), jsonMedia],
])('refuses unexpected, invalid, or oversized native source', async (body, media) => {
  respond(discovery, discoveryMedia);
  respond(metadata, bluesMedia);
  respond(body, media);
  const result = await handleToolCall(createClient(), btp(), 'SAPRead', args);
  expect(result.isError).toBe(true);
  expect(paths()).toEqual([discoveryPath, objectPath, `${objectPath}/source/main`]);
});

it.each([
  '{}',
  '{"messages":[{"severity":"error"}]}',
  '{"formatVersion":"1","generalInformation":{"transactionType":"dialogTransaction"}}',
  '{"formatVersion":"1","header":{},"generalInformation":{}}',
  '{"formatVersion":"1","header":{},"generalInformation":{"transactionType":42}}',
  '{"formatVersion":"1","header":{},"generalInformation":{"transactionType":"unknown"}}',
  '{"formatVersion":"2","header":{},"generalInformation":{"transactionType":"dialogTransaction"}}',
])('rejects well-formed JSON without the SAP transaction envelope', async (body) => {
  respond(discovery, discoveryMedia);
  respond(metadata, bluesMedia);
  respond(body, jsonMedia);
  const result = await handleToolCall(createClient(), btp(), 'SAPRead', args);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('native transaction definition format');
  expect(paths()).toEqual([discoveryPath, objectPath, `${objectPath}/source/main`]);
});

it.each(['ooTransaction', 'parameterTransaction', 'reportTransaction', 'variantTransaction'])(
  'preserves a format-version 1 %s definition and additional fields',
  async (transactionType) => {
    const otherSource = JSON.stringify({
      formatVersion: '1',
      header: {},
      generalInformation: { transactionType },
      other: true,
    });
    respond(discovery, discoveryMedia);
    respond(metadata, bluesMedia);
    respond(otherSource, jsonMedia);
    const result = await handleToolCall(createClient(), btp(), 'SAPRead', args);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text!).source).toBe(otherSource);
  },
);

it.each([403, 404])('preserves native metadata failure HTTP %s without falling back to VIT', async (status) => {
  respond(discovery, discoveryMedia);
  respond('SAP denied the object read', 'application/xml', status);
  const result = await handleToolCall(createClient(), btp(), 'SAPRead', args);
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain(String(status));
  expect(paths()).toEqual([discoveryPath, objectPath]);
});

it.each([
  { include: undefined },
  { include: 'source' },
  { version: 'inactive' },
  { action: 'diff' },
  { name: '../ZEXAMPLE_TRAN' },
  { name: 'ZEXAMPLE_TRAN\n' },
  { name: 'Z'.repeat(21) },
])('refuses unavailable BTP modes and invalid definition arguments before SAP', async (overrides) => {
  const result = await handleToolCall(createClient(), btp(), 'SAPRead', { ...args, ...overrides });
  expect(result.isError).toBe(true);
  expect(mockFetch).not.toHaveBeenCalled();
});

it('encodes a namespaced transaction as one path segment', async () => {
  const name = '/EXAMPLE/TRANSACTION';
  const encoded = encodeURIComponent(name.toLowerCase());
  respond(discovery, discoveryMedia);
  respond(metadata.replace('ZEXAMPLE_TRAN', name).replaceAll('zexample_tran', encoded), bluesMedia);
  respond(source, jsonMedia);
  const result = await handleToolCall(createClient(), btp(), 'SAPRead', { ...args, name });
  expect(result.isError).toBeUndefined();
  expect(paths()).toEqual([
    discoveryPath,
    `/sap/bc/adt/aps/iam/tran/${encoded}`,
    `/sap/bc/adt/aps/iam/tran/${encoded}/source/main`,
  ]);
});

it.each([onprem, btp])('keeps TRAN out of single and batch create', async (config) => {
  const object = { type: 'TRAN/T', name: args.name, package: '$TMP', source: '{}' };
  for (const input of [
    { action: 'create', ...object },
    { action: 'batch_create', objects: [object] },
  ]) {
    const result = await handleToolCall(createClient(), config({ allowWrites: true }), 'SAPWrite', input);
    expect(result.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  }
});
