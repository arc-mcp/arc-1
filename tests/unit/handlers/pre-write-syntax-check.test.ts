/**
 * Outcome of the pre-write SAP syntax check (`checkBeforeWrite`). A call that passes
 * checkBeforeWrite=true always gets an explicit outcome; the server setting alone stays silent
 * unless SAP reports errors or warnings. create and batch_create do not run the check and say so.
 * The undici mock + AdtClient + createClient live in ./setup-undici-mock.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const { runPreWriteSyntaxCheck, withUnrunCheckNotice } = await import(
  '../../../src/handlers/pre-write-syntax-check.js'
);
const { AdtApiError } = await import('../../../src/adt/errors.js');

const PROG = 'ZSJ_IT_PROG_CBW';
const DDLS = 'ZSJ_IT_DDLS_CBW';
const progUrl = `/sap/bc/adt/programs/programs/${PROG.toLowerCase()}`;
const PASSED = 'Server syntax check passed (checkBeforeWrite=true): SAP reported no errors or warnings.';
const NOT_CONFIRMED = 'Server syntax check not confirmed (checkBeforeWrite=true)';
const NOT_RUN = 'Server syntax check not run (checkBeforeWrite=true)';
const unconfirmed = (status = '') =>
  `${NOT_CONFIRMED}: SAP's answer does not confirm a check of this object${status}. ARC-1 cannot confirm that SAP checked this source.`;
const UNCONFIRMED_CHECK = new RegExp(
  `^${NOT_CONFIRMED.replace(/[()]/g, '\\$&')}: SAP's answer does not confirm a check of this object( \\(.+\\))?\\. ARC-1 cannot`,
);

const report = (messages = '', status = 'processed', statusText = '', uri = progUrl, reporter = 'abapCheckRun') =>
  `<?xml version="1.0" encoding="utf-8"?><chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun"><chkrun:checkReport chkrun:reporter="${reporter}" chkrun:triggeringUri="${uri}" chkrun:status="${status}" chkrun:statusText="${statusText}"><chkrun:checkMessageList>${messages}</chkrun:checkMessageList></chkrun:checkReport></chkrun:checkRunReports>`;
const message = (type: string, line: number, text: string) =>
  `<chkrun:checkMessage chkrun:uri="${progUrl}/source/main#start=${line},1" chkrun:type="${type}" chkrun:shortText="${text}"/>`;
const CLEAN = report();
const ERRORS = report(message('E', 3, 'Field LV_MISSING is unknown.'));
const WARNINGS = report(message('W', 2, 'The variable LV_X is not used.'));
const NOT_PROCESSED = report('', 'notProcessed', 'Resource PROGRAM ZSJ_IT_PROG_CBW does not exist.');

describe('runPreWriteSyntaxCheck outcome', () => {
  const run = (
    post: () => Promise<{ body: string }>,
    override: boolean | undefined,
    config: Partial<typeof DEFAULT_CONFIG> = {},
    type = 'PROG',
    objectUrl = progUrl,
  ) => {
    const postMock = vi.fn(post);
    const client = { http: { post: postMock }, safety: unrestrictedSafetyConfig() } as unknown as Parameters<
      typeof runPreWriteSyntaxCheck
    >[0];
    const state = { reported: false };
    const note = runPreWriteSyntaxCheck(
      client,
      type,
      'REPORT zsj_it_prog_cbw.',
      objectUrl,
      { ...DEFAULT_CONFIG, ...config },
      override,
      undefined,
      state,
    );
    return { note, postMock, state };
  };
  const answer = (body: string) => () => Promise.resolve({ body });
  const sapFailure = () =>
    Promise.reject(new AdtApiError('Internal SAP failure in CL_SECRET_CHECK\nmore detail', 500, '/checkruns'));

  describe('requested by the call (checkBeforeWrite=true)', () => {
    it('reports a pass only when SAP returned a processed report without errors or warnings', async () => {
      expect(await run(answer(CLEAN), true).note).toBe(PASSED);
    });

    it('lists errors and does not claim a pass', async () => {
      const note = await run(answer(ERRORS), true).note;
      expect(note).toContain('Server syntax check errors');
      expect(note).toContain('Line 3:1: Field LV_MISSING is unknown.');
      expect(note).not.toContain('passed');
    });

    it('lists warnings and does not claim a pass', async () => {
      const note = await run(answer(WARNINGS), true).note;
      expect(note).toBe('Server syntax check warnings:\n  Line 2: The variable LV_X is not used.');
    });

    it('reports an unprocessed check with SAP status text', async () => {
      const note = await run(answer(NOT_PROCESSED), true).note;
      expect(note).toBe(unconfirmed(' (Resource PROGRAM ZSJ_IT_PROG_CBW does not exist.)'));
    });

    it('treats an answer without a check report as unconfirmed, not as a pass', async () => {
      const note = await run(answer(''), true).note;
      expect(note).toMatch(UNCONFIRMED_CHECK);
      expect(note).not.toContain('passed');
    });

    // "Passed" uses the proof UIAD candidate checks use (parseSyntaxCheckResult with the expected URI).
    const other = report('', 'processed', '', '/sap/bc/adt/programs/programs/zother');
    const twoReports = (first: string, second: string) =>
      first.replace('</chkrun:checkRunReports>', second.slice(second.indexOf('<chkrun:checkReport ')));
    it.each([
      ['a clean report of another object', other],
      ['a clean report of another reporter', report('', 'processed', '', progUrl, 'tableStatusCheck')],
      ['a second report beside the one for this object', twoReports(CLEAN, other)],
      ['the report for this object after another one', twoReports(other, CLEAN)],
      ['a message of unknown severity', report(message('X', 4, 'Unclassified finding.'))],
      ['a truncated answer', CLEAN.slice(0, -40)],
      ['an answer with trailing garbage', `${CLEAN}<chkrun:checkReport`],
      ['a second root after the report', `${CLEAN}<error>check aborted</error>`],
      ['the report root repeated', `${CLEAN}${CLEAN.slice(CLEAN.indexOf('<chkrun:checkRunReports'))}`],
      ['text after the report root', `${CLEAN}check aborted`],
      ['another root element', CLEAN.replaceAll('chkrun:checkRunReports', 'chkrun:checkRunResult')],
    ])('does not claim a pass for %s', async (_label, body) => {
      const { note, state } = run(answer(body), true);
      expect(await note).toMatch(UNCONFIRMED_CHECK);
      expect(state.reported).toBe(true);
      expect(await run(answer(body), undefined, { checkBeforeWrite: true }).note).toBe('');
    });

    it('still lists errors when the answer does not prove a check of this object, and says so', async () => {
      const body = report(message('E', 3, 'Field LV_MISSING is unknown.'), 'processed', '', '/x');
      const note = await run(answer(body), true).note;
      expect(note).toContain('Line 3:1: Field LV_MISSING is unknown.');
      expect(
        note.endsWith(`\n\n${unconfirmed(' (SAP did not return a processed check report for this object.)')}`),
      ).toBe(true);
      const configOnly = await run(answer(body), undefined, { checkBeforeWrite: true }).note;
      expect(configOnly).toContain('Line 3:1: Field LV_MISSING is unknown.');
      expect(configOnly).not.toContain(NOT_CONFIRMED);
    });

    it('still passes when SAP adds only information messages', async () => {
      expect(await run(answer(report(message('I', 1, 'Program is not used.'))), true).note).toBe(PASSED);
    });

    // SAP echoes the sent URI (live 7.54 and 7.58); the comparison ignores case only, as for UIAD.
    it('matches the echoed object URI regardless of case', async () => {
      const nsUrl = '/sap/bc/adt/oo/classes/%2FNS%2FCL_ORDER';
      const echoed = report('', 'processed', '', '/sap/bc/adt/oo/classes/%2fns%2fcl_order');
      expect(await run(answer(echoed), true, {}, 'CLAS', nsUrl).note).toBe(PASSED);
    });

    it('reports a type SAP cannot check before the write without calling SAP', async () => {
      const { note, postMock } = run(answer(CLEAN), true, {}, 'SKTD');
      expect(await note).toBe(
        `${NOT_CONFIRMED}: SKTD source is not syntax-checked before the write. ARC-1 cannot confirm that SAP checked this source.`,
      );
      expect(postMock).not.toHaveBeenCalled();
    });

    it('reports a failed SAP request with the first line of its message', async () => {
      const note = await run(sapFailure, true).note;
      expect(note).toBe(
        `${NOT_CONFIRMED}: ADT API error: status 500 at /checkruns: Internal SAP failure in CL_SECRET_CHECK. ARC-1 cannot confirm that SAP checked this source.`,
      );
      expect(note).not.toContain('more detail');
    });

    it('reports a network failure', async () => {
      const note = await run(() => Promise.reject(new Error('socket hang up')), true).note;
      expect(note).toContain(`${NOT_CONFIRMED}: socket hang up.`);
    });

    // dispatch replaces SAP errors on a multi-target route with classified codes; the note must not leak them.
    it.each([
      ['ARC1_MINIMAL_ERRORS', { minimalErrors: true }],
      ['a multi-target route', { targetId: 'A4H/100' }],
    ])('withholds SAP and network text under %s', async (_label, config) => {
      expect(await run(sapFailure, true, config).note).toContain(`${NOT_CONFIRMED}: SAP request failed (status 500).`);
      const network = await run(() => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.1')), true, config).note;
      expect(network).toContain(`${NOT_CONFIRMED}: request failed.`);
      const unprocessed = await run(answer(NOT_PROCESSED), true, config).note;
      expect(unprocessed).toBe(unconfirmed());
      expect(`${network}${unprocessed}`).not.toMatch(/10\.0\.0\.1|does not exist/);
    });

    describe('under ARC1_MINIMAL_ERRORS', () => {
      it('keeps only the HTTP status of a failed SAP request', async () => {
        const note = await run(sapFailure, true, { minimalErrors: true }).note;
        expect(note).toBe(
          `${NOT_CONFIRMED}: SAP request failed (status 500). ARC-1 cannot confirm that SAP checked this source.`,
        );
        expect(note).not.toContain('CL_SECRET_CHECK');
      });

      it('withholds the message of a network failure', async () => {
        const note = await run(() => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.1')), true, {
          minimalErrors: true,
        }).note;
        expect(note).toContain(`${NOT_CONFIRMED}: request failed.`);
        expect(note).not.toContain('10.0.0.1');
      });

      it('withholds SAP status text of an unprocessed check', async () => {
        const note = await run(answer(NOT_PROCESSED), true, { minimalErrors: true }).note;
        expect(note).toBe(unconfirmed());
      });
    });
  });

  describe('enabled only by the server setting', () => {
    const config = { checkBeforeWrite: true };

    it.each([
      ['a clean check', answer(CLEAN)],
      ['an unprocessed check', answer(NOT_PROCESSED)],
      ['an answer without report', answer('')],
      ['a failed request', sapFailure],
    ])('stays silent on %s', async (_label, post) => {
      const { note, postMock } = run(post, undefined, config);
      expect(await note).toBe('');
      expect(postMock).toHaveBeenCalledOnce();
    });

    it('stays silent on a type SAP cannot check', async () => {
      expect(await run(answer(CLEAN), undefined, config, 'SKTD').note).toBe('');
    });

    it('still reports errors', async () => {
      expect(await run(answer(ERRORS), undefined, config).note).toContain('Server syntax check errors');
    });
  });

  it('keeps the errors and warnings text of today whether the call or the server setting asked for it', async () => {
    const both = report(
      message('E', 3, 'Field LV_MISSING is unknown.') + message('W', 2, 'The variable LV_X is not used.'),
    );
    const expected =
      'Server syntax check errors (source was still written — activate to confirm whether these resolve once dependencies are in place):\n' +
      '  Line 3:1: Field LV_MISSING is unknown.\n\n' +
      'Server syntax check warnings:\n  Line 2: The variable LV_X is not used.';
    expect(await run(answer(both), true).note).toBe(expected);
    expect(await run(answer(both), undefined, { checkBeforeWrite: true }).note).toBe(expected);
  });

  it('records a reported outcome only for a call that asked for the check', async () => {
    const client = {
      http: { post: () => Promise.resolve({ body: ERRORS }) },
      safety: unrestrictedSafetyConfig(),
    } as unknown as Parameters<typeof runPreWriteSyntaxCheck>[0];
    const requested = { reported: false };
    await runPreWriteSyntaxCheck(client, 'PROG', 'REPORT z.', progUrl, DEFAULT_CONFIG, true, undefined, requested);
    expect(requested.reported).toBe(true);
    const configOnly = { reported: false };
    const config = { ...DEFAULT_CONFIG, checkBeforeWrite: true };
    await runPreWriteSyntaxCheck(client, 'PROG', 'REPORT z.', progUrl, config, undefined, undefined, configOnly);
    expect(configOnly.reported).toBe(false);
  });

  it('does not run when the call turns it off', async () => {
    const { note, postMock } = run(answer(ERRORS), false, { checkBeforeWrite: true });
    expect(await note).toBe('');
    expect(postMock).not.toHaveBeenCalled();
  });
});

describe('withUnrunCheckNotice', () => {
  // SAP text in a response, e.g. an echoed message, must not stand in for a reported check.
  const sapText = { content: [{ type: 'text' as const, text: `Saved. SAP: ${PASSED}` }] };

  it('decides by the recorded state, not by the response text', () => {
    const { content } = withUnrunCheckNotice('update', true, { reported: false }, sapText);
    expect(content[1]!.text).toBe(`${NOT_RUN}: this update path does not run the pre-write check.`);
    const plain = { content: [{ type: 'text' as const, text: 'Saved.' }] };
    expect(withUnrunCheckNotice('update', true, { reported: true }, plain)).toBe(plain);
  });

  it('adds the notice as its own item so a JSON result stays parseable', () => {
    const manifest = { content: [{ type: 'text' as const, text: '{"status":"saved","semantic":"notRun"}' }] };
    const { content } = withUnrunCheckNotice('create', true, { reported: false }, manifest);
    expect(JSON.parse(content[0]!.text)).toEqual({ status: 'saved', semantic: 'notRun' });
    expect(content[1]!.text).toContain(`${NOT_RUN}: the pre-write check does not run on create.`);
  });

  it('gives no activation advice: some objects are saved active, and a deleted one is gone', () => {
    const { content } = withUnrunCheckNotice('delete', true, { reported: false }, sapText);
    expect(content[1]!.text).toBe(`${NOT_RUN}: the pre-write check does not run on delete.`);
  });

  it('leaves calls without checkBeforeWrite=true alone', () => {
    expect(withUnrunCheckNotice('add_method', undefined, { reported: false }, sapText)).toBe(sapText);
    expect(withUnrunCheckNotice('add_method', false, { reported: false }, sapText)).toBe(sapText);
  });
});

describe('SAPWrite checkBeforeWrite outcome', () => {
  const LOCK_XML =
    '<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><LOCK_HANDLE>L1</LOCK_HANDLE><CORRNR></CORRNR><IS_LOCAL>X</IS_LOCAL></DATA></asx:values></asx:abap>';
  let checkBody = CLEAN;
  const checkCalls = () => mockFetch.mock.calls.filter((call) => String(call[0]).includes('/checkruns'));

  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
    checkBody = CLEAN;
    mockFetch.mockImplementation((url: string | URL) => {
      const href = String(url);
      const body = href.includes('_action=LOCK') ? LOCK_XML : href.includes('/checkruns') ? checkBody : '';
      return Promise.resolve(mockResponse(200, body, { 'x-csrf-token': 'T' }));
    });
  });

  const write = (args: Record<string, unknown>, config: Partial<typeof DEFAULT_CONFIG> = {}) =>
    handleToolCall(createClient(), { ...DEFAULT_CONFIG, lintBeforeWrite: false, ...config }, 'SAPWrite', args);
  const text = (result: Awaited<ReturnType<typeof write>>) => result.content.map((item) => item.text).join('\n\n');
  const update = { action: 'update', type: 'PROG', name: PROG, source: 'REPORT zsj_it_prog_cbw.' };
  const ddlsSource = `define view entity ${DDLS} as select from t000 { key mandt }`;
  const createDdls = { action: 'create', type: 'DDLS', name: DDLS, package: '$TMP', source: ddlsSource };

  describe('update', () => {
    it('reports a clean check requested by the call', async () => {
      const result = await write({ ...update, checkBeforeWrite: true });
      expect(result.isError).toBeUndefined();
      expect(text(result)).toContain(`Successfully updated PROG ${PROG}.`);
      expect(text(result)).toContain(PASSED);
    });

    it('reports errors requested by the call and still writes', async () => {
      checkBody = ERRORS;
      const result = await write({ ...update, checkBeforeWrite: true });
      expect(text(result)).toContain(`Successfully updated PROG ${PROG}.`);
      expect(text(result)).toContain('Line 3:1: Field LV_MISSING is unknown.');
    });

    it('stays silent on a clean check enabled only by the server setting', async () => {
      const result = await write(update, { checkBeforeWrite: true });
      expect(checkCalls()).toHaveLength(1);
      expect(text(result)).toBe(`Successfully updated PROG ${PROG}.`);
    });
  });

  describe('update paths that skip the check', () => {
    it('reports that a CLAS include update did not run it', async () => {
      const result = await write({
        action: 'update',
        type: 'CLAS',
        name: 'ZCL_SJ_IT_CBW',
        include: 'testclasses',
        source: '* tests',
        checkBeforeWrite: true,
      });
      expect(result.isError, text(result)).toBeUndefined();
      expect(text(result)).toContain('Successfully updated CLAS ZCL_SJ_IT_CBW include testclasses');
      expect(text(result)).toContain(`${NOT_RUN}: this update path does not run the pre-write check.`);
      expect(checkCalls()).toHaveLength(0);
    });

    it('reports that a DOMA metadata update did not run it', async () => {
      const result = await write({
        action: 'update',
        type: 'DOMA',
        name: 'ZSJ_IT_DOMA_CBW',
        dataType: 'CHAR',
        length: 10,
        checkBeforeWrite: true,
      });
      expect(result.isError, text(result)).toBeUndefined();
      expect(text(result)).toContain(`${NOT_RUN}: this update path does not run the pre-write check.`);
      expect(checkCalls()).toHaveLength(0);
    });
  });

  it('reports that an SKTD update did not run it, as a separate item', async () => {
    const docu = `<sktd:docu adtcore:name="ZSJ_IT_SKTD_CBW"><sktd:text>${Buffer.from('old').toString('base64')}</sktd:text></sktd:docu>`;
    mockFetch.mockImplementation((url: string | URL, init?: { method?: string }) => {
      const href = String(url);
      const body = href.includes('_action=LOCK') ? LOCK_XML : !init?.method || init.method === 'GET' ? docu : '';
      return Promise.resolve(mockResponse(200, body, { 'x-csrf-token': 'T' }));
    });
    const result = await write({
      action: 'update',
      type: 'SKTD',
      name: 'ZSJ_IT_SKTD_CBW',
      source: '# Notes',
      checkBeforeWrite: true,
    });
    expect(result.isError, text(result)).toBeUndefined();
    expect(result.content).toHaveLength(2);
    expect(result.content[0]!.text).toContain('Successfully updated SKTD');
    expect(result.content[1]!.text).toBe(`${NOT_RUN}: this update path does not run the pre-write check.`);
    expect(text(result).split(NOT_RUN)).toHaveLength(2);
    expect(text(result)).not.toContain(NOT_CONFIRMED);
    expect(checkCalls()).toHaveLength(0);
  });

  it('reports on delete that the check did not run, without activation advice', async () => {
    const result = await write({ action: 'delete', type: 'DDLS', name: DDLS, checkBeforeWrite: true });
    expect(result.isError, text(result)).toBeUndefined();
    expect(result.content.at(-1)!.text).toBe(`${NOT_RUN}: the pre-write check does not run on delete.`);
  });

  describe('create and batch_create', () => {
    it('reports that the check did not run on a DDLS create with source', async () => {
      const result = await write({ ...createDdls, checkBeforeWrite: true });
      expect(result.isError).toBeUndefined();
      expect(text(result)).toContain(`Created DDLS ${DDLS} in package $TMP and wrote source code.`);
      expect(text(result)).toContain(`${NOT_RUN}: the pre-write check does not run on create.`);
      expect(text(result)).not.toContain('passed');
      expect(checkCalls()).toHaveLength(0);
    });

    it('reports that the check did not run on a create without source', async () => {
      const result = await write({
        action: 'create',
        type: 'PROG',
        name: PROG,
        package: '$TMP',
        checkBeforeWrite: true,
      });
      expect(text(result)).toContain(`Created PROG ${PROG} in package $TMP.`);
      expect(text(result)).toContain(`${NOT_RUN}: the pre-write check does not run on create.`);
    });

    it.each([
      ['without the flag', {}, {}],
      ['enabled only by the server setting', {}, { checkBeforeWrite: true }],
      ['turned off by the call', { checkBeforeWrite: false }, { checkBeforeWrite: true }],
    ])('stays silent on create %s', async (_label, args, config) => {
      const result = await write({ ...createDdls, ...args }, config);
      expect(text(result)).toBe(`Created DDLS ${DDLS} in package $TMP and wrote source code.`);
    });

    it('adds no notice to a failed create', async () => {
      const result = await write({ action: 'create', type: 'PROG', name: 'zsj_it_lower', checkBeforeWrite: true });
      expect(result.isError).toBe(true);
      expect(text(result)).not.toContain(NOT_RUN);
    });

    it('reports once that the check did not run on batch_create', async () => {
      const result = await write({
        action: 'batch_create',
        package: '$TMP',
        checkBeforeWrite: true,
        objects: [
          { type: 'DDLS', name: DDLS, source: ddlsSource },
          { type: 'PROG', name: PROG, source: 'REPORT zsj_it_prog_cbw.' },
        ],
      });
      const summary = text(result);
      expect(result.isError, summary).toBeUndefined();
      expect(result.content).toHaveLength(2);
      expect(result.content[0]!.text).toMatch(/^Batch created 2 objects in package \$TMP/);
      expect(result.content[1]!.text).toBe(`${NOT_RUN}: the pre-write check does not run on batch_create.`);
      expect(text(result).split(NOT_RUN)).toHaveLength(2);
      expect(checkCalls()).toHaveLength(0);
    });

    it('keeps the summary and manifest first and adds one notice when a later object fails', async () => {
      mockFetch.mockImplementation((url: string | URL, init?: { method?: string }) => {
        const href = String(url);
        if (init?.method === 'POST' && /\/programs\/programs(\?|$)/.test(href))
          return Promise.resolve(mockResponse(500, 'PROG create failed', { 'x-csrf-token': 'T' }));
        const body = href.includes('_action=LOCK') ? LOCK_XML : '';
        return Promise.resolve(mockResponse(200, body, { 'x-csrf-token': 'T' }));
      });
      const result = await write({
        action: 'batch_create',
        package: '$TMP',
        checkBeforeWrite: true,
        objects: [
          { type: 'DDLS', name: DDLS, source: ddlsSource },
          { type: 'PROG', name: PROG, source: 'REPORT zsj_it_prog_cbw.' },
        ],
      });
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(3);
      expect(result.content[0]!.text).toContain(`${PROG} (PROG) ✗`);
      const { batch } = JSON.parse(result.content[1]!.text);
      expect(batch).toMatchObject({ phase: 'execution', requested: 2, created: 1, failed: 1 });
      expect(batch.results[0]).toMatchObject({ type: 'DDLS', name: DDLS, status: 'success', creation: 'confirmed' });
      expect(batch.results[1]).toMatchObject({ type: 'PROG', name: PROG, status: 'failed', failedPhase: 'create' });
      expect(result.content[2]!.text).toBe(`${NOT_RUN}: the pre-write check does not run on batch_create.`);
      expect(text(result).split(NOT_RUN)).toHaveLength(2);
    });

    it('adds one notice after the manifest when preflight rejects the whole batch', async () => {
      const result = await write({
        action: 'batch_create',
        package: '$TMP',
        checkBeforeWrite: true,
        objects: [
          { type: 'DDLS', name: DDLS, source: ddlsSource },
          { type: 'PROG', name: 'zsj_it_lower', source: 'REPORT zsj_it_lower.' },
        ],
      });
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(3);
      expect(result.content[0]!.text).toMatch(/^Batch preflight rejected/);
      expect(JSON.parse(result.content[1]!.text).batch).toMatchObject({ phase: 'preflight', created: 0 });
      expect(result.content[2]!.text).toBe(`${NOT_RUN}: the pre-write check does not run on batch_create.`);
      expect(text(result).split(NOT_RUN)).toHaveLength(2);
      expect(checkCalls()).toHaveLength(0);
    });

    it.each([
      ['without any flag', undefined],
      ['with the flag only inside an item', { checkBeforeWrite: true }],
    ])('stays silent on batch_create %s', async (_label, itemFlag) => {
      const result = await write({
        action: 'batch_create',
        package: '$TMP',
        objects: [{ type: 'DDLS', name: DDLS, source: ddlsSource, ...itemFlag }],
      });
      expect(result.isError, text(result)).toBeUndefined();
      expect(result.content).toHaveLength(1);
      expect(text(result)).not.toContain('Server syntax check');
      expect(checkCalls()).toHaveLength(0);
    });
  });
});
