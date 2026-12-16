import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from '../handlers/setup-undici-mock.js';

beforeEach(() => {
  mockFetch.mockReset();
});

it('recovers the raw test include from the alternate URL after a replayable 404', async () => {
  const metadata = readFileSync(
    new URL('../../fixtures/extensions/source/class-metadata-750.xml', import.meta.url),
    'utf8',
  );
  mockFetch
    .mockResolvedValueOnce(mockResponse(404, ''))
    .mockResolvedValueOnce(mockResponse(200, metadata))
    .mockResolvedValueOnce(mockResponse(200, 'draft'));
  const result = await createClient().getClassInclude('CL_SEEF_ADT_TEST_AUNIT_1', 'testclasses');
  expect(result.source).toBe('draft');
  expect(mockFetch.mock.calls[2]?.[0]).toContain('/includes/testclasses?version=inactive');
});

it.each(['active', 'inactive'] as const)('leaves explicit %s test include misses alone', async (version) => {
  mockFetch.mockResolvedValue(mockResponse(404, ''));
  await expect(createClient().getClassInclude('ZCL_TEST', 'testclasses', { version })).rejects.toMatchObject({
    statusCode: 404,
  });
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('does not recheck a test include on a non-cacheable 404', async () => {
  mockFetch.mockResolvedValue(mockResponse(404, '', { 'sap-cache-control': '+0' }));
  await expect(createClient().getClassInclude('ZCL_TEST', 'testclasses')).rejects.toMatchObject({
    statusCode: 404,
  });
  expect(mockFetch).toHaveBeenCalledTimes(1);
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
