/** Single-target retry of a startup feature probe that did not complete (#1482). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { DEFAULT_CONFIG, type ServerConfig } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { mockFetch } from '../handlers/setup-undici-mock.js';

const runtime = vi.hoisted(() => ({ factory: undefined as (() => Server) | undefined }));
vi.mock('../../../src/server/http.js', () => ({
  startHttpServer: vi.fn(async (factory: () => Server) => {
    runtime.factory = factory;
    return { close: vi.fn() };
  }),
}));
vi.mock('../../../src/server/shutdown.js', () => ({ registerShutdownHandlers: vi.fn(), closeHttpServer: vi.fn() }));
vi.mock('@arc-mcp/xsuaa-auth/btp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arc-mcp/xsuaa-auth/btp')>()),
  lookupDestinationWithUserToken: vi.fn(),
  resolveBTPDestination: vi.fn(),
  parseVCAPServices: () => ({}),
}));
vi.mock('../../../src/adt/oauth.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/adt/oauth.js')>()),
  createBearerTokenProvider: vi.fn(),
}));

const { createBearerTokenProvider } = await import('../../../src/adt/oauth.js');
const { lookupDestinationWithUserToken, resolveBTPDestination } = await import('@arc-mcp/xsuaa-auth/btp');
const { createAndStartServer, createServer } = await import('../../../src/server/server.js');
const { createFeatureProbeRetry } = await import('../../../src/server/feature-probe-retry.js');
const { getCachedFeatures, hasCompletedFeatureProbe, resetCachedFeatures } = await import(
  '../../../src/handlers/feature-cache.js'
);

const COMPONENTS = '/sap/bc/adt/system/components';
const LOGIN = '/sap/bc/adt/core/discovery';
const PROGRAM = '/sap/bc/adt/programs/programs/ZTEST/source/main';
const components = '<feed><entry><id>SAP_BASIS</id><title>758;SAPK-75802;0002;SAP Basis</title></entry></feed>';
const down = (): never => {
  throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
};
const healthy = (path: string) => {
  if (path === COMPONENTS) return mockResponse(200, components);
  if (path === LOGIN || path === '/sap/bc/adt/ddic/ddl/sources') return mockResponse(200, '', { 'x-csrf-token': 'T' });
  return mockResponse(404, 'not found');
};

/** SAP accepts the request but never answers it. */
const hang = (signal?: AbortSignal) =>
  new Promise<Response>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
function fakeClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms);
    return controller.signal;
  });
}

type Reply = (path: string, headers: Record<string, string>, signal?: AbortSignal) => Response | Promise<Response>;

/** Start the real HTTP factory against `reply`, let the startup probe end, then count later requests. */
async function start(reply: Reply, config: Partial<ServerConfig> = {}) {
  const sap = { reply, paths: [] as string[] };
  mockFetch.mockImplementation(
    async (url: string | URL, init: { headers: Record<string, string>; signal?: AbortSignal }) => {
      const path = new URL(String(url)).pathname;
      sap.paths.push(path);
      return sap.reply(path, init.headers, init.signal);
    },
  );
  const startup = await createAndStartServer({
    ...DEFAULT_CONFIG,
    url: 'http://sap:8000',
    username: 'admin',
    password: 'secret',
    cacheMode: 'none',
    transport: 'http-streamable',
    logLevel: 'error',
    ...config,
  });
  await startup.close();
  await settled(sap.paths);
  sap.paths.length = 0;
  return sap;
}

/** The startup probe runs detached; it has ended once no new request appears. */
async function settled(paths: string[]) {
  let seen = -1;
  await vi.waitFor(
    async () => {
      const before = seen;
      seen = paths.length;
      expect(before).toBe(seen);
    },
    { interval: 40, timeout: 5_000 },
  );
}

async function call(name: string, args: Record<string, unknown>, authInfo?: AuthInfo, signal?: AbortSignal) {
  const server = runtime.factory!();
  const handlers = (server as unknown as { _requestHandlers: Map<string, (...args: unknown[]) => unknown> })
    ._requestHandlers;
  try {
    const result = (await handlers.get('tools/call')!(
      { method: 'tools/call', params: { name, arguments: args } },
      { authInfo, signal },
    )) as { content: Array<{ text: string }> };
    return result.content[0].text;
  } finally {
    await server.close();
  }
}
const lintVersion = async (authInfo?: AuthInfo) =>
  JSON.parse(await call('SAPLint', { action: 'list_rules' }, authInfo)).syntaxVersion;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(lookupDestinationWithUserToken).mockReset();
  vi.mocked(resolveBTPDestination).mockReset();
  mockFetch.mockReset();
  resetCachedFeatures();
});

it.each([
  ['SAPLint', { action: 'list_rules' }],
  ['SAP', { action: 'lint', params: { action: 'list_rules' } }],
  ['SAPRead', { type: 'PROG', name: 'ZTEST' }],
])('retries a startup probe that found SAP down before the next %s call', async (tool, args) => {
  const sap = await start(down);
  expect(hasCompletedFeatureProbe()).toBe(false);
  sap.reply = healthy;
  await call(tool, args);
  expect(hasCompletedFeatureProbe()).toBe(true);
  expect(getCachedFeatures()?.abapRelease).toBe('758');
  sap.paths.length = 0;
  expect(await lintVersion()).toBe('v758');
  expect(sap.paths).toEqual([]); // A completed probe is never repeated.
});

const anyUser: AuthInfo = { token: 'verified', clientId: 'client', scopes: ['read'] };
it.each([
  ['a denied action', 'SAPLint', { action: 'list_rules' }, undefined, 'SAP_DENY_ACTIONS'],
  [
    'a denied action in hyperfocused mode',
    'SAP',
    { action: 'lint', params: { action: 'list_rules' } },
    undefined,
    'SAP_DENY_ACTIONS',
  ],
  [
    'a user without the read scope',
    'SAPRead',
    { type: 'PROG', name: 'ZTEST' },
    { ...anyUser, scopes: [] },
    'Insufficient scope',
  ],
  ['invalid arguments', 'SAPRead', { type: 'NOPE' }, undefined, 'Invalid arguments'],
])('sends SAP nothing for %s', async (_label, tool, args, authInfo, refusal) => {
  const sap = await start(down, { denyActions: ['SAPLint.list_rules'] });
  sap.reply = healthy;
  expect(await call(tool, args, authInfo)).toContain(refusal);
  expect(sap.paths).toEqual([]);
});

it('sends SAP nothing for a call over the rate limit', async () => {
  const sap = await start(down, { rateLimit: 1 });
  sap.reply = healthy;
  await call('SAPManage', { action: 'features' }, anyUser);
  expect(await call('SAPLint', { action: 'list_rules' }, anyUser)).toContain('rate_limited');
  expect(sap.paths).toEqual([]);
});

it('sends one login check, not a full probe, while SAP stays down, at most once a minute', async () => {
  const sap = await start(down);
  const clock = vi.spyOn(performance, 'now');
  clock.mockReturnValue(1_000_000);
  await Promise.all([lintVersion(), lintVersion(), lintVersion()]);
  expect(sap.paths).toEqual([LOGIN]);

  clock.mockReturnValue(1_059_999);
  sap.reply = healthy;
  expect(await lintVersion()).toBe('v702');
  expect(sap.paths).toEqual([LOGIN]);

  clock.mockReturnValue(1_060_000);
  expect(await lintVersion()).toBe('v758');
});

it.each([
  ['alone', {}],
  ['next to a cookie file', { cookieFile: fileURLToPath(import.meta.url) }], // Any file without cookies will do.
])('sends a password SAP rejects once, never with the full probe and never again (%s)', async (_label, config) => {
  const sap = await start(down, config);
  sap.reply = () => mockResponse(401, 'no');
  const clock = vi.spyOn(performance, 'now');
  for (let minute = 1; minute <= 6; minute++) {
    clock.mockReturnValue(minute * 60_000);
    expect(await lintVersion()).toBe('v702');
  }
  expect(sap.paths).toEqual([LOGIN]);
});

it('fails the waiting SAP calls with the one rejected login, while offline lint still answers', async () => {
  const sap = await start(down);
  sap.reply = () => mockResponse(401, 'no');
  const read = () => call('SAPRead', { type: 'PROG', name: 'ZTEST' });
  const [first, second, version] = await Promise.all([read(), read(), lintVersion()]);
  expect(first).toContain('Authentication failed (401)');
  expect(second).toContain('Authentication failed (401)');
  expect(version).toBe('v702');
  expect(sap.paths).toEqual([LOGIN]);

  sap.reply = healthy; // Not a permanent block: an administrator may have unlocked the user.
  sap.paths.length = 0;
  await read();
  expect(sap.paths).not.toEqual([]);
});

it('does not retry after a startup login check that blocks shared calls', async () => {
  const sap = await start(() => mockResponse(401, 'no'));
  sap.reply = healthy;
  expect(await lintVersion()).toBe('v702');
  expect(sap.paths).toEqual([]);
});

it.each(['features', 'cache_stats'])('answers SAPManage %s without contacting SAP', async (action) => {
  const sap = await start(down);
  sap.reply = healthy;
  await call('SAPManage', { action });
  expect(sap.paths).toEqual([]);
});

it('does not run a second probe in front of SAPManage probe', async () => {
  const sap = await start(down);
  sap.reply = healthy;
  await call('SAPManage', { action: 'probe' });
  expect(sap.paths.filter((path) => path === COMPONENTS)).toHaveLength(1);
  expect(hasCompletedFeatureProbe()).toBe(true);
});

it('ends a login check that SAP leaves hanging after 10 seconds, so it holds up no later SAP call', async () => {
  const sap = await start(down);
  sap.reply = (_path, _headers, signal) => hang(signal);
  fakeClock();
  try {
    let answered = false;
    const pending = lintVersion().finally(() => {
      answered = true;
    });
    await vi.advanceTimersByTimeAsync(9_900);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toBe('v702');
    sap.reply = () => mockResponse(200, 'REPORT ztest.', { 'x-csrf-token': 'T' });
    expect(await call('SAPRead', { type: 'PROG', name: 'ZTEST' })).toContain('REPORT ztest.');
  } finally {
    vi.useRealTimers();
  }
});

it('gives up a slow probe after 10 seconds, so the call does not queue behind its requests', async () => {
  const sap = await start(down);
  sap.reply = (path, _headers, signal) => {
    if (path === PROGRAM) return mockResponse(200, 'REPORT ztest.');
    return path === LOGIN || path.startsWith('/sap/bc/adt/programs/') ? healthy(path) : hang(signal);
  };
  fakeClock();
  try {
    let answered = false;
    const pending = call('SAPRead', { type: 'PROG', name: 'ZTEST' }).finally(() => {
      answered = true;
    });
    await vi.advanceTimersByTimeAsync(9_900);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(100); // The clock stops here, so a longer wait would never end.
    expect(await pending).toContain('REPORT ztest.');
  } finally {
    vi.useRealTimers();
  }
  expect(hasCompletedFeatureProbe()).toBe(false);
});

it('does not run a call that was cancelled while it waited for the retry', async () => {
  const sap = await start(down);
  const caller = new AbortController();
  sap.reply = (path) => {
    if (path === LOGIN) caller.abort();
    return healthy(path);
  };
  await call('SAPRead', { type: 'PROG', name: 'ZTEST' }, undefined, caller.signal);
  expect(sap.paths).toContain(COMPONENTS); // Other calls may be waiting for the shared retry.
  expect(sap.paths).not.toContain(PROGRAM);
});

it('uses the content types that only the retry could read, also on a later connection', async () => {
  const sap = await start(down);
  let accept: string | undefined;
  sap.reply = (path, headers) => {
    if (path === PROGRAM) accept = headers.Accept;
    if (path !== '/sap/bc/adt/discovery') return healthy(path);
    return mockResponse(
      200,
      `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace><app:collection href="${PROGRAM}"><app:accept>application/vnd.sap.test+xml</app:accept></app:collection></app:workspace></app:service>`,
    );
  };
  await call('SAPRead', { type: 'PROG', name: 'ZTEST' });
  expect(accept).toBe('application/vnd.sap.test+xml');
  accept = undefined;
  vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 24 * 3_600_000); // Replaces the shared connection.
  await call('SAPRead', { type: 'PROG', name: 'ZTEST' });
  expect(accept).toBe('application/vnd.sap.test+xml');
});

it('never retries a BTP service-key login, which can open a browser sign-in', async () => {
  const signIn = vi.fn().mockRejectedValue(new Error('sign-in ignored'));
  vi.mocked(createBearerTokenProvider).mockReturnValue(signIn);
  vi.stubEnv('SAP_BTP_SERVICE_KEY', ''); // createAndStartServer sets it; unstubAllEnvs removes it again.
  const uaa = { url: 'https://uaa.example.test', clientid: 'id', clientsecret: 'test-only' };
  await start(healthy, { btpServiceKey: JSON.stringify({ url: 'http://sap:8000', uaa }) });
  expect(signIn).toHaveBeenCalled();
  signIn.mockClear();
  await lintVersion();
  expect(signIn).not.toHaveBeenCalled();
});

it('retries when only the release request lost its connection', async () => {
  const sap = await start((path) => (path === COMPONENTS ? down() : healthy(path)));
  expect(getCachedFeatures()?.rap?.available).toBe(true);
  sap.reply = healthy;
  expect(await lintVersion()).toBe('v758');
});

it('probes again once expired cookies from startup are refreshed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arc1-probe-retry-'));
  const cookieFile = join(dir, 'cookies.txt');
  const cookie = (value: string) =>
    writeFileSync(cookieFile, `sap\tFALSE\t/\tFALSE\t0\tSAP_SESSIONID_A4H_001\t${value}\n`);
  const byCookie: Reply = (path, headers) =>
    headers.Cookie?.includes('=fresh') ? healthy(path) : mockResponse(401, 'no');
  try {
    cookie('expired');
    const sap = await start(byCookie, { username: '', password: '', cookieFile });
    expect(hasCompletedFeatureProbe()).toBe(false);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000_000);
    expect(await lintVersion()).toBe('v702');
    expect(new Set(sap.paths)).toEqual(new Set([LOGIN]));
    clock.mockReturnValue(1_060_000);
    await call('SAPRead', { type: 'PROG', name: 'ZTEST' });
    expect(sap.paths).toContain(PROGRAM); // The call may reload the cookie file, so it still goes ahead.
    cookie('fresh');
    clock.mockReturnValue(1_120_000);
    expect(await lintVersion()).toBe('v758');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it('retries as the calling user under principal propagation, never with the startup credential', async () => {
  vi.stubEnv('SAP_BTP_DESTINATION', 'SHARED');
  vi.stubEnv('SAP_BTP_PP_DESTINATION', 'PP');
  vi.mocked(resolveBTPDestination).mockResolvedValue({
    url: 'http://sap:8000',
    username: 'TECH',
    password: 'secret',
    client: '001',
  } as never);
  vi.mocked(lookupDestinationWithUserToken).mockResolvedValue({
    destination: { Name: 'PP', URL: 'http://sap:8000', Authentication: 'OAuth2UserTokenExchange' },
    authTokens: { bearerToken: 'user-token' },
  } as never);
  const seen: string[] = [];
  const sap = await start(() => mockResponse(401, 'no'), { ppEnabled: true, ppStrict: true, ppStrictExplicit: true });
  expect(hasCompletedFeatureProbe()).toBe(false);
  const alice: AuthInfo = {
    token: 'header.payload.signature',
    clientId: 'client',
    scopes: ['read'],
    extra: { userName: 'ALICE' },
  };
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000_000);
  sap.reply = () => mockResponse(401, 'no'); // This user's rejected login must not stop later retries.
  const rejected = { ...alice, token: 'header.other.signature', extra: { userName: 'BOB' } };
  expect(await lintVersion(rejected)).toBe('v702');
  clock.mockReturnValue(1_060_000);
  sap.reply = (path, headers) => {
    seen.push(headers.Authorization);
    // Object search is refused for this user only, so it must not become a shared fact.
    return path.includes('/informationsystem/') ? mockResponse(403, 'no') : healthy(path);
  };
  expect(await lintVersion(alice)).toBe('v758');
  expect(new Set(seen)).toEqual(new Set(['Bearer user-token']));
  expect(getCachedFeatures()?.authProbe).toBeUndefined();
  expect(getCachedFeatures()?.textSearch).toBeUndefined();
});

it('tells a stdio client to fetch the tool list again after a successful retry', async () => {
  mockFetch.mockImplementation(async (url: string | URL) => healthy(new URL(String(url)).pathname));
  const config = { ...DEFAULT_CONFIG, url: 'http://sap:8000', username: 'admin', password: 'secret' };
  const retryFeatureProbe = createFeatureProbeRetry(Promise.resolve(true), () => hasCompletedFeatureProbe());
  const server = createServer(config, { retryFeatureProbe });
  const client = new Client({ name: 'arc1-probe-retry-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const notified = vi.fn();
  client.setNotificationHandler(ToolListChangedNotificationSchema, notified);
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    for (let i = 0; i < 2; i++) await client.callTool({ name: 'SAPLint', arguments: { action: 'list_rules' } });
    expect(notified).toHaveBeenCalledTimes(1);
  } finally {
    await client.close();
    await server.close();
  }
});

it("does not hold one user's rejected login against the shared credentials", async () => {
  const retry = createFeatureProbeRetry(Promise.resolve(true), () => false);
  await Promise.resolve();
  const probe = vi.fn().mockRejectedValue(new AdtApiError('no', 401, LOGIN));
  const args = { type: 'PROG', name: 'ZTEST' };
  // The second call uses the shared credentials and only waits for the first user's attempt.
  await Promise.all([retry('SAPRead', args, true, probe), retry('SAPRead', args, false, probe)]);
  expect(probe).toHaveBeenCalledTimes(1);
});

it('does not hold a rejected shared login against a user with their own login', async () => {
  const retry = createFeatureProbeRetry(Promise.resolve(true), () => false);
  await Promise.resolve();
  const probe = vi.fn().mockRejectedValue(new AdtApiError('no', 401, LOGIN));
  const args = { type: 'PROG', name: 'ZTEST' };
  const waiting = [retry('SAPRead', args, false, probe), retry('SAPRead', args, true, probe)];
  expect((await Promise.allSettled(waiting)).map((call) => call.status)).toEqual(['rejected', 'fulfilled']);
  expect(probe).toHaveBeenCalledTimes(1);
});

it('stays out of the way while the startup probe is still running', async () => {
  const probe = vi.fn(async () => undefined);
  const retry = createFeatureProbeRetry(new Promise<boolean>(() => {}), () => false);
  await retry('SAPRead', { type: 'PROG', name: 'ZTEST' }, true, probe);
  expect(probe).not.toHaveBeenCalled();
});
