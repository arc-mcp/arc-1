/** Single-target startup probe: one login first, and a retry when it did not complete (#1482). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, type ServerConfig } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { mockFetch } from '../handlers/setup-undici-mock.js';

const sent: unknown[] = [];
vi.mock('../../../src/server/http.js', () => ({ startHttpServer: vi.fn(async () => ({ close: vi.fn() })) }));
vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({
  StdioServerTransport: class {
    start = async () => {};
    close = async () => {};
    send = async (message: { method?: string }) => void sent.push(message.method);
  },
}));
vi.mock('../../../src/server/shutdown.js', () => ({ registerShutdownHandlers: vi.fn(), closeHttpServer: vi.fn() }));
vi.mock('../../../src/adt/oauth.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/adt/oauth.js')>()),
  createBearerTokenProvider: vi.fn(),
}));

const { createBearerTokenProvider } = await import('../../../src/adt/oauth.js');
const { createAndStartServer } = await import('../../../src/server/server.js');
const { getCachedFeatures, hasCompletedFeatureProbe, resetCachedFeatures } = await import(
  '../../../src/handlers/feature-cache.js'
);

const LOGIN = '/sap/bc/adt/core/discovery';
const down = (): never => {
  throw new TypeError('fetch failed');
};
const healthy = (path: string) => {
  if (path === LOGIN) return mockResponse(200, '', { 'x-csrf-token': 'T' });
  if (path !== '/sap/bc/adt/system/components') return mockResponse(404, 'not found');
  return mockResponse(200, '<feed><entry><id>SAP_BASIS</id><title>758;SAPK-75802;0002;x</title></entry></feed>');
};
type Reply = (path: string, headers: Record<string, string>) => Response;

/** Start the server against `reply` and let the startup probe end. `paths` then collects requests after `startup`. */
async function start(reply: Reply, config: Partial<ServerConfig> = {}) {
  const sap = { reply, paths: [] as string[], startup: [] as string[] };
  mockFetch.mockImplementation(async (url: string | URL, init: { headers: Record<string, string> }) => {
    const { pathname } = new URL(String(url));
    sap.paths.push(pathname);
    return sap.reply(pathname, init.headers);
  });
  await createAndStartServer({
    ...DEFAULT_CONFIG,
    url: 'http://sap:8000',
    username: 'admin',
    password: 'secret',
    cacheMode: 'none',
    transport: 'http-streamable',
    logLevel: 'error',
    ...config,
  });
  await minutes(0);
  sap.startup = sap.paths.splice(0);
  return sap;
}

/** Advance the clock, then let the requests that this started finish. */
async function minutes(count: number) {
  for (let minute = 0; minute <= count; minute++) {
    if (minute > 0) await vi.advanceTimersByTimeAsync(60_000);
    for (let tick = 0; tick < 200; tick++) await new Promise((resolve) => setImmediate(resolve));
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  mockFetch.mockReset();
  resetCachedFeatures();
});

it('detects the release within a minute after SAP is back, then stops asking', async () => {
  const sap = await start(down);
  await minutes(2);
  expect(sap.paths).toEqual([LOGIN, LOGIN]); // While SAP is down: one login a minute, not a full probe.
  sap.reply = healthy;
  await minutes(1);
  expect(hasCompletedFeatureProbe()).toBe(true);
  expect(getCachedFeatures()?.abapRelease).toBe('758');
  sap.paths.length = 0;
  await minutes(2);
  expect(sap.paths).toEqual([]);
});

it.each([
  ['a password', {}],
  ['a password next to a cookie file', { cookieFile: fileURLToPath(import.meta.url) }], // Holds no cookies.
])('sends %s that SAP rejects only once, because repeating it could lock the user', async (_label, config) => {
  const sap = await start(down, config);
  sap.reply = () => mockResponse(401, 'no');
  await minutes(3);
  expect(sap.paths).toEqual([LOGIN]);
});

it('does not repeat a login that SAP already rejected at startup', async () => {
  const sap = await start(() => mockResponse(401, 'no'));
  await minutes(2);
  expect(sap.paths).toEqual([]);
});

it.each([
  ['with principal propagation', { ppEnabled: true }, []],
  // The file could be refreshed, so the retry looks once more.
  ['next to a cookie file', { cookieFile: fileURLToPath(import.meta.url) }, [LOGIN]],
])('sends a rejected startup password only for the login %s, never for the probe', async (_label, config, later) => {
  const sap = await start(() => mockResponse(401, 'no'), config);
  expect(sap.startup).toEqual([LOGIN]);
  await minutes(3);
  expect(sap.paths).toEqual(later);
});

it('still probes with principal propagation when the startup user may not read the login path', async () => {
  await start((path) => (path === LOGIN ? mockResponse(403, 'no authorization') : healthy(path)), { ppEnabled: true });
  expect(getCachedFeatures()?.abapRelease).toBe('758');
});

it('gives up after five probes that SAP does not complete', async () => {
  const loginOnly: Reply = (path) => (path === LOGIN ? healthy(path) : mockResponse(502, 'bad gateway'));
  const sap = await start(loginOnly);
  await minutes(12);
  expect(hasCompletedFeatureProbe()).toBe(false);
  expect(sap.paths.filter((path) => path === LOGIN)).toHaveLength(5);
});

it('tells a stdio client to fetch the tool list again', async () => {
  const sap = await start(down, { transport: 'stdio' });
  sent.length = 0;
  sap.reply = healthy;
  await minutes(1);
  expect(sent).toEqual(['notifications/tools/list_changed']);
});

it('keeps trying with a cookie file, which can be refreshed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arc1-probe-retry-'));
  const cookieFile = join(dir, 'cookies.txt');
  const cookie = (value: string) =>
    writeFileSync(cookieFile, `sap\tFALSE\t/\tFALSE\t0\tSAP_SESSIONID_A4H_001\t${value}\n`);
  try {
    cookie('expired');
    await start((path, headers) => (headers.Cookie?.includes('=fresh') ? healthy(path) : mockResponse(401, 'no')), {
      username: '',
      password: '',
      cookieFile,
    });
    await minutes(2);
    expect(hasCompletedFeatureProbe()).toBe(false);
    cookie('fresh');
    await minutes(1);
    expect(getCachedFeatures()?.abapRelease).toBe('758');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it('survives a cookie file that disappears during the startup probe', async () => {
  const cookieFile = join(mkdtempSync(join(tmpdir(), 'arc1-probe-retry-')), 'cookies.txt');
  writeFileSync(cookieFile, 'SAP_SESSIONID_A4H_001=x');
  const gone: Reply = (path) => {
    if (path !== LOGIN) rmSync(dirname(cookieFile), { recursive: true, force: true });
    return down();
  };
  const sap = await start(gone, { username: '', password: '', cookieFile });
  await minutes(1); // Vitest fails the run on an unhandled rejection, which would end the real process.
  expect(sap.paths).toEqual([]);
});

it('never repeats a BTP service-key login, which can open a browser sign-in', async () => {
  const signIn = vi.fn().mockRejectedValue(new Error('sign-in ignored'));
  vi.mocked(createBearerTokenProvider).mockReturnValue(signIn);
  vi.stubEnv('SAP_BTP_SERVICE_KEY', ''); // createAndStartServer sets it; unstubAllEnvs removes it again.
  const uaa = { url: 'https://uaa.example.test', clientid: 'id', clientsecret: 'test-only' };
  const sap = await start(healthy, { btpServiceKey: JSON.stringify({ url: 'http://sap:8000', uaa }) });
  expect(signIn).toHaveBeenCalled();
  signIn.mockClear();
  await minutes(2);
  expect(signIn).not.toHaveBeenCalled();
  expect(sap.paths).toEqual([]);
});
