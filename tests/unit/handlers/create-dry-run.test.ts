import { beforeEach, describe, expect, it } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const answer = (data: string) =>
  `<?xml version="1.0" encoding="utf-8"?><asx:abap version="1.0" xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>${data}</DATA></asx:values></asx:abap>`;
const refusal = (type: string, message: string) =>
  `<?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><namespace id="com.sap.adt"/><type id="${type}"/><message lang="EN">${message}</message><localizedMessage lang="EN">${message}</localizedMessage></exc:exception>`;

let posts: string[];

function backend(status: number, body: string) {
  mockFetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (String(init?.method ?? 'GET') !== 'POST') return mockResponse(200, '', { 'x-csrf-token': 'T' });
    url.searchParams.delete('sap-client');
    url.searchParams.delete('sap-language');
    posts.push(`${url.pathname}?${url.searchParams}`);
    return mockResponse(status, body);
  });
}

const dryCreate = (args: Record<string, unknown>, client = createClient()) =>
  handleToolCall(client, DEFAULT_CONFIG, 'SAPWrite', { action: 'create', name: 'ZDEMO', dryRun: true, ...args });
const verdict = (text: string) => JSON.parse(text.slice(text.indexOf('{')));

describe('SAPWrite create with dryRun', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    posts = [];
  });

  it.each([
    [
      'CLAS',
      200,
      answer('<CHECK_RESULT>X</CHECK_RESULT>'),
      'oo/validation/objectname?objname=ZDEMO&packagename=%24TMP&objtype=CLAS%2FOC',
      { valid: true },
    ],
    [
      'INTF',
      400,
      refusal('InvalidClifName', 'Interface ZDEMO already exists'),
      'oo/validation/objectname?objname=ZDEMO&packagename=%24TMP&objtype=INTF%2FOI',
      { valid: false, message: 'Interface ZDEMO already exists' },
    ],
    [
      'FUGR',
      200,
      answer('<SEVERITY>ERROR</SEVERITY><SHORT_TEXT>Function group ZDEMO already exists</SHORT_TEXT>'),
      'functions/validation?objname=ZDEMO&packagename=%24TMP&objtype=FUGR%2FF&description=ZDEMO',
      { valid: false, message: 'Function group ZDEMO already exists' },
    ],
    [
      'DDLS',
      200,
      answer('<SEVERITY>OK</SEVERITY><SHORT_TEXT/><LONG_TEXT/>'),
      'ddic/ddl/validation?objname=ZDEMO&packagename=%24TMP&description=ZDEMO',
      { valid: true },
    ],
    [
      'DOMA',
      400,
      refusal('InvalidObjName', 'Domain with the name ZDEMO already exists'),
      'ddic/domains/validation?objname=ZDEMO&packagename=%24TMP&description=ZDEMO',
      { valid: false, message: 'Domain with the name ZDEMO already exists' },
    ],
    [
      'TABL',
      200,
      answer('<CHECK_RESULT>X</CHECK_RESULT>'),
      'ddic/tables/validation?objname=ZDEMO&packagename=%24TMP&description=ZDEMO',
      { valid: true },
    ],
  ])('asks only the name service of %s', async (type, status, body, request, expected) => {
    backend(status, body);
    const result = await dryCreate({ type });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain('nothing was created');
    expect(verdict(result.content[0]!.text)).toEqual(expected);
    expect(posts).toEqual([`/sap/bc/adt/${request}`]);
  });

  it.each([
    ['another bad request', 400, refusal('ExceptionParameterNotFound', 'Parameter missing')],
    ['an answer without a verdict', 200, answer('')],
  ])('keeps %s an error', async (_label, status, body) => {
    backend(status, body);
    expect((await dryCreate({ type: 'CLAS' })).isError).toBe(true);
    expect(posts).toHaveLength(1);
  });

  it('leaves out the text of SAP with minimal errors', async () => {
    backend(400, refusal('InvalidClifName', 'Class ZDEMO already exists'));
    const config = { ...DEFAULT_CONFIG, minimalErrors: true };
    const args = { action: 'create', type: 'CLAS', name: 'ZDEMO', dryRun: true };
    const result = await handleToolCall(createClient(), config, 'SAPWrite', args);
    expect(verdict(result.content[0]!.text)).toEqual({ valid: false });
  });

  it('sends nothing for a package or server that may not create', async () => {
    backend(200, answer('<CHECK_RESULT>X</CHECK_RESULT>'));
    const safety = unrestrictedSafetyConfig();
    const limited = createClient().withSafety({ ...safety, allowedPackages: ['$TMP'] });
    expect((await dryCreate({ type: 'CLAS', package: 'ZOTHER' }, limited)).isError).toBe(true);
    const readOnly = createClient().withSafety({ ...safety, allowWrites: false });
    expect((await dryCreate({ type: 'CLAS' }, readOnly)).isError).toBe(true);
    expect(posts).toEqual([]);
  });
});
