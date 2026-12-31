import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as deadline from '../../../src/adt/http-deadline.js';
import { logger } from '../../../src/server/logger.js';
import { mockResponse } from '../../helpers/mock-fetch.js';

const mockFetch = vi.fn();
vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: mockFetch,
}));
const { AdtHttpClient } = await import('../../../src/adt/http.js');

const config = { baseUrl: 'https://sap.example.com', username: 'user', password: 'secret', client: '400' };
const CORE = '/sap/bc/adt/core/discovery';
const LEGACY = '/sap/bc/adt/discovery';

function token(value = 'TOKEN', cookies: string[] = []) {
  return mockResponse(200, '', { 'x-csrf-token': value }, cookies);
}

function respond(...responses: (number | Response)[]) {
  for (const response of responses) {
    mockFetch.mockResolvedValueOnce(typeof response === 'number' ? mockResponse(response, '') : response);
  }
}

function methods() {
  return mockFetch.mock.calls.map(([, options]) => options.method);
}

function headers(index: number): Record<string, string> {
  return mockFetch.mock.calls[index]![1].headers;
}

async function clientPreferringGet(headStatus = 400) {
  const client = new AdtHttpClient(config);
  respond(headStatus, token('PARENT'));
  await expect(client.fetchCsrfToken()).resolves.toBe(CORE);
  expect(methods()).toEqual(['HEAD', 'GET']);
  mockFetch.mockClear();
  return client;
}

describe('CSRF HEAD fallback caching', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([400, 405])('prefers GET after HEAD %s only on the same client', async (status) => {
    const client = await clientPreferringGet(status);
    respond(token(), token(), token());
    await client.fetchCsrfToken();
    await new AdtHttpClient({ ...config, username: 'another' }).fetchCsrfToken();
    await new AdtHttpClient({ ...config, baseUrl: 'https://other.example.com' }).fetchCsrfToken();
    expect(methods()).toEqual(['GET', 'HEAD', 'HEAD']);
  });

  it('shares the preference from a stateful session with siblings and parent, without sharing their login', async () => {
    const client = new AdtHttpClient(config);
    respond(400, token('S1', ['SAP_SESSIONID=S1; Path=/']), 200, token('S2'), 200, token('PARENT'), 200);
    await client.withStatefulSession((session) => session.post('/lock1'));
    await client.withStatefulSession((session) => session.post('/lock2'));
    await client.post('/activate');
    expect(methods()).toEqual(['HEAD', 'GET', 'POST', 'GET', 'POST', 'GET', 'POST']);
    expect(headers(3)['X-sap-adt-sessiontype']).toBe('stateful');
    expect(headers(3).Cookie).toBeUndefined();
    expect(headers(4)['X-CSRF-Token']).toBe('S2');
    expect(headers(5)['X-sap-adt-sessiontype']).toBeUndefined();
    expect(headers(5).Cookie).toBeUndefined();
    expect(headers(6)['X-CSRF-Token']).toBe('PARENT');
  });

  it('refreshes only on a CSRF challenge without replaying a pinned write on a plain 403', async () => {
    const client = new AdtHttpClient({
      ...config,
      sapConnectivityAuth: 'Bearer USER',
      pinnedWrite: {
        enabled: true,
        target: 'A4H/001',
        allowedPackages: ['$TMP'],
        allowedTransports: [],
        serverAllowedTransports: [],
      },
    });
    respond(400, token('PARENT'));
    await client.fetchCsrfToken();
    mockFetch.mockClear();
    respond(mockResponse(403, '', { 'x-csrf-token': 'Required' }), token('REFRESH'), 200);
    await client.withStatefulSession((session) => session.put('/source', 'body'));
    expect(methods()).toEqual(['PUT', 'GET', 'PUT']);
    expect(headers(2)['X-CSRF-Token']).toBe('REFRESH');
    expect(headers(1)['SAP-Connectivity-Authentication']).toBe('Bearer USER');
    expect(headers(1).Authorization).toBeUndefined();
    respond(403);
    await expect(client.withStatefulSession((session) => session.put('/source', 'body'))).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(methods()).toEqual(['PUT', 'GET', 'PUT', 'PUT']);
  });

  it('checks both current stateful probes before headerless recovery, even after an earlier HEAD 405', async () => {
    const client = await clientPreferringGet(405);
    respond(400, 400, token(), token());
    await client.withStatefulSession((session) => session.fetchCsrfToken());
    expect(methods()).toEqual(['GET', 'HEAD', 'GET']);
    expect(headers(0)['X-sap-adt-sessiontype']).toBe('stateful');
    expect(headers(1)['X-sap-adt-sessiontype']).toBe('stateful');
    expect(headers(2)['X-sap-adt-sessiontype']).toBeUndefined();
    await client.fetchCsrfToken();
    expect(methods().at(-1)).toBe('HEAD');
  });

  it('never drops the session header on the strength of a previous HEAD 400', async () => {
    const client = await clientPreferringGet();
    respond(400, 405, token());
    await expect(client.withStatefulSession((session) => session.fetchCsrfToken())).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(methods()).toEqual(['GET', 'HEAD']);
    expect(headers(1)['X-sap-adt-sessiontype']).toBe('stateful');
  });

  it('uses HEAD again when a formerly working GET now returns 400', async () => {
    const client = await clientPreferringGet();
    respond(400, token(), token());
    await client.fetchCsrfToken();
    await client.fetchCsrfToken();
    expect(methods()).toEqual(['GET', 'HEAD', 'HEAD']);
  });

  it.each([401, 403, 500])('propagates cached GET failure %s and starts the next call with HEAD', async (status) => {
    const client = await clientPreferringGet();
    respond(mockResponse(status, '', { 'x-csrf-token': 'REJECTED' }), token());
    await expect(client.fetchCsrfToken()).rejects.toMatchObject({ statusCode: status });
    await client.fetchCsrfToken();
    expect(methods()).toEqual(['GET', 'HEAD']);
  });

  it.each([mockResponse(403, ''), mockResponse(200, ''), token('Required')])(
    'does not remember a forbidden or tokenless HEAD (%#)',
    async (head) => {
      const client = new AdtHttpClient(config);
      respond(head, token(), token());
      await client.fetchCsrfToken();
      await client.fetchCsrfToken();
      expect(methods()).toEqual(['HEAD', 'GET', 'HEAD']);
    },
  );

  it.each([400, 401, 403, 500])('does not remember a fallback that failed with HTTP %s', async (status) => {
    const client = new AdtHttpClient(config);
    respond(400, mockResponse(status, '', { 'x-csrf-token': 'REJECTED' }), token());
    await expect(client.fetchCsrfToken()).rejects.toMatchObject({ statusCode: status });
    await client.fetchCsrfToken();
    expect(methods()).toEqual(['HEAD', 'GET', 'HEAD']);
  });

  it('does not learn from a headerless recovery or a legacy token', async () => {
    const client = new AdtHttpClient(config);
    respond(400, 400, token(), 400, 404, token(), token());
    await client.withStatefulSession((session) => session.fetchCsrfToken());
    await expect(client.fetchCsrfToken()).resolves.toBe(LEGACY);
    await expect(client.fetchCsrfToken()).resolves.toBe(CORE);
    expect(methods()).toEqual(['HEAD', 'GET', 'GET', 'HEAD', 'GET', 'GET', 'HEAD']);
  });

  it('still tries legacy discovery if preferred GET no longer finds core discovery', async () => {
    const client = await clientPreferringGet();
    respond(404, token());
    await expect(client.fetchCsrfToken()).resolves.toBe(LEGACY);
    expect(methods()).toEqual(['GET', 'GET']);
  });

  it('retains the preference across a 401 session reset', async () => {
    const client = await clientPreferringGet();
    respond(401, token('FRESH'), 200);
    await client.post('/action', 'body');
    expect(methods()).toEqual(['POST', 'GET', 'POST']);
    expect(headers(2)['X-CSRF-Token']).toBe('FRESH');
  });

  it('audits a single 503 retry as GET and honors retryUnavailable', async () => {
    vi.spyOn(deadline, 'sleepWithinRequestBudget').mockResolvedValue(undefined);
    const emit = vi.spyOn(logger, 'emitAudit').mockImplementation(() => undefined);
    const client = new AdtHttpClient(config);
    respond(503, 400, token(), 503, token(), 503);
    await client.fetchCsrfToken();
    await expect(client.fetchCsrfToken()).resolves.toBe(CORE);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'http_request', method: 'GET', path: CORE, statusCode: 503 }),
    );
    await expect(client.fetchCsrfToken({ retryUnavailable: false })).rejects.toMatchObject({ statusCode: 503 });
    expect(methods()).toEqual(['HEAD', 'HEAD', 'GET', 'GET', 'GET', 'GET']);
  });

  it('rejects HTML login pages before and after learning the preference', async () => {
    const login = mockResponse(200, '<html><body>System Logon</body></html>', { 'content-type': 'text/html' });
    const client = new AdtHttpClient(config);
    respond(400, login, 400, token(), login, token());
    await expect(client.fetchCsrfToken()).rejects.toMatchObject({ statusCode: 401 });
    await client.fetchCsrfToken();
    await expect(client.fetchCsrfToken()).rejects.toMatchObject({ statusCode: 401 });
    await client.fetchCsrfToken();
    expect(methods()).toEqual(['HEAD', 'GET', 'HEAD', 'GET', 'GET', 'HEAD']);
  });

  it('cancels the body on preferred GET when requested', async () => {
    const client = await clientPreferringGet();
    const cancel = vi.fn();
    respond(new Response(new ReadableStream({ cancel }), { headers: { 'x-csrf-token': 'T' } }));
    await client.fetchCsrfToken({ discardResponseBody: true });
    expect(methods()).toEqual(['GET']);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('learns from concurrent cold fetches', async () => {
    mockFetch.mockImplementation(async (_url: string, init: { method: string }) =>
      init.method === 'HEAD' ? mockResponse(400, '') : token(),
    );
    const client = new AdtHttpClient(config);
    await Promise.all([client.fetchCsrfToken(), client.fetchCsrfToken()]);
    mockFetch.mockClear();
    await client.fetchCsrfToken();
    expect(methods()).toEqual(['GET']);
  });
});
