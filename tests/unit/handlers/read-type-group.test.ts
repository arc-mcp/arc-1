import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const collection = '/sap/bc/adt/ddic/typegroups';
const mime = (v: number) => `application/vnd.sap.adt.ddic.typegroups.v${v}+xml`;
const body = '\uFEFFTYPE-POOL abap.\r\n\r\nTYPES abap_flag TYPE c. " grüß\r\n';
const readOnlyClient = () => createClient().withSafety(defaultSafetyConfig());
const read = (args: Record<string, unknown> = {}) =>
  handleToolCall(readOnlyClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'TYPE', name: 'ABAP', ...args });

function discovery(path = collection) {
  // A display-only principal can receive a collection with no POST media types.
  return mockResponse(
    200,
    `<service><workspace><collection href="${path}"><accept/></collection></workspace></service>`,
    { 'content-type': 'application/atomsvc+xml' },
  );
}
function metadata({ name = 'ABAP', type = 'TYPE/DG', version = 'active', generation = 3, sourceTag = '123' } = {}) {
  return mockResponse(
    200,
    `<abapTypeGroup name="${name}" type="${type}" version="${version}">
    <link rel="http://www.sap.com/adt/relations/source" href="source/main" type="text/plain" etag="${sourceTag}"/>
  </abapTypeGroup>`,
    { 'content-type': mime(generation) },
  );
}
function source(text: string) {
  return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', etag: '456' } });
}
function respond(...responses: Response[]) {
  for (const response of responses) mockFetch.mockResolvedValueOnce(response);
}

beforeEach(() => vi.resetAllMocks());

describe('SAPRead TYPE', () => {
  it.each([
    { generation: 2, name: '/ABC/' },
    { generation: 3, name: '/NS/DEMO' },
  ])('reads v$generation source of $name on a read-only connection', async ({ generation, name }) => {
    const namedBody = body.replace('TYPE-POOL abap', `TYPE-POOL ${name.toLowerCase()}`);
    respond(discovery(), metadata({ name, generation }), source(namedBody));
    const encoded = encodeURIComponent(name.toLowerCase());
    // SAPSearch reports the native TYPE/DG identity and upper-case names.
    const result = await read({ type: 'TYPE/DG', name });
    expect(result).toEqual({ content: [{ type: 'text', text: namedBody }] });
    expect(
      mockFetch.mock.calls.map(([url, opts]) => {
        const u = new URL(url);
        return [opts.method, u.pathname, u.searchParams.get('version'), new Headers(opts.headers).get('accept')];
      }),
    ).toEqual([
      ['GET', '/sap/bc/adt/discovery', null, 'application/atomsvc+xml'],
      ['GET', `${collection}/${encoded}`, 'active', `${mime(3)}, ${mime(2)}`],
      ['GET', `${collection}/${encoded}/source/main`, 'active', 'text/plain'],
    ]);
  });
  it.each(['auto', 'inactive'])('selects the confirmed draft for %s', async (version) => {
    respond(discovery(), metadata({ version: 'inactive' }), source(body), metadata({ version: 'inactive' }));
    expect((await read({ version })).content[0]?.text).toBe(body);
    expect(mockFetch.mock.calls.slice(1).map(([url]) => new URL(url).searchParams.get('version'))).toEqual([
      version === 'auto' ? null : 'inactive',
      'inactive',
      'inactive',
    ]);
  });
  it.each([
    { version: 'inactive', after: metadata(), message: 'Cannot confirm inactive' },
    { version: 'auto', after: metadata(), message: 'Cannot confirm inactive' },
    {
      version: 'inactive',
      after: metadata({ version: 'inactive', sourceTag: 'new-draft' }),
      message: 'changed during the read',
    },
    { version: 'inactive', after: mockResponse(403, 'Forbidden'), message: '403' },
  ])(
    'withholds the $version source when draft revalidation reports "$message"',
    async ({ version, after, message }) => {
      respond(discovery(), metadata({ version: 'inactive' }), source(body), after);
      const result = await read({ version });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(message);
      expect(result.content[0]?.text).not.toContain('abap_flag');
    },
  );
  it('skips the discovery request when startup discovery lists the collection', async () => {
    const client = readOnlyClient();
    client.http.setDiscoveryMap(new Map([[collection, []]]));
    respond(metadata(), source(body));
    const r = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'TYPE', name: 'ABAP' });
    expect(r).toEqual({ content: [{ type: 'text', text: body }] });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
  it('accepts empty optional selectors sent by strict clients', async () => {
    respond(discovery(), metadata(), source(body));
    const r = await read({ columns: [], where: [], maxResults: 0, includeSignature: false });
    expect(r).toEqual({ content: [{ type: 'text', text: body }] });
  });
  it('refuses active metadata returned for an explicit inactive request', async () => {
    respond(discovery(), metadata());
    const r = await read({ version: 'inactive' });
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain('Cannot confirm inactive');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
  it('returns a confirmed empty source verbatim', async () => {
    respond(discovery(), metadata(), source(''));
    expect(await read()).toEqual({ content: [{ type: 'text', text: '' }] });
  });
  it('rechecks a collection missing from startup discovery with the caller', async () => {
    const client = readOnlyClient();
    client.http.setDiscoveryMap(new Map([['/sap/bc/adt/oo/classes', []]]));
    respond(discovery(), metadata(), source(body));
    const r = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'TYPE', name: 'ABAP' });
    expect(r.content[0]?.text).toBe(body);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
  it('refuses a collection missing from the caller\u2019s discovery before an object GET', async () => {
    respond(discovery('/sap/bc/adt/oo/classes'));
    const r = await read();
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain('does not advertise');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    mockResponse(200, '<unexpected/>', { 'content-type': 'application/atomsvc+xml' }),
    mockResponse(403, 'Forbidden'),
  ])('leaves the answer to the object read when discovery is unreadable', async (response) => {
    respond(response, metadata(), source(body));
    expect((await read()).content[0]?.text).toBe(body);
  });
  it.each([
    [metadata({ name: 'OTHER' }), 'identity'],
    [metadata({ type: 'PROG/P' }), 'identity'],
    [metadata({ version: '' }), 'Cannot confirm'],
    [mockResponse(404, 'missing'), '404'],
    [mockResponse(403, 'forbidden'), '403'],
  ] as const)('requires matching metadata', async (response, message) => {
    respond(discovery(), response);
    const r = await read();
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain(message);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
  it.each([
    [mockResponse(200, '<div/>', { 'content-type': 'text/html' }), 'Expected HTTP 200 and text/plain'],
    [mockResponse(206, 'fragment', { 'content-type': 'text/plain' }), 'Expected HTTP 200 and text/plain'],
    [mockResponse(404, 'missing'), '404'],
    [mockResponse(403, 'forbidden'), '403'],
  ] as const)('reports source errors without substituting empty text', async (response, message) => {
    respond(discovery(), metadata(), response);
    const r = await read();
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain(message);
  });
  it.each([
    { name: '' },
    { name: '../ABAP' },
    { name: 'BAPIRET2' },
    { name: 'A/B' },
    { name: 'A?B' },
    { name: '..' },
    { columns: ['NAME'] },
    { where: [{ field: 'X', op: '=', value: 'Y' }] },
    { maxResults: 5 },
    { name: '%2FABAP' },
    { name: 'ABAP?x=1' },
    { action: 'diff' },
    { format: 'editable' },
    { method: '*' },
    { include: 'metadata' },
    { versionUri: '/history' },
    { lineStart: 1 },
    { lineStart: 1, lineEnd: 2, grep: 'TYPE' },
  ])('refuses unsupported input before contacting SAP: %j', async (args) => {
    expect((await read(args)).isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it('uses the bounded text renderer for full source, line windows and grep', async () => {
    const large = body + '* comment\n'.repeat(12000);
    for (let i = 0; i < 4; i++) respond(discovery(), metadata(), source(large));
    expect((await read()).content[0]?.text).toContain('100000-character limit');
    expect((await read({ lineStart: 3, lineEnd: 3 })).content[0]?.text).toContain('    3: TYPES abap_flag');
    expect((await read({ grep: 'ABAP_FLAG' })).content[0]?.text).toMatch(/1 match/i);
    const wide = await read({ lineStart: 1, lineEnd: 12000 });
    expect(wide.isError).toBe(true);
    expect(wide.content[0]?.text).toContain('Request fewer lines');
  });
  it('bounds the cumulative transfer even for a one-line selection', async () => {
    respond(
      discovery(),
      metadata(),
      new Response(new Uint8Array(4 * 1024 * 1024), { headers: { 'content-type': 'text/plain' } }),
    );
    const r = await read({ lineStart: 1, lineEnd: 1 });
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain('type-group response exceeded');
  });
  it('counts the final draft metadata read against the same transfer limit', async () => {
    const draft = { version: 'inactive' };
    const metadataBytes = Buffer.byteLength(await metadata(draft).text());
    const sourceBytes = 4 * 1024 * 1024 - 2 * metadataBytes + 1;
    respond(discovery(), metadata(draft), source(' '.repeat(sourceBytes)), metadata(draft));
    const result = await read({ version: 'inactive', lineStart: 1, lineEnd: 1 });
    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('type-group response exceeded');
  });
  it('honors read denials before SAP I/O', async () => {
    const r = await handleToolCall(readOnlyClient(), { ...DEFAULT_CONFIG, denyActions: ['SAPRead.TYPE'] }, 'SAPRead', {
      type: 'type',
      name: 'ABAP',
    });
    expect(r.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it('uses each principal’s SAP response with a shared cache present', async () => {
    const cache = new CachingLayer(new MemoryCache());
    const opts = { type: 'TYPE', name: 'ABAP' };
    const call = (user: string) =>
      handleToolCall(
        readOnlyClient(),
        { ...DEFAULT_CONFIG, ppEnabled: true },
        'SAPRead',
        opts,
        { token: 'test', clientId: 'test', scopes: ['read'], extra: { userName: user } },
        undefined,
        cache,
        true,
      );
    respond(discovery(), metadata(), source(body), discovery(), metadata(), mockResponse(403, 'Forbidden'));
    expect((await call('A')).content[0]?.text).toBe(body);
    const denied = await call('B');
    expect(denied.isError).toBe(true);
    expect(denied.content[0]?.text).toContain('403');
    expect(denied.content[0]?.text).not.toContain('abap_flag');
    expect(mockFetch).toHaveBeenCalledTimes(6);
  });
});
