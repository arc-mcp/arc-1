import { beforeEach, describe, expect, it } from 'vitest';
import type { AtcFinding } from '../../../src/adt/atc.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { requestContext } = await import('../../../src/server/context.js');

/** 4: protected and 6: private section, 10: zif_demo~process, 14: /ns/if_demo~act, 17: type, 21: run. */
const classSource = [
  'CLASS zcl_a DEFINITION PUBLIC.',
  '  PUBLIC SECTION.',
  '    METHODS run.',
  '  PROTECTED SECTION.',
  '    DATA method TYPE string.',
  '  PRIVATE SECTION.',
  '    DATA text TYPE string.',
  'ENDCLASS.',
  'CLASS zcl_a IMPLEMENTATION.',
  '  METHOD zif_demo~process "#EC NEEDED',
  '    .',
  "    text = 'METHOD run.'.",
  '  ENDMETHOD.',
  '  METHOD',
  '    /ns/if_demo~act.',
  '  ENDMETHOD.',
  '  METHOD type',
  '    BY DATABASE PROCEDURE FOR HDB LANGUAGE SQLSCRIPT.',
  '    -- METHOD run',
  '  ENDMETHOD.',
  '  METHOD !run ##NEEDED. " comment',
  '* METHOD run.',
  '    DATA:',
  '      method TYPE run.',
  '  ENDMETHOD.',
  'ENDCLASS.',
].join('\r\n');

const main = (name = 'zcl_a') => `/sap/bc/adt/oo/classes/${name}/source/main`;
const link = (type: string, name: string, start?: number | string, className?: string) =>
  `${main(className)}#type=CLAS%2F${type};name=${name}${start === undefined ? '' : `;start=${start}`}`;

type ClassAnswer = (signal: AbortSignal, path: string) => Response | Promise<Response>;

/** Runs `atc` with SAP answers that hold these finding links; `classReads` are the class source requests. */
async function runAtc(
  locations: string[],
  args: Record<string, unknown> = {},
  answer: ClassAnswer = () => mockResponse(200, classSource),
  client = createClient(),
) {
  const classReads: { url: string; headers: Record<string, string> }[] = [];
  mockFetch.mockImplementation(async (rawUrl: string | URL, options) => {
    const url = new URL(String(rawUrl));
    if (options?.method === 'HEAD') return mockResponse(200, '', { 'x-csrf-token': 'T' });
    if (url.pathname.endsWith('/source/main')) {
      classReads.push({ url: `${url.pathname}?version=${url.searchParams.get('version')}`, headers: options.headers });
      return answer(options.signal, url.pathname);
    }
    if (url.pathname.endsWith('/customizing'))
      return mockResponse(200, '<customizing><property name="systemCheckVariant" value="DEFAULT"/></customizing>');
    if (options?.method === 'POST')
      return url.pathname.endsWith('/worklists')
        ? mockResponse(200, 'WL1')
        : mockResponse(201, '', { location: '/sap/bc/adt/atc/runs/R1' });
    if (url.pathname.includes('/runs/')) return mockResponse(200, '<run status="Completed"/>');
    const findings = locations
      .map((location) => `<finding priority="2" checkTitle="Check" messageTitle="Message" location="${location}"/>`)
      .join('');
    return mockResponse(
      200,
      `<worklist id="WL1" objectSetIsComplete="true"><objects><object uri="/sap/bc/adt/atc/objects/R3TR/CLAS/ZCL_A" type="CLAS" name="ZCL_A"><findings>${findings}</findings></object></objects></worklist>`,
    );
  });
  const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPDiagnose', {
    action: 'atc',
    ...(args.objects ? {} : { type: 'CLAS', name: 'ZCL_A' }),
    ...args,
  });
  const findings = result.isError ? [] : (JSON.parse(result.content[0]!.text as string).findings as AtcFinding[]);
  return { isError: result.isError === true, lines: findings.map(({ line }) => line), classReads };
}

describe('SAPDiagnose atc findings that SAP links by class part', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it.each([
    ['default output', {}],
    ['structured output', { resultFormat: 'structured' }],
    ['batch', { objects: [{ type: 'CLAS', name: 'ZCL_A' }] }],
  ])('returns the line of the class source: %s', async (_name, args) => {
    const { lines, classReads } = await runAtc(
      [
        link('OM', 'RUN', 1),
        link('OM', 'RUN', '4,6'),
        link('OM', 'RUN'),
        link('OM', 'ZIF_DEMO%7ePROCESS', 3),
        link('OM', '%2FNS%2FIF_DEMO%7EACT', 2),
        link('OM', 'TYPE', 3),
        link('OSO', 'ZCL_A', 2),
        link('OSI', 'ZCL_A', 2),
        link('OM', 'GONE', 2),
      ],
      args,
    );
    expect(lines).toEqual([21, 24, 21, 12, 15, 19, 5, 7, 0]);
    // One read of the active version, not of a cached copy.
    expect(classReads.map(({ url }) => url)).toEqual([`${main()}?version=active`]);
    expect(classReads[0]!.headers['Cache-Control']).toBe('no-cache');
  });

  it('keeps offsets inside their class part, including the last line of a method', async () => {
    const { lines } = await runAtc([
      link('OM', 'RUN', 0),
      link('OM', 'RUN', 5),
      link('OM', 'RUN', 6),
      link('OM', 'RUN', '3bad'),
      link('OM', 'RUN', '9007199254740992'),
      link('OSO', 'ZCL_A', 3),
      link('OSI', 'ZCL_A', 3),
      link('OM', 'RUN', 2).replace('#', '?version=active#'),
    ]);
    expect(lines).toEqual([0, 25, 0, 0, 0, 0, 0, 22]);
  });

  it('leaves ambiguous method names unresolved', async () => {
    const another = classSource.replaceAll('zcl_a', 'lcl_other');
    const { lines } = await runAtc([link('OM', 'RUN', 2)], {}, () => mockResponse(200, `${classSource}\n${another}`));
    expect(lines).toEqual([0]);
  });

  it('keeps every finding if a class source exceeds the download limit', async () => {
    const { lines } = await runAtc([link('OM', 'RUN', 2), `${main()}#start=14,1`], {}, () =>
      mockResponse(200, classSource + ' '.repeat(2 * 1024 * 1024)),
    );
    expect(lines).toEqual([0, 14]);
  });

  it('reads each class of a package once and at most five at a time', async () => {
    const names = ['%2fns%2fcl_a', ...Array.from({ length: 100 }, (_, index) => `zcl_${index}`)];
    let open = 0;
    let mostOpen = 0;
    const { lines, classReads } = await runAtc(
      names.flatMap((name) => [2, 3].map((start) => link('OM', 'RUN', start, name))),
      { type: 'DEVC', name: 'ZDEMO' },
      async () => {
        mostOpen = Math.max(mostOpen, ++open);
        await new Promise((resolve) => setTimeout(resolve, 5));
        open--;
        return mockResponse(200, classSource);
      },
    );
    expect(lines).toEqual(names.flatMap(() => [22, 23]));
    expect(classReads.map(({ url }) => url).sort()).toEqual(names.map((name) => `${main(name)}?version=active`).sort());
    expect(mostOpen).toBe(5);
  });

  it('sends no request for other links and leaves their line as it was', async () => {
    const { lines, classReads } = await runAtc([
      `${main()}#start=138,0`,
      '/sap/bc/adt/oo/classes/zcl_a/includes/implementations#start=4,1',
      link('OA', 'TEXT', 1),
      link('OM', '%E0%A4%A', 2),
      link('OM', 'RUN', 2).replace('#', '?version=inactive#'),
    ]);
    expect(lines).toEqual([138, 4, 0, 0, 0]);
    expect(classReads).toEqual([]);
  });

  it.each(['SAPRead.CLAS', 'SAP.read'])('reads no class when the server denies %s', async (denied) => {
    const client = createClient();
    client.safety.denyActions = [denied];
    const { lines, classReads } = await runAtc([link('OM', 'RUN', 3)], {}, undefined, client);
    expect(lines).toEqual([0]);
    expect(classReads).toEqual([]);
  });

  const sixClasses = Array.from({ length: 6 }, (_, index) => link('OM', 'RUN', 2, `zcl_${index}`));

  it.each<[string, () => Response | Promise<Response>]>([
    ['refused', () => mockResponse(403, 'No')],
    ['cut off', () => Promise.reject(new TypeError('fetch failed'))],
  ])('keeps line 0 only for a class whose read is %s', async (_name, fail) => {
    const { lines } = await runAtc(sixClasses, {}, (_signal, path) =>
      path === main('zcl_0') ? fail() : mockResponse(200, classSource),
    );
    expect(lines).toEqual([0, 22, 22, 22, 22, 22]);
  });

  it.each<[string, Record<string, unknown>, ClassAnswer]>([
    [
      'the ATC deadline',
      { timeoutSeconds: 1 },
      (signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
    ],
    ['the timeout of one read', {}, () => Promise.reject(new DOMException('Too slow', 'TimeoutError'))],
  ])('returns the findings and reads no further class after %s', async (_name, args, answer) => {
    const { isError, lines, classReads } = await runAtc(sixClasses, args, answer);
    expect(isError).toBe(false);
    expect(lines).toEqual([0, 0, 0, 0, 0, 0]);
    expect(classReads).toHaveLength(5);
  });

  it('stops when the call is cancelled during a class read', async () => {
    const controller = new AbortController();
    const { isError, classReads } = await requestContext.run(
      { requestId: 'ATC-CANCEL', signal: controller.signal },
      () =>
        runAtc(sixClasses, {}, (signal) => {
          controller.abort();
          return Promise.reject(signal.reason);
        }),
    );
    expect(isError).toBe(true);
    expect(classReads.length).toBeLessThanOrEqual(5);
  });
});
