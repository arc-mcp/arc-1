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

const { AdtHttpClient } = await import('../../../src/adt/http.js');
const { createAdtToolHost, EMBED_API_VERSION } = await import('../../../src/embed/index.js');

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

  it("resolves each caller's own SAP identity and never sends one caller's session to another", async () => {
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) =>
      sapStub(url, [`SAP_SESSIONID_A4H_001=${bearerUser(init)}; path=/`]),
    );
    const host = await userHost('p9-system-3');

    try {
      const alice = await host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' });
      const bob = await host.callTool('SAPRead', READ_ZHELLO, { user: 'bob' });

      expect(alice.isError).not.toBe(true);
      expect(bob.isError).not.toBe(true);
      const sent = mockFetch.mock.calls.map(([, init]) => init?.headers as Record<string, string>);
      expect(new Set(sent.map((headers) => headers.Authorization))).toEqual(new Set(['Bearer alice', 'Bearer bob']));
      const bobRequests = sent.filter((headers) => headers.Authorization === 'Bearer bob');
      expect(bobRequests.length).toBeGreaterThan(0);
      expect(bobRequests.filter((headers) => headers.Cookie?.includes('alice'))).toEqual([]);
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
