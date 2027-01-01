/**
 * Configuration parser for ARC-1.
 *
 * Resolves configuration from CLI flags, environment variables, and defaults.
 * Priority: CLI > env > .env > defaults
 *
 * Post-authz-refactor-v2 (v0.7):
 *   - Profile layer (`ARC1_PROFILE`) was removed. Use explicit `SAP_ALLOW_*` env vars.
 *   - Op-code allowlist/blocklist env vars (`SAP_ALLOWED_OPS` / `SAP_DISALLOWED_OPS`)
 *     were removed. Use `SAP_DENY_ACTIONS` for fine-grained per-action denials.
 *   - Single `ARC1_API_KEY` was removed. Use `ARC1_API_KEYS="key:profile"` instead.
 *   - Negated safety flags (`SAP_READ_ONLY`, `SAP_BLOCK_DATA`, `SAP_BLOCK_FREE_SQL`,
 *     `SAP_ENABLE_TRANSPORTS`, `SAP_ENABLE_GIT`) were replaced with positive opt-ins
 *     (`SAP_ALLOW_WRITES`, `SAP_ALLOW_DATA_PREVIEW`, `SAP_ALLOW_FREE_SQL`,
 *     `SAP_ALLOW_TRANSPORT_WRITES`, `SAP_ALLOW_GIT_WRITES`).
 *   - See docs_page/updating.md for the full migration table.
 */

import { parseBlockedDataSourcesCsv } from '../adt/data-source-name.js';
import { createForwardProxyDispatcher } from '../adt/forward-proxy.js';
import type { SafetyConfig } from '../adt/safety.js';
import { resolveSapUserAgent } from '../adt/user-agent.js';
import { assertClientIpAllowlistPlatform, parseAllowedClientIps } from './client-ip-allowlist.js';
import { parseDenyActions, validateDenyActions } from './deny-actions.js';
import { logger } from './logger.js';
import { SAP_SYSID_PATTERN } from './multi-target-identity.js';
import { parsePluginToolScopes } from './plugin-tool-scopes.js';
import type {
  ConfigSource,
  FeatureToggle,
  NullableOptionalsMode,
  ServerConfig,
  TransportType,
  UiMode,
} from './types.js';
import { DEFAULT_CONFIG, MAX_HTTP_REQUEST_BYTES } from './types.js';

/**
 * Parse metadata for configuration flags accepted by the CLI.
 *
 * `resolveConfig()` remains the source of truth for defaults, environment
 * variables, precedence, and validation. This table only describes the argv
 * grammar so Commander and the low-level resolver cannot drift apart.
 */
export interface CliConfigOptionSpec {
  name: string;
  valueName: string;
  description: string;
  valueOptional?: boolean;
}

/** Keeps the complete model-facing server instructions below clients' known 2,048-character ceiling. */
export const SYSTEM_LABEL_MAX_LENGTH = 160;

/** Normalize a configured system label to one model-facing line. */
export function normalizeSystemLabel(value: string): string {
  const withoutControls = Array.from(value.normalize('NFKC'), (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f) ? ' ' : character;
  }).join('');
  const normalized = withoutControls.replace(/\s+/g, ' ').trim();
  if (normalized.length > SYSTEM_LABEL_MAX_LENGTH) {
    throw new Error(`ARC1_SYSTEM_LABEL must be at most ${SYSTEM_LABEL_MAX_LENGTH} characters after normalization.`);
  }
  return normalized;
}

export const CLI_CONFIG_OPTION_SPECS: readonly CliConfigOptionSpec[] = [
  { name: 'url', valueName: 'url', description: 'SAP base URL' },
  { name: 'user', valueName: 'user', description: 'SAP username (prefer SAP_USER in CI)' },
  { name: 'password', valueName: 'password', description: 'SAP password (prefer SAP_PASSWORD in CI)' },
  { name: 'client', valueName: 'client', description: 'SAP client' },
  { name: 'language', valueName: 'language', description: 'SAP logon and object master language' },
  { name: 'user-agent', valueName: 'value', description: 'Outbound SAP User-Agent (default: arc-1/version)' },
  { name: 'insecure', valueName: 'boolean', description: 'Disable SAP TLS verification (true/false)' },
  {
    name: 'gzip-datapreview-body',
    valueName: 'boolean',
    description: 'Gzip data-preview POST bodies for WAF compatibility (true/false)',
  },
  { name: 'cookie-file', valueName: 'path', description: 'Netscape-format SAP cookie file' },
  { name: 'cookie-string', valueName: 'cookies', description: 'SAP Cookie header value' },
  { name: 'transport', valueName: 'transport', description: 'MCP transport: stdio or http-streamable' },
  { name: 'http-addr', valueName: 'host:port', description: 'HTTP transport bind address' },
  { name: 'max-http-request-bytes', valueName: 'bytes', description: 'MCP HTTP JSON body limit (1–16777216 bytes)' },
  { name: 'port', valueName: 'port', description: 'HTTP transport port override' },
  { name: 'server-name', valueName: 'name', description: 'MCP server name' },
  {
    name: 'ide-links',
    valueName: 'mode',
    description: 'Eclipse source links: off (default) or eclipse; VS Code uses SAP ADT MCP',
  },
  { name: 'ide-system-id', valueName: 'sid', description: 'Real SAP SID for Eclipse links (single-target only)' },
  { name: 'system-label', valueName: 'label', description: 'System label for MCP instructions and tool descriptions' },
  {
    name: 'ui',
    valueName: 'mode',
    description: 'Enable the read-only admin UI (optional: local/web/off)',
    valueOptional: true,
  },
  { name: 'ui-addr', valueName: 'host:port', description: 'Admin UI bind address' },
  { name: 'ui-port', valueName: 'port', description: 'Admin UI port override' },
  { name: 'ui-open', valueName: 'boolean', description: 'Open the local admin UI in a browser (true/false)' },
  { name: 'allow-writes', valueName: 'boolean', description: 'Enable SAP mutations (true/false)' },
  {
    name: 'allow-data-preview',
    valueName: 'boolean',
    description: 'Enable table data preview, stored SAPscript texts and saved application logs (true/false)',
  },
  { name: 'allow-free-sql', valueName: 'boolean', description: 'Enable freestyle SQL (true/false)' },
  {
    name: 'allow-transport-writes',
    valueName: 'boolean',
    description: 'Enable transport mutations (true/false)',
  },
  { name: 'allow-git-writes', valueName: 'boolean', description: 'Enable Git mutations (true/false)' },
  {
    name: 'blocked-data-sources',
    valueName: 'names',
    description: 'Experimental exact SQL/CDS source blocklist (comma-separated)',
  },
  { name: 'allowed-packages', valueName: 'patterns', description: 'Comma-separated write package allowlist' },
  { name: 'allowed-transports', valueName: 'ids', description: 'Comma-separated transport allowlist' },
  { name: 'deny-actions', valueName: 'patterns', description: 'Action deny patterns or file path' },
  { name: 'feature-abapgit', valueName: 'mode', description: 'abapGit feature toggle: auto/on/off' },
  { name: 'feature-gcts', valueName: 'mode', description: 'gCTS feature toggle: auto/on/off' },
  { name: 'feature-amdp', valueName: 'mode', description: 'Ignored; AMDP probe removed' },
  { name: 'feature-rap', valueName: 'mode', description: 'RAP feature toggle: auto/on/off' },
  { name: 'feature-ui5', valueName: 'mode', description: 'UI5 feature toggle: auto/on/off' },
  { name: 'feature-transport', valueName: 'mode', description: 'Transport feature toggle: auto/on/off' },
  { name: 'feature-hana', valueName: 'mode', description: 'HANA feature toggle: auto/on/off' },
  { name: 'feature-ui5repo', valueName: 'mode', description: 'UI5 repository feature toggle: auto/on/off' },
  { name: 'feature-flp', valueName: 'mode', description: 'FLP feature toggle: auto/on/off' },
  { name: 'system-type', valueName: 'type', description: 'SAP system type: auto/btp/onprem' },
  { name: 'abap-release', valueName: 'release', description: 'ABAP release override for abaplint' },
  { name: 'api-keys', valueName: 'keys', description: 'MCP API keys (prefer ARC1_API_KEYS in CI)' },
  { name: 'oidc-issuer', valueName: 'url', description: 'OIDC issuer URL' },
  { name: 'oidc-audience', valueName: 'audience', description: 'OIDC audience' },
  { name: 'oidc-clock-tolerance', valueName: 'seconds', description: 'OIDC clock tolerance' },
  { name: 'oidc-discovery', valueName: 'boolean', description: 'Enable OIDC discovery (true/false)' },
  { name: 'oidc-scopes', valueName: 'scopes', description: 'OIDC scopes' },
  { name: 'xsuaa-auth', valueName: 'boolean', description: 'Enable XSUAA MCP authentication (true/false)' },
  {
    name: 'user-package-authorization',
    valueName: 'mode',
    description: 'Per-user package narrowing: standard (default) or xsuaa-attribute',
  },
  { name: 'allow-http-no-auth', valueName: 'boolean', description: 'Allow unauthenticated HTTP MCP (true/false)' },
  { name: 'oauth-dcr-enabled', valueName: 'boolean', description: 'Allow new OAuth client registrations' },
  {
    name: 'oauth-dcr-redirect-uri-patterns',
    valueName: 'patterns',
    description: 'Allowed return addresses for new and existing OAuth client registrations',
  },
  { name: 'oauth-dcr-ttl-seconds', valueName: 'seconds', description: 'OAuth DCR client lifetime' },
  { name: 'dcr-signing-secret', valueName: 'secret', description: 'OAuth DCR signing secret' },
  { name: 'btp-service-key', valueName: 'json', description: 'BTP ABAP service-key JSON' },
  { name: 'btp-service-key-file', valueName: 'path', description: 'BTP ABAP service-key file' },
  { name: 'btp-oauth-callback-port', valueName: 'port', description: 'BTP OAuth callback port' },
  { name: 'multi-target-endpoints', valueName: 'boolean', description: 'Enable multi-target endpoints (true/false)' },
  {
    name: 'multi-target-authorization',
    valueName: 'mode',
    description: 'Multi-target authorization: standard (default) or xsuaa-attribute',
  },
  {
    name: 'multi-target-allow-basic-auth',
    valueName: 'boolean',
    description: 'Allow shared Basic multi-target identity (true/false)',
  },
  { name: 'pp-enabled', valueName: 'boolean', description: 'Enable principal propagation (true/false)' },
  { name: 'pp-strict', valueName: 'boolean', description: 'Require principal propagation (true/false)' },
  {
    name: 'pp-allow-shared-cookies',
    valueName: 'boolean',
    description: 'Allow shared cookies beside principal propagation (true/false)',
  },
  {
    name: 'pp-saml-idp-key-file',
    valueName: 'path',
    description: 'Experimental: PEM key signing local SAML bearer assertions',
  },
  {
    name: 'pp-saml-idp-cert-file',
    valueName: 'path',
    description: 'Experimental: PEM certificate trusted by the SAP system',
  },
  { name: 'pp-saml-issuer', valueName: 'id', description: 'Experimental: SAML issuer / entity ID' },
  { name: 'pp-saml-audience', valueName: 'id', description: 'Experimental: SAML audience (SAP local provider name)' },
  { name: 'pp-saml-recipient', valueName: 'url', description: 'Experimental: SAML recipient (default SAP URL)' },
  { name: 'pp-saml-nameid-claim', valueName: 'claim', description: 'Experimental: JWT claim used as SAML NameID' },
  { name: 'pp-saml-nameid-format', valueName: 'format', description: 'Experimental: email or unspecified' },
  { name: 'pp-saml-authn-context', valueName: 'uri', description: 'Experimental: AuthnContextClassRef URI' },
  { name: 'pp-saml-ttl-seconds', valueName: 'seconds', description: 'Experimental: assertion validity (30-3600)' },
  { name: 'disable-saml', valueName: 'boolean', description: 'Disable SAP SAML redirects (true/false)' },
  { name: 'tool-mode', valueName: 'mode', description: 'Tool mode: standard or hyperfocused' },
  {
    name: 'schema-nullable-optionals',
    valueName: 'mode',
    description: 'Optional-schema null mode: auto/on/off',
  },
  { name: 'plugins', valueName: 'paths', description: 'Comma-separated extension paths' },
  { name: 'plugin-tool-scopes', valueName: 'map', description: 'Extra XSUAA scope per plugin tool: Tool=scope;...' },
  {
    name: 'allow-plugin-execute',
    valueName: 'boolean',
    description: 'Enable plugin class/report execution (true/false)',
  },
  {
    name: 'allow-plugin-raw-writes',
    valueName: 'boolean',
    description: 'Enable plugin non-ADT writes (true/false)',
  },
  { name: 'abaplint-config', valueName: 'path', description: 'Custom abaplint configuration file' },
  { name: 'lint-before-write', valueName: 'boolean', description: 'Lint before source writes (true/false)' },
  { name: 'check-before-write', valueName: 'boolean', description: 'Run SAP syntax check before writes (true/false)' },
  { name: 'cache', valueName: 'mode', description: 'Cache mode: auto/memory/sqlite/none' },
  { name: 'cache-file', valueName: 'path', description: 'SQLite cache file' },
  { name: 'max-concurrent', valueName: 'count', description: 'Maximum concurrent SAP requests' },
  {
    name: 'max-datapreview-response-bytes',
    valueName: 'bytes',
    description: 'Cumulative data-preview response bytes per tool call',
  },
  {
    name: 'max-concurrent-data-results',
    valueName: 'count',
    description: 'Maximum concurrent data-result calls',
  },
  { name: 'auth-rate-limit', valueName: 'per-minute', description: 'OAuth requests per IP per minute' },
  { name: 'rate-limit', valueName: 'per-minute', description: 'MCP calls per user per minute' },
  { name: 'allowed-origins', valueName: 'origins', description: 'Comma-separated browser CORS origins' },
  {
    name: 'allowed-client-ips',
    valueName: 'addresses',
    description: 'Comma-separated client IPs/CIDR ranges (SAP BTP CF only)',
  },
  { name: 'log-file', valueName: 'path', description: 'Audit/log output file' },
  { name: 'log-level', valueName: 'level', description: 'Log level: debug/info/warn/error' },
  { name: 'log-format', valueName: 'format', description: 'Log format: text or json' },
  { name: 'minimal-errors', valueName: 'boolean', description: 'Hide SAP diagnostic details (true/false)' },
  { name: 'verbose', valueName: 'boolean', description: 'Enable verbose logging (true/false)' },
];

const CLI_CONFIG_OPTION_NAMES = new Set(CLI_CONFIG_OPTION_SPECS.map((spec) => spec.name));

function assertRegisteredCliConfigOption(name: string): void {
  if (!CLI_CONFIG_OPTION_NAMES.has(name)) {
    throw new Error(`Internal configuration error: CLI flag --${name} is not registered`);
  }
}

/**
 * Named API-key profiles — the safety config + scope set granted to a key
 * with that profile name. Used by multi-key auth (`ARC1_API_KEYS=key:profile`).
 *
 * For BTP/XSUAA deployments, the equivalent concept is role templates in
 * xs-security.json. The two stay conceptually aligned.
 */
export interface ApiKeyProfile {
  scopes: string[];
  /**
   * Partial SafetyConfig — intersected with the server ceiling at request time. Deny rules and blocked
   * sources are server-wide: tool lists and dispatch read them from the server config only.
   */
  safety: Partial<SafetyConfig> & {
    denyActions?: never;
    blockedDataSources?: never;
  };
}

export const API_KEY_PROFILES: Record<string, ApiKeyProfile> = {
  viewer: {
    scopes: ['read'],
    safety: {
      allowWrites: false,
      allowDataPreview: false,
      allowFreeSQL: false,
      allowTransportWrites: false,
      allowGitWrites: false,
    },
  },
  'viewer-data': {
    scopes: ['read', 'data'],
    safety: {
      allowWrites: false,
      allowDataPreview: true,
      allowFreeSQL: false,
      allowTransportWrites: false,
      allowGitWrites: false,
    },
  },
  'viewer-sql': {
    scopes: ['read', 'data', 'sql'],
    safety: {
      allowWrites: false,
      allowDataPreview: true,
      allowFreeSQL: true,
      allowTransportWrites: false,
      allowGitWrites: false,
    },
  },
  developer: {
    scopes: ['read', 'write', 'transports', 'git'],
    safety: {
      allowWrites: true,
      allowDataPreview: false,
      allowFreeSQL: false,
      allowTransportWrites: true,
      allowGitWrites: true,
      allowedPackages: ['$TMP'],
    },
  },
  'developer-data': {
    scopes: ['read', 'write', 'data', 'transports', 'git'],
    safety: {
      allowWrites: true,
      allowDataPreview: true,
      allowFreeSQL: false,
      allowTransportWrites: true,
      allowGitWrites: true,
      allowedPackages: ['$TMP'],
    },
  },
  'developer-sql': {
    scopes: ['read', 'write', 'data', 'sql', 'transports', 'git'],
    safety: {
      allowWrites: true,
      allowDataPreview: true,
      allowFreeSQL: true,
      allowTransportWrites: true,
      allowGitWrites: true,
      allowedPackages: ['$TMP'],
    },
  },
  admin: {
    scopes: ['read', 'write', 'data', 'sql', 'transports', 'git', 'admin'],
    safety: {
      allowWrites: true,
      allowDataPreview: true,
      allowFreeSQL: true,
      allowTransportWrites: true,
      allowGitWrites: true,
      allowedPackages: [],
    },
  },
};

/**
 * Parse API keys string into structured array.
 * Format: "key1:profile1,key2:profile2"
 */
export function parseApiKeys(raw: string): Array<{ key: string; profile: string }> {
  const entries: Array<{ key: string; profile: string }> = [];
  const validProfiles = Object.keys(API_KEY_PROFILES).join(', ');
  const invalidEntry = (position: number): Error =>
    new Error(
      `Invalid API key entry at position ${position}: expected a non-empty key and valid profile in 'key:profile' format. ` +
        `Valid profiles: ${validProfiles}`,
    );

  for (const [index, pair] of raw.split(',').entries()) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.lastIndexOf(':');
    if (colonIdx === -1) {
      throw invalidEntry(index + 1);
    }
    const key = trimmed.slice(0, colonIdx);
    const profile = trimmed.slice(colonIdx + 1);
    if (!key) {
      throw invalidEntry(index + 1);
    }
    if (!API_KEY_PROFILES[profile]) {
      throw invalidEntry(index + 1);
    }
    entries.push({ key, profile });
  }
  if (entries.length === 0) {
    throw new Error('ARC1_API_KEYS is set but contains no valid entries. Format: "key1:profile1,key2:profile2"');
  }
  return entries;
}

/** Comma or whitespace separated redirect-URI globs; neither occurs inside a pattern. */
export function splitRedirectPatterns(raw: string): string[] {
  return raw.split(/[,\s]+/).filter((pattern) => pattern.length > 0);
}

function parseUiMode(raw: string, transport: TransportType): UiMode {
  const value = raw.trim().toLowerCase();
  if (value === '') return 'off';
  if (['0', 'false', 'no', 'off'].includes(value)) return 'off';
  if (['local', 'sidecar'].includes(value)) return 'local';
  if (['web', 'http', 'server'].includes(value)) return 'web';
  if (['1', 'true', 'yes', 'on'].includes(value)) {
    return transport === 'stdio' ? 'local' : 'web';
  }
  throw new Error('Invalid ARC1_UI value: expected off, local, web, true, or false');
}

function parseNullableOptionalsMode(raw: string): NullableOptionalsMode {
  const value = raw.trim().toLowerCase();
  if (value === 'auto' || value === 'on' || value === 'off') return value;
  throw new Error('Invalid ARC1_SCHEMA_NULLABLE_OPTIONALS value: expected auto, on, or off');
}

/** Map of legacy env-var names → human-readable migration hint. */
const LEGACY_ENV_VARS: Record<string, string> = {
  SAP_READ_ONLY: 'Replaced by SAP_ALLOW_WRITES (inverted). Set SAP_ALLOW_WRITES=true to enable writes.',
  SAP_BLOCK_DATA:
    'Replaced by SAP_ALLOW_DATA_PREVIEW (inverted). Set SAP_ALLOW_DATA_PREVIEW=true to enable table preview.',
  SAP_BLOCK_FREE_SQL: 'Replaced by SAP_ALLOW_FREE_SQL (inverted). Set SAP_ALLOW_FREE_SQL=true to enable freestyle SQL.',
  SAP_ENABLE_TRANSPORTS:
    'Replaced by SAP_ALLOW_TRANSPORT_WRITES. Transport reads are always available; writes need SAP_ALLOW_TRANSPORT_WRITES=true + SAP_ALLOW_WRITES=true.',
  SAP_ENABLE_GIT:
    'Replaced by SAP_ALLOW_GIT_WRITES. Git reads are always available; writes need SAP_ALLOW_GIT_WRITES=true + SAP_ALLOW_WRITES=true.',
  SAP_ALLOWED_OPS:
    'Op-code allowlist was removed. Use SAP_DENY_ACTIONS for fine-grained per-action denials (e.g., SAP_DENY_ACTIONS="SAPWrite.delete,SAPManage.flp_*").',
  SAP_DISALLOWED_OPS: 'Op-code blocklist was removed. Use SAP_DENY_ACTIONS instead.',
  ARC1_PROFILE:
    'Server-side profile presets were removed. Set individual SAP_ALLOW_* flags (see .env.example for recipes).',
  ARC1_API_KEY:
    'Single API-key mode was removed. Use ARC1_API_KEYS="key:profile" with a profile name (valid: viewer, viewer-data, viewer-sql, developer, developer-data, developer-sql, admin).',
};

const LEGACY_CLI_FLAGS: Record<string, string> = {
  'read-only': LEGACY_ENV_VARS.SAP_READ_ONLY,
  'block-data': LEGACY_ENV_VARS.SAP_BLOCK_DATA,
  'block-free-sql': LEGACY_ENV_VARS.SAP_BLOCK_FREE_SQL,
  'enable-transports': LEGACY_ENV_VARS.SAP_ENABLE_TRANSPORTS,
  'enable-git': LEGACY_ENV_VARS.SAP_ENABLE_GIT,
  'allowed-ops': LEGACY_ENV_VARS.SAP_ALLOWED_OPS,
  'disallowed-ops': LEGACY_ENV_VARS.SAP_DISALLOWED_OPS,
  profile: LEGACY_ENV_VARS.ARC1_PROFILE,
  'api-key': LEGACY_ENV_VARS.ARC1_API_KEY,
};

const RETIRED_ENV_VARS: Record<string, string> = {
  ARC1_CACHE_WARMUP: 'Cache warmup was removed. The normal request-driven cache remains available through ARC1_CACHE.',
  ARC1_CACHE_WARMUP_PACKAGES:
    'Cache warmup package filters were removed with cache warmup. Remove this environment variable.',
  SAP_BTP_DESTINATIONS:
    'The unreleased multi-destination prototype was removed. Use ARC1_MULTI_TARGET_ENDPOINTS=true and mark subaccount destinations with arc1.enabled=true.',
};

const RETIRED_CLI_FLAGS: Record<string, string> = {
  'cache-warmup': RETIRED_ENV_VARS.ARC1_CACHE_WARMUP,
  'cache-warmup-packages': RETIRED_ENV_VARS.ARC1_CACHE_WARMUP_PACKAGES,
};

function cliFlagViolations(args: readonly string[], flags: Record<string, string>): string[] {
  return Object.entries(flags)
    .filter(([flag]) => args.some((arg) => arg === `--${flag}` || arg.startsWith(`--${flag}=`)))
    .map(([flag, hint]) => `  --${flag}: ${hint}`);
}

function legacyConfigError(violations: readonly string[]): Error {
  return new Error(
    `Legacy authorization config detected (removed in v0.7):\n${violations.join('\n')}\n\nSee docs_page/updating.md#v07-authorization-refactor-breaking-change for the full migration guide.`,
  );
}

function retiredConfigError(violations: readonly string[]): Error {
  return new Error(
    `Removed ARC-1 configuration detected:\n${violations.join('\n')}\n\nSee docs_page/updating.md for migration details.`,
  );
}

/** Fail with migration guidance before a strict CLI parser rejects removed flags as unknown. */
export function assertNoRemovedCliFlags(args: readonly string[]): void {
  const legacyViolations = cliFlagViolations(args, LEGACY_CLI_FLAGS);
  if (legacyViolations.length > 0) throw legacyConfigError(legacyViolations);

  const retiredViolations = cliFlagViolations(args, RETIRED_CLI_FLAGS);
  if (retiredViolations.length > 0) throw retiredConfigError(retiredViolations);
}

/** Migration guard — throws a helpful error if any legacy identifier is set. */
function detectLegacyConfig(args: string[]): void {
  const violations: string[] = [];

  for (const env of Object.keys(LEGACY_ENV_VARS)) {
    if (process.env[env] !== undefined) {
      violations.push(`  ${env}: ${LEGACY_ENV_VARS[env]}`);
    }
  }

  violations.push(...cliFlagViolations(args, LEGACY_CLI_FLAGS));

  if (violations.length > 0) {
    throw legacyConfigError(violations);
  }
}

function detectRetiredConfig(args: string[]): void {
  const violations: string[] = [];
  for (const env of Object.keys(RETIRED_ENV_VARS)) {
    if (process.env[env] !== undefined) violations.push(`  ${env}: ${RETIRED_ENV_VARS[env]}`);
  }
  violations.push(...cliFlagViolations(args, RETIRED_CLI_FLAGS));
  if (violations.length > 0) {
    throw retiredConfigError(violations);
  }
}

/**
 * Parse CLI args + env into a `{ config, sources }` pair.
 * `sources` records where each field's value came from (default / env / flag / file).
 * Consumed by the startup effective-policy log and the `arc1 config show` subcommand.
 */
export function resolveConfig(args: string[]): { config: ServerConfig; sources: Record<string, ConfigSource> } {
  detectLegacyConfig(args);
  detectRetiredConfig(args);

  const config = { ...DEFAULT_CONFIG };
  const sources: Record<string, ConfigSource> = {};

  // ── Resolvers ──────────────────────────────────────────────────────
  const getFlag = (name: string): string | undefined => {
    assertRegisteredCliConfigOption(name);
    const prefix = `--${name}=`;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === `--${name}` && i + 1 < args.length) return args[i + 1];
      if (args[i]?.startsWith(prefix)) return args[i].slice(prefix.length);
    }
    return undefined;
  };

  const getOptionalFlagValue = (name: string): string | undefined => {
    assertRegisteredCliConfigOption(name);
    const prefix = `--${name}=`;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === `--${name}`) {
        const next = args[i + 1];
        return next && !next.startsWith('--') ? next : 'true';
      }
      if (args[i]?.startsWith(prefix)) return args[i].slice(prefix.length);
    }
    return undefined;
  };

  // An empty flag/env value (a cleared install-dialog field, or a shell-expanded unset $VAR) is
  // treated as "not provided" and falls through to the default instead of overriding it with "".
  // This stops non-empty defaults (e.g. SAP_CLIENT=100, SAP_LANGUAGE=EN) from being silently
  // dropped — an empty client would otherwise log the user on to the system default client.
  const resolveStr = (flag: string, envVar: string, defaultVal: string, fieldName: string): string => {
    const flagVal = getFlag(flag);
    if (flagVal !== undefined && flagVal !== '') {
      sources[fieldName] = { flag: `--${flag}` };
      return flagVal;
    }
    const envVal = process.env[envVar];
    if (envVal !== undefined && envVal !== '') {
      sources[fieldName] = { env: envVar };
      return envVal;
    }
    sources[fieldName] = 'default';
    return defaultVal;
  };

  const resolveBool = (flag: string, envVar: string, defaultVal: boolean, fieldName: string): boolean => {
    const flagVal = getFlag(flag);
    if (flagVal !== undefined) {
      sources[fieldName] = { flag: `--${flag}` };
      return flagVal === 'true' || flagVal === '1';
    }
    if (process.env[envVar] !== undefined) {
      sources[fieldName] = { env: envVar };
      return process.env[envVar] === 'true' || process.env[envVar] === '1';
    }
    sources[fieldName] = 'default';
    return defaultVal;
  };

  const resolveFeature = (flag: string, envVar: string, fieldName: string): FeatureToggle => {
    const flagVal = getFlag(flag);
    if (flagVal !== undefined) {
      sources[fieldName] = { flag: `--${flag}` };
      if (flagVal === 'on' || flagVal === 'off') return flagVal;
      return 'auto';
    }
    const envVal = process.env[envVar];
    if (envVal !== undefined) {
      sources[fieldName] = { env: envVar };
      if (envVal === 'on' || envVal === 'off') return envVal;
      return 'auto';
    }
    sources[fieldName] = 'default';
    return 'auto';
  };

  const resolveOptionalStr = (flag: string, envVar: string, fieldName: string): string | undefined => {
    const flagVal = getFlag(flag);
    if (flagVal !== undefined) {
      sources[fieldName] = { flag: `--${flag}` };
      return flagVal;
    }
    if (process.env[envVar] !== undefined) {
      sources[fieldName] = { env: envVar };
      return process.env[envVar];
    }
    sources[fieldName] = 'default';
    return undefined;
  };

  const resolvePositiveSafeInteger = (flag: string, envVar: string, defaultVal: number, fieldName: string): number => {
    const flagVal = getFlag(flag);
    const envVal = process.env[envVar];
    const raw = flagVal ?? envVal;
    if (raw === undefined) {
      sources[fieldName] = 'default';
      return defaultVal;
    }
    const source = flagVal !== undefined ? `--${flag}` : envVar;
    if (!/^[1-9]\d*$/.test(raw)) {
      throw new Error(`Invalid ${source}='${raw}': expected a positive base-10 integer.`);
    }
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`Invalid ${source}='${raw}': value exceeds JavaScript's safe-integer range.`);
    }
    sources[fieldName] = flagVal !== undefined ? { flag: `--${flag}` } : { env: envVar };
    return parsed;
  };

  // ── SAP Connection ─────────────────────────────────────────────────
  config.url = resolveStr('url', 'SAP_URL', '', 'url');
  config.username = resolveStr('user', 'SAP_USER', '', 'username');
  config.password = resolveStr('password', 'SAP_PASSWORD', '', 'password');
  config.client = resolveStr('client', 'SAP_CLIENT', '100', 'client');
  config.language = resolveStr('language', 'SAP_LANGUAGE', 'EN', 'language');
  config.userAgent = resolveSapUserAgent(resolveOptionalStr('user-agent', 'SAP_USER_AGENT', 'userAgent'));
  config.insecure = resolveBool('insecure', 'SAP_INSECURE', false, 'insecure');
  config.gzipDataPreviewBody = resolveBool(
    'gzip-datapreview-body',
    'SAP_GZIP_DATAPREVIEW_BODY',
    false,
    'gzipDataPreviewBody',
  );

  // ── Cookie Auth ────────────────────────────────────────────────────
  config.cookieFile = resolveOptionalStr('cookie-file', 'SAP_COOKIE_FILE', 'cookieFile');
  config.cookieString = resolveOptionalStr('cookie-string', 'SAP_COOKIE_STRING', 'cookieString');

  // ── Transport ──────────────────────────────────────────────────────
  const transport = resolveStr('transport', 'SAP_TRANSPORT', 'stdio', 'transport');
  config.transport = (transport === 'http-streamable' ? 'http-streamable' : 'stdio') as TransportType;
  const httpAddrFlag = getFlag('http-addr');
  const httpAddrEnv = process.env.ARC1_HTTP_ADDR ?? process.env.SAP_HTTP_ADDR;
  if (httpAddrFlag !== undefined) {
    config.httpAddr = httpAddrFlag;
    sources.httpAddr = { flag: '--http-addr' };
  } else if (httpAddrEnv !== undefined) {
    config.httpAddr = httpAddrEnv;
    sources.httpAddr = process.env.ARC1_HTTP_ADDR !== undefined ? { env: 'ARC1_HTTP_ADDR' } : { env: 'SAP_HTTP_ADDR' };
  } else {
    config.httpAddr = '0.0.0.0:8080';
    sources.httpAddr = 'default';
  }
  const portOverride = getFlag('port') ?? process.env.ARC1_PORT;
  if (portOverride) {
    const parsedPort = Number.parseInt(portOverride, 10);
    if (Number.isNaN(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      throw new Error(`Invalid port '${portOverride}': must be a number between 1 and 65535`);
    }
    const addrHost = config.httpAddr.includes(':') ? config.httpAddr.split(':')[0] : '0.0.0.0';
    config.httpAddr = `${addrHost}:${parsedPort}`;
    sources.httpAddr = getFlag('port') !== undefined ? { flag: '--port' } : { env: 'ARC1_PORT' };
  }
  config.maxHttpRequestBytes = resolvePositiveSafeInteger(
    'max-http-request-bytes',
    'ARC1_MAX_HTTP_REQUEST_BYTES',
    DEFAULT_CONFIG.maxHttpRequestBytes,
    'maxHttpRequestBytes',
  );
  if (config.maxHttpRequestBytes > MAX_HTTP_REQUEST_BYTES) {
    throw new Error(
      `ARC1_MAX_HTTP_REQUEST_BYTES / --max-http-request-bytes must not exceed ${MAX_HTTP_REQUEST_BYTES}.`,
    );
  }
  config.serverName = resolveStr('server-name', 'ARC1_SERVER_NAME', DEFAULT_CONFIG.serverName, 'serverName');
  config.systemLabel = normalizeSystemLabel(
    resolveStr('system-label', 'ARC1_SYSTEM_LABEL', DEFAULT_CONFIG.systemLabel, 'systemLabel'),
  );

  // ── Read-only Admin UI ────────────────────────────────────────────
  const uiFlag = getOptionalFlagValue('ui');
  const uiEnv = process.env.ARC1_UI;
  if (uiFlag !== undefined) {
    config.uiMode = parseUiMode(uiFlag, config.transport);
    sources.uiMode = { flag: '--ui' };
  } else if (uiEnv !== undefined && uiEnv !== '') {
    config.uiMode = parseUiMode(uiEnv, config.transport);
    sources.uiMode = { env: 'ARC1_UI' };
  } else {
    config.uiMode = 'off';
    sources.uiMode = 'default';
  }

  config.uiAddr = resolveStr('ui-addr', 'ARC1_UI_ADDR', DEFAULT_CONFIG.uiAddr, 'uiAddr');
  const uiPortOverride = getFlag('ui-port') ?? process.env.ARC1_UI_PORT;
  if (uiPortOverride) {
    const parsedPort = Number.parseInt(uiPortOverride, 10);
    if (Number.isNaN(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      throw new Error(`Invalid UI port '${uiPortOverride}': must be a number between 1 and 65535`);
    }
    const addrHost = config.uiAddr.includes(':') ? config.uiAddr.split(':')[0] : '127.0.0.1';
    config.uiAddr = `${addrHost}:${parsedPort}`;
    sources.uiAddr = getFlag('ui-port') !== undefined ? { flag: '--ui-port' } : { env: 'ARC1_UI_PORT' };
  }
  config.uiOpen = resolveBool('ui-open', 'ARC1_UI_OPEN', false, 'uiOpen');

  // ── Safety (positive opt-ins) ──────────────────────────────────────
  config.allowWrites = resolveBool('allow-writes', 'SAP_ALLOW_WRITES', false, 'allowWrites');
  config.allowDataPreview = resolveBool('allow-data-preview', 'SAP_ALLOW_DATA_PREVIEW', false, 'allowDataPreview');
  config.allowFreeSQL = resolveBool('allow-free-sql', 'SAP_ALLOW_FREE_SQL', false, 'allowFreeSQL');
  config.allowTransportWrites = resolveBool(
    'allow-transport-writes',
    'SAP_ALLOW_TRANSPORT_WRITES',
    false,
    'allowTransportWrites',
  );
  config.allowGitWrites = resolveBool('allow-git-writes', 'SAP_ALLOW_GIT_WRITES', false, 'allowGitWrites');

  // Experimental data-source blocklist. Unset / empty / ASCII-whitespace-only all mean off, which is
  // what lets the shipped Dockerfile and MTA descriptors carry a visible `""` default and still give
  // operators a one-field rollback. Any other value is strict CSV: every field is mandatory, so a
  // stray separator fails startup instead of quietly shortening or disabling a security control.
  const blockedFlag = getFlag('blocked-data-sources');
  const blockedDataSourcesRaw = blockedFlag ?? process.env.SAP_BLOCKED_DATA_SOURCES;
  if (blockedDataSourcesRaw !== undefined) {
    config.blockedDataSources = parseBlockedDataSourcesCsv(
      blockedDataSourcesRaw,
      blockedFlag !== undefined ? '--blocked-data-sources' : 'SAP_BLOCKED_DATA_SOURCES',
    );
    sources.blockedDataSources =
      blockedFlag !== undefined ? { flag: '--blocked-data-sources' } : { env: 'SAP_BLOCKED_DATA_SOURCES' };
  } else {
    sources.blockedDataSources = 'default';
  }

  const pkgs = getFlag('allowed-packages') ?? process.env.SAP_ALLOWED_PACKAGES;
  if (pkgs !== undefined) {
    const raw = pkgs.split(',').map((p) => p.trim());
    const filtered = raw.filter((p) => p.length > 0);
    if (filtered.length === 0) {
      // Empty / separator-only value ("" or ",," from a shell-expanded unset $VAR, or a cleared
      // install-dialog field). Treat as "not provided" and keep the $TMP default — do NOT fall
      // through to [], which safety.ts treats as "all packages allowed". Use '*' for unrestricted.
      logger.warn(
        "SAP_ALLOWED_PACKAGES resolved to no packages — keeping the $TMP default (writes are NOT unrestricted). Set it to '*' to allow all packages explicitly.",
        { raw: pkgs },
      );
      sources.allowedPackages = 'default';
    } else {
      if (raw.length !== filtered.length) {
        logger.warn(
          "SAP_ALLOWED_PACKAGES contained empty entries — likely shell expansion of unset $VARs. Use single quotes: SAP_ALLOWED_PACKAGES='$TMP,Z*'",
          { raw: pkgs, parsed: filtered },
        );
      }
      config.allowedPackages = filtered;
      sources.allowedPackages =
        getFlag('allowed-packages') !== undefined ? { flag: '--allowed-packages' } : { env: 'SAP_ALLOWED_PACKAGES' };
    }
  } else {
    sources.allowedPackages = 'default';
  }

  const transports = getFlag('allowed-transports') ?? process.env.SAP_ALLOWED_TRANSPORTS;
  if (transports !== undefined) {
    config.allowedTransports = transports
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    sources.allowedTransports =
      getFlag('allowed-transports') !== undefined
        ? { flag: '--allowed-transports' }
        : { env: 'SAP_ALLOWED_TRANSPORTS' };
  } else {
    sources.allowedTransports = 'default';
  }

  // ── Deny Actions (parsed + validated; fails fast on error) ─────────
  const denyActionsRaw = getFlag('deny-actions') ?? process.env.SAP_DENY_ACTIONS;
  if (denyActionsRaw) {
    const fromFile =
      denyActionsRaw.startsWith('/') ||
      denyActionsRaw.startsWith('./') ||
      denyActionsRaw.startsWith('~/') ||
      denyActionsRaw.startsWith('../');
    const parsed = parseDenyActions(denyActionsRaw);
    validateDenyActions(parsed);
    config.denyActions = parsed;
    sources.denyActions = fromFile
      ? { file: denyActionsRaw.replace(/^~/, process.env.HOME ?? '~') }
      : getFlag('deny-actions') !== undefined
        ? { flag: '--deny-actions' }
        : { env: 'SAP_DENY_ACTIONS' };
  } else {
    sources.denyActions = 'default';
  }

  if (getFlag('feature-amdp') !== undefined || process.env.SAP_FEATURE_AMDP !== undefined) {
    console.error('[warn] --feature-amdp / SAP_FEATURE_AMDP is ignored; the unused AMDP probe was removed.');
  }

  // ── Features ───────────────────────────────────────────────────────
  config.featureAbapGit = resolveFeature('feature-abapgit', 'SAP_FEATURE_ABAPGIT', 'featureAbapGit');
  config.featureGcts = resolveFeature('feature-gcts', 'SAP_FEATURE_GCTS', 'featureGcts');
  config.featureRap = resolveFeature('feature-rap', 'SAP_FEATURE_RAP', 'featureRap');
  config.featureUi5 = resolveFeature('feature-ui5', 'SAP_FEATURE_UI5', 'featureUi5');
  config.featureTransport = resolveFeature('feature-transport', 'SAP_FEATURE_TRANSPORT', 'featureTransport');
  config.featureHana = resolveFeature('feature-hana', 'SAP_FEATURE_HANA', 'featureHana');
  config.featureUi5Repo = resolveFeature('feature-ui5repo', 'SAP_FEATURE_UI5REPO', 'featureUi5Repo');
  config.featureFlp = resolveFeature('feature-flp', 'SAP_FEATURE_FLP', 'featureFlp');

  // ── System Type Detection ──────────────────────────────────────────
  const systemType = resolveStr('system-type', 'SAP_SYSTEM_TYPE', 'auto', 'systemType');
  config.systemType = (['btp', 'onprem'].includes(systemType) ? systemType : 'auto') as ServerConfig['systemType'];
  config.abapRelease = resolveOptionalStr('abap-release', 'SAP_ABAP_RELEASE', 'abapRelease');

  // ── Authentication ─────────────────────────────────────────────────
  const apiKeysRaw = getFlag('api-keys') ?? process.env.ARC1_API_KEYS;
  if (apiKeysRaw) {
    config.apiKeys = parseApiKeys(apiKeysRaw);
    sources.apiKeys = getFlag('api-keys') !== undefined ? { flag: '--api-keys' } : { env: 'ARC1_API_KEYS' };
  } else {
    sources.apiKeys = 'default';
  }

  config.oidcIssuer = resolveOptionalStr('oidc-issuer', 'SAP_OIDC_ISSUER', 'oidcIssuer');
  config.oidcAudience = resolveOptionalStr('oidc-audience', 'SAP_OIDC_AUDIENCE', 'oidcAudience');
  const clockTolerance = getFlag('oidc-clock-tolerance') ?? process.env.SAP_OIDC_CLOCK_TOLERANCE;
  if (clockTolerance) {
    const parsed = Number.parseInt(clockTolerance, 10);
    config.oidcClockTolerance = Number.isNaN(parsed) ? undefined : parsed;
  }
  config.oidcDiscovery = resolveBool('oidc-discovery', 'SAP_OIDC_DISCOVERY', true, 'oidcDiscovery');
  const oidcScopesRaw = getFlag('oidc-scopes') ?? process.env.SAP_OIDC_SCOPES;
  if (oidcScopesRaw) {
    // Comma or whitespace separated — OAuth scope strings are space-delimited on the wire.
    config.oidcScopes = oidcScopesRaw
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    sources.oidcScopes = getFlag('oidc-scopes') !== undefined ? { flag: '--oidc-scopes' } : { env: 'SAP_OIDC_SCOPES' };
  } else {
    sources.oidcScopes = 'default';
  }
  config.xsuaaAuth = resolveBool('xsuaa-auth', 'SAP_XSUAA_AUTH', false, 'xsuaaAuth');
  config.oauthDcrEnabled = resolveBool('oauth-dcr-enabled', 'ARC1_OAUTH_DCR_ENABLED', true, 'oauthDcrEnabled');
  // An explicitly empty policy must deny all DCR redirects, never restore defaults.
  const dcrRedirectFlag = getFlag('oauth-dcr-redirect-uri-patterns');
  const dcrRedirectEnv = process.env.ARC1_OAUTH_DCR_REDIRECT_URI_PATTERNS;
  const dcrRedirectPatterns = dcrRedirectFlag ?? dcrRedirectEnv;
  config.oauthDcrRedirectUriPatterns =
    dcrRedirectPatterns === undefined ? undefined : splitRedirectPatterns(dcrRedirectPatterns);
  sources.oauthDcrRedirectUriPatterns =
    dcrRedirectFlag !== undefined
      ? { flag: '--oauth-dcr-redirect-uri-patterns' }
      : dcrRedirectEnv !== undefined
        ? { env: 'ARC1_OAUTH_DCR_REDIRECT_URI_PATTERNS' }
        : 'default';
  config.allowHttpNoAuth = resolveBool('allow-http-no-auth', 'ARC1_ALLOW_HTTP_NO_AUTH', false, 'allowHttpNoAuth');

  // OAuth DCR client_id lifetime. Default: 0 = never expire (no per-client
  // revocation exists at any TTL, so a finite TTL only causes periodic
  // invalid_client re-auth outages; revocation = full key rotation via
  // ARC1_DCR_SIGNING_SECRET re-set or KDF_LABEL bump). Positive values are
  // clamped to [60s, 90d] so a typo can't wipe every active connection.
  const dcrTtlRaw = getFlag('oauth-dcr-ttl-seconds') ?? process.env.ARC1_OAUTH_DCR_TTL_SECONDS;
  if (dcrTtlRaw !== undefined) {
    const parsed = Number.parseInt(dcrTtlRaw, 10);
    if (!Number.isNaN(parsed)) {
      if (parsed <= 0) {
        config.oauthDcrTtlSeconds = 0;
      } else {
        const MIN = 60;
        const MAX = 90 * 24 * 60 * 60;
        config.oauthDcrTtlSeconds = Math.max(MIN, Math.min(MAX, parsed));
      }
      sources.oauthDcrTtlSeconds =
        getFlag('oauth-dcr-ttl-seconds') !== undefined
          ? { flag: '--oauth-dcr-ttl-seconds' }
          : { env: 'ARC1_OAUTH_DCR_TTL_SECONDS' };
    }
  }

  // Optional dedicated secret for HMAC-signing DCR client_ids. Decouples the
  // signing key from the XSUAA `clientsecret` so MTA `cf deploy` (which
  // recreates the service binding) doesn't invalidate cached client_ids.
  // When omitted, the store falls back to the XSUAA `clientsecret`.
  config.dcrSigningSecret = resolveOptionalStr('dcr-signing-secret', 'ARC1_DCR_SIGNING_SECRET', 'dcrSigningSecret');

  // ── BTP ABAP Environment ───────────────────────────────────────────
  config.btpServiceKey = resolveOptionalStr('btp-service-key', 'SAP_BTP_SERVICE_KEY', 'btpServiceKey');
  config.btpServiceKeyFile = resolveOptionalStr(
    'btp-service-key-file',
    'SAP_BTP_SERVICE_KEY_FILE',
    'btpServiceKeyFile',
  );
  const cbPort = resolveStr('btp-oauth-callback-port', 'SAP_BTP_OAUTH_CALLBACK_PORT', '0', 'btpOAuthCallbackPort');
  config.btpOAuthCallbackPort = Number.parseInt(cbPort, 10) || 0;
  config.multiTargetEndpoints = resolveBool(
    'multi-target-endpoints',
    'ARC1_MULTI_TARGET_ENDPOINTS',
    false,
    'multiTargetEndpoints',
  );
  const targetAuthorizationFlag = getFlag('multi-target-authorization');
  if (targetAuthorizationFlag === undefined && args.includes('--multi-target-authorization')) {
    throw new Error('--multi-target-authorization requires standard or xsuaa-attribute.');
  }
  const targetAuthorizationEnv = process.env.ARC1_MULTI_TARGET_AUTHORIZATION;
  const targetAuthorizationRaw = targetAuthorizationFlag ?? targetAuthorizationEnv;
  if (targetAuthorizationRaw === undefined) {
    // Unlike resolveStr, an explicit empty value must never disable enforcement.
    sources.multiTargetAuthorization = 'default';
  } else {
    const mode = targetAuthorizationRaw.trim();
    if (mode !== 'standard' && mode !== 'xsuaa-attribute') {
      throw new Error('ARC1_MULTI_TARGET_AUTHORIZATION must be standard or xsuaa-attribute; empty values are invalid.');
    }
    config.multiTargetAuthorization = mode;
    sources.multiTargetAuthorization =
      targetAuthorizationFlag !== undefined
        ? { flag: '--multi-target-authorization' }
        : { env: 'ARC1_MULTI_TARGET_AUTHORIZATION' };
  }
  const userPackageAuthorizationFlag = getFlag('user-package-authorization');
  if (userPackageAuthorizationFlag === undefined && args.includes('--user-package-authorization')) {
    throw new Error('--user-package-authorization requires standard or xsuaa-attribute.');
  }
  const userPackageAuthorizationRaw = userPackageAuthorizationFlag ?? process.env.ARC1_USER_PACKAGE_AUTHORIZATION;
  if (userPackageAuthorizationRaw === undefined) {
    // An explicit empty value must never disable enforcement.
    sources.userPackageAuthorization = 'default';
  } else {
    const mode = userPackageAuthorizationRaw.trim();
    if (mode !== 'standard' && mode !== 'xsuaa-attribute') {
      throw new Error('ARC1_USER_PACKAGE_AUTHORIZATION must be standard or xsuaa-attribute; empty values are invalid.');
    }
    config.userPackageAuthorization = mode;
    sources.userPackageAuthorization =
      userPackageAuthorizationFlag !== undefined
        ? { flag: '--user-package-authorization' }
        : { env: 'ARC1_USER_PACKAGE_AUTHORIZATION' };
  }
  config.multiTargetAllowBasicAuth = resolveBool(
    'multi-target-allow-basic-auth',
    'ARC1_MULTI_TARGET_ALLOW_BASIC_AUTH',
    false,
    'multiTargetAllowBasicAuth',
  );

  // ── Principal Propagation ──────────────────────────────────────────
  config.ppEnabled = resolveBool('pp-enabled', 'SAP_PP_ENABLED', false, 'ppEnabled');
  const ppStrictFlag = getFlag('pp-strict');
  const ppStrictEnv = process.env.SAP_PP_STRICT;
  if (ppStrictFlag !== undefined && ppStrictFlag !== '') {
    config.ppStrict = ppStrictFlag === 'true' || ppStrictFlag === '1';
    config.ppStrictExplicit = true;
    sources.ppStrict = { flag: '--pp-strict' };
  } else if (ppStrictEnv !== undefined && ppStrictEnv !== '') {
    config.ppStrict = ppStrictEnv === 'true' || ppStrictEnv === '1';
    config.ppStrictExplicit = true;
    sources.ppStrict = { env: 'SAP_PP_STRICT' };
  } else {
    // JWT principal-propagation failures always fail closed. The derived default keeps
    // non-JWT API-key/stdio requests on the shared client unless strict mode is explicitly
    // enabled with SAP_PP_STRICT=true / --pp-strict true.
    config.ppStrict = config.ppEnabled;
    config.ppStrictExplicit = false;
    sources.ppStrict = 'default';
  }
  config.ppAllowSharedCookies = resolveBool(
    'pp-allow-shared-cookies',
    'SAP_PP_ALLOW_SHARED_COOKIES',
    false,
    'ppAllowSharedCookies',
  );

  // ── Experimental local SAML bearer issuer ──
  config.samlIdpKeyFile = resolveOptionalStr('pp-saml-idp-key-file', 'SAP_PP_SAML_IDP_KEY_FILE', 'samlIdpKeyFile');
  config.samlIdpCertFile = resolveOptionalStr('pp-saml-idp-cert-file', 'SAP_PP_SAML_IDP_CERT_FILE', 'samlIdpCertFile');
  config.samlIdpIssuer = resolveOptionalStr('pp-saml-issuer', 'SAP_PP_SAML_ISSUER', 'samlIdpIssuer');
  config.samlAudience = resolveOptionalStr('pp-saml-audience', 'SAP_PP_SAML_AUDIENCE', 'samlAudience');
  config.samlRecipient = resolveOptionalStr('pp-saml-recipient', 'SAP_PP_SAML_RECIPIENT', 'samlRecipient');
  config.samlNameIdClaim = resolveOptionalStr('pp-saml-nameid-claim', 'SAP_PP_SAML_NAMEID_CLAIM', 'samlNameIdClaim');
  const samlNameIdFormat = resolveStr(
    'pp-saml-nameid-format',
    'SAP_PP_SAML_NAMEID_FORMAT',
    'email',
    'samlNameIdFormat',
  );
  if (samlNameIdFormat !== 'email' && samlNameIdFormat !== 'unspecified') {
    throw new Error('SAP_PP_SAML_NAMEID_FORMAT must be email or unspecified');
  }
  config.samlNameIdFormat = samlNameIdFormat;
  config.samlAuthnContextClassRef = resolveStr(
    'pp-saml-authn-context',
    'SAP_PP_SAML_AUTHN_CONTEXT',
    'urn:oasis:names:tc:SAML:2.0:ac:classes:PreviousSession',
    'samlAuthnContextClassRef',
  );
  const samlTtl = resolvePositiveSafeInteger(
    'pp-saml-ttl-seconds',
    'SAP_PP_SAML_TTL_SECONDS',
    300,
    'samlAssertionTtlSeconds',
  );
  config.samlAssertionTtlSeconds = Math.min(3600, Math.max(30, samlTtl));

  // ── SAML Behavior ──────────────────────────────────────────────────
  config.disableSaml2 = resolveBool('disable-saml', 'SAP_DISABLE_SAML', false, 'disableSaml2');

  const ideLinks = resolveStr('ide-links', 'ARC1_IDE_LINKS', 'off', 'ideLinks');
  if (ideLinks !== 'off' && ideLinks !== 'eclipse') {
    throw new Error(
      'ARC1_IDE_LINKS must be off or eclipse. VS Code navigation uses the local SAP ADT MCP resolver; remove old IDE destination mappings.',
    );
  }
  config.ideLinks = ideLinks;
  config.ideSystemId = resolveStr('ide-system-id', 'ARC1_IDE_SYSTEM_ID', '', 'ideSystemId');

  // ── Tool Mode ──────────────────────────────────────────────────────
  const toolMode = resolveStr('tool-mode', 'ARC1_TOOL_MODE', 'standard', 'toolMode');
  config.toolMode = (toolMode === 'hyperfocused' ? 'hyperfocused' : 'standard') as ServerConfig['toolMode'];
  const schemaNullableOptionals = resolveStr(
    'schema-nullable-optionals',
    'ARC1_SCHEMA_NULLABLE_OPTIONALS',
    DEFAULT_CONFIG.schemaNullableOptionals,
    'schemaNullableOptionals',
  );
  config.schemaNullableOptionals = parseNullableOptionalsMode(schemaNullableOptionals);

  // ── Extensions (FEAT-61) ───────────────────────────────────────────
  // CSV of absolute paths to extension plugins (local dirs/files, NOT npm names). Loaded at startup.
  const pluginsRaw = getFlag('plugins') ?? process.env.ARC1_PLUGINS;
  config.plugins = (pluginsRaw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  config.pluginToolScopes = parsePluginToolScopes(
    getFlag('plugin-tool-scopes') ?? process.env.ARC1_PLUGIN_TOOL_SCOPES ?? '',
  );
  if (
    Object.keys(config.pluginToolScopes).length > 0 &&
    !(config.xsuaaAuth && config.transport === 'http-streamable')
  ) {
    throw new Error(
      'ARC1_PLUGIN_TOOL_SCOPES requires SAP_XSUAA_AUTH=true and SAP_TRANSPORT=http-streamable: only an XSUAA token carries these scopes.',
    );
  }
  // Opt-in: let plugins execute ABAP classes/reports through ctx.run. Also needs allowWrites.
  config.allowPluginExecute = resolveBool(
    'allow-plugin-execute',
    'SAP_ALLOW_PLUGIN_EXECUTE',
    false,
    'allowPluginExecute',
  );
  // Opt-in: let plugin tools write (ctx.http.post/put/delete) to non-ADT (OData/ICF) paths. Also
  // needs allowWrites; ADT object writes are always refused (no package gate on this raw surface).
  config.allowPluginRawWrites = resolveBool(
    'allow-plugin-raw-writes',
    'SAP_ALLOW_PLUGIN_RAW_WRITES',
    false,
    'allowPluginRawWrites',
  );

  // ── Lint ───────────────────────────────────────────────────────────
  config.abaplintConfig = resolveOptionalStr('abaplint-config', 'SAP_ABAPLINT_CONFIG', 'abaplintConfig');
  config.lintBeforeWrite = resolveBool('lint-before-write', 'SAP_LINT_BEFORE_WRITE', true, 'lintBeforeWrite');
  config.checkBeforeWrite = resolveBool('check-before-write', 'SAP_CHECK_BEFORE_WRITE', false, 'checkBeforeWrite');

  // ── Cache ──────────────────────────────────────────────────────────
  const cacheMode = resolveStr('cache', 'ARC1_CACHE', 'auto', 'cacheMode');
  config.cacheMode = (
    ['memory', 'sqlite', 'none'].includes(cacheMode) ? cacheMode : 'auto'
  ) as ServerConfig['cacheMode'];
  config.cacheFile = resolveStr('cache-file', 'ARC1_CACHE_FILE', '.arc1-cache.db', 'cacheFile');

  // ── Concurrency ────────────────────────────────────────────────────
  const maxConcurrent = getFlag('max-concurrent') ?? process.env.ARC1_MAX_CONCURRENT;
  if (maxConcurrent) {
    const parsed = Number.parseInt(maxConcurrent, 10);
    config.maxConcurrent = Number.isNaN(parsed) || parsed < 1 ? 1 : parsed;
  }
  config.maxDataPreviewResponseBytes = resolvePositiveSafeInteger(
    'max-datapreview-response-bytes',
    'ARC1_MAX_DATAPREVIEW_RESPONSE_BYTES',
    DEFAULT_CONFIG.maxDataPreviewResponseBytes,
    'maxDataPreviewResponseBytes',
  );
  config.maxConcurrentDataResults = resolvePositiveSafeInteger(
    'max-concurrent-data-results',
    'ARC1_MAX_CONCURRENT_DATA_RESULTS',
    DEFAULT_CONFIG.maxConcurrentDataResults,
    'maxConcurrentDataResults',
  );

  // ── Rate limiting (Layer 1 + Layer 2) ──────────────────────────────
  // Both knobs accept a positive integer (requests per minute) or `0` to disable.
  // Malformed input → log warning, keep default. See docs_page/rate-limiting.md.
  const authRateLimitRaw = getFlag('auth-rate-limit') ?? process.env.ARC1_AUTH_RATE_LIMIT;
  if (authRateLimitRaw !== undefined) {
    const parsed = Number.parseInt(authRateLimitRaw, 10);
    if (Number.isNaN(parsed) || parsed < 0 || String(parsed) !== authRateLimitRaw.trim()) {
      logger.warn(
        `Invalid ARC1_AUTH_RATE_LIMIT='${authRateLimitRaw}' — expected positive integer or 0. Using default 20.`,
      );
    } else {
      config.authRateLimit = parsed;
      sources.authRateLimit =
        getFlag('auth-rate-limit') !== undefined ? { flag: '--auth-rate-limit' } : { env: 'ARC1_AUTH_RATE_LIMIT' };
    }
  } else {
    sources.authRateLimit = 'default';
  }

  const mcpHttpRateLimitRaw = process.env.ARC1_MCP_HTTP_RATE_LIMIT;
  if (mcpHttpRateLimitRaw !== undefined) {
    const parsed = Number.parseInt(mcpHttpRateLimitRaw, 10);
    if (Number.isNaN(parsed) || parsed < 0 || String(parsed) !== mcpHttpRateLimitRaw.trim()) {
      logger.warn(
        `Invalid ARC1_MCP_HTTP_RATE_LIMIT='${mcpHttpRateLimitRaw}' — expected positive integer or 0. Using the derived MCP HTTP limit.`,
      );
    } else {
      config.mcpHttpRateLimit = parsed;
      sources.mcpHttpRateLimit = { env: 'ARC1_MCP_HTTP_RATE_LIMIT' };
    }
  } else {
    sources.mcpHttpRateLimit = 'default';
  }

  const rateLimitRaw = getFlag('rate-limit') ?? process.env.ARC1_RATE_LIMIT;
  if (rateLimitRaw !== undefined) {
    const parsed = Number.parseInt(rateLimitRaw, 10);
    if (Number.isNaN(parsed) || parsed < 0 || String(parsed) !== rateLimitRaw.trim()) {
      logger.warn(
        `Invalid ARC1_RATE_LIMIT='${rateLimitRaw}' — expected positive integer or 0. Using default 0 (Layer 2 disabled).`,
      );
    } else {
      config.rateLimit = parsed;
      sources.rateLimit = getFlag('rate-limit') !== undefined ? { flag: '--rate-limit' } : { env: 'ARC1_RATE_LIMIT' };
    }
  } else {
    sources.rateLimit = 'default';
  }

  // ── CORS (browser-based MCP clients only) ──────────────────────────
  // Empty allowlist (the default) disables CORS. Native MCP clients don't need
  // this — only set when a browser UI calls /mcp directly.
  const originsRaw = getFlag('allowed-origins') ?? process.env.ARC1_ALLOWED_ORIGINS;
  if (originsRaw !== undefined) {
    config.allowedOrigins = originsRaw
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
    sources.allowedOrigins =
      getFlag('allowed-origins') !== undefined ? { flag: '--allowed-origins' } : { env: 'ARC1_ALLOWED_ORIGINS' };
  } else {
    sources.allowedOrigins = 'default';
  }

  const clientIpsFlag = getFlag('allowed-client-ips');
  const clientIpsRaw = clientIpsFlag ?? process.env.ARC1_ALLOWED_CLIENT_IPS;
  if (clientIpsRaw !== undefined) {
    const label = clientIpsFlag !== undefined ? '--allowed-client-ips' : 'ARC1_ALLOWED_CLIENT_IPS';
    config.allowedClientIps = parseAllowedClientIps(clientIpsRaw, label);
    sources.allowedClientIps = clientIpsFlag !== undefined ? { flag: label } : { env: label };
  } else {
    sources.allowedClientIps = 'default';
  }

  // ── Logging ────────────────────────────────────────────────────────
  config.logFile = resolveOptionalStr('log-file', 'ARC1_LOG_FILE', 'logFile');
  const logLevel = resolveStr('log-level', 'ARC1_LOG_LEVEL', 'info', 'logLevel');
  config.logLevel = (
    ['debug', 'info', 'warn', 'error'].includes(logLevel) ? logLevel : 'info'
  ) as ServerConfig['logLevel'];
  const logFormat = resolveStr('log-format', 'ARC1_LOG_FORMAT', 'text', 'logFormat');
  config.logFormat = (logFormat === 'json' ? 'json' : 'text') as ServerConfig['logFormat'];
  config.minimalErrors = resolveBool(
    'minimal-errors',
    'ARC1_MINIMAL_ERRORS',
    config.transport === 'http-streamable',
    'minimalErrors',
  );

  // ── Misc ───────────────────────────────────────────────────────────
  config.verbose = resolveBool('verbose', 'SAP_VERBOSE', false, 'verbose');
  if (config.verbose) config.logLevel = 'debug';

  // ── Startup Validation ─────────────────────────────────────────────
  validateConfig(config);

  return { config, sources };
}

/**
 * Thin wrapper around `resolveConfig` that returns only the config object.
 * Kept for callers that don't need per-field source attribution.
 */
export function parseArgs(args: string[]): ServerConfig {
  return resolveConfig(args).config;
}

/**
 * Validate configuration for internally consistent auth settings.
 * Fails fast at startup for invalid or dangerous config combinations.
 */
export function validateConfig(config: ServerConfig): void {
  if (config.ideSystemId && !SAP_SYSID_PATTERN.test(config.ideSystemId)) {
    throw new Error('ARC1_IDE_SYSTEM_ID must be the real three-character SAP SID (uppercase, starting with a letter).');
  }
  if (config.multiTargetEndpoints && config.ideSystemId && !config.targetId) {
    throw new Error('ARC1_IDE_SYSTEM_ID is single-target only; multi-target uses each destination sap-sysid.');
  }
  if (config.ideLinks === 'eclipse' && !config.multiTargetEndpoints && !config.ideSystemId) {
    throw new Error('ARC1_IDE_LINKS=eclipse requires ARC1_IDE_SYSTEM_ID for a single-target connection.');
  }

  // Fail at startup, not inside the shared client: the same condition as buildAdtConfig's forwardProxyFromEnv.
  if (config.url && !config.btpServiceKey && !config.btpServiceKeyFile && !process.env.SAP_BTP_DESTINATION) {
    void createForwardProxyDispatcher(config.insecure)?.close();
  }

  if (config.multiTargetAuthorization !== 'standard' && config.multiTargetAuthorization !== 'xsuaa-attribute') {
    throw new Error('ARC1_MULTI_TARGET_AUTHORIZATION must be standard or xsuaa-attribute.');
  }
  if (config.multiTargetAuthorization === 'xsuaa-attribute' && !config.multiTargetEndpoints) {
    throw new Error('ARC1_MULTI_TARGET_AUTHORIZATION=xsuaa-attribute requires ARC1_MULTI_TARGET_ENDPOINTS=true.');
  }
  if (config.userPackageAuthorization !== 'standard' && config.userPackageAuthorization !== 'xsuaa-attribute') {
    throw new Error('ARC1_USER_PACKAGE_AUTHORIZATION must be standard or xsuaa-attribute.');
  }
  if (config.userPackageAuthorization === 'xsuaa-attribute') {
    if (!config.xsuaaAuth) {
      throw new Error('ARC1_USER_PACKAGE_AUTHORIZATION=xsuaa-attribute requires SAP_XSUAA_AUTH=true.');
    }
    if (config.multiTargetEndpoints) {
      throw new Error(
        'ARC1_USER_PACKAGE_AUTHORIZATION=xsuaa-attribute is single-target only; it cannot be combined with ARC1_MULTI_TARGET_ENDPOINTS=true.',
      );
    }
  }
  // SAP client (MANDT) is a canonical 3-digit value (CHAR 3, range 000-999). SAP
  // does NOT zero-pad the sap-client URL parameter, so a 1-2 digit value like '10'
  // authenticates against a different (or non-existent) client and surfaces as a
  // confusing 401 — not an obvious config error. Fail fast with a clear hint instead.
  // Empty is skipped here: resolveConfig already substitutes the '100' default for it.
  if (config.client && !/^\d{3}$/.test(config.client)) {
    throw new Error(
      `Invalid SAP_CLIENT '${config.client}': must be a 3-digit SAP client (000-999). ` +
        `SAP does not pad the client number — write it with leading zeros, ` +
        `e.g. '010' for client 10 or '100' for client 100.`,
    );
  }

  if (config.multiTargetEndpoints) {
    if (config.transport !== 'http-streamable') {
      throw new Error('ARC1_MULTI_TARGET_ENDPOINTS=true requires SAP_TRANSPORT=http-streamable.');
    }
    if (!config.xsuaaAuth) {
      throw new Error('ARC1_MULTI_TARGET_ENDPOINTS=true requires SAP_XSUAA_AUTH=true.');
    }
    if (config.cacheMode !== 'none') {
      throw new Error('ARC1_MULTI_TARGET_ENDPOINTS=true requires ARC1_CACHE=none.');
    }
    if (config.toolMode !== 'standard') {
      throw new Error('ARC1_MULTI_TARGET_ENDPOINTS=true requires ARC1_TOOL_MODE=standard.');
    }
    if (config.uiMode !== 'off') {
      throw new Error('ARC1_MULTI_TARGET_ENDPOINTS=true requires ARC1_UI=off.');
    }
    if (config.plugins.length > 0) {
      throw new Error('ARC1_MULTI_TARGET_ENDPOINTS=true does not support ARC1_PLUGINS in v1.');
    }
    if (config.cookieFile || config.cookieString || config.ppAllowSharedCookies) {
      throw new Error(
        'ARC1_MULTI_TARGET_ENDPOINTS=true does not support shared cookies or SAP_PP_ALLOW_SHARED_COOKIES.',
      );
    }
    if (config.btpServiceKey || config.btpServiceKeyFile) {
      throw new Error('ARC1_MULTI_TARGET_ENDPOINTS=true requires BTP CF service bindings, not a BTP service key.');
    }
    if (config.url || config.username || config.password) {
      throw new Error(
        'ARC1_MULTI_TARGET_ENDPOINTS=true does not support a direct SAP_URL/SAP_USER/SAP_PASSWORD connection. Use BTP destinations; configure an optional single-target /mcp through SAP_BTP_DESTINATION.',
      );
    }
    if (config.rateLimit === 0) {
      console.error(
        '[warn] ARC1_RATE_LIMIT=0 leaves per-user MCP limiting disabled in multi-target mode. Set a value based on expected active users; 120/min is the recommended beta starting point.',
      );
    }
  }

  // This opt-in is evaluated only by the multi-target runtime. Keep startup nonfatal so an
  // administrator can stage the setting before enabling the feature, but make the no-op visible.
  if (config.multiTargetAllowBasicAuth && !config.multiTargetEndpoints) {
    console.error(
      '[warn] ARC1_MULTI_TARGET_ALLOW_BASIC_AUTH=true has no effect without ARC1_MULTI_TARGET_ENDPOINTS=true — ignoring the shared Basic opt-in.',
    );
  }

  if (config.oidcIssuer && !config.oidcAudience) {
    throw new Error(
      'SAP_OIDC_AUDIENCE is required when SAP_OIDC_ISSUER is set — ' +
        'audience validation prevents token confusion across services (RFC 9700 §2.3)',
    );
  }
  if (config.oidcAudience && !config.oidcIssuer) {
    throw new Error('SAP_OIDC_ISSUER is required when SAP_OIDC_AUDIENCE is set');
  }
  if (config.oidcScopes?.length && !config.oidcIssuer) {
    throw new Error(
      'SAP_OIDC_ISSUER is required when SAP_OIDC_SCOPES is set — scopes are only advertised in OIDC mode',
    );
  }

  // Inert, not dangerous — both strict-PP enforcement sites gate on ppEnabled. Warn instead
  // of crashing: an mtaext cannot unset a base mta.yaml property, so an override that turns
  // PP off strands SAP_PP_STRICT=true and a hard throw would brick the deployment.
  if (config.ppStrict && !config.ppEnabled) {
    console.error(
      '[warn] SAP_PP_STRICT=true has no effect without SAP_PP_ENABLED=true — ignoring strict mode. Set SAP_PP_ENABLED=true if you meant to enable principal propagation.',
    );
  }

  // The mirror-image stranding: an mtaext that turns XSUAA off and adds API keys, but leaves
  // the base SAP_PP_ENABLED/SAP_PP_STRICT stranded, passes validation (API keys satisfy
  // hasHttpAuth) and logs a healthy `per-user` scope while server.ts rejects every API-key
  // call for lacking a JWT. Loud at startup beats 100% of traffic failing silently.
  if (config.ppEnabled && config.ppStrictExplicit && config.ppStrict && config.apiKeys?.length) {
    console.error(
      '[warn] SAP_PP_STRICT=true rejects every non-JWT call, so the configured ARC1_API_KEYS clients cannot call any tool. Set SAP_PP_STRICT=false for mixed PP/API-key operation, or SAP_PP_ENABLED=false to run fully shared.',
    );
  }

  const hasHttpAuth = !!(config.apiKeys?.length || config.oidcIssuer || config.xsuaaAuth);
  if (config.transport === 'http-streamable' && !hasHttpAuth && !config.allowHttpNoAuth) {
    throw new Error(
      'HTTP transport requires ARC-1 authentication. Set ARC1_API_KEYS, SAP_OIDC_ISSUER/SAP_OIDC_AUDIENCE, or SAP_XSUAA_AUTH=true. ' +
        'For local/dev-only unauthenticated HTTP, set ARC1_ALLOW_HTTP_NO_AUTH=true explicitly.',
    );
  }

  if (config.transport === 'http-streamable') assertClientIpAllowlistPlatform(config.allowedClientIps);

  const hasCookieAuth = !!(config.cookieFile || config.cookieString);
  const hasBtpServiceKey = !!(config.btpServiceKey || config.btpServiceKeyFile);

  // Experimental local SAML bearer issuer. Fail closed on half-configured issuers; the feature is a
  // single-target, OIDC-only per-user path and must not combine with BTP-discovered targets.
  const samlIssuerFields = [config.samlIdpKeyFile, config.samlIdpCertFile, config.samlIdpIssuer, config.samlAudience];
  if (samlIssuerFields.some(Boolean)) {
    if (!samlIssuerFields.every(Boolean)) {
      throw new Error(
        'Local SAML bearer issuer needs all of SAP_PP_SAML_IDP_KEY_FILE, SAP_PP_SAML_IDP_CERT_FILE, SAP_PP_SAML_ISSUER and SAP_PP_SAML_AUDIENCE.',
      );
    }
    if (!config.samlNameIdClaim) {
      throw new Error('Local SAML bearer issuer requires SAP_PP_SAML_NAMEID_CLAIM to be set explicitly.');
    }
    if (!config.ppEnabled) {
      throw new Error(
        'SAP_PP_SAML_IDP_KEY_FILE requires SAP_PP_ENABLED=true — the assertion is only issued for principal propagation.',
      );
    }
    if (!config.oidcIssuer) {
      throw new Error(
        'SAP_PP_SAML_IDP_KEY_FILE requires SAP_OIDC_ISSUER/SAP_OIDC_AUDIENCE — the NameID is taken from a verified OIDC token.',
      );
    }
    if (config.multiTargetEndpoints || config.xsuaaAuth) {
      throw new Error(
        'SAP_PP_SAML_IDP_KEY_FILE is a single-target OIDC path; it cannot combine with multi-target mode or XSUAA.',
      );
    }
    if (!config.url) {
      throw new Error(
        'SAP_PP_SAML_IDP_KEY_FILE requires SAP_URL — the local issuer connects to the SAP system directly.',
      );
    }
  }

  if (config.ppEnabled && hasCookieAuth && !config.ppAllowSharedCookies) {
    throw new Error(
      'SAP_PP_ENABLED=true is incompatible with SAP_COOKIE_FILE / SAP_COOKIE_STRING — shared cookies would leak into per-user requests. ' +
        'If you genuinely need both, set SAP_PP_ALLOW_SHARED_COOKIES=true (cookies will be used only for the shared client, not for per-user PP requests).',
    );
  }

  if (hasBtpServiceKey && hasCookieAuth) {
    throw new Error(
      'SAP_BTP_SERVICE_KEY is incompatible with SAP_COOKIE_FILE / SAP_COOKIE_STRING — pick one SAP auth method.',
    );
  }

  if (hasBtpServiceKey && config.ppEnabled) {
    throw new Error(
      'SAP_BTP_SERVICE_KEY (BTP ABAP) is incompatible with SAP_PP_ENABLED=true — BTP ABAP Environment is single-tenant OAuth and does not support principal propagation.',
    );
  }

  if (config.disableSaml2 && config.systemType === 'btp') {
    console.error(
      '[warn] SAP_DISABLE_SAML=true on a BTP system usually breaks login — BTP ABAP and S/4HANA Public Cloud require SAML. Continuing because you explicitly set this, but check docs/enterprise-auth.md if login starts failing.',
    );
  }

  // Normal resolveConfig() already parses this fail-fast; keep the guard for tests and hand-built configs.
  if (!['auto', 'on', 'off'].includes(config.schemaNullableOptionals)) {
    throw new Error('Invalid ARC1_SCHEMA_NULLABLE_OPTIONALS value: expected auto, on, or off');
  }

  if (config.insecure) {
    console.error(
      '[warn] SAP_INSECURE=true disables SAP TLS certificate verification. Use only in isolated development, and prefer NODE_EXTRA_CA_CERTS for internal CAs.',
    );
  }

  if (config.dcrSigningSecret && !config.xsuaaAuth) {
    console.error(
      '[warn] ARC1_DCR_SIGNING_SECRET is set but SAP_XSUAA_AUTH=false — the secret is unused. Unset it to reduce attack surface, or enable XSUAA OAuth proxy mode (SAP_XSUAA_AUTH=true).',
    );
  }

  // Gated on HTTP transport: XSUAA/DCR is inert on stdio, and the CLI runs
  // validateConfig per invocation — an ungated warn would spam every command.
  if (config.transport === 'http-streamable' && config.xsuaaAuth && !config.dcrSigningSecret) {
    console.error(
      '[warn] SAP_XSUAA_AUTH=true without ARC1_DCR_SIGNING_SECRET — DCR client_ids are signed with the XSUAA clientsecret, so a redeploy that recreates the service binding (MTA cf deploy, rebind) invalidates every cached client_id and forces all VS Code/Copilot/Eclipse users to re-auth. Set a durable secret: cf set-env <app> ARC1_DCR_SIGNING_SECRET "$(openssl rand -base64 48)".',
    );
  }

  if (config.transport === 'stdio' && config.uiMode === 'web') {
    throw new Error('ARC1_UI=web requires SAP_TRANSPORT=http-streamable. Use ARC1_UI=local for stdio clients.');
  }

  const hasAdminApiKey = config.apiKeys?.some((entry) => entry.profile === 'admin') ?? false;
  if (config.uiMode === 'web' && !(hasAdminApiKey || config.oidcIssuer || config.xsuaaAuth)) {
    throw new Error(
      'ARC1_UI=web requires HTTP authentication: set ARC1_API_KEYS with an admin key, SAP_OIDC_ISSUER/SAP_OIDC_AUDIENCE, or SAP_XSUAA_AUTH=true.',
    );
  }

  if (config.uiMode === 'local' && !isLoopbackAddr(config.uiAddr)) {
    throw new Error(
      `ARC1_UI=local must bind to a loopback address, got '${config.uiAddr}'. Use ARC1_UI=web with HTTP transport for network-exposed deployments.`,
    );
  }
}

function isLoopbackAddr(addr: string): boolean {
  if (/^\d+$/.test(addr)) return true;
  const host = addr.includes(':') ? addr.split(':')[0] : addr;
  return host === 'localhost' || host === '::1' || host.startsWith('127.') || host === '';
}
