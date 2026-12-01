import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { DISCOVERY_WITHOUT_SERVER_DRIVEN, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const collection = '/sap/bc/adt/xslt/transformations';
const metadataMime = 'application/vnd.sap.adt.transformations+xml';
const responseLimit = 8 * 1024 * 1024;
const source = [
  '\uFEFF<?xml version="1.0" encoding="UTF-8"?>',
  '<tt:transform xmlns:tt="http://www.sap.com/transformation-templates">',
  '',
  '\t<tt:template><label>  grüß  </label></tt:template>',
  '</tt:transform>',
  '',
].join('\r\n');

function metadata(name: string, version?: string) {
  const versionAttribute = version === undefined ? '' : ` adtcore:version="${version}"`;
  return mockResponse(
    200,
    `<t:transformation xmlns:t="http://www.sap.com/adt/transformation" xmlns:adtcore="http://www.sap.com/adt/core"
        xmlns:atom="http://www.w3.org/2005/Atom" adtcore:name="${name}" adtcore:type="XSLT/VT"${versionAttribute}
        adtcore:description="Example &amp; test" t:transformationType="SimpleTransformation">
      <adtcore:packageRef adtcore:name="ZPKG"/>
      <atom:link rel="http://www.sap.com/adt/relations/source" href="source/main" type="text/plain"/>
    </t:transformation>`,
    { 'content-type': metadataMime },
  );
}

function sourceResponse() {
  return new Response(source, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

function expectTransformationLimit(result: Awaited<ReturnType<typeof read>>) {
  expect(result.isError).toBe(true);
  expect(JSON.parse(result.content[0]!.text)).toMatchObject({
    error: 'DATA_RESPONSE_TOO_LARGE',
    message: expect.stringContaining('Inspect the full transformation in SAP ADT.'),
    limitBytes: responseLimit,
    retryable: false,
  });
  expect(result.content[0]?.text).not.toContain('maxRows');
}

function read(args: Record<string, unknown>, discoveryKnown = true) {
  const client = createClient();
  if (discoveryKnown) client.http.setDiscoveryMap(new Map([[collection, [metadataMime]]]));
  return handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'XSLT', name: 'Z_XML_MAP', ...args });
}

describe('SAPRead transformations', () => {
  beforeEach(() => vi.resetAllMocks());

  it('accepts the native alias, encodes a namespace, and returns exact UTF-8 source with its BOM', async () => {
    mockFetch.mockResolvedValueOnce(metadata('/NS/Z_XML_MAP', 'active')).mockResolvedValueOnce(sourceResponse());

    const result = await read({ type: 'XSLT/VT', name: '/NS/Z_XML_MAP', version: 'active' });

    expect(result.isError).toBeUndefined();
    const decoded = JSON.parse(result.content[0]!.text);
    expect(decoded).toEqual({
      name: '/NS/Z_XML_MAP',
      type: 'XSLT/VT',
      version: 'active',
      package: 'ZPKG',
      description: 'Example & test',
      transformationType: 'SimpleTransformation',
      source,
    });
    expect(Buffer.from(decoded.source, 'utf8')).toEqual(Buffer.from(source, 'utf8'));
    expect(
      mockFetch.mock.calls.map(([url, request]) => [
        new URL(String(url)).pathname,
        new Headers(request.headers).get('accept'),
      ]),
    ).toEqual([
      [`${collection}/%2FNS%2FZ_XML_MAP`, metadataMime],
      [`${collection}/%2FNS%2FZ_XML_MAP/source/main`, 'text/plain'],
    ]);
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('version'))).toEqual([
      'active',
      'active',
    ]);
  });

  it.each([undefined, 'auto', 'inactive'])('uses selected or native default version for %s', async (version) => {
    mockFetch.mockResolvedValueOnce(metadata('Z_XML_MAP', 'inactive')).mockResolvedValueOnce(sourceResponse());

    const result = await read({ version });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text).version).toBe('inactive');
    const queryVersion = version === 'inactive' ? 'inactive' : null;
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('version'))).toEqual([
      queryVersion,
      queryVersion,
    ]);
  });

  it('refuses a 200 HTML representation even when SAP accepted the source request', async () => {
    const body = '<div>Service temporarily unavailable</div>';
    mockFetch
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(mockResponse(200, body, { 'content-type': 'text/html; charset=utf-8' }));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('expected text/plain');
    expect(result.content[0]?.text).not.toContain(body);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('checks the returned media type after source negotiation', async () => {
    const body = '<exception>Source temporarily unavailable</exception>';
    mockFetch
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(mockResponse(406, 'Not Acceptable'))
      .mockResolvedValueOnce(mockResponse(200, body, { 'content-type': 'application/xml' }));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('expected text/plain');
    expect(result.content[0]?.text).not.toContain(body);
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(new Headers(mockFetch.mock.calls[2]![1].headers).get('accept')).toBe('application/xml');
  });

  it('preserves the BOM and CRLF in a successful negotiated source response', async () => {
    mockFetch
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(mockResponse(406, 'Not Acceptable'))
      .mockResolvedValueOnce(sourceResponse());

    const result = await read({ version: 'active' });

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text).source).toBe(source);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('refuses transformation source when SAP omits its media type', async () => {
    mockFetch
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(new Response(new TextEncoder().encode(source)));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('expected text/plain');
  });

  it('rejects a partial source response with the right media type', async () => {
    mockFetch
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(mockResponse(206, '<partial', { 'content-type': 'text/plain' }));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('expected text/plain');
  });

  it.each(['active', undefined])(
    'returns no source when inactive was requested and metadata reports %s',
    async (version) => {
      mockFetch.mockResolvedValueOnce(metadata('Z_XML_MAP', version));

      const result = await read({ version: 'inactive' });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toMatch(
        /Cannot confirm inactive version|did not report an active or inactive version/,
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
    },
  );

  it('returns the native metadata 404 without requesting source', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(404, 'missing'));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('404');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('refuses 200 metadata with a different media type before requesting source', async () => {
    const response = metadata('Z_XML_MAP', 'active');
    response.headers.set('content-type', 'application/xml');
    mockFetch.mockResolvedValueOnce(response);

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`expected ${metadataMime}`);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('refuses oversized metadata before requesting source', async () => {
    const response = metadata('Z_XML_MAP', 'active');
    response.headers.set('content-length', String(responseLimit + 1));
    mockFetch.mockResolvedValueOnce(response);

    const result = await read({ version: 'active' });

    expectTransformationLimit(result);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('counts metadata and source against one response allowance', async () => {
    mockFetch
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(
        new Response(new Uint8Array(responseLimit), { headers: { 'content-type': 'text/plain' } }),
      );

    const result = await read({ version: 'active' });

    expectTransformationLimit(result);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('rejects a name with an encoded path segment before ADT I/O', async () => {
    const result = await read({ name: 'ZTEST%2fUNEXPECTED' }, false);

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Invalid transformation name');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects metadata for a different object before requesting source', async () => {
    mockFetch.mockResolvedValueOnce(metadata('OTHER', 'active'));

    const result = await read({});

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('metadata for the requested transformation');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('returns a capability error when discovery lists no transformation collection', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, DISCOVERY_WITHOUT_SERVER_DRIVEN));

    const result = await read({}, false);

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('does not advertise the ADT transformation collection');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('lets SAP authorize the direct read when discovery is forbidden', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(403, 'forbidden'))
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(sourceResponse());

    const result = await read({}, false);

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text).source).toBe(source);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('bounds a cold discovery fetch without treating a discarded document as confirmed absence', async () => {
    mockFetch
      .mockResolvedValueOnce(
        mockResponse(200, DISCOVERY_WITHOUT_SERVER_DRIVEN, { 'content-length': String(responseLimit + 1) }),
      )
      .mockResolvedValueOnce(metadata('Z_XML_MAP', 'active'))
      .mockResolvedValueOnce(sourceResponse());

    const result = await read({}, false);

    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text).source).toBe(source);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('honors disabling SAPRead when called through the native alias', async () => {
    const config = { ...DEFAULT_CONFIG, denyActions: ['SAPRead'] };
    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'XSLT/VT', name: 'Z_XML_MAP' });

    expect(result.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(['XSLT', 'XSLT/VT'])('rejects direct and batch writes for %s before ADT I/O', async (type) => {
    const object = { type, name: 'Z_XML_MAP', package: '$TMP', description: 'Example', source };
    const client = createClient();
    const config = { ...DEFAULT_CONFIG, allowWrites: true };

    for (const args of [
      { action: 'create', ...object },
      { action: 'update', type, name: object.name, source },
      { action: 'batch_create', objects: [object] },
    ]) {
      const result = await handleToolCall(client, config, 'SAPWrite', args);

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Invalid');
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
