import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const hitlist = readFileSync(new URL('../../fixtures/xml/trace-hitlist-758.xml', import.meta.url), 'utf8');
const entries = (hitlist.match(/<trc:entry .*?<\/trc:entry>/gs) ?? []).join('\n');

function readHitlist(body: string) {
  mockFetch.mockImplementation(async () => mockResponse(200, body));
  return handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', {
    action: 'traces',
    id: 'TRACE_AGG',
    analysis: 'hitlist',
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
    const result = await readHitlist(hitlist.replace(entries, Array(21).fill(entries).join('\n')));
    const shown = JSON.parse(result.content[0]!.text);
    expect(shown).toHaveLength(100);
    expect(shown[0].description).toBe('Call M.  ZCL_ARC1_TRC_DEMO->SLOW_COMPARE');
    expect(result.content[1]!.text).toBe(
      'Showing the first 100 of 105 hit list entries (SAP orders them by net time).',
    );
  });
});
