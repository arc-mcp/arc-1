import { beforeEach, expect, it } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const name = '/NS/ZCL_RECENT';
const path = '/sap/bc/adt/oo/classes/%2FNS%2FZCL_RECENT';
const client = () =>
  new AdtClient({ baseUrl: 'http://sap:8000', safety: { ...unrestrictedSafetyConfig(), allowedPackages: ['$TMP'] } });
const remove = () => handleToolCall(client(), DEFAULT_CONFIG, 'SAPWrite', { action: 'delete', type: 'CLAS', name });
const search = (type = 'CLAS/OC', match = name) =>
  mockResponse(
    200,
    `<adtcore:objectReferences><adtcore:objectReference adtcore:type="${type}" adtcore:name="${match}" adtcore:packageName="$TMP"/></adtcore:objectReferences>`,
  );
const metadata = `<?xml version="1.0"?><class:abapClass xmlns:class="http://www.sap.com/adt/oo/classes" xmlns:adtcore="http://www.sap.com/adt/core"
  adtcore:name="${name}" adtcore:type="CLAS/OC" adtcore:version="inactive"><adtcore:packageRef adtcore:name="$TMP"/></class:abapClass>`;
const token = { 'x-csrf-token': 'T' };

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValueOnce(mockResponse(404, 'Class not found'));
});

it.each(['active', 'inactive'])('verifies a saved %s class before updating its definitions', async (version) => {
  mockFetch
    .mockResolvedValueOnce(search())
    .mockResolvedValueOnce(mockResponse(200, metadata.replace('inactive', version), token))
    .mockResolvedValueOnce(mockResponse(200, '<LOCK_HANDLE>L</LOCK_HANDLE>', token))
    .mockResolvedValue(mockResponse(200, ''));
  const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPWrite', {
    action: 'update',
    type: 'CLAS',
    name,
    include: 'definitions',
    source: 'TYPES ty_data TYPE i.',
  });
  expect(result.isError, result.content[0]?.text).toBeUndefined();
  const urls = mockFetch.mock.calls.map(([url]) => new URL(url));
  expect(urls[0]?.pathname).toBe(path);
  expect(urls[1]?.searchParams.get('query')).toBe(name);
  expect(urls[1]?.searchParams.get('objectType')).toBe('CLAS/OC');
  expect(urls[2]?.pathname).toBe(path);
  expect(urls[2]?.searchParams.get('version')).toBe('inactive');
  const puts = mockFetch.mock.calls.filter(([, init]) => init.method === 'PUT').map(([url]) => new URL(url));
  expect(puts).toHaveLength(1);
  expect(puts[0]?.pathname).toBe(`${path}/includes/definitions`);
  expect(puts[0]?.searchParams.has('version')).toBe(false);
});

it.each([
  ['wrong type', search('INTF/OI')],
  ['wrong name', search('CLAS/OC', 'ZCL_OTHER')],
  ['forbidden', mockResponse(403, 'Forbidden')],
])('avoids the alternate URL after a %s search result', async (_label, result) => {
  mockFetch.mockResolvedValueOnce(result);
  expect((await remove()).isError).toBe(true);
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it.each([
  ['disallowed package', metadata.replace('$TMP', 'ZOTHER')],
  ['missing package', metadata.replace('$TMP', '')],
  ['wrong class', metadata.replace(name, 'ZCL_OTHER')],
  ['wrong type', metadata.replace('CLAS/OC', 'INTF/OI')],
  ['wrong root', metadata.replaceAll('abapClass', 'abapProgram')],
  ['unsaved version', metadata.replace('inactive', 'new')],
  ['extra root', `${metadata}<additional/>`],
  [
    'multiple packages',
    metadata.replace('</class:abapClass>', '<adtcore:packageRef adtcore:name="ZOTHER"/></class:abapClass>'),
  ],
  ['incomplete XML', metadata.split('</class:')[0]!],
  ['second 404', ''],
])('refuses deletion before locking on %s', async (_label, xml) => {
  mockFetch.mockResolvedValueOnce(search()).mockResolvedValueOnce(mockResponse(xml ? 200 : 404, xml, token));
  const result = await remove();
  expect(result.isError).toBe(true);
  expect(mockFetch.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET', 'GET']);
});

it.each([`${path}?version=active`, `${path}/includes/definitions`])('keeps the original 404 for %s', async (uri) => {
  await expect(client().resolveObjectPackage(uri)).rejects.toMatchObject({ statusCode: 404 });
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it.each([
  [403, {}],
  [404, { 'sap-cache-control': '+0' }],
] as const)('leaves a non-replayable HTTP %s alone', async (status, headers) => {
  mockFetch.mockReset().mockResolvedValueOnce(mockResponse(status, 'Denied', headers));
  expect((await remove()).isError).toBe(true);
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
