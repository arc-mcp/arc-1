/**
 * SAPManage create_package — BTP cloud path unit tests.
 * Verifies the cloud body (internal-user responsible, ZLOCAL software component, recordChanges
 * false) and responsible resolution through the caller's ADT session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { unrestrictedSafetyConfig } = await import('../../../src/adt/safety.js');

const BTP_CONFIG = { ...DEFAULT_CONFIG, systemType: 'btp' as const };
const SYSTEM_INFORMATION = '/sap/bc/adt/core/http/systeminformation';
const SYSTEM_INFORMATION_MIME = 'application/vnd.sap.adt.core.http.systeminformation.v1+json';
const CREATE_PACKAGE = {
  action: 'create_package',
  name: 'ZARC1_SUB',
  description: 'Cloud sub-package',
  superPackage: 'ZLOCAL',
};

function systemInformationCalls() {
  return mockFetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === SYSTEM_INFORMATION);
}

function serveSystemInformation(response: Response) {
  mockFetch.mockImplementation(async (url) =>
    new URL(String(url)).pathname === SYSTEM_INFORMATION
      ? response
      : mockResponse(200, '<ok/>', { 'x-csrf-token': 'mock-csrf-token' }),
  );
}

function packagePostBody(): string | undefined {
  const call = mockFetch.mock.calls.find(
    ([url, opts]) =>
      String(url).includes('/sap/bc/adt/packages') && (opts as RequestInit | undefined)?.method === 'POST',
  );
  return call ? String((call[1] as RequestInit).body) : undefined;
}
const resultText = (res: { content: Array<{ text?: string }> }): string => res.content[0]?.text ?? '';

describe('SAPManage create_package — BTP cloud path', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockFetch.mockResolvedValue(mockResponse(200, '<ok/>', { 'x-csrf-token': 'mock-csrf-token' }));
  });

  it('uses the logged-on internal ABAP user from SAP on the first package creation', async () => {
    serveSystemInformation(
      mockResponse(200, '{"systemID":"BTP","userName":" CB0000000001 ","userFullName":"Sample Developer"}', {
        'content-type': SYSTEM_INFORMATION_MIME,
      }),
    );
    const client = new AdtClient({
      baseUrl: 'https://sap.example.com',
      safety: unrestrictedSafetyConfig(),
      bearerTokenProvider: async () => 'test-caller-token',
    });
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', CREATE_PACKAGE);

    expect(res.isError).toBeFalsy();
    expect(systemInformationCalls()).toHaveLength(1);
    expect(systemInformationCalls()[0]?.[1]).toMatchObject({
      method: 'GET',
      headers: { Accept: SYSTEM_INFORMATION_MIME, Authorization: 'Bearer test-caller-token' },
    });
    expect(packagePostBody()).toContain('adtcore:responsible="CB0000000001"');
  });

  it('prefers the current SAP user over the cached createdBy', async () => {
    serveSystemInformation(mockResponse(200, '{"userName":"CB0000000001"}'));
    const client = createClient();
    client.noteInternalUser('CB0000000002');
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', CREATE_PACKAGE);

    expect(res.isError).toBeFalsy();
    expect(packagePostBody()).toContain('adtcore:responsible="CB0000000001"');
  });

  it.each([
    ['unavailable endpoint', 404, 'Not found'],
    ['unexpected document', 200, '<html/>'],
    ['email-shaped user', 200, '{"userName":"test@example.com"}'],
    ['oversized user', 200, '{"userName":"LONGUSERNAME1234"}'],
    ['oversized response', 200, JSON.stringify({ userName: 'CB0000000001', padding: 'x'.repeat(32_768) })],
  ])('uses the createdBy fallback for an %s', async (_label, status, response) => {
    serveSystemInformation(mockResponse(status, response));
    const client = createClient();
    client.noteInternalUser('CB0000000002');
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', CREATE_PACKAGE);

    expect(res.isError).toBeFalsy();
    expect(systemInformationCalls()).toHaveLength(1);
    expect(packagePostBody()).toContain('adtcore:responsible="CB0000000002"');
  });

  it('builds a cloud body (internal-user responsible, ZLOCAL SC, recordChanges false) when systemType=btp', async () => {
    const client = createClient();
    client.noteInternalUser('CB9980000000');
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', {
      action: 'create_package',
      name: 'ZARC1_SUB',
      description: 'Cloud sub-package',
      superPackage: '$TMP',
    });
    expect(res.isError).toBeFalsy();
    const body = packagePostBody();
    expect(body).toBeDefined();
    expect(body).toContain('adtcore:responsible="CB9980000000"');
    expect(body).toContain('<pak:softwareComponent pak:name="ZLOCAL"/>');
    expect(body).toContain('pak:recordChanges="false"');
    expect(body).not.toContain('@'); // never the IAS email
  });

  it('cloud bypasses the transport pre-flight for a non-$TMP superPackage (no /cts/ call)', async () => {
    // Regression (live-caught): the on-prem transport pre-flight GETs /cts/transportrequests and
    // wrongly demands a transport for ZLOCAL on BTP. Cloud packages under the local SC need none.
    const client = createClient();
    client.noteInternalUser('CB9980000000');
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', {
      action: 'create_package',
      name: 'ZARC1_SUB',
      description: 'Cloud sub-package under a structure package',
      superPackage: 'ZLOCAL',
    });
    expect(res.isError).toBeFalsy();
    const ctsCalls = mockFetch.mock.calls.filter(([url]) => String(url).includes('/cts/'));
    expect(ctsCalls).toHaveLength(0);
    expect(packagePostBody()).toContain('<pak:superPackage adtcore:name="ZLOCAL"/>');
  });

  it('uses an explicit responsible arg over the cache', async () => {
    const client = createClient();
    client.noteInternalUser('CB0000000001');
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', {
      action: 'create_package',
      name: 'ZARC1_SUB2',
      description: 'd',
      superPackage: '$TMP',
      responsible: 'CB9980000000',
    });
    expect(res.isError).toBeFalsy();
    expect(packagePostBody()).toContain('adtcore:responsible="CB9980000000"');
    expect(systemInformationCalls()).toHaveLength(0);
  });

  it('FAILS (no package POST) when superPackage is missing on BTP', async () => {
    const client = createClient();
    client.noteInternalUser('CB9980000000');
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', {
      action: 'create_package',
      name: 'ZARC1_ROOT',
      description: 'd',
    });
    expect(res.isError).toBe(true);
    expect(resultText(res)).toMatch(/structure package|superPackage/i);
    expect(packagePostBody()).toBeUndefined();
    expect(systemInformationCalls()).toHaveLength(0);
  });

  it('FAILS when the internal user is unresolved (no cache, no arg)', async () => {
    serveSystemInformation(mockResponse(404, 'Not found'));
    const client = createClient(); // no noteInternalUser
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', {
      action: 'create_package',
      name: 'ZARC1_X',
      description: 'd',
      superPackage: '$TMP',
    });
    expect(res.isError).toBe(true);
    expect(resultText(res)).toMatch(/internal ABAP user|responsible/i);
    expect(packagePostBody()).toBeUndefined();
    expect(systemInformationCalls()).toHaveLength(1);
  });

  it('FAILS (and never sends the email) when responsible is an email', async () => {
    const client = createClient();
    const res = await handleToolCall(client, BTP_CONFIG, 'SAPManage', {
      action: 'create_package',
      name: 'ZARC1_Y',
      description: 'd',
      superPackage: '$TMP',
      responsible: 'test@example.com',
    });
    expect(res.isError).toBe(true);
    expect(packagePostBody()).toBeUndefined();
    expect(systemInformationCalls()).toHaveLength(0);
  });

  it('on-prem (non-bearer, systemType auto) keeps the legacy LOCAL body — no cloud transform', async () => {
    const client = createClient();
    // On-prem DEVC needs a real person-responsible (#636); basic auth always supplies SAP_USER.
    const res = await handleToolCall(client, { ...DEFAULT_CONFIG, username: 'ADMIN' }, 'SAPManage', {
      action: 'create_package',
      name: 'ZPKG_OP',
      description: 'd',
      superPackage: '$TMP',
    });
    expect(res.isError).toBeFalsy();
    expect(packagePostBody()).toContain('<pak:softwareComponent pak:name="LOCAL"/>');
    expect(systemInformationCalls()).toHaveLength(0);
  });
});
