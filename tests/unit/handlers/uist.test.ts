import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { isDiscoveryRequest, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { parseXml } = await import('../../../src/adt/xml-parser.js');

const collection = '/sap/bc/adt/fiori/uisttop';
const path = `${collection}/zexample_space`;
const sourcePath = `${path}/source/main`;
const name = 'ZEXAMPLE_SPACE';
const type = 'UIST/TOP';
const transport = 'DEVK900001';
const blues = 'application/vnd.sap.adt.blues.v2+xml';
const source = {
  formatVersion: '1',
  header: { description: 'Example space', originalLanguage: 'en' },
  generalInformation: { title: 'R&D <Examples> "UI"', sortPriority: 90 },
  pages: [{ name: 'ZEXAMPLE_PAGE_B' }, { name: 'ZEXAMPLE_PAGE_A' }],
};
const discovery = (href: string) =>
  `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace><app:collection href="${href}"><app:accept>${blues}</app:accept></app:collection></app:workspace></app:service>`;
const metadata = (version: string, pkg: string) =>
  `<blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="${name}" adtcore:type="${type}" adtcore:version="${version}"><adtcore:packageRef adtcore:name="${pkg}"/></blue:blueSource>`;
const mutations = () => mockFetch.mock.calls.filter(([, init]) => ['POST', 'PUT', 'DELETE'].includes(init?.method));
const args = { type, name };

function backend({
  href = collection,
  version = 'active',
  pkg = 'ZEXAMPLE',
  activation = '<messages><properties activationExecuted="true"/></messages>',
} = {}) {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const target = new URL(String(url));
    if (init?.method === 'HEAD') return mockResponse(200, '', { 'x-csrf-token': 'T' });
    if (isDiscoveryRequest(url)) return mockResponse(200, discovery(href), { 'x-csrf-token': 'T' });
    if (init?.method === 'GET' && target.pathname === path) return mockResponse(200, metadata(version, pkg));
    if (init?.method === 'GET' && target.pathname === sourcePath) return mockResponse(200, JSON.stringify(source));
    if (init?.method === 'POST' && target.pathname === collection) return mockResponse(201, metadata('inactive', pkg));
    if (target.searchParams.get('_action') === 'LOCK')
      return mockResponse(200, `<DATA><LOCK_HANDLE>L1</LOCK_HANDLE><CORRNR>${transport}</CORRNR></DATA>`);
    if (target.searchParams.get('_action') === 'UNLOCK' || init?.method === 'PUT') return mockResponse(200, '');
    if (init?.method === 'POST' && target.pathname === '/sap/bc/adt/activation') return mockResponse(200, activation);
    return mockResponse(404, '');
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  backend();
});

it('reads ordered pages and explicitly checks the version on the canonical resource', async () => {
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { ...args, version: 'active' });
  expect(result.isError).toBeUndefined();
  expect(JSON.parse(result.content[0]!.text!)).toMatchObject({ type, version: 'active', package: 'ZEXAMPLE', source });
  expect(
    mockFetch.mock.calls
      .map(([url]) => new URL(String(url)))
      .filter((url) => url.pathname.startsWith(path))
      .map((url) => [url.pathname, url.searchParams.get('version')]),
  ).toEqual([
    [path, 'active'],
    [sourcePath, 'active'],
  ]);

  mockFetch.mockClear();
  backend({ version: 'inactive' });
  const missingActive = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
    ...args,
    version: 'active',
  });
  expect(missingActive.isError).toBe(true);
  expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/source/main'))).toBe(false);
});

it('reads the canonical space resource with a warm parent-only discovery map', async () => {
  const parent = '/sap/bc/adt/fiori';
  const client = createClient();
  client.http.setDiscoveryMap(new Map([[parent, [blues]]]));
  backend({ href: parent });

  const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', args);

  expect(result.isError).toBeUndefined();
  expect(JSON.parse(result.content[0]?.text ?? '')).toMatchObject({ type, source });
  expect(mockFetch.mock.calls.map(([url, request]) => [request.method, new URL(url).pathname])).toEqual([
    ['GET', path],
    ['GET', sourcePath],
  ]);
});

it('creates the TOP subtype in the declared transport and saves JSON with exact page order under lock', async () => {
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    ...args,
    action: 'create',
    package: 'ZEXAMPLE',
    transport,
    source: JSON.stringify(source),
  });
  expect(result.isError, result.content[0]?.text).toBeUndefined();
  expect(result.content[0]?.text).toContain('SAPActivate');
  const changes = mutations();
  expect(changes.map(([, request]) => request?.method)).toEqual(['POST', 'POST', 'PUT', 'POST']);
  const [create, lock, put, unlock] = changes;
  expect(new URL(String(create![0])).pathname).toBe(collection);
  expect(new URL(String(create![0])).searchParams.get('corrNr')).toBe(transport);
  expect(create![1].headers['Content-Type']).toBe(blues);
  const xml = parseXml(String(create![1].body));
  const blue = xml.blueSource as {
    '@_type': string;
    additionalCreationProperties: { content: { '#text': string; '@_type': string } };
  };
  expect(blue['@_type']).toBe(type);
  expect(blue.additionalCreationProperties.content['@_type']).toBe(
    'application/vnd.sap.adt.objecttype.new.content.additional.v1+json',
  );
  expect(JSON.parse(blue.additionalCreationProperties.content['#text'])).toEqual({
    title: source.generalInformation.title,
  });
  expect(new URL(String(lock![0])).searchParams.get('_action')).toBe('LOCK');
  expect(new URL(String(put![0])).pathname).toBe(sourcePath);
  expect(new URL(String(put![0])).searchParams.get('corrNr')).toBe(transport);
  expect(put![1].headers['Content-Type']).toBe('application/json');
  expect(JSON.parse(String(put![1].body))).toEqual(source);
  expect(new URL(String(unlock![0])).searchParams.get('_action')).toBe('UNLOCK');
});

it.each([undefined, '', '  ', 42, 'x'.repeat(101)])(
  'rejects invalid wizard title %j before mutation',
  async (title) => {
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      ...args,
      action: 'create',
      source: JSON.stringify({ ...source, generalInformation: { title } }),
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('title');
    expect(mutations()).toHaveLength(0);
  },
);

it.each([
  { action: 'create', trailing: '' },
  { action: 'update', trailing: '' },
  { action: 'create', trailing: ' ' },
  { action: 'update', trailing: ' ' },
])(
  'rejects duplicate assignments with trailing "$trailing" before $action can mutate SAP',
  async ({ action, trailing }) => {
    const page = source.pages[0]!;
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      ...args,
      action,
      source: JSON.stringify({ ...source, pages: [page, { name: page.name + trailing }] }),
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('duplicate page assignment');
    expect(mutations()).toHaveLength(0);
  },
);

it('leaves letter-case differences for SAP to check', async () => {
  const page = source.pages[0]!;
  const candidate = { ...source, pages: [page, { name: page.name.toLowerCase() }] };
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    ...args,
    action: 'update',
    source: JSON.stringify(candidate),
  });
  expect(result.isError).toBeUndefined();
  const put = mutations().find(([, request]) => request?.method === 'PUT');
  expect(JSON.parse(String(put?.[1].body))).toEqual(candidate);
});

it.each(['update', 'delete', 'activate'])('checks the real package before %s', async (action) => {
  const client = createClient();
  const result = await handleToolCall(
    client.withSafety({ ...client.safety, allowedPackages: ['ZOTHER'] }),
    DEFAULT_CONFIG,
    action === 'activate' ? 'SAPActivate' : 'SAPWrite',
    action === 'activate' ? args : { ...args, action, package: 'ZOTHER', source: JSON.stringify(source) },
  );
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('ZEXAMPLE');
  expect(mutations()).toHaveLength(0);
});

it('refuses batch creation and activation without a SAP request', async () => {
  for (const [tool, input] of [
    ['SAPWrite', { action: 'batch_create', objects: [{ ...args, package: 'ZEXAMPLE' }] }],
    ['SAPActivate', { objects: [args] }],
  ] as const) {
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, tool, input);
    expect(result.isError).toBe(true);
  }
  expect(mockFetch).not.toHaveBeenCalled();
});

it('refuses a type absent from loaded SAP discovery', async () => {
  backend({ href: '/sap/bc/adt/ddic/desd' });
  for (const [tool, input] of [
    ['SAPRead', args],
    ['SAPWrite', { ...args, action: 'delete' }],
    ['SAPActivate', args],
  ] as const) {
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, tool, input);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('does not advertise ADT support');
  }
  expect(mutations()).toHaveLength(0);
});

it.each([
  ['E', 'The specified page does not exist', 'Errors:', true],
  ['E', 'The page is already assigned', 'Errors:', true],
  ['W', 'The referenced page has an inactive version', 'Warnings:', false],
])('preserves the SAP activation diagnostic for %s %s', async (severity, message, heading, failed) => {
  backend({ activation: `<messages><msg type="${severity}" shortText="${message}"/></messages>` });
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', args);
  expect(Boolean(result.isError)).toBe(failed);
  expect(result.content[0]?.text).toContain(heading);
  expect(result.content[0]?.text).toContain(message);
  const request = mutations().find(([url]) => new URL(String(url)).pathname === '/sap/bc/adt/activation');
  expect(String(request?.[1].body)).toContain(`adtcore:uri="${path}"`);
});
