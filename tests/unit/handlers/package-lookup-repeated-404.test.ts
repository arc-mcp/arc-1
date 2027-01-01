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
  ['fugr-ff', 'SUSR'],
  ['prog-p', '$ABAPGIT'],
])('resolves a recorded %s metadata document after a cached miss', async (fixture, pkg) => {
  const file = new URL(`../../fixtures/relations/${fixture}.json`, import.meta.url);
  const { uri, metadataXml } = JSON.parse(readFileSync(file, 'utf8'));
  mockFetch.mockResolvedValueOnce(mockResponse(200, metadataXml));
  expect(await client().resolveObjectPackage(uri)).toBe(pkg);
});

const program = `<program:abapProgram adtcore:type="PROG/P" adtcore:name="/NS/ZREPORT" adtcore:version="inactive">
  <adtcore:packageRef adtcore:name="$TMP"/></program:abapProgram>`;
it.each([
  ['wrong program', program.replace('ZREPORT', 'ZOTHER')],
  ['wrong type', program.replace('PROG/P', 'PROG/I')],
  ['unsaved version', program.replace('inactive', 'new')],
  ['ambiguous package', program.replace('</program:', '<adtcore:packageRef adtcore:name="ZOTHER"/></program:')],
])('refuses activation after a cached miss on %s', async (_label, xml) => {
  mockFetch
    .mockResolvedValueOnce(mockResponse(200, xml, { 'x-csrf-token': 'token' }))
    .mockResolvedValueOnce(mockResponse(200, '<activation activationExecuted="true"/>'));
  const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPActivate', { type: 'PROG', name: '/NS/ZREPORT' });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('program metadata');
  expect(methods()).toEqual(['GET', 'GET']);
});

it('accepts a saved inactive program with an encoded namespace', async () => {
  mockFetch.mockResolvedValueOnce(mockResponse(200, program));
  expect(await client().resolveObjectPackage('/sap/bc/adt/programs/programs/%2FNS%2FZREPORT')).toBe('$TMP');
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

it('rechecks the main source of a new function group at the requested version', async () => {
  mockFetch.mockResolvedValueOnce(mockResponse(200, 'FUNCTION-POOL zgrp.'));
  const result = await client().getFunctionGroupSource('ZGRP', { version: 'active' });
  expect(result.source).toBe('FUNCTION-POOL zgrp.');
  expect(mockFetch.mock.calls[1]?.[0]).toContain('/functions/groups/ZGRP/source/main?version=active&_=');
});

it('does not recheck a missing function module as a function group', async () => {
  await expect(client().getFunction('ZGRP', 'ZFUNC')).rejects.toMatchObject({ statusCode: 404 });
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('recovers an MSAG read for update in the requested language', async () => {
  mockFetch.mockResolvedValueOnce(mockResponse(200, '<mc:messageClass adtcore:name="ZMC"/>'));
  expect((await client().getMessageClassInfo('ZMC', 'DE')).name).toBe('ZMC');
  expect(mockFetch.mock.calls[1]?.[0]).toContain('/messageclass/ZMC?language=D&_=');
});

it('recovers the saved DTEL metadata after the package check', async () => {
  const xml =
    '<blue:wbobj adtcore:name="ZDT"><adtcore:packageRef adtcore:name="$TMP"/><dtel:dataElement><dtel:shortFieldLabel>Draft</dtel:shortFieldLabel></dtel:dataElement></blue:wbobj>';
  mockFetch
    .mockResolvedValueOnce(mockResponse(200, xml))
    .mockResolvedValueOnce(mockResponse(404, ''))
    .mockResolvedValueOnce(mockResponse(200, xml));
  const adt = client();
  await adt.resolveObjectPackage('/sap/bc/adt/ddic/dataelements/ZDT');
  expect((await adt.getDataElement('ZDT')).shortLabel).toBe('Draft');
  expect(mockFetch.mock.calls[3]?.[0]).toContain('/ddic/dataelements/ZDT?_=');
});

it('recovers the include context before single activation after the package check', async () => {
  const xml =
    '<include:abapInclude include:contextRefCount="1"><adtcore:packageRef adtcore:name="$TMP"/><include:contextRef adtcore:uri="/sap/bc/adt/programs/programs/zmain"/></include:abapInclude>';
  mockFetch.mockImplementation(async (url, init) => {
    if (init.method === 'GET' && !new URL(url).searchParams.has('_')) return mockResponse(404, '');
    return mockResponse(200, init.method === 'GET' ? xml : '<activation activationExecuted="true"/>', {
      'x-csrf-token': 'token',
    });
  });
  const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPActivate', { type: 'INCL', name: 'ZINCL' });
  expect(result.isError).toBeUndefined();
  const posts = mockFetch.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0]?.[1].body).toContain('ZINCL?context=%2Fsap%2Fbc%2Fadt%2Fprograms%2Fprograms%2Fzmain');
});
