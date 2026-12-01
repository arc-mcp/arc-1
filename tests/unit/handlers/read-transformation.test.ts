import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { DISCOVERY_WITHOUT_SERVER_DRIVEN, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const collection = '/sap/bc/adt/xslt/transformations';
const metadataMime = 'application/vnd.sap.adt.transformations+xml';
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

  it('applies the canonical read deny rule to the native alias', async () => {
    const config = { ...DEFAULT_CONFIG, denyActions: ['SAPRead.XSLT'] };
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
