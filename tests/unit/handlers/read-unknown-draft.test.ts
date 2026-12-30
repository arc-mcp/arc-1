/** SAPRead version="inactive"/"auto" when the list of inactive objects cannot be read. */
import { describe, expect, it } from 'vitest';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const SOURCE = 'FUNCTION z_demo.\nENDFUNCTION.';

async function read(args: Record<string, unknown>): Promise<string> {
  const layer = new CachingLayer(new MemoryCache());
  const target = { type: 'FUNC', name: 'Z_DEMO', group: 'ZDEMO', ...args };
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', target, undefined, undefined, layer);
  return result.content[0]?.text ?? '';
}

describe('SAPRead when the list of inactive objects cannot be read', () => {
  it.each([
    ['no authorization', () => Promise.resolve(mockResponse(403, 'Forbidden'))],
    ['no such service', () => Promise.resolve(mockResponse(404, 'Not Found'))],
    ['network error', () => Promise.reject(new TypeError('fetch failed'))],
    ['broken XML', () => Promise.resolve(mockResponse(200, '<ioc:inactiveObjects><ioc:entry'))],
  ])('asks SAP for the draft and says that it may be the active version: %s', async (_reason, list) => {
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: string | URL) =>
      String(url).includes('/activation/inactiveobjects') ? list() : Promise.resolve(mockResponse(200, SOURCE)),
    );

    for (const version of ['inactive', 'auto']) {
      const [note, source] = (await read({ version })).split('\n\n');
      expect(note).toContain('could not be read, so this is either the active version or an inactive draft');
      expect(source).toBe(SOURCE);
      expect(JSON.parse(await read({ version, includeSignature: true }))).toMatchObject({ warning: note, source });
    }
    expect(await read({ version: 'active' })).toBe(SOURCE);

    const sourceReads = mockFetch.mock.calls
      .map(([url]) => new URL(String(url)))
      .filter((url) => url.pathname.endsWith('/source/main'));
    expect(sourceReads.map((url) => url.searchParams.get('version'))).toEqual([...Array(4).fill('inactive'), 'active']);
  });
});
