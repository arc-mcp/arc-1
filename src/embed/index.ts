// `arc-1/embed` (@experimental): one host per SAP system inside another Node.js process. The embedder
// supplies each calling user's own SAP authentication through `requestHeaders`, so ARC-1 is given no
// credentials. Tools are read-only: writes, table data preview and free SQL stay off.
// Stability: like `arc-1/public`, this may break in any release; an embedder checks
// `EMBED_API_VERSION` and refuses a mismatch.

import { AsyncLocalStorage } from 'node:async_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { AdtClient } from '../adt/client.js';
import { Semaphore } from '../adt/semaphore.js';
import { deleteCachedFeatures, hasCompletedFeatureProbe, setCachedFeatures } from '../handlers/feature-cache.js';
import { ensureMultiTargetFeatureProbe } from '../server/multi-target-feature-state.js';
import { PER_USER_TRANSPORT_MAX_ENTRIES } from '../server/per-user-transport.js';
import { createDataResultSemaphore } from '../server/runtime-memory.js';
import { buildAdtConfig, createServer, probeClientFeatures, SHARED_TRANSPORT_MAX_AGE_MS } from '../server/server.js';
import { createCachingLayer } from '../server/server-cache.js';
import { DEFAULT_CONFIG, type ServerConfig } from '../server/types.js';
import { VERSION } from '../version.js';

export type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';

/** Bump on every breaking change to this module's exports. */
export const EMBED_API_VERSION = 1;

const NEEDS_USER = 'arc-1/embed needs context.user on every call.';

export interface AdtToolHostOptions {
  /** Unique per SAP system within the process; keys ARC-1's per-system feature cache. */
  id: string;
  url: string;
  client?: string;
  language?: string;
  /** Human-readable system name, prepended to the server instructions. */
  label?: string;
  toolMode?: ServerConfig['toolMode'];
  maxConcurrent?: number;
  /** Skip TLS certificate verification, for a system whose certificate the process does not trust. */
  insecure?: boolean;
  /** The calling user's own SAP authentication, resolved before every SAP send. */
  requestHeaders: (caller: { user: string }) => Promise<Record<string, string>>;
}

export interface AdtToolCallContext {
  /** The calling user: passed to `requestHeaders`, keys per-user caches and is named in ARC-1's audit log. */
  user: string;
  signal?: AbortSignal;
}

export interface AdtToolHost {
  readonly instructions: string | undefined;
  /** Tools for this system, narrowed by the feature probe once the first call has run it. */
  listTools(): Promise<Tool[]>;
  callTool(name: string, args: Record<string, unknown>, context: AdtToolCallContext): Promise<CallToolResult>;
  close(): Promise<void>;
}

function embeddedConfig(options: AdtToolHostOptions): ServerConfig {
  return {
    ...DEFAULT_CONFIG,
    url: options.url,
    client: options.client ?? DEFAULT_CONFIG.client,
    language: options.language ?? DEFAULT_CONFIG.language,
    serverName: `arc-1:${options.id}`,
    systemLabel: options.label ?? '',
    destinationName: options.id,
    toolMode: options.toolMode ?? DEFAULT_CONFIG.toolMode,
    maxConcurrent: options.maxConcurrent ?? DEFAULT_CONFIG.maxConcurrent,
    insecure: options.insecure ?? false,
    allowWrites: false,
    allowTransportWrites: false,
    allowGitWrites: false,
    allowDataPreview: false,
    allowFreeSQL: false,
    cacheMode: 'memory',
  };
}

export async function createAdtToolHost(options: AdtToolHostOptions): Promise<AdtToolHost> {
  const config = embeddedConfig(options);
  const adtSemaphore = new Semaphore(config.maxConcurrent);
  const dataResultSemaphore = createDataResultSemaphore(config);
  const adtConfig = buildAdtConfig(config, undefined, undefined, { perUser: true }, adtSemaphore, dataResultSemaphore);

  // One SAP login (cookies, CSRF token) per user of this host, reused for a bounded time like the PP pool
  // (#1085), so calls do not log on again; requestHeaders still runs before every send.
  const transports = new Map<string, { http: AdtClient['http']; deadline: number }>();
  // Best-effort; SAP also ends an idle session. A call still running on a retired login logs on again,
  // and that session ends at SAP's idle timeout.
  const logoff = (user: string) => {
    const http = transports.get(user)?.http;
    transports.delete(user);
    return http?.logoffSamlSecuritySessions();
  };
  const transportFor = (user: string) => {
    const now = performance.now();
    for (const [key, entry] of transports) if (now >= entry.deadline) void logoff(key);
    let entry = transports.get(user);
    if (!entry) {
      if (transports.size >= PER_USER_TRANSPORT_MAX_ENTRIES) void logoff(transports.keys().next().value as string);
      // Stored before any await, so parallel first calls of one user share one login.
      const { http } = new AdtClient({ ...adtConfig, requestHeadersProvider: () => options.requestHeaders({ user }) });
      entry = { http, deadline: now + SHARED_TRANSPORT_MAX_AGE_MS };
      transports.set(user, entry);
    }
    return entry.http;
  };

  // Each call gets its own client over its user's login. The first call probes features;
  // user-specific authorization denials are not kept.
  const callerClient = async (user: string | undefined) => {
    if (!user) throw new Error(NEEDS_USER);
    const client = new AdtClient({ ...adtConfig, http: transportFor(user) });
    try {
      await ensureMultiTargetFeatureProbe(
        options.id,
        hasCompletedFeatureProbe(options.id),
        () => probeClientFeatures(config, client, undefined, false, true),
        () => setCachedFeatures(undefined, options.id),
      );
    } catch {
      // Feature evidence stays unknown; the call still gets one direct attempt.
    }
    return client;
  };

  const server = createServer(config, {
    cachingLayer: await createCachingLayer(config),
    adtSemaphore,
    dataResultSemaphore,
    callerClient,
  });

  const caller = new AsyncLocalStorage<AuthInfo>();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const send = clientTransport.send.bind(clientTransport);
  clientTransport.send = (message, sendOptions) => send(message, { ...sendOptions, authInfo: caller.getStore() });

  const client = new Client({ name: 'arc-1-embed', version: VERSION });
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  return {
    instructions: client.getInstructions(),
    async listTools() {
      const { tools } = await client.listTools();
      return tools;
    },
    async callTool(name, args, context) {
      if (!context?.user) throw new Error(NEEDS_USER);
      const authInfo: AuthInfo = {
        token: '',
        clientId: `embed:${context.user}`,
        scopes: ['read'],
        extra: { userName: context.user },
      };
      const result = await caller.run(authInfo, () =>
        client.callTool({ name, arguments: args }, undefined, { signal: context.signal }),
      );
      return result as CallToolResult;
    },
    async close() {
      await client.close();
      await server.close();
      await Promise.all([...transports.keys()].map(logoff));
      deleteCachedFeatures(options.id);
    },
  };
}
