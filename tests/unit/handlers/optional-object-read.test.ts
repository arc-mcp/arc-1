import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

const NAME = 'ZARC1_NX_RRA8T6PLO';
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

function sourceMiss(number: string, name = NAME) {
  return mockResponse(
    404,
    exception('Object database read failed', {
      'T100KEY-ID': 'SWB_TOOL',
      'T100KEY-NO': number,
      'T100KEY-V1': name,
    }),
    { 'sap-cache-control': '+0' },
  );
}

function historyMiss(type: string, name = NAME, number = '001', fresh = true) {
  return mockResponse(
    404,
    exception('Versioning message', {
      'T100KEY-ID': 'WB_VERSIONING',
      'T100KEY-NO': number,
      'T100KEY-V1': type,
      'T100KEY-V2': name,
    }),
    fresh ? { 'sap-cache-control': '+0' } : {},
  );
}

function requests() {
  return mockFetch.mock.calls.map(([url]) => new URL(String(url)));
}

describe.each(CASES)('SAPRead $type absence qualification', ({ type, canonicalType, path, sourceKey, absentText }) => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
  });

  it.each(['EN', 'DE'])('reports the 750 router response in %s without another lookup', async (language) => {
    const resource = path.slice(0, 50);
    const message =
      language === 'EN' ? `Resource  ${resource} does not exist.` : `Ressource  ${resource} existiert nicht`;
    mockFetch.mockResolvedValueOnce(mockResponse(404, exception(message)));

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: '750' }, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`SAP could not route this ${canonicalType} read`);
    expect(requests().map((url) => url.pathname)).toEqual([path]);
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
    mockFetch.mockResolvedValueOnce(sourceMiss(sourceKey)).mockResolvedValueOnce(historyMiss(canonicalType));

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: release }, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toBe(`${absentText} found for "${NAME}".`);
    expect(requests().map((url) => url.pathname)).toEqual([path, `${path}/versions`]);
    expect(requests()[0]?.searchParams.get('version')).toBe('active');
    expect(requests()[1]?.searchParams.has('version')).toBe(false);
    expect(mockFetch.mock.calls[1]?.[1]).toMatchObject({
      method: 'GET',
      headers: { Accept: 'application/atom+xml;type=feed' },
      redirect: 'manual',
    });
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
    ['possibly replayed 404', () => historyMiss(canonicalType, NAME, '001', false)],
  ])('leaves an inactive-version 404 unconfirmed after %s', async (_label, reply) => {
    mockFetch.mockImplementation((url: string) => {
      const requestPath = new URL(url).pathname;
      if (requestPath === path) return Promise.resolve(sourceMiss(sourceKey));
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

  it.each(['750', '919'])('keeps object existence unconfirmed without a history request on %s', async (release) => {
    mockFetch.mockResolvedValueOnce(sourceMiss(sourceKey));

    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, abapRelease: release }, 'SAPRead', {
      type,
      name: NAME,
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('could not confirm whether the object exists');
    expect(requests().map((url) => url.pathname)).toEqual([path]);
  });

  it('honors the administrator’s version-history deny rule', async () => {
    mockFetch.mockResolvedValueOnce(sourceMiss(sourceKey));
    const client = createClient();
    const denyActions = ['SAPRead.VERSIONS'];

    const result = await handleToolCall(
      client.withSafety({ ...client.safety, denyActions }),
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
