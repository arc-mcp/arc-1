import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

function request(index: number) {
  const [url, options] = mockFetch.mock.calls[index]!;
  return {
    path: new URL(url).pathname,
    method: options.method as string,
    headers: options.headers as Record<string, string>,
  };
}

describe('CSRF HEAD fallback caching', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each([400, 405] as const)('caches HEAD %s fallback to GET on the same client', async (headStatus) => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(headStatus, '', { 'x-csrf-token': 'IGNORED' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN_1' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN_2' }));

    const client = new AdtHttpClient(config);
    await expect(client.fetchCsrfToken()).resolves.toBe(CORE);
    await expect(client.fetchCsrfToken()).resolves.toBe(CORE);

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(request(0)).toMatchObject({ method: 'HEAD', path: CORE });
    expect(request(1)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2)).toMatchObject({ method: 'GET', path: CORE });
  });

  it('shares the cached GET fallback bidirectionally across parent and stateful session clones', async () => {
    // Cold parent: first stateful session probes HEAD 400 -> GET 200.
    // Second stateful session and parent both skip HEAD and go straight to GET,
    // while stateful cookies/tokens stay isolated to each stateful clone.
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'S1_TOKEN' }, ['SAP_SESSIONID=S1; Path=/']))
      .mockResolvedValueOnce(mockResponse(200, 'locked1', {}, ['sap-contextid=CTX1; Path=/']))
      .mockResolvedValueOnce(mockResponse(200, '', {}, ['sap-contextid=0; Path=/']))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'S2_TOKEN' }, ['SAP_SESSIONID=S2; Path=/']))
      .mockResolvedValueOnce(mockResponse(200, 'locked2', {}, ['sap-contextid=CTX2; Path=/']))
      .mockResolvedValueOnce(mockResponse(200, '', {}, ['sap-contextid=0; Path=/']))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'PARENT_TOKEN' }))
      .mockResolvedValueOnce(mockResponse(200, 'activated'));

    const client = new AdtHttpClient(config);
    await client.withStatefulSession((session) => session.post('/lock1'));
    await client.withStatefulSession((session) => session.post('/lock2'));
    await client.post('/activate');

    expect(mockFetch).toHaveBeenCalledTimes(9);
    expect(request(0)).toMatchObject({ method: 'HEAD', path: CORE });
    expect(request(1)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2)).toMatchObject({ method: 'POST', path: '/lock1' });
    expect(request(3)).toMatchObject({ method: 'GET', path: '/sap/bc/adt/core/http/sessions' });
    // Second stateful session skips HEAD directly to GET.
    expect(request(4)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(4).headers['X-sap-adt-sessiontype']).toBe('stateful');
    expect(request(4).headers.Cookie).toBeUndefined();
    expect(request(5)).toMatchObject({ method: 'POST', path: '/lock2' });
    expect(request(5).headers['X-CSRF-Token']).toBe('S2_TOKEN');
    // Parent also skips HEAD directly to GET and did not inherit stateful session cookies/token.
    expect(request(7)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(7).headers['X-sap-adt-sessiontype']).toBeUndefined();
    expect(request(7).headers.Cookie).toBeUndefined();
    expect(request(8).headers['X-CSRF-Token']).toBe('PARENT_TOKEN');
  });

  it('propagates cached GET fallback from parent to stateful clone on 403 CSRF refresh', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'PARENT_TOKEN' }))
      .mockResolvedValueOnce(mockResponse(403, 'expired', { 'x-csrf-token': 'Required' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'REFRESHED_TOKEN' }))
      .mockResolvedValueOnce(mockResponse(200, 'saved'));

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();

    await client.withStatefulSession((session) => session.put('/source', 'body'));

    expect(mockFetch).toHaveBeenCalledTimes(5);
    expect(request(0)).toMatchObject({ method: 'HEAD', path: CORE });
    expect(request(1)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2)).toMatchObject({ method: 'PUT', path: '/source' });
    expect(request(3)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(4)).toMatchObject({ method: 'PUT', path: '/source' });
    expect(request(4).headers['X-CSRF-Token']).toBe('REFRESHED_TOKEN');
  });

  it('preserves stateful headerless recovery (#1044) after caching HEAD 400', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'PARENT' }))
      .mockResolvedValueOnce(mockResponse(400, 'stateful discovery rejected'))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'RECOVERED' }));

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();

    await client.withStatefulSession((session) => session.fetchCsrfToken());

    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(request(2)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2).headers['X-sap-adt-sessiontype']).toBe('stateful');
    expect(request(3)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(3).headers['X-sap-adt-sessiontype']).toBeUndefined();
  });

  it('does not broaden stateful headerless recovery (#1044) after caching HEAD 405', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(405, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'PARENT' }))
      .mockResolvedValueOnce(mockResponse(400, 'stateful discovery rejected'));

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();

    await expect(client.withStatefulSession((session) => session.fetchCsrfToken())).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(request(2)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2).headers['X-sap-adt-sessiontype']).toBe('stateful');
  });

  it.each([
    ['HEAD 403', mockResponse(403, 'Forbidden')],
    ['tokenless HEAD 200', mockResponse(200, '')],
    ['HEAD 200 with Required marker', mockResponse(200, '', { 'x-csrf-token': 'Required' })],
  ])('does not cache GET fallback for %s', async (_label, firstHead) => {
    mockFetch
      .mockResolvedValueOnce(firstHead)
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T2' }));

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();
    await client.fetchCsrfToken();

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(request(0).method).toBe('HEAD');
    expect(request(1).method).toBe('GET');
    expect(request(2).method).toBe('HEAD');
  });

  it.each([400, 401, 403, 500])('does not cache HEAD 400 when GET fails with HTTP %s', async (getStatus) => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(getStatus, '', { 'x-csrf-token': 'REJECTED' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T2' }));

    const client = new AdtHttpClient(config);
    await expect(client.fetchCsrfToken()).rejects.toMatchObject({ statusCode: getStatus });
    await client.fetchCsrfToken();

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(request(2).method).toBe('HEAD');
  });

  it('keeps HEAD as the one-request fast path when HEAD succeeds with a token', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T2' }));

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();
    await client.fetchCsrfToken();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(request(0).method).toBe('HEAD');
    expect(request(1).method).toBe('HEAD');
  });

  it('retries GET once on 503 after HEAD fallback is cached and audits method GET', async () => {
    vi.useFakeTimers();
    const emit = vi.spyOn(logger, 'emitAudit').mockImplementation(() => undefined);
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(mockResponse(503, 'ICM overloaded'))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T2' }));

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();

    const second = client.fetchCsrfToken();
    await vi.advanceTimersByTimeAsync(2500);
    await expect(second).resolves.toBe(CORE);

    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(request(2)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(3)).toMatchObject({ method: 'GET', path: CORE });
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'http_request',
        level: 'warn',
        method: 'GET',
        path: CORE,
        statusCode: 503,
      }),
    );
  });

  it('preserves legacy discovery fallback when HEAD is skipped', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(mockResponse(404, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'LEGACY_TOKEN' }));

    const client = new AdtHttpClient(config);
    await expect(client.fetchCsrfToken()).resolves.toBe(CORE);
    await expect(client.fetchCsrfToken()).resolves.toBe(LEGACY);

    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(request(2)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(3)).toMatchObject({ method: 'GET', path: LEGACY });
  });

  it('retains cached GET fallback across 401 session resets on the same client', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(mockResponse(401, 'Session expired'))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T2' }))
      .mockResolvedValueOnce(mockResponse(200, 'ok'));

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();
    await expect(client.post('/action', '<xml/>')).resolves.toMatchObject({ statusCode: 200 });

    expect(mockFetch).toHaveBeenCalledTimes(5);
    expect(request(3)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(4).headers['X-CSRF-Token']).toBe('T2');
  });

  it('does not cache HEAD fallback when stateful headerless recovery (#1044) was required', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(400, 'stateful discovery rejected'))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'RECOVERED' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'STATELESS_HEAD' }));

    const client = new AdtHttpClient(config);
    await client.withStatefulSession((session) => session.fetchCsrfToken());
    await client.fetchCsrfToken();

    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(request(0)).toMatchObject({ method: 'HEAD', path: CORE });
    expect(request(1)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2).headers['X-sap-adt-sessiontype']).toBeUndefined();
    // Parent stateless client still probes HEAD rather than inheriting a stateful-only #1044 rejection.
    expect(request(3)).toMatchObject({ method: 'HEAD', path: CORE });
  });

  it('does not cache HEAD fallback when core GET fails over to legacy discovery', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(404, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'LEGACY_1' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'CORE_HEAD' }));

    const client = new AdtHttpClient(config);
    await expect(client.fetchCsrfToken()).resolves.toBe(LEGACY);
    await expect(client.fetchCsrfToken()).resolves.toBe(CORE);

    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(request(3)).toMatchObject({ method: 'HEAD', path: CORE });
  });

  it('caches HEAD 400 after a 503 retry and honors retryUnavailable: false on cached GET 503', async () => {
    vi.useFakeTimers();
    mockFetch
      .mockResolvedValueOnce(mockResponse(503, 'ICM overloaded'))
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(mockResponse(503, 'ICM overloaded'));

    const client = new AdtHttpClient(config);
    const first = client.fetchCsrfToken();
    await vi.advanceTimersByTimeAsync(2500);
    await expect(first).resolves.toBe(CORE);

    await expect(client.fetchCsrfToken({ retryUnavailable: false })).rejects.toMatchObject({ statusCode: 503 });
    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(request(0).method).toBe('HEAD');
    expect(request(1).method).toBe('HEAD');
    expect(request(2).method).toBe('GET');
    expect(request(3).method).toBe('GET');
  });

  it('rejects HTML login pages on cached GET without caching failed login bootstraps', async () => {
    const loginHtml = '<html><body>System Logon</body></html>';
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, loginHtml, { 'content-type': 'text/html' }))
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(mockResponse(200, loginHtml, { 'content-type': 'text/html' }));

    const client = new AdtHttpClient(config);
    await expect(client.fetchCsrfToken()).rejects.toMatchObject({ statusCode: 401 });
    // Previous login failure must not have cached HEAD fallback.
    await expect(client.fetchCsrfToken()).resolves.toBe(CORE);
    expect(request(2).method).toBe('HEAD');
    // Cached GET still classifies an HTML login page as 401.
    await expect(client.fetchCsrfToken()).rejects.toMatchObject({ statusCode: 401 });
    expect(request(4).method).toBe('GET');
  });

  it('cancels the response body on cached GET when discardResponseBody is set', async () => {
    const cancelled = vi.fn();
    const streamedGet = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('<service/>'));
        },
        cancel() {
          cancelled();
        },
      }),
      { status: 200, headers: { 'x-csrf-token': 'T2' } },
    );
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '<service/>', { 'x-csrf-token': 'T1' }))
      .mockResolvedValueOnce(streamedGet);

    const client = new AdtHttpClient(config);
    await client.fetchCsrfToken();

    await expect(client.fetchCsrfToken({ discardResponseBody: true })).resolves.toBe(CORE);
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(request(2)).toMatchObject({ method: 'GET', path: CORE });
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it('handles concurrent cold fetchCsrfToken calls idempotently and skips HEAD afterwards', async () => {
    mockFetch.mockImplementation(async (_url: string, init?: { method?: string }) =>
      init?.method === 'HEAD'
        ? mockResponse(400, '')
        : mockResponse(200, '', { 'x-csrf-token': 'TOKEN' }, ['SAP_SESSIONID=S1; Path=/']),
    );

    const client = new AdtHttpClient(config);
    await Promise.all([client.fetchCsrfToken(), client.fetchCsrfToken()]);
    const callsAfterConcurrent = mockFetch.mock.calls.length;

    await client.fetchCsrfToken();
    expect(mockFetch).toHaveBeenCalledTimes(callsAfterConcurrent + 1);
    expect(request(callsAfterConcurrent)).toMatchObject({ method: 'GET', path: CORE });
  });

  it('isolates CSRF HEAD fallback cache across separate AdtHttpClient instances', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(400, ''))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'A_TOKEN' }))
      .mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'B_TOKEN' }));

    const clientA = new AdtHttpClient({ ...config, baseUrl: 'https://sap-a.example.com' });
    const clientB = new AdtHttpClient({ ...config, baseUrl: 'https://sap-b.example.com' });

    await clientA.fetchCsrfToken();
    await clientB.fetchCsrfToken();

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(request(0)).toMatchObject({ method: 'HEAD', path: CORE });
    expect(request(1)).toMatchObject({ method: 'GET', path: CORE });
    expect(request(2)).toMatchObject({ method: 'HEAD', path: CORE });
  });
});
