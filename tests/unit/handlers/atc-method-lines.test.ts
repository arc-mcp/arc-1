import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtcFinding } from '../../../src/adt/atc.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { requestContext } = await import('../../../src/server/context.js');
const surgery = await import('../../../src/context/method-surgery.js');

/** 6: zif_demo~process, 9: /ns/if_demo~act, 11: run, 15: ENDMETHOD of run. */
const classSource = (name: string) =>
  [
    `CLASS ${name} DEFINITION PUBLIC.`,
    '  PUBLIC SECTION.',
    '    METHODS run.',
    'ENDCLASS.',
    `CLASS ${name} IMPLEMENTATION.`,
    '  METHOD zif_demo~process.',
    "    DATA(text) = 'METHOD run.'.",
    '  ENDMETHOD.',
    '  METHOD /ns/if_demo~act.',
    '  ENDMETHOD.',
    '  METHOD run.',
    '* METHOD run.',
    '    DATA(number) = 1.',
    '    CLEAR number.',
    '  ENDMETHOD.',
    'ENDCLASS.',
  ].join('\r\n');

const main = (name = 'zcl_a') => `/sap/bc/adt/oo/classes/${name}/source/main`;
const methodLink = (method: string, start: number | string, name?: string) =>
  `${main(name)}#type=CLAS%2FOM;name=${method};start=${start}`;
const object = (name: string, locations: string[], type = 'CLAS') =>
  `<object uri="/sap/bc/adt/atc/objects/R3TR/${type}/${name}" type="${type}" name="${name}"><findings>${locations
    .map((location) => `<finding priority="2" checkTitle="Check" messageTitle="Message" location="${location}"/>`)
    .join('')}</findings></object>`;

type ClassAnswer = (name: string, signal: AbortSignal) => Response | Promise<Response>;
const readClass: ClassAnswer = (name) => mockResponse(200, classSource(name));

/** Runs `atc` against SAP answers with these worklist objects; `classReads` are the class source requests. */
async function runAtc(
  objects: string,
  args: Record<string, unknown> = {},
  answer = readClass,
  client = createClient(),
) {
  const classReads: { url: string; headers: Record<string, string> }[] = [];
  mockFetch.mockImplementation(async (rawUrl: string | URL, options) => {
    const url = new URL(String(rawUrl));
    if (options?.method === 'HEAD') return mockResponse(200, '', { 'x-csrf-token': 'T' });
    const className = /\/oo\/classes\/([^/]+)\/source\/main$/.exec(url.pathname)?.[1];
    if (className) {
      classReads.push({ url: `${url.pathname}?version=${url.searchParams.get('version')}`, headers: options.headers });
      return answer(decodeURIComponent(className).toLowerCase(), options.signal);
    }
    if (url.pathname.endsWith('/customizing'))
      return mockResponse(200, '<customizing><property name="systemCheckVariant" value="DEFAULT"/></customizing>');
    if (options?.method === 'POST')
      return url.pathname.endsWith('/worklists')
        ? mockResponse(200, 'WL1')
        : mockResponse(201, '', { location: '/sap/bc/adt/atc/runs/R1' });
    if (url.pathname.includes('/runs/')) return mockResponse(200, '<run status="Completed"/>');
    return mockResponse(200, `<worklist id="WL1" objectSetIsComplete="true"><objects>${objects}</objects></worklist>`);
  });
  const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPDiagnose', {
    action: 'atc',
    ...(args.objects ? {} : { type: 'CLAS', name: 'ZCL_A' }),
    ...args,
  });
  const text = result.content[0]!.text as string;
  const findings = result.isError ? [] : (JSON.parse(text).findings as AtcFinding[]);
  return { isError: result.isError === true, text, findings, classReads };
}

describe('SAPDiagnose atc findings that SAP links by class method', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['default output', {}],
    ['structured output', { resultFormat: 'structured' }],
    ['batch', { objects: [{ type: 'CLAS', name: 'ZCL_A' }] }],
  ])('returns the line of the class source: %s', async (_name, args) => {
    const { findings, classReads } = await runAtc(
      object('ZCL_A', [
        methodLink('RUN', 1),
        methodLink('RUN', '3,4'),
        methodLink('RUN', 5),
        methodLink('ZIF_DEMO%7ePROCESS', 2),
        methodLink('%2FNS%2FIF_DEMO%7EACT', 1),
      ]),
      args,
    );
    expect(findings.map(({ line }) => line)).toEqual([11, 13, 15, 7, 9]);
    expect(findings.some((finding) => 'lineNote' in finding)).toBe(false);
    // One read of the active version, not of a cached copy.
    expect(classReads.map(({ url }) => url)).toEqual(['/sap/bc/adt/oo/classes/ZCL_A/source/main?version=active']);
    expect(classReads[0]!.headers['Cache-Control']).toBe('no-cache');
  });

  it('ignores a method of the same name in a local class of the same source', async () => {
    const local = classSource('lcl_local');
    const { findings } = await runAtc(object('ZCL_A', [methodLink('RUN', 2)]), {}, (name) =>
      mockResponse(200, `${local}\r\n${classSource(name)}`),
    );
    expect(findings.map(({ line }) => line)).toEqual([local.split('\r\n').length + 12]);
  });

  it('reads each class of a package once and at most five at a time', async () => {
    const names = ['/NS/CL_A', ...Array.from({ length: 11 }, (_, index) => `ZCL_${index}`)];
    let open = 0;
    let mostOpen = 0;
    const { findings, classReads } = await runAtc(
      names
        .map((name) =>
          object(
            name,
            [2, 3].map((start) => methodLink('RUN', start, encodeURIComponent(name))),
          ),
        )
        .join(''),
      { type: 'DEVC', name: 'ZDEMO' },
      async (name) => {
        mostOpen = Math.max(mostOpen, ++open);
        await new Promise((resolve) => setTimeout(resolve, 5));
        open--;
        return mockResponse(200, classSource(name));
      },
    );
    expect(findings.map(({ line }) => line)).toEqual(names.flatMap(() => [12, 13]));
    expect(classReads).toHaveLength(12);
    expect(mostOpen).toBe(5);
  });

  it('limits optional package reads even when SAP ignores maximumVerdicts', async () => {
    const rows = Array.from({ length: 101 }, (_, i) => object(`ZCL_${i}`, [methodLink('RUN', 2, `ZCL_${i}`)]));
    const { findings, classReads } = await runAtc(rows.join(''), { type: 'DEVC', name: 'ZDEMO' });
    expect(classReads).toHaveLength(100);
    expect(findings).toHaveLength(101);
    expect(findings[100]).toMatchObject({ line: 0, lineNote: expect.stringContaining('class limit') });
  });

  it('keeps the finding when a class exceeds the source byte limit', async () => {
    const { findings } = await runAtc(object('ZCL_A', [methodLink('RUN', 2)]), {}, (name) =>
      mockResponse(200, classSource(name) + ' '.repeat(2 * 1024 * 1024)),
    );
    expect(findings[0]).toMatchObject({ line: 0, lineNote: expect.stringContaining('source size limit') });
  });

  it('sends no further request for other links and leaves their line as it was', async () => {
    const { findings, classReads } = await runAtc(
      object('ZCL_A', [
        `${main()}#start=138,0`,
        `${main()}#type=CLAS%2FOSO;name=ZCL_A;start=2`,
        `${main()}#type=CLAS%2FOM;name=RUN`,
        methodLink('%E0%A4%A', 2),
        '/sap/bc/adt/oo/classes/zcl_a/includes/implementations#start=4,1',
      ]),
    );
    expect(findings.map(({ line }) => line)).toEqual([138, 0, 0, 0, 4]);
    expect(findings.some((finding) => 'lineNote' in finding)).toBe(false);
    expect(classReads).toEqual([]);
  });

  it.each([
    ['another class', object('ZCL_B', [methodLink('RUN', 3)]), 'the finding belongs to CLAS ZCL_B'],
    ['another object type', object('ZCL_A', [methodLink('RUN', 3)], 'PROG'), 'the finding belongs to PROG ZCL_A'],
    [
      'another version',
      object('ZCL_A', [methodLink('RUN', 3).replace('#', '?version=inactive#')]),
      'the link does not lead to the active version',
    ],
  ])('keeps line 0 without a class read when the link leads to %s', async (_name, objects, reason) => {
    const { findings, classReads } = await runAtc(objects);
    expect(findings).toMatchObject([{ line: 0, lineNote: `Line 3 of method RUN in class ZCL_A; ${reason}.` }]);
    expect(classReads).toEqual([]);
  });

  it.each(['type="CLAS"', 'name="ZCL_A"'])(
    'does not read a class for an incomplete owner missing %s',
    async (field) => {
      const row = object('ZCL_A', [methodLink('RUN', 2)]).replace(field, '');
      const { findings, classReads } = await runAtc(row, { resultFormat: 'structured' });
      expect(classReads).toEqual([]);
      expect(findings[0]).toMatchObject({ line: 0, lineNote: expect.stringContaining('owner') });
    },
  );

  it.each([
    ['%76ersion=inactive', 0],
    ['version=active&amp;Version=inactive', 0],
    ['version=active', 12],
  ] as const)('checks the decoded version in %s', async (query, line) => {
    const link = methodLink('RUN', 2).replace('#', `?${query}#`);
    const { findings, classReads } = await runAtc(object('ZCL_A', [link]));
    expect(findings[0]?.line).toBe(line);
    expect(classReads).toHaveLength(line ? 1 : 0);
  });

  it.each<[string, string, string, ClassAnswer]>([
    ['a refused read', methodLink('RUN', 3), 'its source could not be read (HTTP 403)', () => mockResponse(403, 'No')],
    [
      'a network error',
      methodLink('RUN', 3),
      'its source could not be read (AdtNetworkError)',
      () => Promise.reject(new TypeError('fetch failed')),
    ],
    ['an unknown method', methodLink('GONE', 3), 'the method could not be found in its active source', readClass],
    ['a line behind the method', methodLink('RUN', 6), 'the method has 5 lines in its active source', readClass],
    ['line 0 of the method', methodLink('RUN', 0), 'the method has 5 lines in its active source', readClass],
    [
      'a source that cannot be split into methods',
      methodLink('RUN', 3),
      'the method could not be found in its active source',
      (name) => mockResponse(200, classSource(name).replace('  ENDMETHOD.', '')),
    ],
  ])('keeps line 0 and the ATC result after %s', async (_name, location, reason, answer) => {
    const { isError, findings } = await runAtc(object('ZCL_A', [location, `${main()}#start=4,0`]), {}, answer);
    expect(isError).toBe(false);
    expect(findings.map(({ line }) => line)).toEqual([0, 4]);
    expect(findings[0]!.lineNote).toMatch(/^Line \d of method (RUN|GONE) in class ZCL_A; /);
    expect(findings[0]!.lineNote).toContain(`; ${reason}.`);
  });

  it.each(['SAPRead.CLAS', 'SAP.read'])('reads no class when the server denies %s', async (denied) => {
    const parse = vi.spyOn(surgery, 'listMethods');
    const client = createClient();
    client.safety.denyActions = [denied];
    const { findings, classReads } = await runAtc(object('ZCL_A', [methodLink('RUN', 3)]), {}, readClass, client);
    expect(findings[0]).toMatchObject({ line: 0, lineNote: expect.stringContaining('(denied by SAP_DENY_ACTIONS)') });
    expect(classReads).toEqual([]);
    expect(parse).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'timeout'])('checks for %s between the last read and parsing', async (mode) => {
    const parse = vi.spyOn(surgery, 'listMethods');
    const controller = new AbortController();
    const answer: ClassAnswer = (name, signal) => {
      setImmediate(() => {
        if (mode === 'cancel') controller.abort();
        else vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      });
      return readClass(name, signal);
    };
    const { isError, findings } = await requestContext.run({ requestId: 'ATC-PARSE', signal: controller.signal }, () =>
      runAtc(object('ZCL_A', [methodLink('RUN', 2)]), { timeoutSeconds: 10 }, answer),
    );
    expect(parse).not.toHaveBeenCalled();
    expect(isError).toBe(mode === 'cancel');
    if (mode === 'timeout')
      expect(findings[0]).toMatchObject({ line: 0, lineNote: expect.stringContaining('timeout') });
  });

  const untilAborted: ClassAnswer = (_name, signal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  const requestTimeout: ClassAnswer = () => Promise.reject(new DOMException('Too slow', 'TimeoutError'));

  it.each([
    ['the ATC deadline', { timeoutSeconds: 1 }, untilAborted],
    ['the timeout of one read', {}, requestTimeout],
  ])('returns the findings and reads no further class after %s', async (_name, args, answer) => {
    const names = Array.from({ length: 6 }, (_, index) => `ZCL_${index}`);
    const { isError, findings, classReads } = await runAtc(
      names.map((name) => object(name, [methodLink('RUN', 2, name)])).join(''),
      { type: 'DEVC', name: 'ZDEMO', ...args },
      answer,
    );
    expect(isError).toBe(false);
    expect(findings).toHaveLength(6);
    for (const { line, lineNote } of findings) {
      expect(line).toBe(0);
      expect(lineNote).toContain('its source could not be read (timeout).');
    }
    expect(classReads).toHaveLength(5);
  });

  it('stops when the call is cancelled during a class read', async () => {
    const controller = new AbortController();
    const names = Array.from({ length: 6 }, (_, index) => `ZCL_${index}`);
    const answer = vi.fn((_name: string, signal: AbortSignal) => {
      controller.abort();
      return Promise.reject(signal.reason);
    });
    const { isError } = await requestContext.run({ requestId: 'ATC-CANCEL', signal: controller.signal }, () =>
      runAtc(
        names.map((name) => object(name, [methodLink('RUN', 2, name)])).join(''),
        { type: 'DEVC', name: 'ZDEMO' },
        answer,
      ),
    );
    expect(isError).toBe(true);
    expect(answer.mock.calls.length).toBeLessThanOrEqual(5);
  });
});
