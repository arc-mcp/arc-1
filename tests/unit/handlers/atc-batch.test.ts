import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { normalizeTypeArgsForValidation } = await import('../../../src/handlers/object-types.js');
const { getToolSchema, SAPDiagnoseSchema } = await import('../../../src/handlers/schemas.js');
const { getToolDefinitions } = await import('../../../src/handlers/tools.js');

const { requestContext } = await import('../../../src/server/context.js');
const client = () =>
  new AdtClient({ baseUrl: 'http://sap:8000', username: 'test', password: 'test', safety: defaultSafetyConfig() });
const objects = [
  { type: 'CLAS', name: 'ZCL_A' },
  { type: 'CLAS', name: 'ZCL_B' },
];
const row = (name: string) => `<object uri="/sap/bc/adt/atc/objects/R3TR/CLAS/${name}" type="CLAS" name="${name}"/>`;
function mockRun(missing = false, rows = `${row('ZCL_A')}${missing ? '' : row('ZCL_B')}`, status = 'Completed') {
  let run = 0;
  mockFetch.mockImplementation(async (url: string | URL, options?: { method?: string }) => {
    const path = new URL(String(url)).pathname;
    const method = options?.method ?? 'GET';
    if (method === 'HEAD') return mockResponse(200, '', { 'x-csrf-token': 'T' });
    if (path.endsWith('/customizing'))
      return mockResponse(200, '<customizing><property name="systemCheckVariant" value="DEFAULT"/></customizing>');
    if (method === 'POST' && path.endsWith('/worklists')) return mockResponse(200, `WL${++run}`);
    if (method === 'POST' && path.endsWith('/runs'))
      return mockResponse(201, '', { location: `/sap/bc/adt/atc/runs/R${run}` });
    if (path.includes('/runs/')) return mockResponse(200, `<run status="${status}"/>`);
    return mockResponse(
      200,
      `<worklist id="WL${run}" objectSetIsComplete="true"><objects>${rows}</objects></worklist>`,
    );
  });
}

describe('SAPDiagnose ATC batch contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('runs with read-only safety and normalizes nested aliases, names and duplicates', async () => {
    mockRun();
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPDiagnose', {
      action: 'atc',
      objects: [{ type: ' clas/oc ', name: ' zcl_a ' }, ...objects],
    });
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0]!.text as string)).toMatchObject({
      complete: true,
      requestedObjectCount: 3,
      uniqueObjectCount: 2,
    });
    const postBodies = mockFetch.mock.calls
      .filter((call) => String(call[0]).includes('/runs?'))
      .map((call) => call[1].body as string);
    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]?.match(/<adtcore:objectReference /g)).toHaveLength(2);
  });

  it.each(['legacy', 'structured'])('preserves incomplete coverage in %s format', async (resultFormat) => {
    mockRun(true);
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPDiagnose', {
      action: 'atc',
      objects,
      resultFormat,
    });
    expect(result.isError === true).toBe(resultFormat === 'legacy');
    const data = JSON.parse(result.content[0]!.text as string);
    expect(data).toMatchObject({ complete: false, verificationAttempted: true });
    expect(data.coverage[1]).toMatchObject({ status: 'notReported', findingCount: null });
  });

  it.each([
    { objects: [] },
    { objects: Array(21).fill(objects[0]) },
    { objects: [{ type: 'DEVC', name: '$TMP' }] },
    { objects: [{ type: 'DEVC', name: 'Z_PACKAGE' }] },
    { objects: [{ type: 'UNKNOWN', name: 'Z_A' }] },
    { objects: [{ type: 'FUNC', name: 'Z_A' }] },
    { objects: [{ type: 'CLAS', name: '../Z_A' }] },
    { objects: [{ type: 'CLAS', name: 'Z"/><evil/>' }] },
    { objects: [{ type: 'CLAS', name: 'A'.repeat(41) }] },
    { objects: [{ type: 'CLAS', name: 'Z_A', target: 'OTHER' }] },
    { objects: [null] },
    { objects: [[]] },
    { objects: [{ type: 'CLAS', name: 123 }] },
    { objects: [{ name: 'Z_A' }] },
    { action: 'unittest', objects },
    { objects, name: 'Z_A' },
    { objects, type: 'CLAS' },
    { objects, url: '/sap/bc/adt/oo/classes/Z_A' },
    { objects, resultFormat: 'junit' },
  ])('rejects invalid/ambiguous input before SAP calls: %j', async (input) => {
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPDiagnose', { action: 'atc', ...input });
    expect(result.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { type: 'CLAS' },
    { name: 'ZCL_A' },
    { type: 'CLAS', name: '' },
    { type: '', name: 'ZCL_A' },
    { type: 'CLAS', name: ' \t\n' },
    { type: ' \t\n', name: 'ZCL_A' },
    { type: ' \t\n', name: ' \t\n' },
    { type: 'CLAS', name: null },
    { type: null, name: 'ZCL_A' },
    { type: 'CLAS', objects: [] },
    { name: 'ZCL_A', objects: [] },
  ])('rejects single-object atc without type and name before any SAP call: %j', async (input) => {
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPDiagnose', { action: 'atc', ...input });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('required for "atc"');
    expect(result.content[0]?.text).toContain('"objects" for a batch');
    expect(result.content[0]?.text).toContain('action="atc_ci"');
  });

  it.each([
    { type: 'CLAS', name: 'ZCL_A', uri: '/sap/bc/adt/oo/classes/ZCL_A' },
    { type: ' clas/oc ', name: 'zcl_a', uri: '/sap/bc/adt/oo/classes/zcl_a' },
    { type: 'CLAS/OC', name: '/ARC/CL_A', uri: '/sap/bc/adt/oo/classes/%2FARC%2FCL_A' },
    { type: 'CLAS', name: 'ZCL_A', objects: [], uri: '/sap/bc/adt/oo/classes/ZCL_A' },
  ])('runs one single-object ATC check on the normalized target: %j', async ({ uri, ...input }) => {
    mockRun();
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPDiagnose', { action: 'atc', ...input });
    expect(result.isError).not.toBe(true);
    expect(JSON.parse(result.content[0]!.text as string)).toEqual({
      findings: [],
      variant: 'DEFAULT',
      variantSource: 'systemDefault',
    });
    const worklists = mockFetch.mock.calls.filter(
      (call) => call[1].method === 'POST' && new URL(String(call[0])).pathname.endsWith('/worklists'),
    );
    expect(worklists).toHaveLength(1);
    const runs = mockFetch.mock.calls.filter(
      (call) => call[1].method === 'POST' && new URL(String(call[0])).pathname.endsWith('/runs'),
    );
    expect(runs).toHaveLength(1);
    const body = runs[0]![1].body as string;
    expect(body.match(/<adtcore:objectReference /g)).toHaveLength(1);
    expect(body).toContain(`<adtcore:objectReference adtcore:uri="${uri}"/>`);
  });

  it('keeps server action denial effective for the entire batch', async () => {
    const result = await handleToolCall(
      client(),
      { ...DEFAULT_CONFIG, denyActions: ['SAPDiagnose.atc'] },
      'SAPDiagnose',
      { action: 'atc', objects },
    );
    expect(result.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('passes MCP cancellation to the batch executor and every SAP request', async () => {
    mockRun();
    const controller = new AbortController();
    const c = client();
    const get = vi.spyOn(c.http, 'get');
    await requestContext.run({ requestId: 'BATCH-CANCEL', signal: controller.signal }, () =>
      handleToolCall(c, DEFAULT_CONFIG, 'SAPDiagnose', { action: 'atc', objects }),
    );
    expect(get.mock.calls.length).toBeGreaterThan(0);
    expect(get.mock.calls.every((call) => call[2]?.signal === controller.signal)).toBe(true);
  });

  it('accepts a namespace and the exact limit after normalization', () => {
    const input = normalizeTypeArgsForValidation('SAPDiagnose', {
      action: 'atc',
      objects: Array(20).fill({ type: 'CLAS/OC', name: '/ARC/CL_A' }),
    });
    expect(SAPDiagnoseSchema.safeParse(input).success).toBe(true);
  });

  it.each(['syntax', 'unittest', 'atc', 'object_state', 'dumps'])(
    'ignores an empty array placeholder on %s',
    (action) => {
      const input = normalizeTypeArgsForValidation('SAPDiagnose', { action, type: 'CLAS', name: 'ZCL_A', objects: [] });
      expect(input.objects).toBeUndefined();
      expect(SAPDiagnoseSchema.safeParse(input).success).toBe(true);
    },
  );

  it.each(['zcl_maße', 'zcl_ﬁle', 'zcl_ı'])(
    'rejects Unicode names before they can fold to another object: %s',
    async (name) => {
      const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPDiagnose', {
        action: 'atc',
        objects: [{ type: 'CLAS', name }],
      });
      expect(result.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it('omits and rejects PROG in BTP batch schemas while retaining DDIC types', async () => {
    const config = { ...DEFAULT_CONFIG, systemType: 'btp' as const };
    const tool = getToolDefinitions(config).find((item) => item.name === 'SAPDiagnose')!;
    const property = (tool.inputSchema.properties as Record<string, any>).objects;
    expect(property.items.properties.type.enum).not.toContain('PROG');
    expect(property.items.properties.type.enum).toEqual(expect.arrayContaining(['TABL', 'DTEL', 'DOMA']));
    const schema = getToolSchema('SAPDiagnose', true)!;
    expect(schema.safeParse({ action: 'atc', objects: [{ type: 'PROG', name: 'ZREPORT' }] }).success).toBe(false);
    expect(schema.safeParse({ action: 'atc', objects: [{ type: 'DOMA', name: 'ZDOMAIN' }] }).success).toBe(true);
    const result = await handleToolCall(client(), config, 'SAPDiagnose', {
      action: 'atc',
      objects: [{ type: 'PROG', name: 'ZREPORT' }],
    });
    expect(result.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('advertises strict item properties and the same array limits to clients', () => {
    const tool = getToolDefinitions(DEFAULT_CONFIG).find((item) => item.name === 'SAPDiagnose')!;
    expect((tool.inputSchema.properties as Record<string, unknown>).objects).toMatchObject({
      minItems: 1,
      maxItems: 20,
      items: { additionalProperties: false, required: ['type', 'name'] },
    });
  });
});

describe('SAPDiagnose ATC finding identifiers', () => {
  const captured = readFileSync(new URL('../../fixtures/xml/atc-worklist-findings.xml', import.meta.url), 'utf8').match(
    /<atcobject:object .*<\/atcobject:object>/s,
  )![0];
  const capturedIdentifiers = { checkId: 'E4A999A97DDFC0085A26CE3930BCDB77', messageId: 'INSERT' };
  const program = { type: 'PROG', name: 'Z_CREATE_BOOKING_SAMPLES' };
  const runs = [
    ['single', program],
    ['package', { type: 'DEVC', name: 'Z_PACKAGE' }],
    ['batch', { objects: [program] }],
  ] as const;

  async function diagnose(args: Record<string, unknown>) {
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPDiagnose', { action: 'atc', ...args });
    const text = result.content[0]!.text as string;
    return { isError: result.isError === true, text, data: JSON.parse(text) };
  }
  /** One structured finding of a namespaced class with the given attributes. */
  async function findingOf(attributes: string) {
    mockRun(
      false,
      `<object uri="/sap/bc/adt/atc/objects/R3TR/CLAS/%2fARC%2fCL_A" type="CLAS" name="/ARC/CL_A"><findings><finding priority="2" checkTitle="C" messageTitle="M" location="/sap/bc/adt/oo/classes/%2farc%2fcl_a/source/main#start=4,1" ${attributes}/></findings></object>`,
    );
    const { data } = await diagnose({ type: 'CLAS', name: '/ARC/CL_A', resultFormat: 'structured' });
    expect(data).toMatchObject({ complete: true, findingCount: 1 });
    return data.findings[0];
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(runs)('returns the captured SAP identifiers in a structured %s run', async (_run, args) => {
    mockRun(false, captured);
    const { isError, data } = await diagnose({ ...args, resultFormat: 'structured' });
    expect(isError).toBe(false);
    expect(data.findings).toHaveLength(1);
    expect(data.findings[0]).toMatchObject({ messageTitle: 'DB Operation INSERT for /DMO/BOOKING found.', line: 86 });
    expect(data.findings[0]).toMatchObject(capturedIdentifiers);
  });

  it.each(
    runs.flatMap(([run, args]) => (['Completed', 'Cancelled'] as const).map((status) => [run, status, args] as const)),
  )('keeps the default output of a %s run with status %s unchanged', async (_run, status, args) => {
    mockRun(false, captured, status);
    const { isError, text, data } = await diagnose(args);
    expect(isError).toBe(status === 'Cancelled');
    expect(data.findings).toHaveLength(1);
    // Exact text: same fields in the same order as before the identifiers were parsed.
    expect(text).toContain(
      '{"priority":2,"checkTitle":"Search DB Operations","messageTitle":"DB Operation INSERT for /DMO/BOOKING found.",' +
        '"uri":"/sap/bc/adt/programs/programs/z_create_booking_samples/source/main#start=86,0","line":86,' +
        '"quickfixInfo":"atc:1E814DFAAE5E1FE197E611B83F6718A2,382","hasQuickfix":false',
    );
    for (const field of Object.keys(capturedIdentifiers)) expect(data.findings[0]).not.toHaveProperty(field);
  });

  it('keeps the identifiers of findings recovered from a failed structured run', async () => {
    mockRun(false, captured, 'Cancelled');
    const { data } = await diagnose({ ...program, resultFormat: 'structured' });
    expect(data).toMatchObject({ complete: false, findings: [capturedIdentifiers] });
  });

  it.each([
    ['missing', ''],
    ['empty', 'checkId="" messageId="  "'],
  ])('omits identifiers SAP does not send: %s', async (_case, attributes) => {
    const finding = await findingOf(attributes);
    expect(finding).toMatchObject({ checkTitle: 'C', messageTitle: 'M', line: 4 });
    for (const field of Object.keys(capturedIdentifiers)) expect(finding).not.toHaveProperty(field);
  });

  it('keeps identifiers as text', async () => {
    const finding = await findingOf('checkId="/ARC/CL_CHECK" messageId="0001"');
    expect(finding).toMatchObject({ checkId: '/ARC/CL_CHECK', messageId: '0001' });
  });
});
