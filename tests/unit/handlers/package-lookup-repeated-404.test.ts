import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { AdtNetworkError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const classUri = '/sap/bc/adt/oo/classes/%2FNS%2FZCL_RECENT';
const client = () =>
  new AdtClient({ baseUrl: 'http://sap:8000', safety: { ...unrestrictedSafetyConfig(), allowedPackages: ['$TMP'] } });
const remove = () =>
  handleToolCall(client(), DEFAULT_CONFIG, 'SAPWrite', { action: 'delete', type: 'CLAS', name: '/NS/ZCL_RECENT' });
const metadata = `<?xml version="1.0"?><class:abapClass adtcore:type="CLAS/OC" adtcore:name="/NS/ZCL_RECENT" adtcore:version="active">
  <adtcore:packageRef adtcore:name="$TMP"/></class:abapClass>`;
const inPackage = (pkg: string) => mockResponse(200, metadata.replace('$TMP', pkg));
const methods = () => mockFetch.mock.calls.map(([, init]) => init.method);

// SAP_BASIS 7.50 sends a 404 without sap-cache-control and repeats it for the same URL.
beforeEach(() => {
  mockFetch.mockReset().mockResolvedValueOnce(mockResponse(404, 'Not found'));
});

it.each([classUri, `${classUri}?version=active`])('reads the same object at a new URL each time: %s', async (uri) => {
  mockFetch
    .mockResolvedValueOnce(inPackage('$TMP'))
    .mockResolvedValueOnce(mockResponse(404, 'Not found'))
    .mockResolvedValueOnce(inPackage('$TMP'));
  const adt = client();
  expect(await adt.resolveObjectPackage(uri, 'application/xml')).toBe('$TMP');
  expect(await adt.resolveObjectPackage(uri, 'application/xml')).toBe('$TMP');

  const [first, second, , fourth] = mockFetch.mock.calls.map(([url]) => String(url));
  expect(new Set([first, second, fourth]).size).toBe(3);
  for (const retried of [second, fourth]) {
    const url = new URL(retried!);
    url.searchParams.delete('_');
    expect(url.href).toBe(new URL(first!).href);
  }
  expect(mockFetch.mock.calls.map(([, init]) => init.headers.Accept)).toEqual(Array(4).fill('application/xml'));
});

it.each([
  ['clas-oc', 'ZSSI_IMPORTER'],
  ['fugr-ff', 'SUSR'],
  ['tabl-ds', '/BOBF/FRAMEWORK'],
  ['prog-p', '$ABAPGIT'],
])('resolves a recorded %s metadata document after a cached miss', async (fixture, pkg) => {
  const file = new URL(`../../fixtures/relations/${fixture}.json`, import.meta.url);
  const { uri, metadataXml } = JSON.parse(readFileSync(file, 'utf8'));
  mockFetch.mockResolvedValueOnce(mockResponse(200, metadataXml));
  expect(await client().resolveObjectPackage(uri)).toBe(pkg);
});

it('uses the group package when an include is addressed through its function group', async () => {
  const uri = '/sap/bc/adt/functions/groups/%2FABC%2FNAME/includes/%2FABC%2FLNAMEB03';
  const include = `<finclude:abapFunctionGroupInclude adtcore:name="/ABC/LNAMEB03">
    <adtcore:containerRef adtcore:name="/ABC/NAME" adtcore:packageName="$TMP"/></finclude:abapFunctionGroupInclude>`;
  mockFetch.mockResolvedValueOnce(mockResponse(200, include));
  expect(await client().resolveObjectPackage(uri)).toBe('$TMP');
});

const program = `<program:abapProgram adtcore:type="PROG/P" adtcore:name="/NS/ZREPORT" adtcore:version="inactive">
  <adtcore:packageRef adtcore:name="$TMP"/></program:abapProgram>`;
const programUri = '/sap/bc/adt/programs/programs/%2FNS%2FZREPORT';
const activate = () => handleToolCall(client(), DEFAULT_CONFIG, 'SAPActivate', { type: 'PROG', name: '/NS/ZREPORT' });

it.each([
  ['wrong object', program.replace('ZREPORT', 'ZOTHER')],
  ['wrong type', program.replace('PROG/P', 'PROG/I')],
  ['wrong root', program.replaceAll('abapProgram', 'abapInclude')],
  ['unsaved version', program.replace('inactive', 'new')],
  ['missing version', program.replace('adtcore:version="inactive"', '')],
  ['ambiguous package', program.replace('</program:', '<adtcore:packageRef adtcore:name="ZOTHER"/></program:')],
  ['conflicting package name', program.replace('name="$TMP"', 'name="$TMP" adtcore:packageName="ZOTHER"')],
  [
    'conflicting container',
    program.replace('</program:', '<adtcore:containerRef adtcore:packageName="ZOTHER"/></program:'),
  ],
  [
    'multiple containers',
    program.replace(
      '</program:',
      '<adtcore:containerRef adtcore:packageName="$TMP"/><adtcore:containerRef adtcore:packageName="ZOTHER"/></program:',
    ),
  ],
  ['container only', program.replace('packageRef adtcore:name=', 'containerRef adtcore:packageName=')],
  ['empty package', program.replace('$TMP', ' ')],
  [
    'nested package',
    program.replace('<adtcore:packageRef', '<x><adtcore:packageRef').replace('</program:', '</x></program:'),
  ],
  ['extra root', `${program}<other/>`],
  ['incomplete XML', program.split('</program:')[0]!],
])('refuses activation before a POST on %s', async (_label, xml) => {
  mockFetch
    .mockResolvedValueOnce(mockResponse(200, xml, { 'x-csrf-token': 'token' }))
    .mockResolvedValueOnce(mockResponse(200, '<activation activationExecuted="true"/>'));
  const result = await activate();
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('program metadata');
  expect(methods()).toEqual(['GET', 'GET']);
});

it('accepts a saved inactive program with an encoded namespace', async () => {
  mockFetch
    .mockResolvedValueOnce(mockResponse(200, program, { 'x-csrf-token': 'token' }))
    .mockResolvedValueOnce(mockResponse(200, '<activation activationExecuted="true"/>'));
  expect((await activate()).isError).toBeUndefined();
  expect(methods()).toEqual(['GET', 'GET', 'POST']);
  expect(mockFetch.mock.calls[2]?.[1]?.body).toContain(`adtcore:uri="${programUri}"`);
});

it('refuses the write before any lock when the second answer names a package outside the allowlist', async () => {
  mockFetch.mockResolvedValueOnce(inPackage('ZOTHER'));
  const result = await remove();
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('blocked by safety configuration');
  expect(methods()).toEqual(['GET', 'GET']);
});

it('preserves an authorization error from the second read', async () => {
  mockFetch.mockResolvedValueOnce(mockResponse(403, 'Forbidden'));
  await expect(client().resolveObjectPackage(classUri)).rejects.toMatchObject({ statusCode: 403 });
  expect(methods()).toEqual(['GET', 'GET']);
});

it('reports a confirmed miss with the original URL and without advice to wait', async () => {
  mockFetch.mockResolvedValueOnce(mockResponse(404, 'Not found'));
  const result = await remove();
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain(`status 404 at ${classUri}: `);
  expect(result.content[0]?.text).not.toContain('wait 60 seconds');
  expect(methods()).toEqual(['GET', 'GET']);
});

it('does not take a cancelled second read for a confirmed miss', async () => {
  const caller = new AbortController();
  mockFetch.mockReset().mockImplementationOnce(async () => {
    caller.abort();
    return mockResponse(404, 'Not found');
  });
  const read = client().resolveObjectPackage(classUri, undefined, { signal: caller.signal });
  await expect(read).rejects.toBeInstanceOf(AdtNetworkError);
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it.each([
  [404, { 'sap-cache-control': '+0' }],
  [403, {}],
] as const)('asks only once when SAP does not repeat the answer (HTTP %s)', async (status, headers) => {
  mockFetch.mockReset().mockResolvedValueOnce(mockResponse(status, 'Refused', headers));
  await expect(client().resolveObjectPackage(classUri)).rejects.toMatchObject({ statusCode: status });
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
