import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockResponse } from '../../helpers/mock-fetch.js';

const mockFetch = vi.fn();
const agentOptions: unknown[] = [];

vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>();
  class RecordingAgent extends actual.Agent {
    constructor(options?: ConstructorParameters<typeof actual.Agent>[0]) {
      super(options);
      agentOptions.push(options);
    }
  }
  return { ...actual, fetch: mockFetch, Agent: RecordingAgent };
});

vi.mock('../../../src/handlers/atc-proposal-runs.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/handlers/atc-proposal-runs.js')>();
  return { ...actual, atcProposalBinding: vi.fn(actual.atcProposalBinding) };
});

const { AdtHttpClient } = await import('../../../src/adt/http.js');
const { createAdtToolHost, EMBED_API_VERSION } = await import('../../../src/embed/index.js');
const { atcProposalBinding } = await import('../../../src/handlers/atc-proposal-runs.js');

const BASE_URL = 'http://sap.example.com:8000';
type AgentOptions = { connect?: { rejectUnauthorized?: boolean } };
const READ_ZHELLO = { type: 'PROG', name: 'ZHELLO' };

function sentHeaders(callIndex: number): Record<string, string> {
  return (mockFetch.mock.calls[callIndex]?.[1]?.headers as Record<string, string>) ?? {};
}

function sapStub(url: string, cookies: string[] = []): Response {
  if (url.includes('/sap/bc/adt/core/discovery')) {
    const service = '<app:service xmlns:app="http://www.w3.org/2007/app"/>';
    return mockResponse(200, service, { 'x-csrf-token': 'T0K3N' }, cookies);
  }
  if (url.includes('/sap/bc/adt/programs/programs/ZHELLO')) {
    return mockResponse(200, "REPORT zhello.\nWRITE 'hi'.", {}, cookies);
  }
  return mockResponse(404, 'not found', {}, cookies);
}

function bearerUser(init?: RequestInit): string {
  return String((init?.headers as Record<string, string> | undefined)?.Authorization ?? '').replace('Bearer ', '');
}

function userHost(id: string, toolMode?: 'standard' | 'hyperfocused') {
  return createAdtToolHost({
    id,
    url: BASE_URL,
    client: '001',
    label: 'ERP DEV',
    toolMode,
    requestHeaders: async ({ user }) => ({ Authorization: `Bearer ${user}` }),
  });
}

afterEach(() => {
  mockFetch.mockReset();
});

describe('package entry', () => {
  it('publishes the embedding API as arc-1/embed', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    expect(pkg.exports['./embed']).toEqual({ types: './dist/embed/index.d.ts', default: './dist/embed/index.js' });
    expect(EMBED_API_VERSION).toBe(1);
  });
});

describe('requestHeadersProvider', () => {
  it('resolves headers before every send and overrides the configured Basic credentials', async () => {
    mockFetch.mockResolvedValue(mockResponse(200, 'ok'));
    let issued = 0;
    const http = new AdtHttpClient({
      baseUrl: BASE_URL,
      username: 'technical',
      password: 'secret',
      client: '001',
      language: 'EN',
      requestHeadersProvider: async () => ({ Authorization: `Bearer token-${++issued}` }),
    });

    await http.get('/sap/bc/adt/programs/programs/ZA');
    await http.get('/sap/bc/adt/programs/programs/ZB');

    expect(sentHeaders(0).Authorization).toBe('Bearer token-1');
    expect(sentHeaders(1).Authorization).toBe('Bearer token-2');
  });
});

describe('createAdtToolHost', () => {
  it("serves the hyperfocused tool and reads source with the caller's headers", async () => {
    mockFetch.mockImplementation(async (url: string) => sapStub(url));
    const host = await userHost('p9-system-1', 'hyperfocused');

    try {
      expect(host.instructions).toContain('ERP DEV');
      expect((await host.listTools()).map((tool) => tool.name)).toEqual(['SAP']);

      const result = await host.callTool('SAP', { action: 'read', ...READ_ZHELLO }, { user: 'alice' });

      expect(result.isError).not.toBe(true);
      expect(JSON.stringify(result.content)).toContain('REPORT zhello.');
      const sourceCall = mockFetch.mock.calls.findIndex(([url]) => String(url).includes('ZHELLO/source/main'));
      expect(sentHeaders(sourceCall).Authorization).toBe('Bearer alice');
    } finally {
      await host.close();
    }
  });

  it('offers no write, data preview or free SQL tools', async () => {
    const host = await userHost('p9-system-2');

    try {
      const tools = (await host.listTools()).map((tool) => tool.name);
      expect(tools).toEqual(expect.arrayContaining(['SAPRead', 'SAPSearch']));
      expect(tools).not.toContain('SAPWrite');
      expect(tools).not.toContain('SAPActivate');
      expect(tools).not.toContain('SAPQuery');
    } finally {
      await host.close();
    }
  });

  it('skips TLS certificate verification only when the host asks for it', async () => {
    mockFetch.mockImplementation(async (url: string) => sapStub(url));
    const skipsVerification = async (insecure?: boolean) => {
      agentOptions.length = 0;
      const host = await createAdtToolHost({
        id: `p9-system-tls-${insecure}`,
        url: BASE_URL,
        insecure,
        requestHeaders: async () => ({}),
      });
      try {
        await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
      } finally {
        await host.close();
      }
      return agentOptions.some((options) => (options as AgentOptions)?.connect?.rejectUnauthorized === false);
    };

    expect(await skipsVerification(true)).toBe(true);
    expect(await skipsVerification(undefined)).toBe(false);
  });

  it('refuses a call without a user before any SAP request', async () => {
    const host = await userHost('p9-system-4');

    try {
      const call = host.callTool('SAPRead', READ_ZHELLO, undefined as never);
      await expect(call).rejects.toThrow('context.user');
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      await host.close();
    }
  });
});

function componentsFeed(btp: boolean): string {
  const entry = (id: string) =>
    `<atom:entry><atom:id>${id}</atom:id><atom:title>758;SP01;0001;${id}</atom:title></atom:entry>`;
  const ids = btp ? ['SAP_BASIS', 'SAP_CLOUD'] : ['SAP_BASIS', 'SAP_ABA'];
  return `<atom:feed xmlns:atom="http://www.w3.org/2005/Atom">${ids.map(entry).join('')}</atom:feed>`;
}

/** A system whose host name says whether it is BTP; every session cookie names its caller. */
function systemStub(url: string, init?: RequestInit): Response {
  if (url.includes('/sap/bc/adt/system/components')) return mockResponse(200, componentsFeed(url.includes('btp')));
  return sapStub(url, [`SAP_SESSIONID_A4H_001=${bearerUser(init)}; path=/`]);
}

/** SAP's logon: every request without a session cookie gets a new numbered session for its caller. */
function loginStub() {
  let logins = 0;
  return async (url: string, init: RequestInit) => {
    new Headers(init.headers); // undici's check: a rejected value is echoed in the error
    const fresh = (init.headers as Record<string, string>).Cookie ? [] : [`${bearerUser(init)}.${++logins}`];
    const cookies = fresh.map((session) => `SAP_SESSIONID_A4H_001=${session}; path=/`);
    if (url.includes('/sap/bc/adt/system/components')) return mockResponse(200, componentsFeed(false), {}, cookies);
    return sapStub(url, cookies);
  };
}

function sessionsSentBy(caller: string): Set<string | undefined> {
  const sent = mockFetch.mock.calls.filter(([, init]) => bearerUser(init) === caller);
  return new Set(sent.map(([, init]) => (init.headers as Record<string, string>).Cookie));
}

/** Sessions named by logoff requests, which must never carry the host's headers. */
function loggedOff(): string[] {
  const logoffs = mockFetch.mock.calls.filter(([url]) => String(url).includes('/sap/public/bc/icf/logoff'));
  for (const [, init] of logoffs) expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  return logoffs.map(([, init]) => (init.headers as Record<string, string>).Cookie.split('=')[1]).sort();
}

const SHLP_BTP_REFUSAL = 'SHLP metadata is not qualified for BTP ABAP.';

async function hostFor(id: string, url: string) {
  return createAdtToolHost({
    id,
    url,
    requestHeaders: async ({ user }) => ({ Authorization: `Bearer ${id}:${user}` }),
  });
}

describe('embed boundaries', () => {
  it('exports a frozen API and never writes host header values to debug output', async () => {
    const embed = await import('../../../src/embed/index.js');
    expect(Object.keys(embed).sort()).toEqual(['EMBED_API_VERSION', 'createAdtToolHost']);

    const { logger } = await import('../../../src/server/logger.js');
    const audit = vi.spyOn(logger, 'emitAudit').mockImplementation(() => undefined);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.stubEnv('ARC1_LOG_HTTP_DEBUG', 'true');
    mockFetch.mockImplementation(async (url: string) => sapStub(url));
    const host = await createAdtToolHost({
      id: 'p9-debug',
      url: BASE_URL,
      requestHeaders: async () => ({ Authorization: 'Bearer host-token-1', 'X-Host-Secret': 'host-secret-2' }),
    });
    try {
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
      const logged = JSON.stringify([audit.mock.calls, stderr.mock.calls]);
      expect(audit.mock.calls.some(([event]) => event.event === 'http_request')).toBe(true);
      expect(logged).not.toContain('host-token-1');
      expect(logged).not.toContain('host-secret-2');
    } finally {
      await host.close();
      vi.unstubAllEnvs();
      audit.mockRestore();
      stderr.mockRestore();
    }
  });

  it('refuses direct write, table preview and free SQL calls without a SAP request of their own', async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => systemStub(url, init));
    const host = await hostFor('p9-readonly', BASE_URL);
    try {
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' }); // completes the one-time feature probe
      mockFetch.mockClear();
      for (const [name, args] of [
        ['SAPWrite', { action: 'update', type: 'PROG', name: 'ZHELLO', source: 'REPORT zhello.' }],
        ['SAPRead', { type: 'TABLE_CONTENTS', name: 'T000' }],
        ['SAPQuery', { sql: 'SELECT * FROM t000' }],
      ] as const) {
        expect((await host.callTool(name, args, { user: 'alice' })).isError).toBe(true);
      }
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      await host.close();
    }
  });

  it('fails the call before any SAP request when requestHeaders rejects', async () => {
    const host = await createAdtToolHost({
      id: 'p9-headers-down',
      url: BASE_URL,
      requestHeaders: async () => {
        throw new Error('token service down');
      },
    });
    try {
      const result = await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
      expect(result.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      await host.close();
    }
  });

  it('keeps callers and systems apart across interleaved calls on two hosts', async () => {
    const urls: Record<string, string> = {
      'p9-a': 'http://sap-a.example.com:8000',
      'p9-b': 'http://sap-b.example.com:8000',
    };
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => systemStub(url, init));
    const a = await hostFor('p9-a', urls['p9-a']);
    const b = await hostFor('p9-b', urls['p9-b']);
    try {
      const results = await Promise.all([
        a.callTool('SAPRead', READ_ZHELLO, { user: 'alice' }),
        b.callTool('SAPRead', READ_ZHELLO, { user: 'bob' }),
        a.callTool('SAPRead', READ_ZHELLO, { user: 'bob' }),
        b.callTool('SAPRead', READ_ZHELLO, { user: 'alice' }),
      ]);
      expect(results.map((result) => result.isError)).not.toContain(true);
      const calls = mockFetch.mock.calls as Array<[string, RequestInit]>;
      const seen = new Set<string>();
      for (const [url, init] of calls) {
        const caller = bearerUser(init); // "<host id>:<user>"
        seen.add(caller);
        expect(url.startsWith(urls[caller.split(':')[0]])).toBe(true);
        const cookie = (init.headers as Record<string, string>).Cookie;
        if (cookie) expect(cookie).toBe(`SAP_SESSIONID_A4H_001=${caller}`);
      }
      expect(seen).toEqual(new Set(['p9-a:alice', 'p9-a:bob', 'p9-b:alice', 'p9-b:bob']));
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });

  it("lets each host's handlers follow its own system's features, also when hosts share an id", async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => systemStub(url, init));
    const btp = await hostFor('p9-shared-id', 'http://btp.example.com');
    const onprem = await hostFor('p9-shared-id', 'http://onprem.example.com');
    try {
      const shlp = async (host: Awaited<ReturnType<typeof hostFor>>) =>
        JSON.stringify((await host.callTool('SAPRead', { type: 'SHLP', name: 'H_T000' }, { user: 'alice' })).content);
      expect(await shlp(btp)).toContain(SHLP_BTP_REFUSAL);
      expect(await shlp(onprem)).not.toContain(SHLP_BTP_REFUSAL);
      expect(await shlp(btp)).toContain(SHLP_BTP_REFUSAL);
    } finally {
      await Promise.all([btp.close(), onprem.close()]);
    }
  });

  it('probes again when a closed host is recreated with the same id against another system', async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => systemStub(url, init));
    const shlp = { type: 'SHLP', name: 'H_T000' };
    const first = await hostFor('p9-reused', 'http://btp.example.com');
    expect(JSON.stringify((await first.callTool('SAPRead', shlp, { user: 'alice' })).content)).toContain(
      SHLP_BTP_REFUSAL,
    );
    await first.close();

    const second = await hostFor('p9-reused', 'http://onprem.example.com');
    try {
      const result = await second.callTool('SAPRead', shlp, { user: 'alice' });
      expect(JSON.stringify(result.content)).not.toContain(SHLP_BTP_REFUSAL);
    } finally {
      await second.close();
    }
  });

  it('keeps source isolated for case-sensitive user IDs on the same host', async () => {
    mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
      if (!url.includes('/programs/programs/ZHELLO')) return sapStub(url);
      const user = bearerUser(init);
      if ((init.headers as Record<string, string>)['If-None-Match']) return mockResponse(304, '');
      return mockResponse(200, `REPORT zhello. WRITE '${user}'.`, { etag: user });
    });
    const host = await userHost('case-sensitive-cache');
    try {
      for (const user of ['alice', 'ALICE']) {
        const result = await host.callTool('SAPRead', READ_ZHELLO, { user });
        expect(JSON.stringify(result.content)).toContain(`WRITE '${user}'.`);
      }
    } finally {
      await host.close();
    }
  });

  it('reuses one SAP login per user, also when its first calls run in parallel', async () => {
    mockFetch.mockImplementation(loginStub());
    const host = await hostFor('p9-reuse', BASE_URL);
    try {
      const first = [1, 2, 3].map(() => host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' }));
      expect((await Promise.all(first)).map((result) => result.isError)).not.toContain(true);
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'bob' });
      expect(sessionsSentBy('p9-reuse:alice')).toEqual(new Set([undefined, 'SAP_SESSIONID_A4H_001=p9-reuse:alice.1']));
      expect(sessionsSentBy('p9-reuse:bob')).toEqual(new Set([undefined, 'SAP_SESSIONID_A4H_001=p9-reuse:bob.2']));
    } finally {
      await host.close();
    }
  });

  it('logs off an expired login when it is replaced, and every login on close', async () => {
    const { SHARED_TRANSPORT_MAX_AGE_MS } = await import('../../../src/server/server.js');
    mockFetch.mockImplementation(loginStub());
    const realNow = performance.now.bind(performance);
    let elapsed = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => realNow() + elapsed);
    const host = await hostFor('p9-expiry', BASE_URL);
    try {
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'bob' });
      elapsed = SHARED_TRANSPORT_MAX_AGE_MS;
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });

      expect(sessionsSentBy('p9-expiry:alice')).toEqual(
        new Set([undefined, 'SAP_SESSIONID_A4H_001=p9-expiry:alice.1', 'SAP_SESSIONID_A4H_001=p9-expiry:alice.3']),
      );
      await vi.waitFor(() => expect(loggedOff()).toEqual(['p9-expiry:alice.1', 'p9-expiry:bob.2']));
      await host.close();
      expect(loggedOff()).toEqual(['p9-expiry:alice.1', 'p9-expiry:alice.3', 'p9-expiry:bob.2']);
    } finally {
      clock.mockRestore();
      await host.close();
    }
  });

  it('logs off the oldest login once the host holds 500 users', async () => {
    mockFetch.mockImplementation(loginStub());
    const host = await hostFor('p9-cap', BASE_URL);
    try {
      for (let i = 0; i <= 500; i++) await host.callTool('SAPRead', READ_ZHELLO, { user: `u${i}` });
      await vi.waitFor(() => expect(loggedOff()).toEqual(['p9-cap:u0.1']));
    } finally {
      await host.close();
    }
  });

  it('fails the call and drops the login on missing or malformed headers, never echoing a value', async () => {
    mockFetch.mockImplementation(loginStub());
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    let headers: Record<string, string> = { Authorization: 'Bearer p9-strict:alice' };
    const host = await createAdtToolHost({ id: 'p9-strict', url: BASE_URL, requestHeaders: async () => headers });
    try {
      expect((await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' })).isError).not.toBe(true);
      for (const withdrawn of [{}, { Authorization: 'SAML2.0 c2VjcmV0\r\nLXBhcnQ=' }] as Record<string, string>[]) {
        headers = withdrawn;
        const result = await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
        expect(result.isError).toBe(true);
        expect(JSON.stringify([result, stderr.mock.calls])).not.toMatch(/c2VjcmV0|LXBhcnQ/);
      }
      await vi.waitFor(() => expect(loggedOff()).toEqual(['p9-strict:alice.1']));
    } finally {
      stderr.mockRestore();
      await host.close();
    }
  });

  it('lets a call run past the MCP SDK default timeout of 60 s', async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => systemStub(url, init));
    const host = await hostFor('p9-slow', BASE_URL);
    try {
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' }); // the feature probe runs on real timers
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      mockFetch.mockImplementation(
        (url: string, init?: RequestInit) =>
          new Promise<Response>((resolve) => setTimeout(() => resolve(systemStub(url, init)), 90_000)),
      );
      const call = host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
      await vi.advanceTimersByTimeAsync(300_000);
      expect((await call).isError).not.toBe(true);
    } finally {
      vi.useRealTimers();
      mockFetch.mockImplementation(async (url: string, init?: RequestInit) => systemStub(url, init)); // fast logoff
      await host.close();
    }
  });

  it('binds remembered ATC runs to each caller, not to the host', async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => systemStub(url, init));
    const host = await hostFor('p9-atc', BASE_URL);
    try {
      vi.mocked(atcProposalBinding).mockClear();
      const proposal = { action: 'atc_exemption_proposal', worklistId: 'W1', markerId: 'M1' };
      for (const user of ['alice', 'bob']) await host.callTool('SAPDiagnose', proposal, { user });
      const [alice, bob] = vi.mocked(atcProposalBinding).mock.results.map((result) => result.value);
      expect(alice).toBeDefined();
      expect(alice).not.toBe(bob);
    } finally {
      await host.close();
    }
  });

  it('lists only what a read-only call may run', async () => {
    const { filterToolsByAuthScope } = await import('../../../src/server/tool-auth.js');
    const host = await userHost('p9-list');
    try {
      const listed = await host.listTools();
      expect(filterToolsByAuthScope(listed as never, ['read'])).toEqual(listed);
    } finally {
      await host.close();
    }
  });

  it('rechecks a denied feature for another host user, even when both arrive together', async () => {
    const users: string[] = [];
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/sap/bc/adt/abapgit/repos')) {
        const user = bearerUser(init);
        users.push(user);
        return user === 'alice' ? mockResponse(403, 'Forbidden') : mockResponse(200, '<repos/>');
      }
      return systemStub(url, init);
    });
    const host = await userHost('p9-probe');
    try {
      const read = (user: string) => host.callTool('SAPRead', READ_ZHELLO, { user });
      const results = await Promise.all([read('alice'), read('alice'), read('bob')]);
      for (const result of results) expect(result.isError).not.toBe(true);
      await read('carol');
      expect(users).toEqual(['alice', 'bob']);
      const laterPaths = mockFetch.mock.calls
        .filter(([, init]) => bearerUser(init) !== 'alice')
        .map(([url]) => new URL(url).pathname)
        .filter((path) => !path.includes('/programs/') && !path.endsWith('/activation/inactiveobjects'));
      expect(laterPaths).toEqual(['/sap/bc/adt/abapgit/repos']);
    } finally {
      await host.close();
    }
  });

  it("does not keep one caller's authorization denial as a missing feature", async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.includes('/sap/bc/adt/abapgit/repos') ? mockResponse(403, 'No authorization') : systemStub(url, init),
    );
    const host = await hostFor('p9-denied', BASE_URL);
    try {
      await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' }); // the feature probe meets alice's 403
      expect((await host.listTools()).map((tool) => tool.name)).toContain('SAPGit');
    } finally {
      await host.close();
    }
  });

  // Plain source reads do not pass the request signal to SAP; the feed-schema read does.
  it('cancels a signal-aware SAP request when the caller aborts', async () => {
    let sourceSignal: AbortSignal | undefined;
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname !== '/sap/bc/adt/feeds') return systemStub(url, init);
      sourceSignal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
      );
    });
    const host = await hostFor('p9-abort', BASE_URL);
    try {
      const controller = new AbortController();
      const call = host.callTool(
        'SAPDiagnose',
        { action: 'feed_schema' },
        { user: 'alice', signal: controller.signal },
      );
      await vi.waitFor(() => expect(sourceSignal).toBeDefined());
      controller.abort();
      await expect(call).rejects.toThrow();
      await vi.waitFor(() => expect(sourceSignal?.aborted).toBe(true));
    } finally {
      await host.close();
    }
  });
});

describe('createServer callerClient', () => {
  it('uses only the caller client, even where Basic credentials and principal propagation are configured', async () => {
    const { AdtClient } = await import('../../../src/adt/client.js');
    const { buildAdtConfig, createServer } = await import('../../../src/server/server.js');
    const { DEFAULT_CONFIG } = await import('../../../src/server/types.js');
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    mockFetch.mockImplementation(async (url: string) => sapStub(url));
    const config = { ...DEFAULT_CONFIG, url: BASE_URL, username: 'technical', password: 'secret', ppEnabled: true };
    const server = createServer(config, {
      callerClient: async (user) =>
        new AdtClient({
          ...buildAdtConfig(config, undefined, undefined, { perUser: true }),
          requestHeadersProvider: async () => ({ Authorization: `Bearer ${user}` }),
        }),
    });
    const authInfo = { token: 'header.payload.signature', clientId: 'embed:alice', scopes: ['read'] };
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const send = clientTransport.send.bind(clientTransport);
    clientTransport.send = (message, options) =>
      send(message, { ...options, authInfo: { ...authInfo, extra: { userName: 'alice' } } });
    const client = new Client({ name: 'test', version: '1' });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: 'SAPRead', arguments: READ_ZHELLO });
      expect(result.isError).not.toBe(true);
      const auth = mockFetch.mock.calls.map(([, init]) => (init?.headers as Record<string, string>)?.Authorization);
      expect(auth.length).toBeGreaterThan(0);
      expect(new Set(auth)).toEqual(new Set(['Bearer alice']));
    } finally {
      await client.close();
      await server.close();
    }
  });
});
