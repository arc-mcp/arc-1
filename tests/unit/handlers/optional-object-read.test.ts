import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures, setCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

const NAME = 'ZARC1_NX_RRA8T6PLO';
const COMPONENTS_PATH = '/sap/bc/adt/system/components';
const HISTORY_MEDIA_TYPE = 'application/atom+xml;type=feed';
const CASES = [
  {
    type: 'DDLX',
    canonicalType: 'DDLX',
    path: `/sap/bc/adt/ddic/ddlx/sources/${NAME}/source/main`,
    sourceKey: '027',
    absentText: 'No metadata extension (DDLX)',
  },
  {
    type: 'KTD',
    canonicalType: 'SKTD',
    path: `/sap/bc/adt/documentation/ktd/documents/${NAME.toLowerCase()}`,
    sourceKey: '025',
    absentText: 'No Knowledge Transfer Document (SKTD)',
  },
] as const;

function exception(message: string, properties: Record<string, string> = {}): string {
  const entries = Object.entries(properties).map(([key, value]) => `<entry key="${key}">${value}</entry>`);
  return (
    '<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><namespace id="com.sap.adt"/>' +
    `<type id="ExceptionResourceNotFound"/><message>${message}</message><localizedMessage>${message}</localizedMessage>` +
    `<properties>${entries.join('')}</properties></exc:exception>`
  );
}

function sourceDiagnostic(number: string) {
  return exception('Object database read failed', {
    'T100KEY-ID': 'SWB_TOOL',
    'T100KEY-NO': number,
    'T100KEY-V1': NAME,
  });
}

function historyDiagnostic(type: string, name = NAME, number = '001') {
  return exception('Versioning message', {
    'T100KEY-ID': 'WB_VERSIONING',
    'T100KEY-NO': number,
    'T100KEY-V1': type,
    'T100KEY-V2': name,
  });
}

function sourceMiss(number: string) {
  return mockResponse(404, sourceDiagnostic(number), { 'sap-cache-control': '+0' });
}

function historyMiss(type: string, name = NAME, number = '001', freshness: string | null = '+0') {
  return mockResponse(
    404,
    historyDiagnostic(type, name, number),
    freshness === null ? {} : { 'sap-cache-control': freshness },
  );
}

function componentTitle(release: string) {
  return `${release};SAPK-${release}02;0002;Component`;
}

function componentEntry(name: string, release: string) {
  return `<atom:entry><atom:id>${name}</atom:id><atom:title>${componentTitle(release)}</atom:title></atom:entry>`;
}

function componentFeed(content: string) {
  return mockResponse(200, `<atom:feed xmlns:atom="http://www.w3.org/2005/Atom">${content}</atom:feed>`, {
    'content-type': HISTORY_MEDIA_TYPE,
  });
}

function components(release: string, identityComponents = ['SAP_ABA']) {
  return componentFeed(['SAP_BASIS', ...identityComponents].map((name) => componentEntry(name, release)).join(''));
}

function routeMiss(path: string, language = 'EN') {
  const resource = path.slice(0, 50);
  const message =
    language === 'EN' ? `Resource  ${resource} does not exist.` : `Ressource  ${resource} existiert nicht`;
  return mockResponse(404, exception(message));
}

function requests() {
  return mockFetch.mock.calls.map(([url]) => new URL(String(url)));
}

describe.each(CASES)('SAPRead $type absence qualification', ({ type, canonicalType, path, sourceKey, absentText }) => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
  });

  it.each(['EN', 'DE'])('reports the router response in %s after verifying installed 750', async (language) => {
    mockFetch.mockResolvedValueOnce(routeMiss(path, language)).mockResolvedValueOnce(components('750'));

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: '758' }, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`SAP could not route this ${canonicalType} read`);
    expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH]);
  });

  it.each([
    ['758', () => components('758')],
    ['a refused component feed', () => mockResponse(403, 'Forbidden')],
    ['cloud 750', () => components('750', ['SAP_CLOUD', 'SAP_ABA'])],
  ])('keeps router wording inconclusive with %s', async (_label, reply) => {
    mockFetch.mockResolvedValueOnce(routeMiss(path)).mockResolvedValueOnce(reply());
    setCachedFeatures({ abapRelease: '750', systemType: 'onprem', systemTypeSource: 'probe' });

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type, name: NAME });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH]);
  });

  it('leaves existence unconfirmed if the apparent router error names a different path', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(404, exception('Resource  /sap/bc/adt/other does not exist.')));

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: '750' }, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path]);
  });

  it.each(['758', '816'])('retains the informational result after same-object confirmation on %s', async (release) => {
    mockFetch
      .mockResolvedValueOnce(sourceMiss(sourceKey))
      .mockResolvedValueOnce(components(release))
      .mockResolvedValueOnce(historyMiss(canonicalType));

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toBe(`${absentText} found for "${NAME}".`);
    expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH, `${path}/versions`]);
    expect(requests()[0]?.searchParams.get('version')).toBe('active');
    expect(requests()[2]?.searchParams.has('version')).toBe(false);
    for (const [, request] of mockFetch.mock.calls.slice(1)) {
      expect(request).toMatchObject({ method: 'GET', headers: { Accept: HISTORY_MEDIA_TYPE }, redirect: 'manual' });
    }
  });

  it.each([
    ['successful history (which can include deleted objects)', () => mockResponse(200, '<feed/>')],
    ['HTTP 401', () => mockResponse(401, 'Unauthorized')],
    ['HTTP 403', () => mockResponse(403, 'Forbidden')],
    ['HTTP 302', () => mockResponse(302, '', { location: '/another-route' })],
    ['unavailable history route', () => mockResponse(404, 'Not found')],
    ['versioning authorization failure returned as 404', () => historyMiss(canonicalType, NAME, '008')],
    ['mismatched type', () => historyMiss('DDLS')],
    ['mismatched name', () => historyMiss(canonicalType, 'Z_OTHER')],
    ['missing cache header', () => historyMiss(canonicalType, NAME, '001', null)],
    ['empty cache header', () => historyMiss(canonicalType, NAME, '001', '')],
    ['positive cache lifetime', () => historyMiss(canonicalType, NAME, '001', '+60')],
  ])('leaves an inactive-version 404 unconfirmed after %s', async (_label, reply) => {
    mockFetch.mockImplementation((url: string) => {
      const requestPath = new URL(url).pathname;
      if (requestPath === path) return Promise.resolve(sourceMiss(sourceKey));
      if (requestPath === COMPONENTS_PATH) return Promise.resolve(components('758'));
      if (requestPath === `${path}/versions`) return Promise.resolve(reply());
      return Promise.resolve(mockResponse(200, '<inactiveObjects/>'));
    });

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: '758' }, 'SAPRead', {
      type,
      name: NAME,
      version: 'inactive',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`HTTP 404 while reading the inactive version of ${canonicalType}`);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().filter((url) => url.pathname === `${path}/versions`)).toHaveLength(1);
  });

  it.each([
    [
      'permission and absence numbers in one property set',
      (xml: string) =>
        xml.replace(
          '<entry key="T100KEY-NO">001</entry>',
          '<entry key="T100KEY-NO">008</entry><entry key="T100KEY-NO">001</entry>',
        ),
    ],
    [
      'permission in the primary diagnostic and absence in a detail',
      (xml: string) =>
        xml
          .replace('<entry key="T100KEY-NO">001</entry>', '<entry key="T100KEY-NO">008</entry>')
          .replace('</properties>', '</properties><detail><entry key="T100KEY-NO">001</entry></detail>'),
    ],
    [
      'the only T100 fields inside a nested diagnostic',
      (xml: string) =>
        xml.replace('<properties>', '<properties><detail>').replace('</properties>', '</detail></properties>'),
    ],
    ['two native property sets', (xml: string) => xml.replace('</properties>', '</properties><properties/>')],
    ['a wrapper around the exception', (xml: string) => `<wrapper>${xml}</wrapper>`],
    ['an unrelated exception namespace', (xml: string) => xml.replace('/abapxml/types/', '/other/types/')],
  ])('leaves history inconclusive with %s', async (_label, change) => {
    mockFetch
      .mockResolvedValueOnce(sourceMiss(sourceKey))
      .mockResolvedValueOnce(components('758'))
      .mockResolvedValueOnce(
        mockResponse(404, change(historyDiagnostic(canonicalType)), { 'sap-cache-control': '+0' }),
      );

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type, name: NAME });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH, `${path}/versions`]);
  });

  it.each([
    [
      'duplicate primary keys',
      (xml: string) => xml.replace('</properties>', `<entry key="T100KEY-NO">${sourceKey}</entry></properties>`),
    ],
    [
      'only nested primary keys',
      (xml: string) =>
        xml.replace('<properties>', '<properties><detail>').replace('</properties>', '</detail></properties>'),
    ],
    [
      'a contradictory localized message',
      (xml: string) => xml.replace('failed</localizedMessage>', 'denied</localizedMessage>'),
    ],
  ])('stops at the source response with %s', async (_label, change) => {
    mockFetch.mockResolvedValueOnce(mockResponse(404, change(sourceDiagnostic(sourceKey))));

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type, name: NAME });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path]);
  });

  it.each([
    ['750', () => components('750')],
    ['919', () => components('919')],
    ['an installed cloud component', () => components('816', ['SAP_CLOUD'])],
    ['only SAP_BASIS', () => components('758', [])],
    ['a duplicated SAP_BASIS', () => components('758', ['SAP_ABA', 'SAP_BASIS'])],
    ['an unavailable component feed', () => mockResponse(403, 'Forbidden')],
    ['syntax metadata', () => mockResponse(200, '<syntaxConfiguration etag="758"/>')],
  ])('keeps existence unconfirmed without a history request for %s', async (_label, reply) => {
    mockFetch.mockResolvedValueOnce(sourceMiss(sourceKey)).mockResolvedValueOnce(reply());
    setCachedFeatures({ abapRelease: '816', systemType: 'onprem' });

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: '758' }, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH]);
  });

  it.each([
    [
      'a foreign title preceding the installed 750 title',
      componentEntry('SAP_BASIS', '750').replace(
        '<atom:title>',
        `<catalog:title xmlns:catalog="urn:catalog">${componentTitle('758')}</catalog:title><atom:title>`,
      ) + componentEntry('SAP_ABA', '750'),
    ],
    [
      'a foreign SAP_ABA entry',
      componentEntry('SAP_BASIS', '758') +
        '<catalog:entry xmlns:catalog="urn:catalog"><catalog:id>SAP_ABA</catalog:id>' +
        `<catalog:title>${componentTitle('758')}</catalog:title></catalog:entry>`,
    ],
    [
      'a page with an Atom continuation',
      `${componentEntry('SAP_BASIS', '758')}${componentEntry('SAP_ABA', '758')}<atom:link rel="next" href="?page=2"/>`,
    ],
    [
      'a continuation using another Atom prefix',
      componentEntry('SAP_BASIS', '758') +
        componentEntry('SAP_ABA', '758') +
        '<page:link xmlns:page="http://www.w3.org/2005/Atom" rel="next" href="?page=2"/>',
    ],
    [
      'a continuation expressed as an Atom relation URI',
      componentEntry('SAP_BASIS', '758') +
        componentEntry('SAP_ABA', '758') +
        '<atom:link rel="http://www.iana.org/assignments/relation/next" href="?page=2"/>',
    ],
    ...['first', 'last', 'prev', 'previous', 'http://www.iana.org/assignments/relation/previous'].map((relation) => [
      `another inventory page via ${relation} without a next link`,
      componentEntry('SAP_BASIS', '758') +
        componentEntry('SAP_ABA', '758') +
        '<atom:link rel="self" href="/sap/bc/adt/system/components?page=3"/>' +
        `<atom:link rel="${relation}" href="/sap/bc/adt/system/components?page=2"/>`,
    ]),
    [
      'a duplicate native title',
      componentEntry('SAP_BASIS', '758').replace(
        '</atom:entry>',
        `<atom:title>${componentTitle('750')}</atom:title></atom:entry>`,
      ) + componentEntry('SAP_ABA', '758'),
    ],
    [
      'an entry that rebinds the Atom prefix',
      componentEntry('SAP_BASIS', '758') +
        componentEntry('SAP_ABA', '758').replace('<atom:entry>', '<atom:entry xmlns:atom="urn:catalog">'),
    ],
    [
      'a title without installed-component fields',
      componentEntry('SAP_BASIS', '758').replace(componentTitle('758'), '758') + componentEntry('SAP_ABA', '758'),
    ],
  ])('stops after the component feed with %s', async (_label, body) => {
    mockFetch
      .mockResolvedValueOnce(sourceMiss(sourceKey))
      .mockResolvedValueOnce(componentFeed(body))
      .mockResolvedValueOnce(historyMiss(canonicalType));

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type, name: NAME });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH]);
  });

  it('uses the installed 758 title when a foreign title supplies a different release', async () => {
    const basis = componentEntry('SAP_BASIS', '758').replace(
      '<atom:title>',
      `<catalog:title xmlns:catalog="urn:catalog">${componentTitle('750')}</catalog:title><atom:title>`,
    );
    const self = '<atom:link rel="self" href="/sap/bc/adt/system/components"/>';
    mockFetch
      .mockResolvedValueOnce(sourceMiss(sourceKey))
      .mockResolvedValueOnce(componentFeed(basis + componentEntry('SAP_ABA', '758') + self))
      .mockResolvedValueOnce(historyMiss(canonicalType));

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type, name: NAME });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toBe(`${absentText} found for "${NAME}".`);
    expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH, `${path}/versions`]);
  });

  it('uses the selected target client on a warm cache with conflicting release entries', async () => {
    setCachedFeatures({ abapRelease: '816', systemType: 'btp' });
    setCachedFeatures({ abapRelease: '750', systemType: 'btp' }, 'OTH/001');
    setCachedFeatures({ abapRelease: '750', systemType: 'onprem' }, 'SEL/001');
    mockFetch
      .mockResolvedValueOnce(sourceMiss(sourceKey))
      .mockResolvedValueOnce(components('758'))
      .mockResolvedValueOnce(historyMiss(canonicalType));

    const result = await handleToolCall(
      createClient(),
      { ...DEFAULT_CONFIG, targetId: 'SEL/001', abapRelease: '750' },
      'SAPRead',
      { type, name: NAME },
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toBe(`${absentText} found for "${NAME}".`);
    expect(requests().map((url) => [url.host, url.pathname])).toEqual(
      [path, COMPONENTS_PATH, `${path}/versions`].map((resource) => ['sap:8000', resource]),
    );
  });

  it.each(['configured', 'probed'])('skips qualification when the selected target is %s as cloud', async (kind) => {
    mockFetch.mockResolvedValueOnce(sourceMiss(sourceKey));
    if (kind === 'probed') {
      setCachedFeatures({ abapRelease: '816', systemType: 'btp', systemTypeSource: 'probe' }, 'SEL/001');
    }

    const result = await handleToolCall(
      createClient(),
      { ...DEFAULT_CONFIG, targetId: 'SEL/001', systemType: kind === 'configured' ? 'btp' : 'auto' },
      'SAPRead',
      { type, name: NAME },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path]);
  });

  it.each(['router wording', 'an object miss'])(
    'propagates cancellation during components lookup for %s',
    async (kind) => {
      const controller = new AbortController();
      mockFetch
        .mockResolvedValueOnce(kind === 'router wording' ? routeMiss(path) : sourceMiss(sourceKey))
        .mockImplementationOnce(async () => {
          controller.abort();
          return components('758');
        });

      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPRead',
        { type, name: NAME },
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        controller.signal,
      );

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toMatch(/cancelled/i);
      expect(requests().map((url) => url.pathname)).toEqual([path, COMPONENTS_PATH]);
    },
  );

  it.each(['SAPRead.VERSIONS', 'SAPRead.COMPONENTS'])('honors the administrator’s %s deny rule', async (denied) => {
    mockFetch.mockResolvedValueOnce(sourceMiss(sourceKey));
    const denyActions = [denied];

    const result = await handleToolCall(
      createClient(),
      { ...DEFAULT_CONFIG, abapRelease: '758', denyActions },
      'SAPRead',
      { type, name: NAME },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path]);
  });

  it('preserves a direct permission error', async () => {
    mockFetch.mockResolvedValue(mockResponse(403, 'Forbidden'));

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: '758' }, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Authorization error');
    expect(requests().map((url) => url.pathname)).toEqual([path]);
  });
});
