import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const statements = readFileSync(new URL('../../fixtures/xml/trace-statements-758.xml', import.meta.url), 'utf8');

const rowsXml = (statements.match(/<trc:statement .*?<\/trc:statement>/gs) ?? []).join('\n');
const row = statements.match(/<trc:statement .*?<\/trc:statement>/s)![0];
/** A statements response of `n` rows with texts S1..Sn, in that order. */
const numbered = (n: number) =>
  statements.replace(
    rowsXml,
    Array.from({ length: n }, (_, i) => row.replace(/ text="[^"]*"/, ` text="S${i + 1}"`)).join('\n'),
  );

function readStatements(extra: Record<string, unknown> = {}) {
  return handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', {
    action: 'traces',
    id: 'TRACE_NONAGG',
    analysis: 'statements',
    ...extra,
  });
}

beforeEach(() => {
  mockFetch.mockReset();
});

describe('SAPDiagnose trace statements', () => {
  it('returns the flat statement rows for a response within the limit', async () => {
    mockFetch.mockImplementation(async () => new Response(statements));

    const result = await readStatements();

    expect(result.isError).toBeUndefined();
    expect(result.content).toHaveLength(1);
    const rows = JSON.parse(result.content[0]!.text);
    expect(rows).toHaveLength(7);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callLevel: 11, isProceduralUnit: true, grossTime: 292953 }),
        expect.objectContaining({ isProceduralUnit: false }),
      ]),
    );
  });

  it('keeps the first 100 statements in call order and notes the total', async () => {
    mockFetch.mockImplementation(async () => new Response(numbered(150)));

    const result = await readStatements();

    const shown = JSON.parse(result.content[0]!.text);
    expect(shown).toHaveLength(100);
    expect(shown[0].description).toContain('S1');
    expect(shown[99].description).toContain('S100');
    expect(result.content[1]!.text).toBe(
      'Showing the first 100 of 150 statements in call order. Use analysis="hitlist" for hot spots across the whole trace. Pass maxResults (up to 5000) for more.',
    );
  });

  it('returns more statements with maxResults and caps it at 5000', async () => {
    mockFetch.mockImplementation(async () => new Response(numbered(150)));
    const more = await readStatements({ maxResults: 150 });
    expect(more.content).toHaveLength(1);
    expect(JSON.parse(more.content[0]!.text)).toHaveLength(150);

    mockFetch.mockImplementation(async () => new Response(numbered(5001)));
    const capped = await readStatements({ maxResults: 9000 });
    expect(JSON.parse(capped.content[0]!.text)).toHaveLength(5000);
    expect(capped.content[1]!.text).toBe(
      'Showing the first 5000 of 5001 statements in call order. Use analysis="hitlist" for hot spots across the whole trace.',
    );
  });

  it('rejects a streamed response over the byte limit without returning partial statements', async () => {
    const limitBytes = 4 * 1024 * 1024;
    mockFetch.mockImplementationOnce(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(Buffer.from(statements));
              controller.enqueue(Buffer.alloc(limitBytes, ' '));
              controller.close();
            },
          }),
        ),
    );

    const result = await readStatements();

    expect(result.isError).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.content).toHaveLength(1);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({
      error: 'DATA_RESPONSE_TOO_LARGE',
      message: expect.stringContaining('Use analysis="hitlist"'),
      limitBytes,
      retryable: false,
    });
  });

  it('shares the decoded-byte budget across a 503 and its retry', async () => {
    const limitBytes = 4 * 1024 * 1024;
    const exactLimitXml = statements + ' '.repeat(limitBytes - Buffer.byteLength(statements));
    mockFetch.mockResolvedValueOnce(new Response(exactLimitXml));

    const firstAttempt = await readStatements();

    expect(firstAttempt.isError).toBeUndefined();
    expect(JSON.parse(firstAttempt.content[0]!.text)).toHaveLength(7);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    mockFetch.mockClear();
    mockFetch
      .mockResolvedValueOnce(new Response('busy', { status: 503, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response(exactLimitXml));

    const retried = await readStatements();

    expect(retried.isError).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(retried.content).toHaveLength(1);
    expect(JSON.parse(retried.content[0]!.text)).toEqual({
      error: 'DATA_RESPONSE_TOO_LARGE',
      message: expect.stringContaining('4 MiB decoded-byte budget across attempts, including retry responses'),
      limitBytes,
      retryable: false,
      requestId: expect.any(String),
    });
  });
});
