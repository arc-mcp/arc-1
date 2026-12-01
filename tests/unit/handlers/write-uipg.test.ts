import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { parseXml } from '../../../src/adt/xml-parser.js';
import type { CachingLayer } from '../../../src/cache/caching-layer.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { isDiscoveryRequest, mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const collection = '/sap/bc/adt/fiori/uipgtyp';
const blues = 'application/vnd.sap.adt.blues.v2+xml';
const name = '/EXAMPLE/PAGE';
const page = `${collection}/%2Fexample%2Fpage`;
const title = '  Page & "Quoted" <Title>';
const content = {
  formatVersion: '1',
  header: { description: 'Example page', originalLanguage: 'en' },
  generalInformation: { title },
  sections: [{ id: 'FIRST' }, { id: 'SECOND' }],
};
const source = JSON.stringify(content);
const schema = {
  type: 'object',
  required: ['formatVersion', 'header', 'generalInformation'],
  properties: {
    formatVersion: { type: 'string', const: '1' },
    header: { type: 'object' },
    generalInformation: {
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string', maxLength: 100 } },
    },
    sections: {
      type: 'array',
      items: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    },
  },
};
const core = 'http://www.sap.com/adt/core';
const discovery = (href: string) =>
  `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace><app:collection href="${href}"><app:accept>${blues}</app:accept></app:collection></app:workspace></app:service>`;

function backend(
  options: { putStatus?: number; schemaStatus?: number; version?: 'active' | 'inactive'; discoveryHref?: string } = {},
): void {
  mockFetch.mockImplementation(async (url: string, request: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    const method = request.method ?? 'GET';
    if (method === 'HEAD') return mockResponse(200, '', { 'x-csrf-token': 'TEST-CSRF' });
    if (isDiscoveryRequest(url)) {
      return mockResponse(200, discovery(options.discoveryHref ?? collection), { 'x-csrf-token': 'TEST-CSRF' });
    }
    if (pathname === `${collection}/$schema` || pathname === `${page}/schema`) {
      return mockResponse(options.schemaStatus ?? 200, JSON.stringify(schema));
    }
    if (pathname === page && searchParams.get('_action') === 'LOCK') {
      return mockResponse(200, '<asx:abap><LOCK_HANDLE>TEST-LOCK</LOCK_HANDLE><CORRNR>TESTK90001</CORRNR></asx:abap>');
    }
    if (pathname === page && searchParams.get('_action') === 'UNLOCK') return mockResponse(200, '');
    if (pathname === page && method === 'GET') {
      return mockResponse(
        200,
        `<blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" xmlns:adtcore="${core}" adtcore:name="${name}" adtcore:type="UIPG/TYP" adtcore:version="${options.version ?? 'active'}"><adtcore:packageRef adtcore:name="ZEXAMPLE"/></blue:blueSource>`,
      );
    }
    if (pathname === `${page}/source/main`) {
      return method === 'PUT' ? mockResponse(options.putStatus ?? 200, '') : mockResponse(200, source);
    }
    if (pathname === collection && method === 'POST') return mockResponse(201, '');
    if (pathname === '/sap/bc/adt/activation' && method === 'POST') {
      return mockResponse(200, '<activationResult executed="true"/>');
    }
    return mockResponse(500, 'Unexpected test request');
  });
}

function calls() {
  return mockFetch.mock.calls.map(([url, request]) => ({
    url: new URL(url),
    method: request.method,
    body: request.body,
    headers: request.headers,
  }));
}

const write = (args: Record<string, unknown> = {}) =>
  handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    type: 'UIPG',
    name,
    action: 'create',
    package: 'ZEXAMPLE',
    transport: 'TESTK90001',
    source,
    ...args,
  });

beforeEach(() => {
  vi.resetAllMocks();
  backend();
});

describe('UIPG through public dispatch', () => {
  it('routes native subtype reads, returns the ordered JSON, and confirms explicit version identity', async () => {
    const args = { type: 'UIPG/TYP', name, version: 'active' };
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', args);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]?.text ?? '')).toMatchObject({ type: 'UIPG/TYP', source: content });
    const read = calls().find(({ url }) => url.pathname === page);
    expect(read?.headers.Accept).toBe(blues);

    mockFetch.mockClear();
    backend({ version: 'inactive' });
    const mismatch = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', args);
    expect(mismatch.isError).toBe(true);
    expect(mismatch.content[0]?.text).toContain('Cannot confirm active version');
    expect(calls().some(({ url }) => url.pathname.endsWith('/source/main'))).toBe(false);
  });

  it('still requires the exact page collection with a warm parent-only discovery map', async () => {
    const parent = '/sap/bc/adt/fiori';
    const client = createClient();
    client.http.setDiscoveryMap(new Map([[parent, [blues]]]));
    backend({ discoveryHref: parent });

    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'UIPG/TYP', name });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('does not advertise ADT support');
    expect(calls().map(({ url, method }) => [method, url.pathname])).toEqual([['GET', '/sap/bc/adt/discovery']]);
  });

  it.each([undefined, { title: '  ' }, { title: 'X'.repeat(101) }, { title: 23 }])(
    'rejects invalid wizard information %j before any modifying request',
    async (generalInformation) => {
      const result = await write({ source: JSON.stringify({ ...content, generalInformation }) });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('source.generalInformation.title');
      expect(calls().some(({ method }) => method === 'POST')).toBe(false);
    },
  );

  it('uses the full source schema, sends the exact wizard title, and saves JSON under the recorded lock', async () => {
    const result = await write();
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain('Next step: SAPActivate');
    const requests = calls();
    const readSchema = requests.findIndex(({ url }) => url.pathname === `${collection}/$schema`);
    const created = requests.findIndex(({ method, url }) => method === 'POST' && url.pathname === collection);
    expect(readSchema).toBeGreaterThanOrEqual(0);
    expect(created).toBeGreaterThan(readSchema);
    expect(requests[readSchema]?.headers.Accept).toContain('framework=objectTypes.v1');
    const post = requests[created]!;
    expect(post.headers['Content-Type']).toBe(blues);
    expect(post.url.searchParams.get('corrNr')).toBe('TESTK90001');
    expect(post.body).toContain('adtcore:type="UIPG/TYP"');
    const root = parseXml(post.body).blueSource as {
      additionalCreationProperties: { content: { '@_type': string; '#text': string } };
    };
    const payload = root.additionalCreationProperties.content;
    expect(payload['@_type']).toBe('application/vnd.sap.adt.objecttype.new.content.additional.v1+json');
    expect(JSON.parse(payload['#text'])).toEqual({ title });
    const put = requests.find(({ method }) => method === 'PUT');
    expect(put?.url.pathname).toBe(`${page}/source/main`);
    expect(put?.url.searchParams.get('lockHandle')).toBe('TEST-LOCK');
    expect(put?.url.searchParams.get('corrNr')).toBe('TESTK90001');
    expect(put?.headers['Content-Type']).toBe('application/json');
    expect(put?.body).toBe(source);
    expect(requests.some(({ url }) => url.searchParams.get('_action') === 'UNLOCK')).toBe(true);
  });

  it.each(['create', 'update'])('rejects invalid nested content before a %s mutation', async (action) => {
    const result = await write({ action, source: JSON.stringify({ ...content, sections: [{}] }) });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('/sections/0/id: required property');
    expect(calls().some(({ method }) => method === 'PUT' || method === 'POST')).toBe(false);
  });

  it('refuses writes when SAP cannot provide the verified source schema', async () => {
    backend({ schemaStatus: 404 });
    const result = await write();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('source schema for UIPG is unavailable');
    expect(calls().some(({ method }) => method === 'POST')).toBe(false);
  });

  it('preserves the confirmed partial-create outcome and releases the lock after a source failure', async () => {
    backend({ putStatus: 400 });
    const invalidate = vi.fn();
    const cache = { invalidate, inactiveLists: { invalidate: vi.fn() } } as unknown as CachingLayer;
    const result = await handleToolCall(
      createClient(),
      DEFAULT_CONFIG,
      'SAPWrite',
      { type: 'UIPG', name, action: 'create', package: 'ZEXAMPLE', source },
      undefined,
      undefined,
      cache,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('was created in package ZEXAMPLE');
    expect(result.content[0]?.text).toContain('do not repeat create');
    expect(calls().filter(({ method, url }) => method === 'POST' && url.pathname === collection)).toHaveLength(1);
    expect(calls().some(({ url }) => url.searchParams.get('_action') === 'UNLOCK')).toBe(true);
    expect(calls().some(({ method }) => method === 'DELETE')).toBe(false);
    expect(invalidate).toHaveBeenCalledWith('UIPG', name, 'all');
  });

  it.each([200, 403])(
    'requires the exact collection and never guesses the path on discovery HTTP %s',
    async (status) => {
      mockFetch.mockImplementation(async () => mockResponse(status, discovery('/sap/bc/adt/fiori')));
      const client = createClient();
      for (const [tool, args] of [
        ['SAPRead', {}],
        ['SAPWrite', { action: 'create', source }],
        ['SAPActivate', {}],
      ] as const) {
        const result = await handleToolCall(client, DEFAULT_CONFIG, tool, { type: 'UIPG', name, ...args });
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain('does not advertise ADT support');
      }
      expect(calls()).toHaveLength(3);
      expect(calls().every(({ url }) => isDiscoveryRequest(url))).toBe(true);
    },
  );

  it('uses the real blues v2 package for update and activation authorization', async () => {
    const client = new AdtClient({
      baseUrl: 'http://sap:8000',
      safety: { ...unrestrictedSafetyConfig(), allowedPackages: ['ZOTHER'] },
    });
    const write = await handleToolCall(client, DEFAULT_CONFIG, 'SAPWrite', {
      type: 'UIPG',
      name,
      action: 'update',
      source,
    });
    const activation = await handleToolCall(client, DEFAULT_CONFIG, 'SAPActivate', { type: 'UIPG/TYP', name });
    for (const result of [write, activation]) {
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('ZEXAMPLE');
    }
    expect(calls().some(({ method }) => method === 'POST' || method === 'PUT')).toBe(false);
    expect(calls().find(({ url }) => url.pathname === page)?.headers.Accept).toBe(blues);
  });

  it('activates only a single page at its canonical lowercase path', async () => {
    const activation = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', { type: 'UIPG/TYP', name });
    expect(activation.isError).toBeFalsy();
    expect(
      calls().find(({ url, method }) => method === 'POST' && url.pathname.endsWith('/activation'))?.body,
    ).toContain(page);
    mockFetch.mockClear();
    const objects = [{ type: 'UIPG/TYP', name }];
    const batchActivation = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', { objects });
    expect(batchActivation.content[0]?.text).toContain('requires single-object SAPActivate');
    expect(batchActivation.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(['onprem', 'btp'] as const)('rejects a valid UIPG candidate from %s batch create', async (systemType) => {
    const batchCreate = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, systemType }, 'SAPWrite', {
      action: 'batch_create',
      objects: [{ type: 'UIPG/TYP', name, package: 'ZEXAMPLE', description: 'Example page', source }],
    });
    expect(batchCreate.isError).toBe(true);
    expect(batchCreate.content[0]?.text).toContain('batch_create does not support object type UIPG');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
