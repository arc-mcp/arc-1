import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { DISCOVERY_WITHOUT_SERVER_DRIVEN, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const DISCOVERY = '/sap/bc/adt/discovery';
const COLLECTION = '/sap/bc/adt/businessservices/consmodels';
const MEDIA = 'application/vnd.sap.adt.businessservices.serviceconsumptionmodel.v6+xml';
function collectionDiscovery(accepts: string): string {
  return `
<app:service xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom">
  <app:workspace>
    <app:collection href="${COLLECTION}">
      <atom:category scheme="http://www.sap.com/wbobj/raps" term="srvc"/>
      ${accepts}
    </app:collection>
  </app:workspace>
</app:service>`;
}

const SUPPORTED = collectionDiscovery(`<app:accept>text/html</app:accept><app:accept>${MEDIA}</app:accept>`);

function properties(name: string, details: string, flags: string, version = 'active'): string {
  return `
  <srvc:serviceConsumptionModel xmlns:srvc="http://www.sap.com/adt/ddic/ServiceConsumptionModel"
      xmlns:adtcore="http://www.sap.com/adt/core" xmlns:atom="http://www.w3.org/2005/Atom"
      adtcore:name="${name}" adtcore:type="SRVC/SVM" adtcore:version="${version}"
      adtcore:description="Example &amp; consumer" ${flags}>
    <adtcore:packageRef adtcore:name="ZEXAMPLE_PACKAGE"/>
    ${details}
    <atom:link rel="http://www.sap.com/adt/relations/source" href="./${name}" type="text/html"/>
    <atom:link rel="http://www.sap.com/adt/businessservices/consmodels/filecontent" href="filecontent?version=active"/>
    <srvc:consumerData>unrequested contents</srvc:consumerData>
  </srvc:serviceConsumptionModel>`;
}

function respond(model: Response, discovery = mockResponse(200, SUPPORTED), modelName = 'ZEXAMPLE_MODEL'): void {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (init?.method !== 'GET') throw new Error('Unexpected non-read request');
    if (path === DISCOVERY) return discovery;
    if (path === `${COLLECTION}/${encodeURIComponent(modelName)}`) return model;
    throw new Error(`Unexpected path: ${path}`);
  });
}

function read(args: Record<string, unknown> = {}) {
  return handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
    type: 'SRVC',
    name: 'ZEXAMPLE_MODEL',
    ...args,
  });
}

function propertiesResponse(xml: string): Response {
  return mockResponse(200, xml, { 'content-type': `${MEDIA}; charset=utf-8` });
}

beforeEach(() => vi.resetAllMocks());

describe('SAPRead SRVC', () => {
  it('reads one class-backed properties document and ignores the HTML and file links', async () => {
    const name = '/EXAMPLE/CONSUMER';
    const classBacked = properties(
      name,
      '<srvc:sourceDetails srvc:sourceName="EXAMPLE_SERVICE" srvc:sourceNamespace="" ' +
        'srvc:sourceType="ODATA_V2" srvc:sourceVersion="0001"/>' +
        '<srvc:consDetails srvc:consType="01" srvc:consObjName="ZCL_EXAMPLE_PROXY" srvc:consObjType="CLAS"/>',
      'srvc:inactiveSupport="true" srvc:neverActivated="false"',
    );
    respond(propertiesResponse(classBacked), undefined, name);

    const result = await read({ name, type: 'SRVC/SVM', version: 'active' });

    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      name,
      type: 'SRVC/SVM',
      package: 'ZEXAMPLE_PACKAGE',
      description: 'Example & consumer',
      version: 'active',
      consumerMode: 'OData',
      consumerModeCode: '01',
      consumerObject: { name: 'ZCL_EXAMPLE_PROXY', type: 'CLAS' },
      sourceDetails: { name: 'EXAMPLE_SERVICE', type: 'ODATA_V2', version: '0001' },
      inactiveSupport: true,
      neverActivated: false,
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const [url, options] = mockFetch.mock.calls[1]!;
    const objectUrl = new URL(String(url));
    expect(objectUrl.pathname).toBe(`${COLLECTION}/%2FEXAMPLE%2FCONSUMER`);
    expect(objectUrl.searchParams.get('version')).toBe('active');
    expect(new Headers(options.headers).get('accept')).toBe(MEDIA);
  });

  it.each([undefined, 'auto'])('reads SRVD-backed metadata with version=%s and omits empty fields', async (version) => {
    const xml = properties(
      'ZEXAMPLE_MODEL',
      '<srvc:sourceDetails srvc:sourceName="" srvc:sourceNamespace="" srvc:sourceType="" srvc:sourceVersion=""/>' +
        '<srvc:consDetails srvc:consType="01" srvc:consObjName="ZEXAMPLE_DEFINITION" srvc:consObjType="SRVD"/>',
      'srvc:inactiveSupport="false"',
    );
    respond(propertiesResponse(xml));

    const result = await read({ version });

    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      name: 'ZEXAMPLE_MODEL',
      type: 'SRVC/SVM',
      description: 'Example & consumer',
      package: 'ZEXAMPLE_PACKAGE',
      version: 'active',
      consumerMode: 'OData',
      consumerModeCode: '01',
      consumerObject: { name: 'ZEXAMPLE_DEFINITION', type: 'SRVD' },
      inactiveSupport: false,
    });
    expect(new URL(String(mockFetch.mock.calls[1]?.[0])).searchParams.has('version')).toBe(false);
  });

  it('preserves an unknown mode code and accepts a matching inactive document', async () => {
    respond(propertiesResponse(properties('ZEXAMPLE_MODEL', '<srvc:consDetails srvc:consType="91"/>', '', 'inactive')));

    const result = await read({ version: 'inactive' });

    expect(result.isError).toBeFalsy();
    const data = JSON.parse(result.content[0]!.text);
    expect(data).toMatchObject({ version: 'inactive', consumerModeCode: '91' });
    expect(data).not.toHaveProperty('consumerMode');
    expect(data).not.toHaveProperty('consumerObject');
  });

  it('rejects explicit inactive when SAP answers with active metadata', async () => {
    respond(propertiesResponse(properties('ZEXAMPLE_MODEL', '', '')));

    const result = await read({ version: 'inactive' });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('Cannot confirm inactive version of SRVC');
    expect(result.content[0]!.text).toContain('SAP metadata reports active');
    expect(new URL(String(mockFetch.mock.calls[1]?.[0])).searchParams.get('version')).toBe('inactive');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('reports an unavailable discovery endpoint before requesting model properties', async () => {
    respond(mockResponse(500, ''), mockResponse(404, 'Not Found'));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain(`status 404 at ${DISCOVERY}`);
    expect(result.content[0]!.text).toContain('The SRVC read stopped at ADT discovery.');
    expect(result.content[0]!.text).not.toContain('Use SAPSearch');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a missing model on an advertised collection', async () => {
    respond(mockResponse(404, 'Not Found'));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain(`status 404 at ${COLLECTION}/ZEXAMPLE_MODEL`);
    expect(result.content[0]!.text).toContain('Object "ZEXAMPLE_MODEL" (type SRVC) was not found.');
    expect(result.content[0]!.text).toContain('Use SAPSearch');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it.each([DISCOVERY_WITHOUT_SERVER_DRIVEN, SUPPORTED.replace(MEDIA, 'application/xml')])(
    'rejects a target without the advertised v6 capability before the properties GET',
    async (discovery) => {
      respond(mockResponse(500, ''), mockResponse(200, discovery));
      const result = await read();
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain('does not advertise v6');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['', '<app:accept/>'])(
    'reads a listed collection without advertised POST media types (%j)',
    async (accept) => {
      const xml = properties('ZEXAMPLE_MODEL', '', '');
      respond(propertiesResponse(xml), mockResponse(200, collectionDiscovery(accept)));

      const result = await read({ version: 'active' });

      expect(result.isError).toBeFalsy();
      expect(JSON.parse(result.content[0]!.text)).toMatchObject({ name: 'ZEXAMPLE_MODEL', version: 'active' });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const [, options] = mockFetch.mock.calls[1]!;
      expect(new Headers(options.headers).get('accept')).toBe(MEDIA);
    },
  );

  it('preserves SAP denial of the properties GET when discovery has no POST media types', async () => {
    respond(mockResponse(403, 'Denied'), mockResponse(200, collectionDiscovery('<app:accept/>')));

    const result = await read({ version: 'active' });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('403');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('preserves an authorization error from discovery', async () => {
    respond(mockResponse(500, ''), mockResponse(403, 'Denied'));
    const result = await read();
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('403');
    expect(result.content[0]!.text).not.toContain('does not advertise');
  });

  it('rejects a properties response larger than the read budget', async () => {
    respond(mockResponse(200, '', { 'content-type': MEDIA, 'content-length': String(8 * 1024 * 1024 + 1) }));
    const result = await read();
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('response exceeded');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [mockResponse(200, '<html/>', { 'content-type': 'text/html' }), 'HTML login page'],
    [mockResponse(200, 'unexpected representation', { 'content-type': 'text/plain' }), 'did not return the v6'],
    [propertiesResponse(properties('ZOTHER_MODEL', '', '')), 'invalid SRVC properties'],
  ])('refuses an unexpected properties representation or identity', async (response, failure) => {
    respond(response);
    const result = await read();
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain(failure);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: '..' },
    { name: 'ZMODEL?version=active' },
    { name: 'Z'.repeat(41) },
    { format: 'editable' },
    { action: 'diff' },
    { include: 'filecontent' },
    { grep: 'consumer' },
  ])('rejects a source option or invalid object name before SAP I/O: %j', async (args) => {
    expect((await read(args)).isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe.each(['SRVC', 'SRVC/SVM'])('%s read registration stays out of mutation dispatch', (type) => {
  const config = { ...DEFAULT_CONFIG, allowWrites: true, allowedPackages: ['*'] };
  const item = { type, name: 'ZEXAMPLE_MODEL' };
  const create = { ...item, source: 'source', package: '$TMP', description: 'Example model' };

  it.each([
    ['SAPWrite', { action: 'create', ...create }],
    ['SAPWrite', { action: 'batch_create', objects: [create] }],
    ['SAPActivate', item],
    ['SAPActivate', { objects: [{ type: 'PROG', name: 'ZOTHER' }, item] }],
  ] as const)('rejects %s without sending any SAP request', async (tool, args) => {
    const result = await handleToolCall(createClient(), config, tool, args);
    expect(result.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
