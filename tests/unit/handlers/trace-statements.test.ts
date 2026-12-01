import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const statements = readFileSync(new URL('../../fixtures/xml/trace-statements-758.xml', import.meta.url), 'utf8');

function readStatements() {
  return handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', {
    action: 'traces',
    id: 'TRACE_NONAGG',
    analysis: 'statements',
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
    const rows = JSON.parse(result.content[0]!.text);
    expect(rows).toHaveLength(7);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callLevel: 11, isProceduralUnit: true, grossTime: 292953 }),
        expect.objectContaining({ isProceduralUnit: false }),
      ]),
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
