import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockResponse } from '../../helpers/mock-fetch.js';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: fetchMock,
}));

const { AdtClient } = await import('../../../src/adt/client.js');
const { defaultSafetyConfig } = await import('../../../src/adt/safety.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { logger } = await import('../../../src/server/logger.js');
const { multiTargetInvocationDecision, multiTargetToolDefinitions } = await import(
  '../../../src/server/multi-target-tools.js'
);
const { getToolDefinitions } = await import('../../../src/handlers/tools.js');
const { DEFAULT_CONFIG } = await import('../../../src/server/types.js');
const { AtcProposalRuns, atcProposalBinding } = await import('../../../src/handlers/atc-proposal-runs.js');

const markerId = 'synthetic-marker+,part';
const freeText = 'SYNTHETIC_PROPOSAL_JUSTIFICATION';
const runId = 'SYNTHETIC-RUN';
const worklistId = 'SYNTHETIC-WORKLIST';
const proposalPath = '/sap/bc/adt/atc/exemptions/apply';
const runPath = `/sap/bc/adt/atc/runs/${runId}`;
const worklistPath = `/sap/bc/adt/atc/worklists/${worklistId}`;
const worklistRelation = 'http://www.sap.com/abap/checks/atc/relations/results/worklistid';
const customizing =
  '<customizing><properties><property name="ciCheckFlavour" value="true"/>' +
  '<property name="isCCSTunnelEnabled" value="false"/>' +
  '<property name="isTransportableExemptionTypeUsed" value="false"/></properties></customizing>';
const status = `<run status="Completed"><link rel="${worklistRelation}" href="${worklistPath}"/></run>`;
const finding = `<finding priority="2" quickfixInfo="${markerId}"/>`;
const worklist =
  `<worklist id="${worklistId}" objectSetIsComplete="true"><objects>` +
  '<object uri="/sap/bc/adt/oo/classes/ztest" type="CLAS" name="ZTEST">' +
  `<findings>${finding}</findings></object></objects></worklist>`;
const proposal =
  '<exemptionApply><exemptionProposal><package>$TMP</package><restriction>' +
  '<thisFinding enabled="true"/><rangeOfFindings enabled="false"/></restriction>' +
  `<justification>${freeText}</justification></exemptionProposal></exemptionApply>`;
const components = (release = '758') =>
  `<feed><entry><id>SAP_BASIS</id><title>${release};TEST;0002;Basis</title></entry></feed>`;
const config = { ...DEFAULT_CONFIG, url: 'https://sap.example.invalid', transport: 'http-streamable' as const };
const caller = { token: 'test-token-one', clientId: 'test-client', scopes: ['read'] };
const client = () => new AdtClient({ baseUrl: config.url, safety: defaultSafetyConfig() });
const overrides = new Map<string, Response>();
const callPaths = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);
const parseResult = (result: Awaited<ReturnType<typeof handleToolCall>>) => JSON.parse(result.content[0]!.text);

beforeEach(() => {
  overrides.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (raw: string, init?: RequestInit) => {
    const url = new URL(String(raw));
    const override = overrides.get(url.pathname);
    if (override) return override;
    if (url.pathname === '/sap/bc/adt/core/discovery') {
      return mockResponse(200, '<service/>', { 'x-csrf-token': 'test-csrf' });
    }
    if (url.pathname === '/sap/bc/adt/atc/customizing') return mockResponse(200, customizing);
    if (url.pathname === '/sap/bc/adt/atc/worklists' && init?.method === 'POST') {
      return mockResponse(200, worklistId);
    }
    if (url.pathname === '/sap/bc/adt/atc/runs' && init?.method === 'POST') {
      return mockResponse(201, '', { location: runPath });
    }
    if (url.pathname === runPath) return mockResponse(200, status);
    if (url.pathname === worklistPath) return mockResponse(200, worklist);
    if (url.pathname === '/sap/bc/adt/system/components') return mockResponse(200, components());
    if (url.pathname === proposalPath) {
      return mockResponse(200, proposal, { 'x-test-reflected-marker': markerId, 'x-test-free-text': freeText });
    }
    throw new Error('Unexpected mocked ADT request.');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function completedRun(adt = client(), auth: Parameters<typeof handleToolCall>[4] = caller, type = 'CLAS') {
  const result = await handleToolCall(
    adt,
    config,
    'SAPDiagnose',
    { action: 'atc', type, name: 'ZTEST', resultFormat: 'structured' },
    auth,
  );
  expect(result.isError).toBeFalsy();
  const parsed = parseResult(result);
  expect(parsed).toMatchObject({ complete: true, worklistId });
  expect(parsed).not.toHaveProperty('runId');
  expect(parsed).not.toHaveProperty('exemptionProposal');
  fetchMock.mockClear();
  return { action: 'atc_exemption_proposal', worklistId: parsed.worklistId as string, markerId };
}

describe('ATC exemption proposal', () => {
  it('uses the same caller and target with a GET-only chain and redacts logging', async () => {
    vi.stubEnv('ARC1_LOG_HTTP_DEBUG', 'true');
    const captured = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const audit = vi.spyOn(logger.getSinks()[0]!, 'write');
    const adt = client();
    const args = await completedRun(adt);
    captured.mockClear();
    const result = await handleToolCall(adt, config, 'SAPDiagnose', args, caller);
    expect(result.isError).toBeFalsy();
    expect(parseResult(result)).toEqual({
      available: true,
      sapStatus: null,
      object: { type: 'CLAS', name: 'ZTEST' },
      package: '$TMP',
      restrictions: { thisFinding: true, rangeOfFindings: false },
    });
    expect(callPaths()).toEqual([
      '/sap/bc/adt/system/components',
      '/sap/bc/adt/atc/customizing',
      runPath,
      worklistPath,
      proposalPath,
    ]);
    expect(fetchMock.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
    const [url, options] = fetchMock.mock.calls.at(-1)!;
    expect(new URL(String(url)).searchParams.get('markerId')).toBe(markerId);
    expect(new Headers(options.headers).get('accept')).toBe('application/atc.xmptapp.v1+xml');
    await logger.flush();
    expect(audit.mock.calls.some(([event]) => event.event === 'http_request' && event.path === proposalPath)).toBe(
      true,
    );
    const log = JSON.stringify([captured.mock.calls, audit.mock.calls]);
    for (const secret of [markerId, encodeURIComponent(markerId), freeText]) {
      expect(log).not.toContain(secret);
      expect(JSON.stringify(result)).not.toContain(secret);
    }
  });

  it('rejects a worklist from a different caller or target, and an unknown worklist before SAP I/O', async () => {
    const args = await completedRun();
    const calls = [{ ...caller, token: 'test-token-two' }, undefined];
    for (const identity of calls) {
      expect((await handleToolCall(client(), config, 'SAPDiagnose', args, identity)).isError).toBe(true);
    }
    expect((await handleToolCall(client(), { ...config, client: '001' }, 'SAPDiagnose', args, caller)).isError).toBe(
      true,
    );
    expect(
      (await handleToolCall(client(), config, 'SAPDiagnose', { ...args, worklistId: 'OTHER-WL' }, caller)).isError,
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps structured package ATC results available without registering them for proposals', async () => {
    const packageCaller = { ...caller, token: 'test-package-caller' };
    const args = await completedRun(client(), packageCaller, 'DEVC');
    const result = await handleToolCall(client(), config, 'SAPDiagnose', args, packageCaller);
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a refreshed OIDC token for the same verified issuer and subject', async () => {
    const identity = { ...caller, extra: { iss: 'https://idp.example.invalid', sub: 'synthetic-subject' } };
    const args = await completedRun(client(), identity);
    const refreshed = { ...identity, token: 'refreshed-test-token' };
    expect((await handleToolCall(client(), config, 'SAPDiagnose', args, refreshed)).isError).toBeFalsy();
    fetchMock.mockClear();
    const otherSubject = { ...refreshed, extra: { ...identity.extra, sub: 'other-subject' } };
    expect((await handleToolCall(client(), config, 'SAPDiagnose', args, otherSubject)).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('has a bounded process-local index and an empty index after a restart or on another replica', () => {
    const first = new AtcProposalRuns();
    const replica = new AtcProposalRuns();
    const binding = atcProposalBinding(config, caller)!;
    for (let i = 0; i <= 256; i++) {
      first.remember(binding, runId, {
        complete: true,
        worklistId: `TEST-WL-${i}`,
        findings: [{ quickfixInfo: markerId }],
      } as Parameters<typeof first.remember>[2]);
    }
    expect(first.get(binding, 'TEST-WL-0')).toBeUndefined();
    expect(first.get(binding, 'TEST-WL-256')).toBe(runId);
    expect(replica.get(binding, 'TEST-WL-256')).toBeUndefined();
  });

  it.each([
    ['running', runPath, status.replace('Completed', 'Running')],
    ['unsafe link', runPath, status.replace(worklistPath, `https://outside.example.invalid${worklistPath}`)],
    [
      'duplicate link',
      runPath,
      status.replace('</run>', `<link rel="${worklistRelation}" href="${worklistPath}"/></run>`),
    ],
    ['wrong run association', runPath, status.replace(worklistId, 'OTHER-LINK')],
    ['worklist mismatch', worklistPath, worklist.replace(worklistId, 'OTHER-WL')],
    ['malformed XML', worklistPath, worklist.replace('</objects>', '</wrong>')],
    ['duplicate finding container', worklistPath, worklist.replace('</findings>', '</findings><findings/>')],
    ['incomplete worklist', worklistPath, worklist.replace('IsComplete="true"', 'IsComplete="false"')],
    ['wrong marker', worklistPath, worklist.replace(markerId, 'OTHER-MARKER')],
    ['duplicate marker', worklistPath, worklist.replace(finding, finding + finding)],
    ['older release', '/sap/bc/adt/system/components', components('750')],
    [
      'cloud component on an otherwise eligible release',
      '/sap/bc/adt/system/components',
      components('816').replace(
        '</feed>',
        '<entry><id>SAP_CLOUD</id><title>816;TEST;0001;Cloud</title></entry></feed>',
      ),
    ],
    [
      'delegated configuration',
      '/sap/bc/adt/atc/customizing',
      customizing.replace('isCCSTunnelEnabled" value="false"', 'isCCSTunnelEnabled" value="true"'),
    ],
    [
      'transportable exemptions',
      '/sap/bc/adt/atc/customizing',
      customizing.replace(
        'isTransportableExemptionTypeUsed" value="false"',
        'isTransportableExemptionTypeUsed" value="true"',
      ),
    ],
  ])('stops before the proposal GET for %s', async (_label, path, body) => {
    const args = await completedRun();
    overrides.set(path, mockResponse(200, body));
    expect((await handleToolCall(client(), config, 'SAPDiagnose', args, caller)).isError).toBe(true);
    expect(callPaths()).not.toContain(proposalPath);
  });

  it.each([runPath, worklistPath, proposalPath])(
    'honors SAP authorization denial at %s with private diagnostics',
    async (path) => {
      vi.stubEnv('ARC1_LOG_HTTP_DEBUG', 'true');
      const captured = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const args = await completedRun();
      captured.mockClear();
      overrides.set(path, mockResponse(403, `<exception><message>${markerId} ${freeText}</message></exception>`));
      const result = await handleToolCall(client(), config, 'SAPDiagnose', args, caller);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toMatch(/403|authorization/i);
      expect(callPaths().at(-1)).toBe(path);
      expect(callPaths().filter((actual) => actual === path)).toHaveLength(1);
      expect(JSON.stringify([result, captured.mock.calls])).not.toContain(markerId);
      expect(JSON.stringify([result, captured.mock.calls])).not.toContain(freeText);
    },
  );

  it.each([
    ['/sap/bc/adt/system/components', components()],
    ['/sap/bc/adt/atc/customizing', customizing],
    [runPath, status],
    [worklistPath, worklist],
    [proposalPath, proposal],
  ])('does not follow a redirect or accept its body at %s', async (path, body) => {
    const args = await completedRun();
    const location = `https://outside.example.invalid/redirect?markerId=${encodeURIComponent(markerId)}`;
    overrides.set(path, mockResponse(302, body, { location }));
    const result = await handleToolCall(client(), config, 'SAPDiagnose', args, caller);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain(location);
    expect(callPaths().at(-1)).toBe(path);
    expect(fetchMock.mock.calls.at(-1)?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('bounds response size before sending SAP the marker', async () => {
    const args = await completedRun();
    overrides.set(worklistPath, mockResponse(200, 'a'.repeat(2 * 1024 * 1024)));
    expect((await handleToolCall(client(), config, 'SAPDiagnose', args, caller)).isError).toBe(true);
    expect(callPaths()).not.toContain(proposalPath);
  });

  it('reports the embedded error status without returning SAP free text or claiming a proposal', async () => {
    const args = await completedRun();
    overrides.set(
      proposalPath,
      mockResponse(
        200,
        `<exemptionApply><status><type>E</type><message>${freeText}</message></status></exemptionApply>`,
      ),
    );
    const result = await handleToolCall(client(), config, 'SAPDiagnose', args, caller);
    expect(result.isError).toBe(true);
    expect(parseResult(result)).toEqual({ available: false, sapStatus: 'E', object: { type: 'CLAS', name: 'ZTEST' } });
  });

  it('rejects a proposal when a malformed status accompanies it', async () => {
    const args = await completedRun();
    overrides.set(
      proposalPath,
      mockResponse(200, proposal.replace('</exemptionApply>', '<status>unknown</status></exemptionApply>')),
    );
    expect((await handleToolCall(client(), config, 'SAPDiagnose', args, caller)).isError).toBe(true);
  });

  it('validates input and route gates before sending a proposal read', async () => {
    const args = await completedRun();
    const badInputs = [
      { ...args, worklistId: '../unsafe' },
      { ...args, markerId: 'x'.repeat(513) },
      { ...args, justification: freeText },
    ];
    for (const input of badInputs) {
      expect((await handleToolCall(client(), config, 'SAPDiagnose', input, caller)).isError).toBe(true);
    }
    for (const settings of [
      { systemType: 'btp' as const },
      { targetId: 'SYNTHETIC/100' },
      { denyActions: ['SAPDiagnose.atc_exemption_proposal'] },
    ]) {
      expect((await handleToolCall(client(), { ...config, ...settings }, 'SAPDiagnose', args, caller)).isError).toBe(
        true,
      );
    }
    expect(multiTargetInvocationDecision('SAPDiagnose', args, config)).toBe('forbidden');
    const list = multiTargetToolDefinitions(getToolDefinitions(config), config);
    expect(JSON.stringify(list.find((tool) => tool.name === 'SAPDiagnose'))).not.toMatch(
      /atc_exemption_proposal|worklistId|markerId/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['marker', 'quickfixInfo'])('redacts the rejected %s alias before auditing it', async (key) => {
    const args = await completedRun();
    const audit = vi.spyOn(logger.getSinks()[0]!, 'write');
    const invalid = { ...args, markerId: undefined, [key]: markerId };
    const standard = await handleToolCall(client(), config, 'SAPDiagnose', invalid, caller);
    const hyperfocused = await handleToolCall(
      client(),
      { ...config, toolMode: 'hyperfocused' },
      'SAP',
      { action: 'diagnose', params: invalid },
      caller,
    );
    expect(standard.isError).toBe(true);
    expect(hyperfocused.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    await logger.flush();
    const events = audit.mock.calls.flatMap(([event]) => (event.event === 'tool_call_start' ? [event] : []));
    expect(events.map((event) => event.tool)).toContain('SAP');
    expect(events.map((event) => event.tool)).toContain('SAPDiagnose');
    expect(JSON.stringify(events)).not.toContain(markerId);
  });
});
