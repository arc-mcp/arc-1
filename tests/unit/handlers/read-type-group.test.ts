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
function metadata({
  name = 'ABAP',
  type = 'TYPE/DG',
  version = 'active',
  href = 'source/main',
  media = 'text/plain',
  generation = 3,
  etag = '123',
} = {}) {
  return mockResponse(
    200,
    `<abapTypeGroup name="${name}" type="${type}" version="${version}">
    <link rel="http://www.sap.com/adt/relations/source" href="${href}" type="${media}" etag="${etag}"/>
    <link rel="http://www.sap.com/adt/relations/source" href="source/main" type="text/html"/>
  </abapTypeGroup>`,
    { 'content-type': mime(generation) },
  );
}
function source(text: string, etag = '123') {
  return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', etag } });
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
    const result = await read({ name: name.toLowerCase() });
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
  it.each([{ version: 'active' }, { version: 'inactive', etag: '456' }])(
    'discards source if the draft disappears or changes during the read',
    async (after) => {
      respond(discovery(), metadata({ version: 'inactive' }), source(body), metadata(after));
      const r = await read({ version: 'inactive' });
      expect(r.isError).toBe(true);
      expect(r.content[0]?.text).toMatch(/Cannot confirm inactive|changed during the read/);
      expect(r.content[0]?.text).not.toContain('abap_flag');
    },
  );
  it('rejects source carrying a different ETag from the plain-text link', async () => {
    respond(discovery(), metadata(), source(body, '456'));
    const r = await read();
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain('source changed during the read');
    expect(r.content[0]?.text).not.toContain('abap_flag');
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
  it.each([
    [discovery('/sap/bc/adt/oo/classes'), 'does not advertise'],
    [mockResponse(200, '<unexpected/>', { 'content-type': 'application/atomsvc+xml' }), 'Cannot verify'],
    [mockResponse(403, 'Forbidden'), '403'],
  ] as const)('reports unavailable or failed discovery before an object GET', async (response, message) => {
    respond(response);
    const r = await read();
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toContain(message);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    [metadata({ name: 'OTHER' }), 'identity'],
    [metadata({ type: 'PROG/P' }), 'identity'],
    [metadata({ version: '' }), 'Cannot confirm'],
    [metadata({ href: 'source/other' }), 'plain-text source/main link'],
    [metadata({ media: 'text/html' }), 'plain-text source/main link'],
    [mockResponse(404, 'missing'), '404'],
    [mockResponse(403, 'forbidden'), '403'],
  ] as const)('requires matching metadata and a plain-text link', async (response, message) => {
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
    { columns: ['NAME'] },
    { where: [{ field: 'X', op: '=', value: 'Y' }] },
    { maxResults: 5 },
    { name: '%2FABAP' },
    { name: 'ABAP?x=1' },
    { type: 'TYPE/DG' },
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
