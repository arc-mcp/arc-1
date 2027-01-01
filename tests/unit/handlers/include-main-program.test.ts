import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

// Element shapes recorded on SAP_BASIS 7.58 (7.50 and 8.16 return the same); attributes trimmed.
const ns = 'xmlns:include="http://www.sap.com/adt/programs/includes" xmlns:adtcore="http://www.sap.com/adt/core"';
const metadata = (count: number, contextRef = '') =>
  `<?xml version="1.0" encoding="utf-8"?><include:abapInclude include:contextRefCount="${count}" adtcore:type="PROG/I" ${ns}>${contextRef}</include:abapInclude>`;
const contextRef = (uri: string) => `<include:contextRef adtcore:uri="${uri}" adtcore:type="PROG/P" adtcore:name="M"/>`;
const PROGRAM = metadata(1, contextRef('/sap/bc/adt/programs/programs/sapms38m'));
const MAINS = `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">${'CLAS/OC /AIF/CL_X,PROG/P RSHOWTIM,FUGR/F ZGROUP,PROG/P Z4,PROG/P Z5,PROG/P Z6'
  .split(',')
  .map((ref) => ref.split(' '))
  .map(
    ([type, name]) =>
      `<adtcore:objectReference adtcore:uri="/sap/bc/adt/x" adtcore:type="${type}" adtcore:name="${name}"/>`,
  )
  .join('')}</adtcore:objectReferences>`;
const report = (status: string, text: string, messages = '') =>
  `<?xml version="1.0" encoding="utf-8"?><chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun"><chkrun:checkReport chkrun:reporter="abapCheckRun" chkrun:status="${status}" chkrun:statusText="${text}">${messages}</chkrun:checkReport></chkrun:checkRunReports>`;
const PROCESSED = report(
  'processed',
  'Object SAPMS38M MS38MF00 has been checked',
  '<chkrun:checkMessageList><chkrun:checkMessage chkrun:uri="/sap/bc/adt/programs/includes/ms38mf00/source/main?context=%2fsap%2fbc%2fadt%2fprograms%2fprograms%2fsapms38m#start=336,2" chkrun:type="E" chkrun:shortText="The statement &quot;ARC1_PROBE_ERROR&quot; is invalid. Check the spelling."/></chkrun:checkMessageList>',
);
const NOT_FOUND =
  '<?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><type id="ExceptionResourceNotFound"/><message lang="EN">ZNOPE does not exist</message></exc:exception>';

const reader = { token: 'test', clientId: 'reader', scopes: ['read'] };
const posts = () => mockFetch.mock.calls.filter(([, o]) => o?.method === 'POST');
const gets = () => mockFetch.mock.calls.filter(([, o]) => o?.method !== 'POST').map(([url]) => String(url));
const run = (args: Record<string, unknown>, tool = 'SAPRead') =>
  handleToolCall(
    new AdtClient({ baseUrl: 'https://sap.example', safety: defaultSafetyConfig() }),
    DEFAULT_CONFIG,
    tool,
    tool === 'SAPRead' ? { type: 'SYNTAX', objectType: 'INCL', ...args } : { action: 'syntax', type: 'INCL', ...args },
    reader,
  );
const json = (result: { content: Array<{ text: string }> }) => JSON.parse(result.content[0].text);

function sap(
  meta: [number, string, Record<string, string>?],
  { check = PROCESSED, mains = [200, MAINS] as [number, string] } = {},
) {
  mockFetch.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === 'POST') return mockResponse(200, check, { 'x-csrf-token': 't' });
    if (String(url).includes('/mainprograms')) return mockResponse(mains[0], mains[1]);
    if (String(url).includes('/programs/includes/')) return mockResponse(meta[0], meta[1], meta[2]);
    return mockResponse(200, '', { 'x-csrf-token': 't' });
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  resetCachedFeatures();
  mockFetch.mockReset();
});

describe('INCL syntax check in the main program named by the include metadata', () => {
  it('checks a program include in its only main program', async () => {
    sap([200, PROGRAM]);
    expect(json(await run({ name: 'MS38MF00' }))).toMatchObject({ checked: true, hasErrors: true });
    const body = String(posts()[0][1]?.body);
    expect(body).toContain(
      'adtcore:uri="/sap/bc/adt/programs/includes/MS38MF00?context=%2Fsap%2Fbc%2Fadt%2Fprograms%2Fprograms%2Fsapms38m" chkrun:version="active"',
    );
    expect(body).not.toContain('<chkrun:artifacts>');
  });

  it('sends unsaved text as the include source and keeps the requested version', async () => {
    sap([200, PROGRAM]);
    const result = json(await run({ name: 'MS38MF00', source: 'FORM f.\n  x.\nENDFORM.', version: 'inactive' }));
    expect(result).toMatchObject({ checked: true, hasErrors: true, messages: [{ severity: 'error', line: 336 }] });
    const body = String(posts()[0][1]?.body);
    expect(String(posts()[0][0])).toContain('/sap/bc/adt/checkruns?reporters=abapCheckRun');
    expect(body).toContain('?context=%2Fsap%2Fbc%2Fadt%2Fprograms%2Fprograms%2Fsapms38m" chkrun:version="inactive"');
    expect(body).toContain('chkrun:uri="/sap/bc/adt/programs/includes/MS38MF00/source/main"');
    expect(body).toContain(
      `<chkrun:content>${Buffer.from('FORM f.\n  x.\nENDFORM.').toString('base64')}</chkrun:content>`,
    );
    // The metadata read doubles as the existence probe.
    expect(gets().filter((url) => url.includes('/programs/includes/'))).toHaveLength(1);
  });

  it.each([
    [
      'function-group include',
      'LSPO1F01',
      '/sap/bc/adt/functions/groups/spo1/source/main',
      '%2Fsap%2Fbc%2Fadt%2Ffunctions%2Fgroups%2Fspo1%2Fsource%2Fmain',
    ],
    [
      'namespaced group',
      '/IWBEP/LEPM_RETAIL_SCENARIOTOP',
      '/sap/bc/adt/functions/groups/%2fiwbep%2fepm_retail_scenario/source/main',
      '%2Fsap%2Fbc%2Fadt%2Ffunctions%2Fgroups%2F%252fiwbep%252fepm_retail_scenario%2Fsource%2Fmain',
    ],
    [
      'odd value',
      'LSPO1F01',
      '/sap/bc/adt/programs/programs/zmain&amp;version=inactive',
      '%2Fsap%2Fbc%2Fadt%2Fprograms%2Fprograms%2Fzmain%26version%3Dinactive',
    ],
  ])('passes the main object of a %s as one encoded query value', async (_label, name, uri, encoded) => {
    sap([200, metadata(1, contextRef(uri))]);
    expect(json(await run({ name }))).toMatchObject({ checked: true });
    const include = `/sap/bc/adt/programs/includes/${encodeURIComponent(name)}`;
    expect(gets().map((url) => new URL(url).pathname)).toContain(include);
    expect(new URL(String(posts()[0][0])).pathname).toBe('/sap/bc/adt/checkruns');
    expect(String(posts()[0][1]?.body)).toContain(`adtcore:uri="${include}?context=${encoded}"`);
  });

  it.each([
    ['names five of them', [200, MAINS], 'for example CLAS /AIF/CL_X, PROG RSHOWTIM, FUGR ZGROUP, PROG Z4, PROG Z5.'],
    ['omits names when the list fails', [500, ''], 'objectType "PROG", "FUGR" or "CLAS"'],
    ['omits names when the list is malformed', [200, '<adtcore:objectReferences'], 'objectType "PROG"'],
    [
      'skips entries without a name',
      [
        200,
        '<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference/></adtcore:objectReferences>',
      ],
      'objectType "PROG"',
    ],
  ] as const)('reports several main programs as not checked and %s', async (_label, mains, advice) => {
    sap([200, metadata(1786)], { mains: [...mains] });
    const result = json(await run({ name: '<ICON>' }));
    expect(result).toMatchObject({
      checked: false,
      hasErrors: true,
      statusText: 'Include <ICON> has 1786 main programs',
    });
    expect(result.messages[0].text).toContain(advice);
    expect(result.messages[0].text).not.toContain('Z6');
    expect(result.messages[0].text).not.toContain('SAPWrite');
    expect(posts()).toHaveLength(0);
  });

  it.each([
    ['no main program', metadata(0)],
    [
      'a reference without a count',
      metadata(1, contextRef('/sap/bc/adt/programs/programs/zmain')).replace(' include:contextRefCount="1"', ''),
    ],
    [
      'two references',
      metadata(1, contextRef('/sap/bc/adt/programs/programs/za') + contextRef('/sap/bc/adt/programs/programs/zb')),
    ],
    ['an unusable main object', metadata(1, contextRef('https://evil.example/sap/bc/adt/programs/programs/zmain'))],
    ['a dot segment', metadata(1, contextRef('/sap/bc/adt/programs/programs/../../zmain'))],
    ['a backslash', metadata(1, contextRef('/sap/bc/adt/programs/programs/x\\..\\zmain'))],
  ])('reports %s as not checked with advice to check the including object', async (_label, body) => {
    sap([200, body]);
    const result = json(await run({ name: 'ZBADICHECK_INC' }));
    expect(result).toMatchObject({
      checked: false,
      statusText: 'SAP names no single main program for include ZBADICHECK_INC',
    });
    expect(result.messages[0].text).toContain('Check the program, function group or class that includes it instead');
    expect(result.messages[0].text).not.toContain('SAPWrite');
    expect(gets().some((url) => url.includes('/mainprograms'))).toBe(false);
    expect(posts()).toHaveLength(0);
  });

  it.each([{}, { source: 'WRITE 1.' }])(
    'keeps not found and the create advice for an unknown include (%o)',
    async (args) => {
      sap([404, NOT_FOUND, { 'sap-cache-control': '+0' }]);
      const result = json(await run({ name: 'ZNOPE', ...args }));
      expect(result).toMatchObject({
        checked: false,
        statusText: 'INCL ZNOPE was not found at /sap/bc/adt/programs/includes/ZNOPE',
      });
      expect(result.messages[0].text).toContain('SAPWrite action="create"');
      expect(posts()).toHaveLength(0);
    },
  );

  it('confirms an absent include with a fresh metadata request on 7.50', async () => {
    sap([404, NOT_FOUND]);
    const result = json(await run({ name: 'ZNEW', source: 'WRITE 1.' }));
    expect(result).toMatchObject({
      checked: false,
      statusText: 'INCL ZNEW was not found at /sap/bc/adt/programs/includes/ZNEW',
    });
    expect(gets()).toHaveLength(2);
    expect(gets()[1]).toContain('/programs/includes/ZNEW?_=');
    expect(result.messages[0].text).toContain('SAPWrite action="create"');
    expect(result.messages[0].text).not.toContain('stored code');
  });

  it('says a parent check does not cover supplied source', async () => {
    sap([200, metadata(1786)], { mains: [500, ''] });
    const result = json(await run({ name: '<ICON>', source: 'WRITE 1.' }));
    expect(result).toMatchObject({ checked: false, statusText: 'Include <ICON> has 1786 main programs' });
    expect(result.messages[0].text).toContain('That checks stored code, not the supplied source.');
  });

  it('gives include advice, not create advice, when SAP rejects the named main program', async () => {
    sap([200, PROGRAM], { check: report('notProcessed', 'Master program SAPMS38M is invalid for include MS38MF00') });
    const result = json(await run({ name: 'MS38MF00', source: 'WRITE 1.' }));
    expect(result).toMatchObject({
      checked: false,
      statusText: 'Master program SAPMS38M is invalid for include MS38MF00',
    });
    expect(result.messages[0].text).toContain('Check the program, function group or class that includes it instead');
    expect(result.messages[0].text).toContain('That checks stored code, not the supplied source.');
    expect(result.messages[0].text).not.toContain('SAPWrite');
  });

  it('ignores a reference when SAP counts several main programs', async () => {
    sap([200, metadata(2, contextRef('/sap/bc/adt/programs/programs/zmain'))]);
    expect(json(await run({ name: 'ZINC' }))).toMatchObject({
      checked: false,
      statusText: 'Include ZINC has 2 main programs',
    });
    expect(posts()).toHaveLength(0);
  });

  it('rejects a missing name before any request', async () => {
    const result = await run({ name: ' ' }, 'SAPDiagnose');
    expect(result.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('shares the handler with SAPDiagnose action="syntax"', async () => {
    sap([200, PROGRAM]);
    await run({ name: 'MS38MF00' });
    const read = String(posts()[0][1]?.body);
    mockFetch.mockClear();
    await run({ name: 'MS38MF00' }, 'SAPDiagnose');
    expect(String(posts()[0][1]?.body)).toBe(read);
  });
});
