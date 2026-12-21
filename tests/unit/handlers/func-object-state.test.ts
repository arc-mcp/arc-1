import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const root = '/sap/bc/adt/functions/groups/zgroup/fmodules/z_func';
const reader = { token: 'test', clientId: 'reader', scopes: ['read'] };
const reference = (uri: string, objectName = 'Z_FUNC (Function Module)') => ({
  uri,
  objectName,
  objectType: 'FUGR/FF',
  packageName: '$TMP',
  description: '',
});
const newClient = () => new AdtClient({ baseUrl: 'https://sap.example', safety: defaultSafetyConfig() });
const requested = () => mockFetch.mock.calls.map(([url, options]) => ({ url: new URL(String(url)), options }));

beforeEach(() => {
  vi.restoreAllMocks();
  resetCachedFeatures();
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (url) => {
    const inactive = new URL(String(url)).searchParams.get('version') === 'inactive';
    return mockResponse(
      200,
      inactive ? 'FUNCTION z_func.\n  " draft\nENDFUNCTION.' : 'FUNCTION z_func.\nENDFUNCTION.',
      {
        etag: inactive ? 'i1' : 'a1',
      },
    );
  });
});

describe('FUNC object_state routing', () => {
  it.each([
    { label: 'function module', args: { type: 'FUNC', name: 'Z_FUNC' }, name: 'Z_FUNC', uri: root },
    { label: 'FUGR/FF alias', args: { type: 'FUGR/FF', name: 'Z_FUNC' }, name: 'Z_FUNC', uri: root },
    {
      label: 'namespaced function module',
      args: { type: 'FUNC', name: '/ARC/FUNC' },
      name: '/ARC/FUNC',
      uri: '/sap/bc/adt/functions/groups/%2fARC%2fGROUP/fmodules/%2fARC%2fFUNC',
    },
  ])('compares the $label source in its parent group without writes', async ({ args, name, uri }) => {
    const client = newClient();
    const search = vi
      .spyOn(client, 'searchObject')
      .mockResolvedValue([reference('/sap/bc/adt/oo/classes/z_func', 'Z_FUNC'), reference(uri)]);

    const result = await handleToolCall(
      client,
      DEFAULT_CONFIG,
      'SAPDiagnose',
      { action: 'object_state', ...args },
      reader,
    );

    expect(result.isError).not.toBe(true);
    const payload = JSON.parse(String(result.content[0]?.text));
    const expected = name.startsWith('/')
      ? '/sap/bc/adt/functions/groups/%2Farc%2Fgroup/fmodules/%2Farc%2Ffunc/source/main'
      : `${root}/source/main`;
    expect(payload).toMatchObject({ type: 'FUNC', name, hasInactiveDivergence: true });
    expect(payload.sections).toHaveLength(1);
    expect(payload.sections[0]).toMatchObject({ section: 'main', uri: expected, divergent: true });
    expect(payload.sections[0].active).toMatchObject({ available: true, etag: 'a1' });
    expect(payload.sections[0].inactive).toMatchObject({ available: true, etag: 'i1' });
    expect(search).toHaveBeenCalledWith(name, expect.any(Number), undefined, undefined);

    const calls = requested();
    expect(calls.map(({ url }) => `${url.pathname}?${url.searchParams.get('version')}`).sort()).toEqual([
      `${expected}?active`,
      `${expected}?inactive`,
    ]);
    expect(calls.every(({ options }) => (options?.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('refuses an unresolved group without reading source or asserting absence', async () => {
    const client = newClient();
    vi.spyOn(client, 'searchObject').mockResolvedValue([reference('/sap/bc/adt/oo/classes/z_func', 'Z_FUNC')]);

    const result = await handleToolCall(
      client,
      DEFAULT_CONFIG,
      'SAPDiagnose',
      { action: 'object_state', type: 'FUNC', name: 'Z_FUNC' },
      reader,
    );

    expect(result.isError).toBe(true);
    const text = String(result.content[0]?.text);
    expect(text).toContain('bounded search');
    expect(text).toContain('compared nothing');
    expect(text).not.toContain('objectBasePath');
    expect(text).not.toContain('not found');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([403, 500])('propagates lookup failure %s', async (status) => {
    const client = newClient();
    vi.spyOn(client, 'searchObject').mockRejectedValue(new AdtApiError('lookup failed', status, '/search'));

    const result = await handleToolCall(
      client,
      DEFAULT_CONFIG,
      'SAPDiagnose',
      { action: 'object_state', type: 'FUNC', name: 'Z_FUNC' },
      reader,
    );

    expect(result.isError).toBe(true);
    expect(String(result.content[0]?.text)).toContain(`status ${status}`);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('retains the object_state deny-action boundary', async () => {
    const client = newClient();
    const search = vi.spyOn(client, 'searchObject');

    const result = await handleToolCall(
      client,
      { ...DEFAULT_CONFIG, denyActions: ['SAPDiagnose.object_state'] },
      'SAPDiagnose',
      { action: 'object_state', type: 'FUNC', name: 'Z_FUNC' },
      reader,
    );

    expect(result.isError).toBe(true);
    expect(search).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
