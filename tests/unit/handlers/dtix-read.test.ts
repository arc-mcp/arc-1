import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const PATH = '/sap/bc/adt/ddic/dtix/sources';
const DISCOVERY = '/sap/bc/adt/discovery';
const DISCOVERY_MIME = 'application/atomsvc+xml';
const METADATA_MIME = 'application/vnd.sap.adt.blues.v1+xml';
const DICTIONARY = 'http://www.sap.com/wbobj/dictionary';
const INDEX = '/EXAMPLE/IDX_ORDER';
const ENTITY = '/EXAMPLE/ORDER_ENTITY';
const OBJECT_PATH = `${PATH}/%2Fexample%2Fidx_order`;
const DDL = `@EndUserText.label: 'Example ''define index wrong on wrong'''
// define index wrong on wrong
-- define index wrong on wrong
/* define index wrong on wrong */
define index ${INDEX} on ${ENTITY} {
  OrderId
}
`;

const collection = (href: string, term: string, scheme = DICTIONARY) =>
  `<app:collection href="${href}"><app:accept>${METADATA_MIME}</app:accept><atom:category term="${term}" scheme="${scheme}"/></app:collection>`;
const classic = collection('/sap/bc/adt/ddic/db/indexes', 'tabldti');
const extension = collection('/sap/bc/adt/ddic/extensionindexes', 'xinxdtx');
const discovery = (entry = collection(PATH, 'dtixdf')) =>
  `<app:service xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom"><app:workspace>${classic}${extension}${entry}</app:workspace></app:service>`;
function metadata({ name = INDEX, type = 'DTIX/DF', version = 'active', packageName = 'ZDEMO' } = {}) {
  return `<blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" xmlns:adtcore="http://www.sap.com/adt/core" xmlns:atom="http://www.w3.org/2005/Atom" adtcore:name="${name}" adtcore:type="${type}" adtcore:version="${version}">
  <adtcore:packageRef adtcore:name="${packageName}"/>
  <atom:link rel="http://www.sap.com/adt/relations/source" type="text/plain" href="https://outside.invalid/sap/bc/adt/other"/>
  <atom:link rel="http://www.sap.com/adt/relations/source" type="text/html" href="source/main"/>
</blue:blueSource>`;
}

function mockBackend({
  discoveryBody = discovery(),
  discoveryMime = DISCOVERY_MIME,
  properties = metadata(),
  propertiesMime = METADATA_MIME,
  source = DDL,
  sourceMime = 'text/plain; charset=utf-8',
  sourceStatus = 200,
} = {}) {
  const seen: Array<{ path: string; accept: string | null; redirect?: string }> = [];
  mockFetch.mockImplementation(async (url, init) => {
    const request = new URL(String(url));
    expect(request.origin).toBe('http://sap:8000');
    const headers = new Headers(init.headers);
    const version = request.searchParams.get('version');
    seen.push({
      path: `${request.pathname}${version ? `?version=${version}` : ''}`,
      accept: headers.get('Accept'),
      redirect: init.redirect,
    });
    if (request.pathname === DISCOVERY) return mockResponse(200, discoveryBody, { 'content-type': discoveryMime });
    if (request.pathname === OBJECT_PATH) return mockResponse(200, properties, { 'content-type': propertiesMime });
    if (request.pathname === `${OBJECT_PATH}/source/main`)
      return mockResponse(sourceStatus, source, {
        'content-type': sourceMime,
        Location: 'https://outside.invalid/source',
      });
    throw new Error('Unexpected request in DTIX test');
  });
  return seen;
}

const read = (args = {}, config = DEFAULT_CONFIG) =>
  handleToolCall(createClient(), config, 'SAPRead', { type: 'DTIX/DF', name: INDEX, ...args });

describe('SAPRead DTIX/DF', () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([undefined, 'active', 'auto'])('pins %s to the verified active DDL resource', async (version) => {
    const calls = mockBackend();
    const result = await read(version ? { version } : {}, { ...DEFAULT_CONFIG, systemType: 'btp' });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text!)).toEqual({
      type: 'DTIX/DF',
      name: INDEX,
      package: 'ZDEMO',
      version: 'active',
      ownerEntity: ENTITY,
      source: DDL,
    });
    expect(calls).toEqual([
      { path: DISCOVERY, accept: DISCOVERY_MIME, redirect: 'manual' },
      { path: `${OBJECT_PATH}?version=active`, accept: METADATA_MIME, redirect: 'manual' },
      { path: `${OBJECT_PATH}/source/main?version=active`, accept: 'text/plain', redirect: 'manual' },
    ]);
  });

  it.each([`${PATH}/`, `http://sap:8000${PATH}`, `https://discovery-alias.invalid${PATH}/`])(
    'recognizes discovery href %s while keeping all requests on the configured target',
    async (href) => {
      const calls = mockBackend({ discoveryBody: discovery(collection(href, 'dtixdf')) });
      const result = await read();
      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]!.text!)).toMatchObject({
        name: INDEX,
        ownerEntity: ENTITY,
        version: 'active',
      });
      expect(calls.map(({ path, redirect }) => [path, redirect])).toEqual([
        [DISCOVERY, 'manual'],
        [`${OBJECT_PATH}?version=active`, 'manual'],
        [`${OBJECT_PATH}/source/main?version=active`, 'manual'],
      ]);
    },
  );

  it.each([
    '',
    collection(PATH, 'tabldti'),
    collection(PATH, 'dtixdf', 'https://outside.invalid'),
    collection('/sap/bc/adt/ddic/db/indexes', 'dtixdf'),
    collection(`https://outside.invalid${PATH}/other`, 'dtixdf'),
    collection(`https://outside.invalid/unrelated${PATH}`, 'dtixdf'),
    collection(`file://${PATH}`, 'dtixdf'),
  ])('requires the exact category, scheme and collection (%s)', async (entry) => {
    const calls = mockBackend({ discoveryBody: discovery(entry) });
    expect((await read()).content[0]?.text).toContain('requires the native dtixdf category');
    expect(calls.map((request) => request.path)).toEqual([DISCOVERY]);
  });

  it('stops at discovery when valid discovery XML has an unexpected media type', async () => {
    const calls = mockBackend({ discoveryMime: 'application/xml' });
    const result = await read();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('SAP did not return ADT discovery XML');
    expect(calls.map((request) => request.path)).toEqual([DISCOVERY]);
  });

  it('stops at discovery when the discovery body is empty', async () => {
    const calls = mockBackend({ discoveryBody: '' });
    const result = await read();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('SAP did not return an ADT discovery document');
    expect(calls.map((request) => request.path)).toEqual([DISCOVERY]);
  });

  it.each([
    { version: 'inactive' },
    { action: 'diff' },
    { format: 'editable' },
    { name: '../INDEX' },
    { name: 'INDEX?version=inactive' },
    { name: 'A'.repeat(31) },
  ])('refuses inputs outside the active entity-index read before I/O (%j)', async (args) => {
    expect((await read(args)).isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    { type: 'TABL/DTI' },
    { type: 'XINX/DTX' },
    { name: 'ZOTHER' },
    { packageName: '' },
    { version: 'inactive' },
    { version: '' },
  ])('refuses invalid properties before requesting source (%j)', async (invalid) => {
    const calls = mockBackend({ properties: metadata(invalid) });
    expect((await read()).isError).toBe(true);
    expect(calls.map((request) => request.path)).toEqual([DISCOVERY, `${OBJECT_PATH}?version=active`]);
  });

  it('stops at properties when matching metadata has an unexpected media type', async () => {
    const calls = mockBackend({ propertiesMime: 'application/xml' });
    const result = await read();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('SAP did not return matching DTIX/DF metadata');
    expect(calls.map((request) => request.path)).toEqual([DISCOVERY, `${OBJECT_PATH}?version=active`]);
  });

  it.each([
    { sourceMime: 'text/html' },
    { sourceMime: 'application/json' },
    { source: ' ' },
    { source: 'define index WRONG_INDEX on ZENTITY { OrderId }' },
    { sourceStatus: 302 },
  ])('checks the source response and identity (%j)', async (invalid) => {
    const calls = mockBackend(invalid);
    expect((await read()).isError).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it.each(['DTIX', 'DTIX/DF'])('admits %s to no write or activation path', async (type) => {
    const base = { type, name: INDEX };
    const config = { ...DEFAULT_CONFIG, allowWrites: true, allowedPackages: ['ZDEMO'] };
    for (const [tool, args] of [
      ['SAPWrite', { action: 'update', ...base, source: DDL }],
      [
        'SAPWrite',
        { action: 'batch_create', objects: [{ ...base, package: 'ZDEMO', description: 'Demo', source: DDL }] },
      ],
      ['SAPActivate', base],
      ['SAPActivate', { objects: [{ type: 'CLAS', name: 'ZCL_DEMO' }, base] }],
    ] as const) {
      expect((await handleToolCall(createClient(), config, tool, args)).isError).toBe(true);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
