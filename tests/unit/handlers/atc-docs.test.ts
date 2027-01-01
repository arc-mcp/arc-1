import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const documentation = '/sap/bc/adt/documentation/atc/documents/itemid/A1/index/5692';
const html = { 'content-type': 'text/html; charset=utf-8', 'x-csrf-token': 'T' };
const read = (detailUrl?: string) =>
  handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', { action: 'atc_docs', detailUrl });

describe('SAPDiagnose atc_docs', () => {
  beforeEach(() => mockFetch.mockReset());

  it('returns a whole HTML page as text', async () => {
    mockFetch.mockResolvedValue(
      mockResponse(
        200,
        '<!DOCTYPE html><html><head><title>T</title><style>p {}</style></head><body><h1>Text elements</h1><p>Use <b>text</b> symbols &amp; classes.</p><ul><li>One</li><li>Two</li></ul></body></html>',
        html,
      ),
    );
    const result = await read(documentation);
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toBe('Text elements\nUse text symbols & classes.\nOne\nTwo');
    expect(mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([documentation]);
  });

  it('still reports a logon page as a logon problem', async () => {
    mockFetch.mockResolvedValue(
      mockResponse(200, '<html><body><form action="/sso"><input name="x"/></form></body></html>', html),
    );
    const result = await read(documentation);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('login page');
  });

  it.each([
    undefined,
    '/sap/bc/adt/programs/programs/ZDEMO',
    '/sap/bc/adt/documentation/atc/../../programs/programs/ZDEMO',
    `https://example.com${documentation}`,
  ])('refuses %s without a request', async (detailUrl) => {
    expect((await read(detailUrl)).isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
