/**
 * ADT client configuration types.
 *
 * Separates ADT-level config (SAP connection, auth, safety) from
 * server-level config (MCP transport, HTTP address). The ADT client
 * only needs to know about SAP — it doesn't care about MCP.
 */

import type { BTPProxyConfig } from '@arc-mcp/xsuaa-auth/btp';
import { DEFAULT_CONCURRENT_DATA_RESULTS, DEFAULT_DATA_PREVIEW_RESPONSE_BYTES } from './data-result-context.js';
import type { SafetyConfig } from './safety.js';
import { unrestrictedSafetyConfig } from './safety.js';

/** Feature mode: auto detects from SAP system, on/off forces */
export type FeatureMode = 'auto' | 'on' | 'off';

/** Feature configuration for optional SAP capabilities */
export interface FeatureConfig {
  hana: FeatureMode;
  abapGit: FeatureMode;
  gcts: FeatureMode;
  rap: FeatureMode;
  ui5: FeatureMode;
  transport: FeatureMode;
  ui5repo: FeatureMode;
  flp: FeatureMode;
}

/** Default feature config: all auto-detect */
export function defaultFeatureConfig(): FeatureConfig {
  return {
    hana: 'auto',
    abapGit: 'auto',
    gcts: 'auto',
    rap: 'auto',
    ui5: 'auto',
    transport: 'auto',
    ui5repo: 'auto',
    flp: 'auto',
  };
}

/** ADT client configuration */
export interface AdtClientConfig {
  /** SAP system URL (e.g., "http://sap:8000") */
  baseUrl: string;
  /** SAP username */
  username: string;
  /** SAP password */
  password: string;
  /** SAP client number (default: "100") */
  client: string;
  /** SAP language (default: "EN") */
  language: string;
  /** Outbound SAP User-Agent; omitted uses arc-1/version. */
  userAgent?: string;
  /** Skip TLS verification */
  insecure: boolean;
  /** Gzip non-empty data-preview POST bodies for approved WAF compatibility. */
  gzipDataPreviewBody: boolean;
  /** Cookie-based auth (alternative to basic auth) */
  cookies: Record<string, string>;
  /** Path to cookie file — enables hot-reload on stale auth */
  cookieFile?: string;
  /** Inline cookie string — stored for config awareness (no hot-reload) */
  cookieString?: string;
  /** Safety configuration */
  safety: SafetyConfig;
  /** Feature detection config */
  features: FeatureConfig;
  /** Enable verbose logging */
  verbose: boolean;
  /** BTP Connectivity proxy (Cloud Connector) */
  btpProxy?: BTPProxyConfig;
  /** Internal opt-in for the directly configured SAP transport. */
  forwardProxyFromEnv?: boolean;
  /**
   * Per-user SAP-Connectivity-Authentication header (principal propagation).
   * Contains a SAML assertion from the BTP Destination Service.
   * When set, sent with every request to Cloud Connector for user mapping.
   * Used for Approach A (Destination Service generates token) or Approach B Option 2 (backward compat).
   */
  sapConnectivityAuth?: string;
  /**
   * Per-user Proxy-Authorization override (principal propagation, recommended approach).
   * Contains the user exchange access token from jwt-bearer exchange with the Connectivity Service.
   * When set, replaces the regular connectivity proxy token in the Proxy-Authorization header.
   * Per SAP docs (page 209): "Recommended. The application sends one header containing the
   * user exchange token to the Connectivity proxy."
   */
  ppProxyAuth?: string;
  /**
   * Bearer token provider for BTP ABAP Environment (OAuth 2.0).
   * When set, replaces Basic Auth with `Authorization: Bearer <token>`.
   * The function handles token lifecycle (caching, refresh, re-login).
   */
  bearerTokenProvider?: () => Promise<string>;
  /**
   * Per-user SAMLAssertion Authorization header value (e.g. "SAML2.0 <assertion>") from the BTP
   * Destination Service. When set, sent verbatim as `Authorization` + `x-sap-security-session: create`
   * (mirrors the SAP Cloud SDK's SAMLAssertion handling). Used for S/4HANA Public Cloud developer
   * extensibility — the same destination flow BAS uses. Set only per-user, never from shared creds.
   */
  samlAuthorization?: string;
  /** Opt-in: disable SAML redirect via X-SAP-SAML2 header + saml2 query param */
  disableSaml?: boolean;
  /**
   * Internal authentication retry policy. Defaults to true for compatibility.
   * Multi-target shared Basic clients set this to false so one rejected
   * credential produces exactly one SAP authentication attempt. Requests on
   * that per-call client are serialized and fail locally after its first 401.
   */
  retryUnauthorized?: boolean;
  /**
   * Internal, secret-free notification for a final HTTP 401. The callback must
   * never receive request headers, response bodies, usernames, or passwords.
   */
  onUnauthorized?: (context: { path: string; statusCode: 401 }) => void;
  /** Maximum concurrent SAP HTTP requests. When set, requests beyond this limit queue.
   *  Falls back to constructing a private Semaphore if `adtSemaphore` is not provided.
   *  Used by stdio / tests that don't have a server-wide shared instance. */
  maxConcurrent?: number;
  /** Shared SAP-bound Semaphore — when provided, this single instance gates ALL clients
   *  constructed with this config. The server constructs one at startup so principal-propagation
   *  per-user clients all share the same cap. Takes precedence over `maxConcurrent`. */
  adtSemaphore?: import('./semaphore.js').Semaphore;
  /** Cumulative decompressed response bytes allowed per data-result scope. */
  maxDataPreviewResponseBytes: number;
  /** Private fallback data-result concurrency when no shared semaphore is supplied. */
  maxConcurrentDataResults: number;
  /** Process-wide data-result semaphore shared by every server-created ADT client. */
  dataResultSemaphore?: import('./semaphore.js').Semaphore;
  /** Existing SAP transport (login cookies, CSRF token) to reuse instead of building one. Object-resolution
   *  caches stay on the AdtClient, so a request-local client over a shared transport never sees stale routes. */
  http?: import('./http.js').AdtHttpClient;
  /** Embedding hook: headers resolved before every SAP send (see AdtHttpConfig). */
  requestHeadersProvider?: () => Promise<Record<string, string>>;
  /** Embedding hook: client certificate for every TLS connection (see AdtHttpConfig). */
  clientCertificate?: { cert: string; key: string };
}

/** Create default ADT client config */
export function defaultAdtClientConfig(): AdtClientConfig {
  return {
    baseUrl: '',
    username: '',
    password: '',
    client: '100',
    language: 'EN',
    insecure: false,
    gzipDataPreviewBody: false,
    cookies: {},
    safety: unrestrictedSafetyConfig(),
    features: defaultFeatureConfig(),
    verbose: false,
    maxDataPreviewResponseBytes: DEFAULT_DATA_PREVIEW_RESPONSE_BYTES,
    maxConcurrentDataResults: DEFAULT_CONCURRENT_DATA_RESULTS,
  };
}
