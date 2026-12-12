import { describe, expect, it, vi } from 'vitest';
import { syntaxCheck } from '../../../src/adt/devtools.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';

const uri = '/sap/bc/adt/fiori/uiad/%2FARC%2FTEST';
const report = (body: string) =>
  `<chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun">${body}</chkrun:checkRunReports>`;
function http(body: string) {
  return { post: vi.fn(async () => ({ body })) } as unknown as AdtHttpClient;
}

describe('UIAD JSON candidate check', () => {
  it('sends exact candidate bytes as JSON and preserves SAP semantic diagnostics', async () => {
    const client = http(
      report(
        `<chkrun:checkReport chkrun:reporter="abapCheckRun" chkrun:triggeringUri="${uri.toLowerCase()}" chkrun:status="processed"><chkrun:checkMessage chkrun:type="E" chkrun:shortText="Technical Catalog ID is initial." chkrun:uri="${uri}/source/main#start=2,159" chkrun:code="SUI_UIAD_CHECK(101)"><chkrun:t100Key chkrun:msgid="SUI_UIAD_CHECK" chkrun:msgno="101"/></chkrun:checkMessage></chkrun:checkReport>`,
      ),
    );
    const source = '{\n "description": "Ä & <test>"\n}';
    const result = await syntaxCheck(client, defaultSafetyConfig(), uri, {
      content: source,
      artifactContentType: 'application/json',
    });
    const body = vi.mocked(client.post).mock.calls[0][1] as string;
    expect(body).toContain('chkrun:contentType="application/json"');
    expect(Buffer.from(body.match(/<chkrun:content>(.*?)<\/chkrun:content>/s)![1], 'base64').toString()).toBe(source);
    expect(result).toMatchObject({
      checked: true,
      hasErrors: true,
      messages: [{ code: 'SUI_UIAD_CHECK(101)', t100: { id: 'SUI_UIAD_CHECK', number: '101' }, line: 2, column: 159 }],
    });
  });

  it.each([
    '<html>Sign in</html>',
    '',
    '<checkMessages/>',
    report('<chkrun:checkReport chkrun:status="notProcessed"/>'),
    report('<chkrun:checkReport/>'),
    report('<chkrun:checkReport chkrun:status="processed" chkrun:reporter="other"/>'),
    report(
      '<chkrun:checkReport chkrun:status="processed" chkrun:reporter="abapCheckRun" chkrun:triggeringUri="/sap/bc/adt/fiori/uiad/OTHER"/>',
    ),
    '<chkrun:checkRunReports><chkrun:checkReport chkrun:status="processed">',
  ])('does not claim an unavailable or unrelated response was checked: %s', async (body) => {
    const result = await syntaxCheck(http(body), defaultSafetyConfig(), uri, {
      content: '{}',
      artifactContentType: 'application/json',
    });
    expect(result.checked).toBe(false);
  });

  const processed = (lists: string) =>
    `<chkrun:checkReport chkrun:reporter="abapCheckRun" chkrun:triggeringUri="${uri}" chkrun:status="processed">${lists}</chkrun:checkReport>`;
  const msg = (type: string, text: string) =>
    `<chkrun:checkMessage chkrun:type="${type}" chkrun:shortText="${text}" chkrun:uri="${uri}/source/main#start=1,1"/>`;
  const list = (messages: string) => `<chkrun:checkMessageList>${messages}</chkrun:checkMessageList>`;
  const candidate = (body: string) =>
    syntaxCheck(http(body), defaultSafetyConfig(), uri, { content: '{}', artifactContentType: 'application/json' });

  it('reads an error in a second message list after an information message', async () => {
    const result = await candidate(report(processed(`${list(msg('I', 'Note.'))}${list(msg('E', 'ID is initial.'))}`)));
    expect(result).toMatchObject({
      checked: true,
      hasErrors: true,
      messages: [
        { severity: 'info', text: 'Note.' },
        { severity: 'error', text: 'ID is initial.' },
      ],
    });
  });

  it('does not accept a message of unknown severity in a second message list', async () => {
    const result = await candidate(report(processed(`${list(msg('I', 'Note.'))}${list(msg('X', 'Unclassified.'))}`)));
    expect(result.checked).toBe(false);
  });

  const clean = report(processed(list('')));
  it.each([
    ['after the report', `${clean}<x/>`],
    ['before the report', `<x/>${clean}`],
    ['repeated empty', `${clean}<chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun"/>`],
  ])('does not accept an extra empty root element %s', async (_label, body) => {
    expect(await candidate(body)).toMatchObject({
      checked: false,
      statusText: 'SAP did not return a processed JSON candidate check for this object.',
    });
  });

  const reportOf = (target: string, inner: string) =>
    `<chkrun:checkReport chkrun:reporter="abapCheckRun" chkrun:triggeringUri="${target}" chkrun:status="processed">${inner}</chkrun:checkReport>`;
  const otherError = list(msg('E', 'Error of another object.'));
  it.each([
    [
      'in another container',
      report(`<chkrun:a>${processed('')}</chkrun:a><chkrun:b>${reportOf('/other', otherError)}</chkrun:b>`),
    ],
    ['nested in the candidate report', report(processed(reportOf('/other', otherError)))],
    ['outside any report', report(`${processed('')}${otherError}`)],
  ])('does not attribute to the candidate a report or message %s', async (_label, body) => {
    expect(await candidate(body)).toMatchObject({
      checked: false,
      statusText: 'SAP did not return a processed JSON candidate check for this object.',
    });
  });

  it('does not accept a message element without attributes', async () => {
    expect((await candidate(report(processed(list('<chkrun:checkMessage/>'))))).checked).toBe(false);
  });

  it('still accepts the report with an XML declaration and a comment', async () => {
    const result = await candidate(`<?xml version="1.0" encoding="utf-8"?>${clean}<!-- end -->`);
    expect(result).toMatchObject({ checked: true, hasErrors: false });
  });
});

// The pre-write source check (checkBeforeWrite=true) asks for the same proof; UIAD keeps its wording.
describe('expected-object proof shared by UIAD and the requested pre-write check', () => {
  const progUrl = '/sap/bc/adt/programs/programs/zsj_it_prog';
  const other = report(
    '<chkrun:checkReport chkrun:status="processed" chkrun:reporter="abapCheckRun" chkrun:triggeringUri="/sap/bc/adt/programs/programs/other"/>',
  );
  const check = (body: string, options: Parameters<typeof syntaxCheck>[3]) =>
    syntaxCheck(http(body), defaultSafetyConfig(), progUrl, { content: 'REPORT x.', ...options });

  it('keeps the UIAD status texts', async () => {
    const json = { artifactContentType: 'application/json' } as const;
    expect((await check(other, json)).statusText).toBe(
      'SAP did not return a processed JSON candidate check for this object.',
    );
    expect((await check('<chkrun:checkRunReports>', json)).statusText).toBe(
      'Invalid or oversized JSON check response.',
    );
  });

  it('applies the same proof to a source check that expects an object report', async () => {
    const strict = await check(other, { expectObjectReport: true });
    expect(strict).toMatchObject({
      checked: false,
      statusText: 'SAP did not return a processed check report for this object.',
    });
    expect((await check('<chkrun:checkRunReports>', { expectObjectReport: true })).statusText).toBe(
      'Invalid or oversized check response.',
    );
  });

  it('leaves a source check without the flag on the lenient reading', async () => {
    expect((await check(other, {})).checked).toBe(true);
  });
});
