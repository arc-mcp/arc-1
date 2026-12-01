import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError, AdtNetworkError, AdtResponseLimitError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const name = '/NS/ZREPORT';
const programUri = '/sap/bc/adt/programs/programs/%2FNS%2FZREPORT';
const searchUri = '/sap/bc/adt/repository/informationsystem/search';
const defaultRead = { path: programUri, version: null, method: 'GET' };
const searchRead = { path: searchUri, version: null, method: 'GET' };
const alternateRead = { path: programUri, version: 'inactive', method: 'GET' };
const activate = () =>
  handleToolCall(
    new AdtClient({ baseUrl: 'http://sap:8000', safety: { ...unrestrictedSafetyConfig(), allowedPackages: ['$TMP'] } }),
    DEFAULT_CONFIG,
    'SAPActivate',
    { type: 'PROG', name },
  );

function programMetadata(packageName?: string, programName = name, version = 'inactive') {
  const packageRef = packageName ? `<adtcore:packageRef adtcore:name="${packageName}"/>` : '';
  return `<program:abapProgram xmlns:program="http://www.sap.com/adt/programs/programs" xmlns:adtcore="http://www.sap.com/adt/core"
    adtcore:name="${programName}" adtcore:type="PROG/P" adtcore:version="${version}">${packageRef}</program:abapProgram>`;
}

function searchResults(programName?: string) {
  const ref = programName ? `<adtcore:objectReference adtcore:name="${programName}" adtcore:type="PROG/P"/>` : '';
  return mockResponse(
    200,
    `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">${ref}</adtcore:objectReferences>`,
  );
}

function requests() {
  return mockFetch.mock.calls.map(([url, init]) => {
    const parsed = new URL(String(url));
    return { path: parsed.pathname, version: parsed.searchParams.get('version'), method: init?.method };
  });
}

describe('PROG package lookup after a potentially repeated 404', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each(['active', 'inactive'])(
    'accepts a verified %s program and activates the original URI once',
    async (version) => {
      mockFetch
        .mockResolvedValueOnce(mockResponse(404, 'Program not found'))
        .mockResolvedValueOnce(searchResults(name))
        .mockResolvedValueOnce(mockResponse(200, programMetadata('$TMP', name, version), { 'x-csrf-token': 'token' }))
        .mockResolvedValueOnce(mockResponse(200, '<activation activationExecuted="true"/>'));

      const result = await activate();
      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toContain('Successfully activated');
      expect(requests()).toEqual([
        defaultRead,
        searchRead,
        alternateRead,
        { path: '/sap/bc/adt/activation', version: null, method: 'POST' },
      ]);
      const search = new URL(String(mockFetch.mock.calls[1]?.[0])).searchParams;
      expect(search.get('query')).toBe(name);
      expect(search.get('objectType')).toBe('PROG/P');
      expect(mockFetch.mock.calls[3]?.[1]?.body).toContain(`adtcore:uri="${programUri}"`);
    },
  );

  it.each([
    ['a disallowed package', programMetadata('ZOTHER'), 'blocked by safety configuration'],
    ['a missing package', programMetadata(), 'not found'],
    ['a different program', programMetadata('$TMP', '/NS/ZOTHER'), 'not found'],
    ['a new, unsaved version', programMetadata('$TMP', name, 'new'), 'not found'],
  ])('refuses activation for %s in the alternate response', async (_label, metadata, detail) => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(404, 'Program not found'))
      .mockResolvedValueOnce(searchResults(name))
      .mockResolvedValueOnce(mockResponse(200, metadata));

    const result = await activate();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(detail);
    expect(requests()).toEqual([defaultRead, searchRead, alternateRead]);
  });

  it.each([undefined, '/NS/ZOTHER'])('leaves the inactive URL unqueried without an exact match (%s)', async (match) => {
    mockFetch.mockResolvedValueOnce(mockResponse(404, 'Program not found')).mockResolvedValueOnce(searchResults(match));
    const result = await activate();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('not found');
    expect(requests()).toEqual([defaultRead, searchRead]);
  });

  it('keeps the original program 404 and retry advice when repository search is forbidden', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(404, 'Program not found'))
      .mockResolvedValueOnce(mockResponse(403, 'Search forbidden'));

    const result = await activate();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`status 404 at ${programUri}`);
    expect(result.content[0]?.text).toContain('wait 60 seconds and retry');
    expect(requests()).toEqual([defaultRead, searchRead]);
  });

  it.each([
    ['a cancelled request', new AdtNetworkError('Cancelled', new DOMException('Cancelled', 'AbortError'))],
    ['a response limit', new AdtResponseLimitError(100, 101, 'repository-search')],
    ['a different SAP error', new AdtApiError('Bad request', 400, searchUri)],
  ])('propagates %s from repository search', async (_label, error) => {
    mockFetch.mockResolvedValueOnce(mockResponse(404, 'Program not found'));
    const client = new AdtClient({ baseUrl: 'http://sap:8000', safety: unrestrictedSafetyConfig() });
    vi.spyOn(client, 'searchObject').mockRejectedValueOnce(error);

    await expect(client.resolveObjectPackage(programUri)).rejects.toBe(error);
    expect(requests()).toEqual([defaultRead]);
  });

  it.each([
    [programUri, 404, { 'sap-cache-control': '+0' }],
    [programUri, 403, {}],
    [`${programUri}/source/main`, 404, {}],
    [`${programUri}?version=active`, 404, {}],
    ['/sap/bc/adt/programs/includes/ZREPORT', 404, {}],
  ] as const)('leaves other failures alone (%s, HTTP %s)', async (uri, status, headers) => {
    mockFetch.mockResolvedValueOnce(mockResponse(status, 'SAP rejected the read', headers));
    const client = new AdtClient({ baseUrl: 'http://sap:8000', safety: unrestrictedSafetyConfig() });
    await expect(client.resolveObjectPackage(uri)).rejects.toMatchObject({ statusCode: status });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('stops after the alternate read also returns 404', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(404, 'Default not found'))
      .mockResolvedValueOnce(searchResults(name))
      .mockResolvedValueOnce(mockResponse(404, 'Inactive not found'));
    const result = await activate();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('not found');
    expect(requests()).toEqual([defaultRead, searchRead, alternateRead]);
  });
});
