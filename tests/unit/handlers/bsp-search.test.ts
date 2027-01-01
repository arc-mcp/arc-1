/** SAPRead type=BSP with `grep`: one file, or every text file below a folder. */

import { beforeEach, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { searchBspFolder } = await import('../../../src/handlers/bsp-search.js');

const OBJECTS = '/sap/bc/adt/filestore/ui5-bsp/objects/';
const LIMITS = { maxFiles: 300, maxChars: 4_000_000, maxMs: 20_000 };

/** A path mapped to a list of children is a folder, to a string a file; anything else answers 403. */
const app: Record<string, string | string[]> = {
  ZAPP: ['ZAPP/webapp', 'ZAPP/manifest.json', 'ZAPP/logo.PNG'],
  'ZAPP/webapp': ['ZAPP/webapp/View.js', 'ZAPP/webapp/Component-preload.js', 'ZAPP/webapp/locked.js'],
  'ZAPP/manifest.json': '{\n  "uri": "/sap/opu/odata/sap/API_SALES_ORDER/"\n}',
  'ZAPP/webapp/View.js': 'const a = 1;\ncall("api_sales_order");',
  'ZAPP/webapp/Component-preload.js': `${'x'.repeat(1001)}API_SALES_ORDER`,
  '/NS/APP': ['/NS/APP/Main.js'],
  '/NS/APP/Main.js': 'API_SALES_ORDER',
};
let requested: string[];

beforeEach(() => {
  requested = [];
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (input: unknown) => {
    const url = new URL(String(input));
    if (!url.pathname.startsWith(OBJECTS)) return mockResponse(200, '', { 'x-csrf-token': 't' });
    const path = decodeURIComponent(url.pathname.slice(OBJECTS.length).replace(/\/content$/, ''));
    requested.push(path);
    const entry = app[path];
    if (entry === undefined) return mockResponse(403, 'No authorization');
    if (typeof entry === 'string') return mockResponse(200, entry, { 'content-type': 'text/plain' });
    const entries = entry.map(
      (title) =>
        `<entry><title>${title}</title><category term="${Array.isArray(app[title]) ? 'folder' : 'file'}"/></entry>`,
    );
    return mockResponse(200, `<feed xmlns="http://www.w3.org/2005/Atom">${entries.join('')}</feed>`, {
      'content-type': 'application/atom+xml;type=feed',
    });
  });
});

const search = (args: Record<string, unknown>) =>
  handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'BSP', grep: 'API_SALES_ORDER', ...args });

it('searches nested folders and names every file it did not search', async () => {
  const result = await search({ name: 'zapp' });
  const text = result.content[0]!.text;
  expect(result.isError, text).toBeUndefined();
  expect(text).toContain('2 match(es) for /API_SALES_ORDER/i in 2 of 2 source(s)');
  expect(text).toContain('=== /manifest.json ===');
  expect(text).toMatch(/=== \/webapp\/View\.js ===[\s\S]*> {4}2: call\("api_sales_order"\);/);
  expect(text).toContain('Not searched (could not be read): /webapp/locked.js.');
  expect(text).toContain('usually minified): /webapp/Component-preload.js.');
  expect(text).toContain('Skipped 1 binary file(s).');
  expect(text).not.toContain('INCOMPLETE');
  expect(requested).not.toContain('ZAPP/logo.PNG');
});

it('searches only the requested folder or file', async () => {
  expect((await search({ name: 'ZAPP', include: 'webapp' })).content[0]!.text).not.toContain('/manifest.json');
  requested = [];
  const file = await search({ name: 'ZAPP', include: 'manifest.json' });
  expect(file.content[0]!.text).toContain('1 match(es)');
  expect(requested).toEqual(['ZAPP/manifest.json']);
});

it('says that a long line of a single file was searched in part', async () => {
  const file = await search({ name: 'ZAPP', include: 'webapp/Component-preload.js' });
  expect(file.content[0]!.text).toContain('INCOMPLETE: only the first');
});

it('searches a namespaced application', async () => {
  expect((await search({ name: '/NS/APP' })).content[0]!.text).toContain('=== /Main.js ===');
});

it.each([
  { limits: { ...LIMITS, maxFiles: 1 }, reason: 'after 1 files' },
  { limits: { ...LIMITS, maxChars: 1 }, reason: 'characters' },
  { limits: { ...LIMITS, maxMs: 0 }, reason: 'after 0 seconds' },
])('says the search is incomplete at a limit: $reason', async ({ limits, reason }) => {
  const root = await createClient().getBspPathContent('ZAPP');
  if (root.kind !== 'folder') throw new Error('expected a folder');
  const text = (await searchBspFolder(createClient(), 'ZAPP', root.nodes, 'NOWHERE', limits)).content[0]!.text;
  expect(text).toContain('No matches found');
  expect(text).toContain('INCOMPLETE: stopped');
  expect(text).toContain(reason);
});

it('refuses an unsupported pattern before reading the files', async () => {
  const result = await search({ name: 'ZAPP', grep: '(?=x)' });
  expect(result.isError).toBe(true);
  expect(requested).toEqual(['ZAPP']);
});
