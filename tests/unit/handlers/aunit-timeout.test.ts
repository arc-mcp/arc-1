import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/xml/${name}`, import.meta.url), 'utf-8');
const TEST_RUN = fixture('aunit-testrun-with-coverage.xml');
const COVERAGE = fixture('aunit-coverage-measurement.xml');
const TEST_SOURCE = `CLASS ltcl_test DEFINITION FOR TESTING RISK LEVEL HARMLESS.
  METHODS adler32 FOR TESTING.
ENDCLASS.`;
const JUNIT =
  '<testsuites tests="4" failures="0" errors="0" skipped="0"><testsuite name="SAP native" tests="4" failures="0" errors="0" skipped="0">' +
  '<testcase classname="LTCL_TEST" name="A"/><testcase classname="LTCL_TEST" name="B"/><testcase classname="LTCL_TEST" name="C"/><testcase classname="LTCL_TEST" name="D"/></testsuite></testsuites>';
const RUN_FINISHED =
  '<runStatus><progress status="Completed"/><link rel="run-result" href="/sap/bc/adt/api/abapunit/results/R1"/></runStatus>';
const PACKAGE_OBJECTS = `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">
  <adtcore:objectReference adtcore:uri="/sap/bc/adt/oo/classes/zcl_abapgit_hash" adtcore:type="CLAS/OC"
    adtcore:name="ZCL_ABAPGIT_HASH" adtcore:packageName="ZPKG"/>
</adtcore:objectReferences>`;

function answerAfter(delay: number, response: Response, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(response), delay);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

/** SAP answers everything at once except the synchronous test run and the coverage query. */
function mockSap(sap: { runMs?: number; runError?: string; coverageMs?: number; publicApi?: boolean }) {
  mockFetch.mockImplementation((url: string | URL, init: RequestInit) => {
    const { pathname } = new URL(String(url));
    const reply = (status: number, body: string, headers?: Record<string, string>) =>
      Promise.resolve(mockResponse(status, body, headers));
    if (pathname === '/sap/bc/adt/core/discovery') return reply(200, '', { 'x-csrf-token': 'T' });
    if (pathname === '/sap/bc/adt/abapunit/testruns') {
      const answer = sap.runError ? mockResponse(500, `<h1>${sap.runError}</h1>`) : mockResponse(200, TEST_RUN);
      return answerAfter(sap.runMs ?? 0, answer, init.signal!);
    }
    if (pathname.includes('/coverage/measurements/')) {
      return answerAfter(sap.coverageMs ?? 0, mockResponse(200, COVERAGE), init.signal!);
    }
    if (pathname.endsWith('/source/main')) return reply(200, 'CLASS zcl_abapgit_hash DEFINITION PUBLIC. ENDCLASS.');
    if (pathname.endsWith('/includes/testclasses')) return reply(200, TEST_SOURCE);
    if (pathname === '/sap/bc/adt/packages/ZPKG') return reply(200, '<package name="ZPKG"/>');
    if (pathname.endsWith('/informationsystem/search')) return reply(200, PACKAGE_OBJECTS);
    if (sap.publicApi && pathname.startsWith('/sap/bc/adt/api/abapunit/')) {
      if (init.method === 'POST') return reply(201, '', { location: '/sap/bc/adt/api/abapunit/runs/R1' });
      return reply(200, pathname.endsWith('/results/R1') ? JUNIT : RUN_FINISHED);
    }
    return reply(404, 'not found');
  });
}

function testRuns() {
  return mockFetch.mock.calls.filter(([url]) => String(url).includes('/abapunit/testruns'));
}

async function diagnose(args: Record<string, unknown>, elapsedMs: number) {
  const result = handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', args);
  await vi.advanceTimersByTimeAsync(elapsedMs);
  return result;
}

const unitTest = { action: 'unittest', type: 'CLAS', name: 'ZCL_ABAPGIT_HASH' };

beforeEach(() => {
  vi.useFakeTimers();
  // Native AbortSignal timers do not use Vitest's clock (see activation-timeout.test.ts).
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((delay) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('deadline exceeded', 'TimeoutError')), delay);
    return controller.signal;
  });
  mockFetch.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('ABAP Unit time budget', () => {
  it.each([
    { label: 'legacy, default budget', args: {}, runMs: 130_000 },
    { label: 'legacy, 3600 s budget', args: { timeoutSeconds: 3600 }, runMs: 3_500_000 },
    { label: 'generated JUnit', args: { resultFormat: 'junit' }, runMs: 130_000 },
    { label: 'package', args: { type: 'DEVC', name: 'ZPKG' }, runMs: 130_000 },
  ])('waits for a synchronous test run of more than 120 seconds: $label', async ({ args, runMs }) => {
    mockSap({ runMs });
    const result = await diagnose({ ...unitTest, ...args }, runMs + 1000);
    expect(result.isError).toBeUndefined();
    const payload = JSON.parse(result.content[0]!.text);
    if (Array.isArray(payload)) expect(payload.map((row) => row.status)).toEqual(Array(4).fill('passed'));
    else expect(payload).toMatchObject({ outcome: 'passed', summary: { tests: 4 } });
    expect(testRuns()).toHaveLength(1);
  });

  it('waits for the corroborating run of a native JUnit result', async () => {
    mockSap({ runMs: 130_000, publicApi: true });
    const result = await diagnose({ ...unitTest, resultFormat: 'junit' }, 131_000);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ protocol: 'public-api', outcome: 'passed' });
  });

  it('gives a CI package run its overall budget', async () => {
    mockSap({ runMs: 500_000, publicApi: true });
    const result = await diagnose({ action: 'unittest_ci', packages: ['ZPKG'] }, 501_000);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ status: 'completed', fail: false });
  });

  it('keeps the test result when the coverage query does not answer', async () => {
    mockSap({ coverageMs: 1_000_000 });
    const result = await diagnose({ ...unitTest, coverage: true, resultFormat: 'structured' }, 121_000);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ outcome: 'passed', coverageEvidence: 'unavailable' });
  });

  it('stops at the requested budget and reports incomplete evidence without a second run', async () => {
    mockSap({ runMs: 1_000_000 });
    const pending = handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPDiagnose', { ...unitTest, timeoutSeconds: 200 });
    await vi.advanceTimersByTimeAsync(199_000);
    const signal = testRuns()[0]![1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(signal.aborted).toBe(true);
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({
      outcome: 'incomplete',
      alerts: expect.arrayContaining([
        expect.objectContaining({ kind: 'deadline', message: expect.stringContaining('deadline expired') }),
      ]),
    });
    expect(testRuns()).toHaveLength(1);
  });

  it('gives coverage only the time left after the synchronous run', async () => {
    mockSap({ runMs: 150_000, coverageMs: 80_000 });
    const result = await diagnose(
      { ...unitTest, timeoutSeconds: 200, coverage: true, resultFormat: 'structured' },
      201_000,
    );
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({
      outcome: 'incomplete',
      coverageEvidence: 'unavailable',
      coverageUnavailableReason: 'request_failed',
    });
    expect(testRuns()).toHaveLength(1);
  });

  it.each([
    { runMs: 60_000, runError: '500 Connection Timed Out' },
    { runMs: 130_000, runError: '500 Internal Server Error' },
  ])('keeps the native JUnit result when SAP ends the corroborating run: $runMs ms, $runError', async (sap) => {
    mockSap({ ...sap, publicApi: true });
    const result = await diagnose({ ...unitTest, resultFormat: 'junit' }, sap.runMs + 1_000);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({
      outcome: 'incomplete',
      incompleteReason: 'timeout',
      summary: { tests: 4 },
    });
  });

  it('keeps a quick HTTP 500 of the test run as an error', async () => {
    mockSap({ runError: '500 Internal Server Error' });
    const result = await diagnose(unitTest, 1_000);
    expect(result.content[0]!.text).toContain('status 500');
  });
});
