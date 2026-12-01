import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const hitlist = readFileSync(new URL('../../fixtures/xml/trace-hitlist-758.xml', import.meta.url), 'utf8');
const entries = (hitlist.match(/<trc:entry .*?<\/trc:entry>/gs) ?? []).join('\n');
const entry = hitlist.match(/<trc:entry .*?<\/trc:entry>/s)![0];
/** A hit list of `n` distinct entries named E1..En, in that order. */
const numbered = (n: number) =>
  hitlist.replace(
    entries,
    Array.from({ length: n }, (_, i) => entry.replace(/description="[^"]*"/, `description="E${i + 1}"`)).join('\n'),
  );

function readHitlist(body: string, extra: Record<string, unknown> = {}) {
  mockFetch.mockImplementation(async () => mockResponse(200, body));
  return handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', {
    action: 'traces',
    id: 'TRACE_AGG',
    analysis: 'hitlist',
    ...extra,
  });
}

beforeEach(() => mockFetch.mockReset());

describe('SAPDiagnose traces hitlist', () => {
  it('returns a short hit list as one JSON block', async () => {
    const result = await readHitlist(hitlist);
    expect(result.content).toHaveLength(1);
    expect(JSON.parse(result.content[0]!.text)).toHaveLength(5);
  });

  it('keeps the first 100 entries in SAP order and notes the total', async () => {
    const result = await readHitlist(numbered(105));
    const shown = JSON.parse(result.content[0]!.text);
    expect(shown).toHaveLength(100);
    expect(shown[0].description).toBe('E1');
    expect(shown[99].description).toBe('E100');
    expect(result.content[1]!.text).toBe(
      'Showing the first 100 of 105 hit list entries (SAP orders them by net time). Pass maxResults (up to 5000) for more.',
    );
  });

  it('offers no larger maxResults at the ceiling', async () => {
    const result = await readHitlist(numbered(5001), { maxResults: 6000 });
    expect(JSON.parse(result.content[0]!.text)).toHaveLength(5000);
    expect(result.content[1]!.text).toBe(
      'Showing the first 5000 of 5001 hit list entries (SAP orders them by net time).',
    );
  });

  it('returns more entries with maxResults', async () => {
    const result = await readHitlist(numbered(105), { maxResults: 105 });
    expect(result.content).toHaveLength(1);
    expect(JSON.parse(result.content[0]!.text).at(-1).description).toBe('E105');
  });
});
