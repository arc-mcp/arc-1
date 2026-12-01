import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { AdtResponseLimitError } from '../../../src/adt/errors.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { parseSyntaxBatch, syntaxCheckBatch } from '../../../src/adt/syntax-batch.js';

const objects = [
  { type: 'CLAS', name: 'ZCL_ARC1_TD_CALC', uri: '/sap/bc/adt/oo/classes/ZCL_ARC1_TD_CALC' },
  { type: 'PROG', name: 'ZARC1_TD_REPORT', uri: '/sap/bc/adt/programs/programs/ZARC1_TD_REPORT' },
];
const fixture = readFileSync(new URL('../../fixtures/xml/syntax-batch-758.xml', import.meta.url), 'utf8');
const report = (index = 0, content = '', attributes = '') =>
  `<checkReport reporter="abapCheckRun" triggeringUri="${objects[index]!.uri}" status="processed" ${attributes}>${content}</checkReport>`;
const parse = (body: string) => parseSyntaxBatch(`<checkRunReports>${body}</checkRunReports>`, objects, 'active');

it('replays native 758 reports and preserves input order when SAP returns a different order', () => {
  expect(parseSyntaxBatch(fixture, objects, 'active')).toMatchObject({ status: 'passed', checkedObjectCount: 2 });
  expect(parse(report(1) + report(0)).results.map((result) => result.name)).toEqual(objects.map((o) => o.name));
});
it('retains every requested object, including missing and duplicate reports', () => {
  for (const body of ['', report(0), report(0) + report(1) + report(1)]) {
    const result = parse(body);
    expect(result.status).toBe('incomplete');
    expect(result.results).toHaveLength(2);
    expect(result.results[1]).toMatchObject({ status: 'not-checked', checked: false });
  }
});
it('preserves errors in later message containers, element text, positions and T100 codes', () => {
  const result = parse(
    report(
      0,
      '<first><msg type="W" shortText="Warning"/></first><later><checkMessage type="E" uri="/sap/bc/adt/oo/classes/z/source/main#start=9,2" code="ERR"><shortText><txt>First</txt><txt>Second</txt></shortText><t100Key msgid="SY" msgno="123"/></checkMessage></later>',
    ) + report(1),
  );
  expect(result.status).toBe('failed');
  expect(result.results[0]!.messages).toContainEqual({
    severity: 'error',
    text: 'First — Second',
    line: 9,
    column: 2,
    uri: '/sap/bc/adt/oo/classes/z/source/main#start=9,2',
    code: 'ERR',
    t100: { id: 'SY', number: '123' },
  });
});
it.each(['notProcessed', '', 'unexpected'])('never treats native status %j as checked', (status) => {
  const result = parse(report(0).replace('status="processed"', `status="${status}"`) + report(1));
  expect(result.status).toBe('incomplete');
  expect(result.results[0]!.checked).toBe(false);
});
it('preserves a known failure even when another object is unchecked', () => {
  const result = parse(report(0, '<msg type="E" shortText="Bad source"/>'));
  expect(result.status).toBe('incomplete');
  expect(result.results[0]).toMatchObject({ status: 'failed', hasErrors: true, checked: true });
  expect(result.results[1]!.status).toBe('not-checked');
});
it.each(['X', '', 'error'])('refuses to certify an unknown severity %j', (severity) => {
  const result = parse(report(0, `<msg type="${severity}" shortText="Unknown finding"/>`) + report(1));
  expect(result.status).toBe('incomplete');
  expect(result.results[0]!.messages[0]!.text).toBe('Unknown finding');
  expect(result.results[0]!.checked).toBe(false);
});
it('retains foreign reports and global messages even after owned reports with messages', () => {
  const result = parse(
    report(0, '<msg type="W" shortText="Owned warning"/>') +
      report(1) +
      report(0, '<msg type="E" shortText="Foreign error"/>').replace('abapCheckRun', 'other') +
      '<checkMessage type="E" shortText="Global error"/>',
  );
  expect(result.status).toBe('incomplete');
  expect(result.unexpectedReports).toHaveLength(1);
  expect(result.unattributedMessages.map((m) => m.text)).toEqual(['Foreign error', 'Global error']);
});
it('matches only the requested namespace identity, allowing SAP literal and encoded names', () => {
  const object = { type: 'CLAS', name: '/ARC/ZDEMO', uri: '/sap/bc/adt/oo/classes/%2FARC%2FZDEMO' };
  for (const uri of [object.uri.toLowerCase(), '/sap/bc/adt/oo/classes//ARC/ZDEMO']) {
    const xml = `<checkRunReports>${report(0).replace(objects[0]!.uri, uri)}</checkRunReports>`;
    expect(parseSyntaxBatch(xml, [object], 'inactive').status).toBe('passed');
  }
  for (const suffix of ['/source/main', '?version=active', '#start=1,0', 'OTHER']) {
    const xml = `<checkRunReports>${report(0).replace(objects[0]!.uri, object.uri + suffix)}</checkRunReports>`;
    expect(parseSyntaxBatch(xml, [object], 'active').status).toBe('incomplete');
  }
});
it.each(['<html/>', '<checkRunReports>', '<feed/>', '<checkMessages/>'])(
  'rejects malformed or unrelated XML %s',
  (xml) => {
    expect(() => parseSyntaxBatch(xml, objects, 'active')).toThrow();
  },
);
it('bounds bytes, report count and nested containers', () => {
  expect(() => parse(' '.repeat(512 * 1024))).toThrow(/oversized/);
  expect(() => parse(report(0).repeat(101))).toThrow(/Too many/);
  expect(() => parse('<x>'.repeat(34) + '</x>'.repeat(34))).toThrow(/nesting/);
});
it('does not invent source identity or independent version confirmation', () => {
  const result = parseSyntaxBatch(fixture, objects, 'inactive');
  expect(result.requestedVersion).toBe('inactive');
  expect(result.sourceEvidence).toContain('no immutable source hash or independent version proof');
  expect(result).not.toHaveProperty('sourceHash');
});

it('refuses nested reports with ambiguous message ownership', () => {
  expect(() => parse(report(0, report(1)))).toThrow(/ownership/);
});
it('probes only programs for a draft in an inactive batch and sends each resolved version', async () => {
  const http = {
    get: vi.fn().mockResolvedValue({ body: '<program:abapProgram adtcore:version="active"/>' }),
    post: vi.fn().mockResolvedValue({ body: fixture }),
  } as unknown as AdtHttpClient;
  await syntaxCheckBatch(http, unrestrictedSafetyConfig(), objects, 'inactive');
  expect(vi.mocked(http.get).mock.calls.map(([url]) => url)).toEqual([`${objects[1]!.uri}?version=inactive`]);
  const body = String(vi.mocked(http.post).mock.calls[0]?.[1]);
  expect(body).toContain(`${objects[0]!.uri}" chkrun:version="inactive"`);
  expect(body).toContain(`${objects[1]!.uri}" chkrun:version="active"`);
  const [, , probeOptions] = vi.mocked(http.get).mock.calls[0]!;
  expect(probeOptions?.responseBudget).toBe(vi.mocked(http.post).mock.calls[0]?.[4]?.responseBudget);
  expect(probeOptions?.responseBudget?.countAllResponses).toBe(true);
});
it('probes programs one at a time', async () => {
  let inFlight = 0;
  let peak = 0;
  const get = vi.fn(async () => {
    peak = Math.max(peak, ++inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight--;
    return { body: '<program:abapProgram adtcore:version="active"/>' };
  });
  const programs = ['ZA', 'ZB', 'ZC'].map((name) => ({
    type: 'PROG',
    name,
    uri: `/sap/bc/adt/programs/programs/${name}`,
  }));
  const http = { get, post: vi.fn().mockResolvedValue({ body: '<checkRunReports/>' }) } as unknown as AdtHttpClient;
  await syntaxCheckBatch(http, unrestrictedSafetyConfig(), programs, 'inactive');
  expect(get).toHaveBeenCalledTimes(3);
  expect(peak).toBe(1);
});
it('fails the batch when a draft probe exceeds the shared response budget', async () => {
  const http = {
    get: vi.fn().mockRejectedValue(new AdtResponseLimitError(512 * 1024, 600_000, 'syntax-batch')),
    post: vi.fn(),
  } as unknown as AdtHttpClient;
  await expect(syntaxCheckBatch(http, unrestrictedSafetyConfig(), objects, 'inactive')).rejects.toBeInstanceOf(
    AdtResponseLimitError,
  );
  expect(http.post).not.toHaveBeenCalled();
});
