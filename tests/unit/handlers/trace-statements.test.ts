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
});
