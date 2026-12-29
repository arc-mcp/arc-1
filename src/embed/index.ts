// `arc-1/embed` (@experimental): one host per SAP system inside another Node.js process. The embedder
// supplies each calling user's own SAP authentication through `requestHeaders` or `clientCertificate`, so
// ARC-1 is configured with no credentials. Tools are read-only: writes, table data preview and free SQL stay off.
// Stability: like `arc-1/public`, this may break in any release; an embedder checks
// `EMBED_API_VERSION` and refuses a mismatch.

import { AsyncLocalStorage } from 'node:async_hooks';
import { X509Certificate } from 'node:crypto';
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
let hostCount = 0;

export interface AdtToolHostOptions {
  /** Names the SAP system; the audit log shows it per host instance as `<id>#<n>`. */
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
  /**
   * The calling user's own SAP authentication, resolved before every SAP send. Throwing, or returning no
   * headers or a value with CR, LF or NUL, fails the call and logs off the user's SAP login.
   */
  requestHeaders?: (caller: { user: string }) => Promise<Record<string, string>>;
  /**
   * The calling user's X.509 certificate and private key (PEM), resolved once per SAP login and presented on
   * every TLS connection of that login only; throwing fails the call. A login ends within ten minutes, at the
   * certificate's expiry or on `close()`, so a withdrawn or renewed certificate takes effect by then. Server
   * certificate verification stays on unless `insecure` is set.
   */
  clientCertificate?: (caller: { user: string }) => Promise<{ cert: string; key: string }>;
}

export interface AdtToolCallContext {
  /**
   * The host's stable unique user id, not a display name: passed to `requestHeaders`, keys the user's SAP
   * login and per-user caches, and is named in ARC-1's audit log. While a login lives SAP authenticates by
   * its cookie, so a changed user-to-SAP mapping takes effect within ten minutes or on `close()`.
   */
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

function embeddedConfig(options: AdtToolHostOptions, destinationName: string): ServerConfig {
  return {
    ...DEFAULT_CONFIG,
    url: options.url,
    client: options.client ?? DEFAULT_CONFIG.client,
    language: options.language ?? DEFAULT_CONFIG.language,
    serverName: `arc-1:${options.id}`,
    systemLabel: options.label ?? '',
    destinationName,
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
  if (!options.requestHeaders && !options.clientCertificate)
    throw new Error('arc-1/embed needs requestHeaders or clientCertificate.');
  // Feature state per host instance: a probe that ends after close(), or another live host with this id,
  // never leaves or shares another system's features.
  const featureKey = `${options.id}#${++hostCount}`;
  const config = embeddedConfig(options, featureKey);
  const adtSemaphore = new Semaphore(config.maxConcurrent);
  const dataResultSemaphore = createDataResultSemaphore(config);
  const adtConfig = buildAdtConfig(config, undefined, undefined, { perUser: true }, adtSemaphore, dataResultSemaphore);

  // One SAP login (cookies, CSRF token, client certificate) per user of this host, reused for a bounded time
  // like the PP pool (#1085), so calls do not log on again; requestHeaders still runs before every send.
  type Login = { http: Promise<AdtClient['http']>; deadline: number };
  const transports = new Map<string, Login>();
  // Best-effort; SAP also ends an idle session. A call still running on a retired login logs on again, and
  // that session ends at SAP's idle timeout; a certificate login's connections close, so such a call fails.
  const logoff = (user: string) => {
    const http = transports.get(user)?.http;
    transports.delete(user);
    return http?.then((client) => client.logoffSamlSecuritySessions()).catch(() => undefined);
  };
  // Fails closed and drops the login, so a host that withdraws credentials is not served from the stored
  // session. Names the header, never the value: undici echoes a rejected value in its error.
  const headersFor = async (user: string) => {
    try {
      const headers = await options.requestHeaders?.({ user });
      const entries = Object.entries(headers ?? {});
      if (!headers || entries.length === 0) throw new Error('arc-1/embed requestHeaders returned no headers.');
      for (const [name, value] of entries)
        if (typeof value !== 'string' || /[\r\n\0]/.test(value))
          throw new Error(`arc-1/embed requestHeaders returned an invalid value for ${name}.`);
      return headers;
    } catch (error) {
      void logoff(user);
      throw error;
    }
  };
  // The certificate is resolved once per login, as its TLS agent takes it at construction, and the login
  // lives no longer than the certificate. A failure fails the call and leaves no login behind.
  const connect = async (user: string, login: Login) => {
    try {
      const certificate = await options.clientCertificate?.({ user });
      if (certificate) {
        const validFor = new X509Certificate(certificate.cert).validToDate.getTime() - Date.now();
        login.deadline = Math.min(login.deadline, performance.now() + validFor);
      }
      const requestHeadersProvider = options.requestHeaders && (() => headersFor(user));
      return new AdtClient({ ...adtConfig, requestHeadersProvider, clientCertificate: certificate }).http;
    } catch (error) {
      if (transports.get(user) === login) transports.delete(user);
      throw error;
    }
  };
  const transportFor = (user: string) => {
    const now = performance.now();
    for (const [key, entry] of transports) if (now >= entry.deadline) void logoff(key);
    let entry = transports.get(user);
    if (!entry) {
      if (transports.size >= PER_USER_TRANSPORT_MAX_ENTRIES) void logoff(transports.keys().next().value as string);
      // Stored before any await, so parallel first calls of one user share one login and one certificate.
      entry = { deadline: now + SHARED_TRANSPORT_MAX_AGE_MS } as Login;
      transports.set(user, entry);
      entry.http = connect(user, entry);
    }
    return entry.http;
  };

  // Each call gets its own client over its user's login; callTool has checked the user. The first call
  // probes features; user-specific authorization denials are not kept.
  const callerClient = async (user: string | undefined) => {
    const client = new AdtClient({ ...adtConfig, http: await transportFor(user as string) });
    try {
      await ensureMultiTargetFeatureProbe(
        featureKey,
        hasCompletedFeatureProbe(featureKey),
        () => probeClientFeatures(config, client, undefined, false, true),
        () => setCachedFeatures(undefined, featureKey),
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
      // Listed under the read scope every call carries, so only callable actions appear.
      const { tools } = await caller.run({ token: '', clientId: 'embed', scopes: ['read'] }, () => client.listTools());
      return tools;
    },
    async callTool(name, args, context) {
      if (!context?.user) throw new Error(NEEDS_USER);
      const authInfo: AuthInfo = {
        token: '',
        clientId: `embed:${context.user}`,
        scopes: ['read'],
        // iss/sub bind remembered ATC runs to this caller, not to the host.
        extra: { userName: context.user, iss: 'arc-1/embed', sub: context.user },
      };
      // No MCP-layer limit (the SDK default is 60 s): ARC-1's own budgets and the host's signal end a call.
      // 2^31 - 1 ms is the largest delay setTimeout accepts.
      const result = await caller.run(authInfo, () =>
        client.callTool({ name, arguments: args }, undefined, { signal: context.signal, timeout: 2 ** 31 - 1 }),
      );
      return result as CallToolResult;
    },
    async close() {
      await client.close();
      await server.close();
      await Promise.all([...transports.keys()].map(logoff));
      deleteCachedFeatures(featureKey);
    },
  };
}
