import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtNetworkError } from '../../../src/adt/errors.js';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const source = '{"formatVersion":"1","generalInformation":{"className":"ZCL_JOB","catalogName":"ZARC1_CAT"}}';
const posts = () => mockFetch.mock.calls.filter(([, init]) => init?.method === 'POST');
const aploCollection = '/sap/bc/adt/applicationlog/objects';
const aploName = 'ZARC1_APP';
const aploObject = `${aploCollection}/${aploName}`;
const isAploSchema = (path: string) => path === `${aploCollection}/$new/schema` || path === `${aploObject}/schema`;
const lockResponse = mockResponse(200, '<a><LOCK_HANDLE>L1</LOCK_HANDLE></a>', { 'x-csrf-token': 'T' });

beforeEach(() => {
  vi.resetAllMocks();
  mockFetch.mockImplementation(async (url: string) =>
    isAploSchema(new URL(url).pathname) ? mockResponse(404, '') : lockResponse,
  );
});

// I1: a create targets the caller's package, so the allowlist must refuse it before the POST.
it.each(['APLO', 'SAJC', 'SAJT'])('refuses a %s create outside the package allowlist before any POST', async (type) => {
  const client = createClient();
  const result = await handleToolCall(
    client.withSafety({ ...client.safety, allowedPackages: ['$TMP'] }),
    DEFAULT_CONFIG,
    'SAPWrite',
    { action: 'create', type, name: 'ZARC1_APP', package: 'ZOTHER', source },
  );
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain("'ZOTHER'");
  expect(posts()).toHaveLength(0);
});

// The POST already created the object (APLO: active); a bare PUT error invites the same create again.
it.each(['APLO', 'SAJT'])('names the created %s when the follow-up source write fails', async (type) => {
  mockFetch.mockImplementation(async (url: string, init?: { method?: string }) => {
    if (isAploSchema(new URL(url).pathname)) return mockResponse(404, '');
    return init?.method === 'PUT' ? mockResponse(400, '') : lockResponse;
  });
  const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, minimalErrors: true }, 'SAPWrite', {
    action: 'create',
    type,
    name: 'ZARC1_APP',
    package: '$TMP',
    source,
  });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain(
    `${type} ZARC1_APP was created in package $TMP${type === 'APLO' ? ' and is active' : ''},`,
  );
  expect(result.content[0]?.text).toContain('do not repeat create');
});

// Name validation is local: an overlong APLO name must not become an ambiguous server-side create error.
it('refuses an APLO name longer than 20 characters before any POST', async () => {
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    action: 'create',
    type: 'APLO',
    name: 'Z'.repeat(21),
    package: '$TMP',
  });
  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain('at most 20');
  expect(posts()).toHaveLength(0);
});

it('keeps the created-object guidance on a network failure even when cache invalidation fails', async () => {
  const client = createClient();
  vi.spyOn(client.http, 'withStatefulSession').mockRejectedValue(new AdtNetworkError('Connection interrupted'));
  const cache = new CachingLayer(new MemoryCache());
  const invalidate = vi.spyOn(cache, 'invalidate').mockImplementation(() => {
    throw new Error('SQLITE_BUSY');
  });
  const result = await handleToolCall(
    client,
    { ...DEFAULT_CONFIG, minimalErrors: true },
    'SAPWrite',
    {
      action: 'create',
      type: 'APLO',
      name: 'ZARC1_APP',
      package: '$TMP',
      source,
    },
    undefined,
    undefined,
    cache,
  );
  expect(result.isError).toBe(true);
  expect(posts()).toHaveLength(1);
  expect(invalidate).toHaveBeenCalled();
  expect(result.content[0]?.text).toContain('APLO ZARC1_APP was created');
  expect(result.content[0]?.text).toContain('do not repeat create');
  expect(result.content[0]?.text).not.toContain('SQLITE_BUSY');
});

describe('APLO source schema checks', () => {
  const schemaLimit = 64 * 1024;
  const schemaPaths = [
    ['create', `${aploCollection}/$new/schema`],
    ['update', `${aploObject}/schema`],
  ];
  const validSource = '{ "formatVersion": "1", "subobjects": [{ "name": "SUBOBJECT" }] }';
  const schema = JSON.stringify({
    type: 'object',
    properties: {
      formatVersion: { type: 'string', const: '1' },
      subobjects: {
        type: 'array',
        items: { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false },
      },
    },
  });
  const writeAplo = (action: string, source: string) =>
    handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', { action, type: 'APLO', name: aploName, source });
  const mockSchema = (schemaPath: string, respond: () => Response) =>
    mockFetch.mockImplementation(async (url: string) =>
      new URL(url).pathname === schemaPath ? respond() : lockResponse,
    );

  it.each(schemaPaths)('checks APLO %s against the native schema before mutation', async (action, schemaPath) => {
    mockSchema(schemaPath, () => mockResponse(200, schema));
    const result = await writeAplo(action, validSource.replace('"name":', '"nam":'));

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('/subobjects/0: unknown property "nam"');
    expect(mockFetch.mock.calls.some(([url]) => new URL(url).pathname === schemaPath)).toBe(true);
    expect(mockFetch.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
  });

  it.each(schemaPaths)(
    'writes the original APLO JSON on %s just below the schema limit',
    async (action, schemaPath) => {
      mockSchema(schemaPath, () => mockResponse(200, schema.padEnd(schemaLimit - 1)));
      const result = await writeAplo(action, validSource);

      expect(result.isError, result.content[0]?.text).toBeUndefined();
      const put = mockFetch.mock.calls.find(([, init]) => init?.method === 'PUT');
      expect(put?.[1].body).toBe(validSource);
    },
  );

  it.each([404, 406])('writes the original APLO JSON with a note when schema GET returns %i', async (status) => {
    mockSchema(`${aploObject}/schema`, () => mockResponse(status, ''));
    const result = await writeAplo('update', validSource);

    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.content[0]?.text).toContain("SAP's schema for APLO could not be read");
    const put = mockFetch.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put?.[1].body).toBe(validSource);
  });

  it.each([
    ['create', `${aploCollection}/$new/schema`, 200],
    ['update', `${aploObject}/schema`, 200],
    ['update', `${aploObject}/schema`, 404],
  ] as const)('rejects APLO %s at %s above the schema limit (HTTP %i)', async (action, schemaPath, status) => {
    mockSchema(schemaPath, () => mockResponse(status, schema.padEnd(schemaLimit + 1)));
    const result = await writeAplo(action, validSource);

    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]?.text ?? '')).toMatchObject({
      error: 'DATA_RESPONSE_TOO_LARGE',
      message: expect.stringContaining('Nothing was written'),
      limitBytes: schemaLimit,
      retryable: false,
    });
    expect(mockFetch.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
  });

  it('counts the APLO schema negotiation response against the retry budget', async () => {
    const respond = vi
      .fn<() => Response>()
      .mockReturnValueOnce(mockResponse(406, 'application/json'))
      .mockReturnValueOnce(mockResponse(200, schema.padEnd(schemaLimit - 1)));
    mockSchema(`${aploObject}/schema`, respond);
    const result = await writeAplo('update', validSource);

    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]?.text ?? '')).toMatchObject({ error: 'DATA_RESPONSE_TOO_LARGE' });
    expect(respond).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
  });
});

it('creates a RONT without wizard properties and writes the AFF source under lock', async () => {
  const ront =
    '{"formatVersion":"1","header":{"description":"Test","originalLanguage":"en"},"typeCategory":"technicalObject","name":"ZX_SOT","objectTypeCode":"90100"}';
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    action: 'create',
    type: 'RONT',
    name: 'ZX_SOT',
    package: '$TMP',
    description: 'Test',
    source: ront,
  });
  expect(result.isError, result.content[0]?.text).toBeUndefined();
  const create = posts().find(([url]) => new URL(String(url)).pathname === '/sap/bc/adt/businessobjects/rontrot');
  const init = create?.[1];
  expect(String(init?.body)).toContain('adtcore:type="RONT/ROT"');
  expect(init?.headers?.['Content-Type']).toBe('application/vnd.sap.adt.blues.v2+xml');
  expect(String(init?.body)).not.toContain('additionalCreationProperties');
  const put = mockFetch.mock.calls.find(([, i]) => i?.method === 'PUT');
  expect(String(put?.[0])).toContain('/sap/bc/adt/businessobjects/rontrot/ZX_SOT/source/main?lockHandle=L1');
  expect(String(put?.[1]?.body)).toBe(ront);
});
