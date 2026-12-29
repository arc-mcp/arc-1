/**
 * Feature detection for ARC-1.
 *
 * Probes SAP system capabilities to determine which optional features
 * are available (abapGit, RAP, UI5, Transport, HANA).
 *
 * Each feature can be:
 * - "auto": probe SAP system at startup, enable if available
 * - "on": force enabled (skip probe, fail if feature is used but unavailable)
 * - "off": force disabled (skip probe, hide related tools)
 *
 * The "safety network" concept: if a feature is "auto" and the probe
 * returns 404 (endpoint doesn't exist), the feature is gracefully
 * disabled. This prevents errors when connecting to older SAP systems.
 *
 * Probes inspect GET responses; some supported collections reject a bare GET.
 * Gateway failures do not establish whether a capability exists.
 */

import { Version } from '@abaplint/core';
import type { FeatureConfig, FeatureMode } from './config.js';
import { fetchDiscoveryDocument } from './discovery.js';
import { AdtApiError, AdtNetworkError } from './errors.js';
import type { AdtHttpClient, AdtRequestOptions } from './http.js';
import { parseReleaseNumber } from './release.js';
import type { AuthProbeResult, FeatureStatus, ResolvedFeatures, SystemType, TextSearchStatus } from './types.js';
import { parseInstalledComponents, parseSyntaxConfigurations } from './xml-parser.js';

/** Probe definition: which URL to check for each feature */
interface FeatureProbe {
  id: keyof FeatureConfig;
  endpoint: string;
  description: string;
}

const PROBES: FeatureProbe[] = [
  { id: 'hana', endpoint: '/sap/bc/adt/ddic/sysinfo/hanainfo', description: 'HANA database' },
  { id: 'abapGit', endpoint: '/sap/bc/adt/abapgit/repos', description: 'abapGit integration' },
  { id: 'gcts', endpoint: '/sap/bc/cts_abapvcs/system', description: 'gCTS (git-enabled CTS)' },
  { id: 'rap', endpoint: '/sap/bc/adt/ddic/ddl/sources', description: 'RAP/CDS development' },
  // Probe /objects, not the bare node — the bare /…/ui5-bsp path has no handler → 404 → false-disables BSP.
  { id: 'ui5', endpoint: '/sap/bc/adt/filestore/ui5-bsp/objects', description: 'UI5/Fiori BSP' },
  { id: 'transport', endpoint: '/sap/bc/adt/cts/transportrequests', description: 'CTS transport management' },
  { id: 'ui5repo', endpoint: '/sap/opu/odata/UI5/ABAP_REPOSITORY_SRV', description: 'UI5 ABAP Repository Deploy' },
  {
    id: 'flp',
    endpoint: '/sap/opu/odata/UI2/PAGE_BUILDER_CUST/',
    description: 'FLP customization (PAGE_BUILDER_CUST)',
  },
];

const AVAILABILITY_FAILURE_STATUSES = new Set([502, 503, 504]);

/** Per-feature probe outcome — `available` plus an optional human-readable reason. */
interface ProbeOutcome {
  available: boolean;
  /** Free-text diagnostic, surfaced via FeatureStatus.message when present. */
  reason?: string;
}

/** Resolve a single feature based on its mode */
function resolveFeature(mode: FeatureMode, probeOutcome: ProbeOutcome, id: string, description: string): FeatureStatus {
  if (mode === 'on') {
    return { id, available: true, mode: 'on', message: 'Forced on by configuration' };
  }
  if (mode === 'off') {
    return { id, available: false, mode: 'off', message: 'Disabled by configuration' };
  }
  // auto
  const baseMessage = probeOutcome.available
    ? `${description} is available`
    : `${description} is ${id === 'hana' ? 'not confirmed' : 'not available'}`;
  const message = probeOutcome.reason ? `${baseMessage} — ${probeOutcome.reason}` : baseMessage;
  return {
    id,
    available: probeOutcome.available,
    mode: 'auto',
    message,
    probedAt: new Date().toISOString(),
  };
}

/** Check login before fan-out. Repeating a rejected password could lock the SAP user. */
async function probeDiscovery(client: AdtHttpClient, request?: AdtRequestOptions) {
  const discovery = await fetchDiscoveryDocument(client, request);
  if (discovery.loginError) throw discovery.loginError;
  return discovery;
}

async function probeEndpoint(client: AdtHttpClient, probe: FeatureProbe, request?: AdtRequestOptions) {
  try {
    await client.get(probe.endpoint, undefined, { ...request, probe: true });
    return classifyFeatureProbeStatus(probe.id, 200);
  } catch (err) {
    if (!(err instanceof AdtApiError)) return { id: probe.id, available: false, reason: 'network error' };
    if (err.statusCode < 400) {
      return { id: probe.id, available: false, reason: 'cannot determine availability from an invalid ADT response' };
    }
    return classifyFeatureProbeStatus(probe.id, err.statusCode);
  }
}

/** After a completed per-user probe, another caller can supply missing endpoint evidence. */
export async function probeMissingFeatures(
  client: AdtHttpClient,
  config: FeatureConfig,
  known: Partial<ResolvedFeatures>,
  request?: AdtRequestOptions,
): Promise<Partial<ResolvedFeatures>> {
  const missing = PROBES.filter(({ id }) => config[id] === 'auto' && !known[id]);
  // A 401 on a particular endpoint does not rule out access to the others.
  if (missing.length > 1) await probeDiscovery(client, request);
  const result: Partial<ResolvedFeatures> = {};
  await Promise.all(
    missing.map(async (probe) => {
      const outcome = await probeEndpoint(client, probe, request);
      result[probe.id] = resolveFeature('auto', outcome, probe.id, probe.description);
    }),
  );
  return result;
}

/**
 * Probe all features and return resolved status.
 *
 * Loads discovery first, then runs all other probes in parallel for speed. Throws when SAP rejects the login.
 * Gateway, authentication and network failures can leave availability undetermined.
 */
export async function probeFeatures(
  client: AdtHttpClient,
  config: FeatureConfig,
  systemTypeOverride?: string,
  request?: AdtRequestOptions,
): Promise<ResolvedFeatures> {
  // Only probe features that are in "auto" mode
  const probesToRun = PROBES.filter((p) => config[p.id] === 'auto');

  const discovery = await probeDiscovery(client, request);

  // Run feature probes + system detection + text search probe + auth probe in parallel
  const [probeResults, systemDetection, textSearchResult, authProbeResult] = await Promise.all([
    Promise.all(probesToRun.map((probe) => probeEndpoint(client, probe, request))),
    detectSystemFromComponents(client, request),
    probeTextSearch(client, request),
    probeAuthorization(client, request),
  ]);

  // Build result map keyed by feature id, carrying both availability and any diagnostic reason.
  const resultMap = new Map<string, ProbeOutcome>();
  for (const result of probeResults) {
    resultMap.set(result.id, { available: result.available, reason: result.reason });
  }

  // Components can prove the database independently of an unavailable hanainfo endpoint.
  // Preserve its diagnostic: authorization/network failures must not be called absence.
  if (!resultMap.get('hana')?.available && systemDetection.hasHana && config.hana === 'auto') {
    resultMap.set('hana', {
      available: true,
      reason: `inferred from installed components (hanainfo probe: ${resultMap.get('hana')?.reason ?? 'unconfirmed'})`,
    });
  }

  // NHI collections also exist on non-HANA systems (#932). Preserve them as context,
  // never as proof of the database when the endpoint and components do not confirm it.
  if (!resultMap.get('hana')?.available && discovery.nhiPresent && config.hana === 'auto') {
    const reason = resultMap.get('hana')?.reason;
    resultMap.set('hana', {
      available: false,
      reason: `${reason ? `${reason}; ` : ''}NHI workspace presence does not identify the database`,
    });
  }

  // Resolve all features
  const result: Record<string, FeatureStatus> = {};
  for (const probe of PROBES) {
    const mode = config[probe.id] ?? 'auto';
    const outcome = resultMap.get(probe.id) ?? { available: false };
    result[probe.id] = resolveFeature(mode, outcome, probe.id, probe.description);
  }

  const resolved = result as unknown as ResolvedFeatures;
  // Prefer SAP_BASIS from installed components. If that feed does not expose a
  // release, fall back to the ADT syntax configuration metadata.
  const release = systemDetection.abapRelease
    ? systemDetection
    : await detectReleaseFromSyntaxConfigurations(client, request);
  if (release.abapRelease) {
    resolved.abapRelease = release.abapRelease;
  } else if (systemDetection.releaseProbePending || release.releaseProbePending) {
    resolved.releaseProbePending = true;
  }
  // Apply system type: manual override takes precedence over auto-detection
  if (systemTypeOverride && systemTypeOverride !== 'auto') {
    resolved.systemType = systemTypeOverride as SystemType;
    resolved.systemTypeSource = 'config';
  } else if (systemDetection.systemType) {
    resolved.systemType = systemDetection.systemType;
    resolved.systemTypeSource = 'probe';
  }
  resolved.textSearch = textSearchResult;
  resolved.authProbe = authProbeResult;
  resolved.discoveryMap = discovery.map;
  return resolved;
}

/**
 * Map SAP_BASIS release string to the closest @abaplint/core Version.
 *
 * abaplint versions are additive — each version accepts all syntax from
 * previous versions plus new features. We map to the closest matching
 * version, falling back to Cloud (the superset) for unknown releases.
 *
 * SAP_BASIS release examples: "700", "702", "740", "750", "757", "758", "816"
 * The BTP ABAP Environment also reports a numeric SAP_BASIS (e.g. "919"), not "sap_btp". G-7.
 */
export function mapSapReleaseToAbaplintVersion(release: string): Version {
  const r = release.replace(/\D/g, ''); // strip non-digits ("750" → "750", "7.57" → "757")
  const num = Number.parseInt(r, 10);

  if (Number.isNaN(num)) return Version.Cloud;

  // `>= 758` intentionally also catches the 8xx scheme (816 = ABAP Platform 2025 / S/4HANA 2025;
  // SAP renumbered from 75x). abaplint's ceiling is v758, which is the correct *on-prem* lint
  // baseline — do NOT map on-prem 8xx to Version.Cloud: Cloud enforces ABAP-Cloud restrictions and
  // would false-positive on classic on-prem ABAP. Lint is advisory; activation is the definitive check.
  if (num >= 758) return Version.v758;
  if (num >= 757) return Version.v757;
  if (num >= 756) return Version.v756;
  if (num >= 755) return Version.v755;
  if (num >= 754) return Version.v754;
  if (num >= 753) return Version.v753;
  if (num >= 752) return Version.v752;
  if (num >= 751) return Version.v751;
  if (num >= 750) return Version.v750;
  // v740 has sub-versions in abaplint
  if (num >= 74008) return Version.v740sp08;
  if (num >= 74005) return Version.v740sp05;
  if (num >= 740) return Version.v740sp02;
  if (num >= 702) return Version.v702;
  return Version.v700;
}

/**
 * Highest SAP_BASIS release whose ABAP/CDS grammar `@abaplint/core` actually parses.
 * Must stay in sync with the `>= 758` ceiling branch in `mapSapReleaseToAbaplintVersion`:
 * when abaplint ships a newer grammar (e.g. a v759/816 release), bump both together.
 */
export const ABAPLINT_MAX_RELEASE = 758;

/**
 * True when the detected SAP_BASIS release is newer than abaplint's parser grammar
 * (e.g. ABAP Platform 2025 = 816). On such releases abaplint emits false-positive
 * `parser_error` / `cds_parser_error` on legitimate new syntax (CDS `define table entity`,
 * `READ TABLE ... WHERE`, RAP keywords, ...), because its grammar predates the release —
 * abaplint's `Cloud` target does not help either. Callers (pre-write lint) use this to
 * stop treating parse failures as blocking on such systems.
 *
 * Returns false when the release is unknown / non-numeric (a missing or unparseable value) — never
 * demote on missing data.
 */
export function isBeyondAbaplintCeiling(release?: string): boolean {
  const num = parseReleaseNumber(release);
  return num !== undefined && num > ABAPLINT_MAX_RELEASE;
}

/** Result of component-based system detection */
interface SystemDetection {
  abapRelease?: string;
  systemType?: SystemType;
  hasHana?: boolean;
  releaseProbePending?: boolean;
}

/**
 * Detect SAP_BASIS release and system type from installed components.
 *
 * System type detection:
 * - BTP ABAP Environment has `SAP_CLOUD` component (and no `SAP_ABA`)
 * - On-premise has `SAP_ABA` component (and no `SAP_CLOUD`)
 *
 * This reuses the same `/sap/bc/adt/system/components` call — zero extra HTTP requests.
 */
async function detectSystemFromComponents(
  client: AdtHttpClient,
  request?: AdtRequestOptions,
): Promise<SystemDetection> {
  try {
    const resp = await client.get(
      '/sap/bc/adt/system/components',
      { Accept: 'application/atom+xml;type=feed' },
      { ...request, probe: true },
    );
    if (resp.statusCode >= 400) return {};
    const components = parseInstalledComponents(resp.body);
    const basis = components.find((c) => c.name.toUpperCase() === 'SAP_BASIS');
    const systemType = detectSystemType(components);
    return {
      abapRelease: basis?.release || undefined,
      systemType,
      hasHana: detectHanaFromComponents(components),
    };
  } catch (err) {
    return unknownRelease(err);
  }
}

/** Neither a lost connection nor a gateway failure says anything about the release. */
function unknownRelease(err: unknown): SystemDetection {
  const pending =
    err instanceof AdtNetworkError || (err instanceof AdtApiError && AVAILABILITY_FAILURE_STATUSES.has(err.statusCode));
  return pending ? { releaseProbePending: true } : {};
}

/**
 * Fallback release detection via ADT syntax configurations.
 *
 * Used when `/sap/bc/adt/system/components` does not expose a SAP_BASIS
 * release. The Standard ABAP language entry (`version="X"`) carries the parser
 * release in its link `etag` attribute, e.g. `etag="757"`.
 */
async function detectReleaseFromSyntaxConfigurations(
  client: AdtHttpClient,
  request?: AdtRequestOptions,
): Promise<SystemDetection> {
  try {
    const resp = await client.get(
      '/sap/bc/adt/abapsource/syntax/configurations',
      { Accept: 'application/vnd.sap.adt.syntaxconfigurations+xml' },
      { ...request, probe: true },
    );
    if (resp.statusCode >= 400) return {};
    const configs = parseSyntaxConfigurations(resp.body);
    return { abapRelease: configs.find((c) => c.version === 'X')?.etag || undefined };
  } catch (err) {
    return unknownRelease(err);
  }
}

/**
 * SAP_BASIS as the feature probe reads it, for callers that need the release when the probe could not
 * read it (for example a startup probe under a restricted technical user). Never throws.
 */
export async function detectAbapRelease(
  client: AdtHttpClient,
  request?: AdtRequestOptions,
): Promise<string | undefined> {
  if (request?.signal?.aborted) return undefined;
  const release = (await detectSystemFromComponents(client, request)).abapRelease;
  if (release || request?.signal?.aborted) return release;
  return (await detectReleaseFromSyntaxConfigurations(client, request)).abapRelease;
}

/**
 * Detect HANA DB presence from installed software components (exported for testing).
 *
 * Rules (any match → HANA):
 * 1. Component name contains `HDB` or `HANA` (e.g. `HDB`, `HANA_XS`) — direct DB indicator,
 *    typically present on Suite-on-HANA systems.
 * 2. Component name starts with `S4` (e.g. `S4CORE`, `S4FND`, `S4CEXT`) — S/4HANA is
 *    HANA-only, and `S4` is SAP's reserved prefix for S/4HANA software components.
 *    On S/4HANA 2021+ the core component is `S4FND`, not `S4CORE`.
 * 3. Component name `BW4CORE` — BW/4HANA is also HANA-only.
 * 4. ABAP Environment identity: SAP_BASIS + SAP_CLOUD, without SAP_ABA. Its database
 *    is ABAP-managed HANA Cloud; a configured BTP mode alone is not evidence.
 *
 * DB release info is intentionally not surfaced: only HDB-named components carry a
 * meaningful release; S4/BW4CORE releases describe the ABAP stack, not the DB.
 */
export function detectHanaFromComponents(components: Array<{ name: string }>): boolean {
  const names = new Set(components.map((component) => component.name.toUpperCase()));
  if (names.has('SAP_BASIS') && names.has('SAP_CLOUD') && !names.has('SAP_ABA')) return true;
  for (const c of components) {
    const name = c.name.toUpperCase();
    if (/HDB|HANA/.test(name)) return true;
    if (/^S4[A-Z]/.test(name)) return true;
    if (name === 'BW4CORE') return true;
  }
  return false;
}

/**
 * Detect system type from installed components (exported for testing).
 * Returns 'btp' if SAP_CLOUD is present, 'onprem' for other nonempty lists, or unknown.
 */
export function detectSystemType(
  components: Array<{ name: string; release: string; description: string }>,
): SystemType | undefined {
  if (components.length === 0) return undefined;
  const hasSapCloud = components.some((c) => c.name.toUpperCase() === 'SAP_CLOUD');
  return hasSapCloud ? 'btp' : 'onprem';
}

/**
 * Probe text search (source_code) availability with a real request.
 *
 * Unlike GET-based feature probes, this does a real GET to detect auth,
 * SICF, and framework errors that HEAD doesn't surface.
 *
 * It hits the dedicated `textsearch/support` sub-resource rather than running
 * an actual search: it answers the same question, costs no repository scan
 * (measured ~300 ms vs. seconds for a real query), and cannot be mistaken for
 * a search that legitimately found nothing. The `db` selector is part of the
 * advertised support template; an explicit empty value asks about source search.
 */
export async function probeTextSearch(client: AdtHttpClient, request?: AdtRequestOptions): Promise<TextSearchStatus> {
  try {
    await client.get('/sap/bc/adt/repository/informationsystem/textsearch/support?db=', undefined, {
      ...request,
      probe: true,
    });
    return { available: true };
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'statusCode' in err) {
      const apiError = err as { statusCode: number; responseBody?: unknown };
      return classifyTextSearchError(
        apiError.statusCode,
        typeof apiError.responseBody === 'string' ? apiError.responseBody : undefined,
      );
    }
    return { available: false, reason: `Network error — no response from the textsearch endpoint${netDetail(err)}.` };
  }
}

/** The text-search support resource uses 403 for two different outcomes:
 *
 * - a real authorization failure; and
 * - the stable SAP backend response SADT_REST/020 ("The action is not supported").
 *
 * SAP ADT's own `AdtRisTextSearchService.isSupported()` catches the latter as
 * `ResourceForbiddenException` and returns false. Preserve that distinction so
 * users are not sent to SU53/PFCG for a feature that is disabled server-side. */
function unsupportedTextSearchMessage(statusCode: number, responseBody?: string): string | undefined {
  if (![403, 500].includes(statusCode) || !responseBody) return undefined;
  const properties = AdtApiError.extractProperties(responseBody);
  const messageId = (properties['T100KEY-ID'] ?? properties['T100KEY-MSGID'] ?? '').toUpperCase();
  const messageNumber = properties['T100KEY-NO'] ?? properties['T100KEY-MSGNO'] ?? '';
  if (statusCode === 403 && messageId === 'SADT_REST' && messageNumber.padStart(3, '0') === '020')
    return 'SADT_REST 020';
  if (statusCode === 500 && messageId === 'SRIS_SEARCH' && messageNumber.padStart(3, '0') === '006')
    return 'SRIS_SEARCH 006';
  return undefined;
}

export function classifyTextSearchError(statusCode: number, responseBody?: string): TextSearchStatus {
  const unsupportedMessage = unsupportedTextSearchMessage(statusCode, responseBody);
  if (unsupportedMessage) {
    return {
      available: false,
      unsupported: true,
      reason: `Source code search is not supported by this SAP backend (${unsupportedMessage}).`,
    };
  }

  switch (statusCode) {
    case 401:
    case 403:
      return {
        available: false,
        reason: 'User lacks authorization for source code search (check S_ADT_RES authorization object).',
      };
    case 404:
      return {
        available: false,
        unsupported: true,
        reason:
          'The textsearch endpoint is not available on this system — ADT answered "No suitable resource found". ' +
          'This is the generic reply for any URI the ADT handler does not map, so confirm the collection is ' +
          'missing from /sap/bc/adt/discovery before asking Basis to activate anything in SICF.',
      };
    case 500:
      return { available: false, reason: 'Search framework error (component BC-DWB-AIE) — check SAP Note 3605050.' };
    case 501:
      return {
        available: false,
        unsupported: true,
        reason: 'Not implemented — source code search requires SAP_BASIS >= 7.51.',
      };
    default:
      return { available: false, reason: `textsearch returned HTTP ${statusCode}.` };
  }
}

/** Why a probe got no HTTP response: timeout, else undici's error code. Never its text, which can name hosts. */
function netDetail(err: unknown): string {
  if (!(err instanceof AdtNetworkError)) return '';
  const why = err.isTimeout ? 'timeout' : err.lowLevelCause?.code;
  return why ? ` (${why})` : '';
}

/**
 * Probe basic SAP authorization at startup.
 *
 * Lightweight read-only probes to check if the configured SAP user has
 * search and transport access. Results are logged at info/warn level —
 * missing authorization is informational, not a server error.
 *
 * Does NOT probe write operations (too risky — would modify state).
 */
export async function probeAuthorization(client: AdtHttpClient, request?: AdtRequestOptions): Promise<AuthProbeResult> {
  const [searchResult, transportResult] = await Promise.all([
    probeSearchAccess(client, request),
    probeTransportAccess(client, request),
  ]);

  return {
    searchAccess: searchResult.available,
    searchReason: searchResult.reason,
    transportAccess: transportResult.available,
    transportReason: transportResult.reason,
  };
}

async function probeSearchAccess(
  client: AdtHttpClient,
  request?: AdtRequestOptions,
): Promise<{ available: boolean; reason?: string }> {
  try {
    const resp = await client.get(
      '/sap/bc/adt/repository/informationsystem/search?operation=quickSearch&query=CL_ABAP_*&maxResults=1',
      undefined,
      { ...request, probe: true },
    );
    if (resp.statusCode < 400) {
      return { available: true };
    }
    return classifyAuthProbeError(resp.statusCode, 'search');
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'statusCode' in err) {
      return classifyAuthProbeError((err as { statusCode: number }).statusCode, 'search');
    }
    return { available: false, reason: `Network error — no response from the search endpoint${netDetail(err)}.` };
  }
}

async function probeTransportAccess(
  client: AdtHttpClient,
  request?: AdtRequestOptions,
): Promise<{ available: boolean; reason?: string }> {
  try {
    const resp = await client.get('/sap/bc/adt/cts/transportrequests?user=__PROBE__', undefined, {
      ...request,
      probe: true,
    });
    if (resp.statusCode < 400) {
      return { available: true };
    }
    return classifyAuthProbeError(resp.statusCode, 'transport');
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'statusCode' in err) {
      return classifyAuthProbeError((err as { statusCode: number }).statusCode, 'transport');
    }
    return { available: false, reason: `Network error — no response from the transport endpoint${netDetail(err)}.` };
  }
}

/**
 * Classify the HTTP status of a single feature-probe request into `{ available, reason? }`.
 *
 * Decision table:
 * - **2xx** → endpoint exists and we got a clean response → available.
 * - **400, 405, 500 and other unlisted errors (including 429)** → retain availability evidence. Some registered
 *   SAP collections reject a bare GET with these statuses (e.g. `/ddic/ddl/sources`).
 * - **401** → request was rejected by ICM/SICF before authorization could even run.
 *   This carries NO signal about endpoint existence — could be missing creds, expired
 *   session, wrong client, etc. Reporting `available: true` here would be a lie on
 *   any system where auth is misconfigured. Classify as unavailable.
 * - **403** → endpoint exists, but the user lacks the specific authorization to use it.
 *   From the caller's perspective the feature is unusable, so report unavailable —
 *   matches `classifyAuthProbeError` semantics for textSearch / authProbe.
 * - **404** → ICF service not activated, endpoint not registered → unavailable.
 * - **502, 503, 504** → availability is undetermined; do not cache as positive evidence.
 *
 * Exported for testing.
 */
export function classifyFeatureProbeStatus(
  id: string,
  statusCode: number,
): { id: string; available: boolean; reason?: string } {
  if (statusCode >= 200 && statusCode < 300) {
    return { id, available: true };
  }
  if (statusCode === 401) {
    return { id, available: false, reason: 'auth failure (401) — cannot determine availability' };
  }
  if (statusCode === 403) {
    return { id, available: false, reason: 'forbidden (403) — endpoint exists but user lacks authorization' };
  }
  if (statusCode === 404) {
    return { id, available: false, reason: 'endpoint not found (404) — ICF service not activated' };
  }
  if (AVAILABILITY_FAILURE_STATUSES.has(statusCode)) {
    return {
      id,
      available: false,
      reason: `gateway or availability failure (${statusCode}) — cannot determine availability`,
    };
  }
  // Preserve the compatibility assumption for other request-shape/server errors.
  return { id, available: true };
}

export function classifyAuthProbeError(
  statusCode: number,
  probeType: 'search' | 'transport',
): { available: boolean; reason?: string } {
  if (statusCode === 401 || statusCode === 403) {
    if (probeType === 'search') {
      return {
        available: false,
        reason: 'User lacks authorization for object search (check S_ADT_RES authorization object).',
      };
    }
    return {
      available: false,
      reason: 'User lacks authorization for transport management (check S_TRANSPRT authorization object).',
    };
  }
  if (statusCode === 404) {
    return {
      available: false,
      reason: `${probeType} ICF service not activated in SICF.`,
    };
  }
  return { available: false, reason: `${probeType} probe returned HTTP ${statusCode}.` };
}

/** Get features without probing (for offline/test scenarios) */
export function resolveWithoutProbing(config: FeatureConfig): ResolvedFeatures {
  const result: Record<string, FeatureStatus> = {};
  const descriptions: Record<string, string> = {
    hana: 'HANA database',
    abapGit: 'abapGit integration',
    gcts: 'gCTS (git-enabled CTS)',
    rap: 'RAP/CDS development',
    ui5: 'UI5/Fiori BSP',
    transport: 'CTS transport management',
    ui5repo: 'UI5 ABAP Repository Deploy',
    flp: 'FLP customization (PAGE_BUILDER_CUST)',
  };

  for (const [id, mode] of Object.entries(config)) {
    result[id] = resolveFeature(
      mode as FeatureMode,
      // Without probing, "auto" defaults to unavailable. No probe ran, so no reason to surface.
      { available: mode === 'on' },
      id,
      descriptions[id] ?? id,
    );
  }

  return result as unknown as ResolvedFeatures;
}
