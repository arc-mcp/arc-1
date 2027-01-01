import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from '../handlers/setup-undici-mock.js';

beforeEach(() => {
  mockFetch.mockReset();
});

it('recovers the raw test include even when the class metadata also has a cached 404', async () => {
  const metadata = readFileSync(
    new URL('../../fixtures/extensions/source/class-metadata-750.xml', import.meta.url),
    'utf8',
  );
  mockFetch
    .mockResolvedValueOnce(mockResponse(404, ''))
    .mockResolvedValueOnce(mockResponse(404, ''))
    .mockResolvedValueOnce(mockResponse(200, metadata))
    .mockResolvedValueOnce(mockResponse(200, 'draft'));
  const result = await createClient().getClassInclude('CL_SEEF_ADT_TEST_AUNIT_1', 'testclasses');
  expect(result.source).toBe('draft');
  expect(mockFetch.mock.calls[2]?.[0]).toContain('/CL_SEEF_ADT_TEST_AUNIT_1?_=');
  expect(mockFetch.mock.calls[3]?.[0]).toContain('/includes/testclasses?_=');
});

it.each(['active', 'inactive'] as const)('preserves the explicit %s view and ETag on a new URL', async (version) => {
  mockFetch.mockResolvedValueOnce(mockResponse(404, '')).mockResolvedValueOnce(mockResponse(304, '', { etag: 'v1' }));
  const result = await createClient().getClassInclude('/NS/CL_TEST', 'testclasses', { version, ifNoneMatch: 'v1' });
  expect(result).toMatchObject({ notModified: true, source: '', etag: 'v1' });
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(mockFetch.mock.calls[1]?.[0]).toContain(`/%2FNS%2FCL_TEST/includes/testclasses?version=${version}&_=`);
  expect(mockFetch.mock.calls[1]?.[1].headers['If-None-Match']).toBe('v1');
});

it.each([403, 404, 410])('returns HTTP %i from a fresh read without another attempt', async (status) => {
  mockFetch.mockResolvedValueOnce(mockResponse(404, '')).mockResolvedValueOnce(mockResponse(status, ''));
  await expect(createClient().getProgram('ZNEW')).rejects.toMatchObject({ statusCode: status });
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it.each([403, 404, 410])('does not recheck an unambiguous HTTP %i response', async (status) => {
  mockFetch.mockResolvedValue(mockResponse(status, '', { 'sap-cache-control': '+0' }));
  await expect(createClient().getClassInclude('ZCL_TEST', 'testclasses')).rejects.toMatchObject({
    statusCode: status,
  });
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('does not repeat a source read that explicitly disallows replay', async () => {
  mockFetch.mockResolvedValue(mockResponse(404, ''));
  await expect(createClient().getProgram('ZNEW', { noReplay: true })).rejects.toMatchObject({ statusCode: 404 });
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('recovers both class metadata and main source on a structured read', async () => {
  mockFetch.mockImplementation(async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.includes('/includes/')) return mockResponse(404, '', { 'sap-cache-control': '+0' });
    if (!searchParams.has('_')) return mockResponse(404, '');
    return mockResponse(200, pathname.endsWith('/source/main') ? 'saved' : '<class:abapClass adtcore:name="ZCL_NEW"/>');
  });
  expect(await createClient().getClassStructured('ZCL_NEW')).toMatchObject({
    metadata: { name: 'ZCL_NEW' },
    main: 'saved',
  });
});

it('keeps a confirmed absent test include optional on 750', async () => {
  const metadata =
    '<class:abapClass adtcore:name="ZCL_EXAMPLE" adtcore:type="CLAS/OC"><class:include class:includeType="definitions"/><class:include class:includeType="main"/></class:abapClass>';
  mockFetch.mockImplementation(async (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/includes/testclasses')) return mockResponse(404, '');
    return mockResponse(200, path.endsWith('/ZCL_EXAMPLE') ? metadata : 'source');
  });
  const result = await createClient().getClassStructured('ZCL_EXAMPLE');
  expect(result.testclasses).toBeNull();
  expect(result.main).toBe('source');
  expect(mockFetch).toHaveBeenCalledTimes(7);
});
