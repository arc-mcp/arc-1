/**
 * Process-wide cache of probed SAP feature status + ADT discovery MIME map.
 *
 * The single home of this mutable module state, keyed by destination so one
 * process can serve multiple SAP systems (multi-destination mode). The default
 * key ('') is used in single-destination mode — the historical behavior.
 *
 * Readers usually omit the key argument: it is resolved from the request
 * context (AsyncLocalStorage), which dispatch populates per tool call. Public
 * SID/client target IDs take precedence over legacy internal destination names.
 * Writers (startup/first-request probes and shared-client live-relations discovery fallback) pass
 * the destination explicitly when configured.
 */

import type { ResolvedFeatures } from '../adt/types.js';
import { getCurrentContext } from '../server/context.js';

interface FeatureStore {
  features: Partial<ResolvedFeatures> | undefined;
  discovery: Map<string, string[]>;
  probeComplete: boolean;
  // Only for partial probes. These opaque keys suppress duplicate work, never grant access.
  partialProbeCallers?: Set<string>;
}

const MAX_PARTIAL_PROBE_CALLERS = 256;
const AUTH_FAILURE = /(authorization|auth failure|forbidden|\b401\b|\b403\b)/i;
const FEATURE_KEYS = ['hana', 'abapGit', 'gcts', 'rap', 'ui5', 'transport', 'ui5repo', 'flp'] as const;
// Non-ADT endpoints can respond independently of the caller's ADT access.
const ADT_FEATURE_KEYS = ['hana', 'abapGit', 'rap', 'ui5', 'transport'] as const;

/** Key for single-target mode. Multi-target feature state uses the public SID/client ID. */
const DEFAULT_KEY = '';

const stores = new Map<string, FeatureStore>();

function storeFor(destination?: string): FeatureStore {
  const context = getCurrentContext();
  const key = destination ?? context?.target ?? context?.destination ?? DEFAULT_KEY;
  let store = stores.get(key);
  if (!store) {
    store = { features: undefined, discovery: new Map(), probeComplete: false };
    stores.set(key, store);
  }
  return store;
}

/** Reset cached features across all destinations (for testing) */
export function resetCachedFeatures(): void {
  stores.clear();
}

/** Forget one destination, so a later client under the same key probes again. */
export function deleteCachedFeatures(destination: string): void {
  stores.delete(destination);
}

/** Install a completed probe directly, or clear it (also used by test fixtures). */
export function setCachedFeatures(features: Partial<ResolvedFeatures> | undefined, destination?: string): void {
  const store = storeFor(destination);
  store.features = features;
  store.probeComplete = features !== undefined;
  store.partialProbeCallers = undefined;
}

/** Get cached features (for tool definition adaptation) */
export function getCachedFeatures(destination?: string): Partial<ResolvedFeatures> | undefined {
  return storeFor(destination).features;
}

/** Without a caller, report system probe status. With one, check whether this identity still needs a turn. */
export function hasCompletedFeatureProbe(destination?: string, caller?: string): boolean {
  const store = storeFor(destination);
  if (caller && store.partialProbeCallers) return store.partialProbeCallers.has(caller);
  return store.probeComplete;
}

/** Config-only probes stay retryable. Dropped authorization facts leave work for other identities. */
export function cacheProbedFeatures(
  features: Partial<ResolvedFeatures>,
  perUser: boolean,
  destination?: string,
  caller?: string,
): void {
  const conclusive = cacheFeatureEvidence(features, perUser, destination);
  const store = storeFor(destination);
  // A retry can consist entirely of denials. Remember that caller without sharing the denials.
  if (features.releaseProbePending || (!conclusive && !store.partialProbeCallers)) return;
  store.probeComplete = true;
  // Recheck after merging evidence: another identity may already have confirmed the capability.
  // An inconclusive retry (e.g. 503) must not mark a previously missing feature complete.
  const partial =
    perUser &&
    FEATURE_KEYS.some(
      (key) => !store.features?.[key] && (store.partialProbeCallers || AUTH_FAILURE.test(features[key]?.message ?? '')),
    );
  if (!partial) {
    store.partialProbeCallers = undefined;
    return;
  }
  const callers = (store.partialProbeCallers ??= new Set<string>());
  if (!caller) return;
  callers.add(caller);
  if (callers.size > MAX_PARTIAL_PROBE_CALLERS) callers.delete(callers.values().next().value!);
}

/** Share safe facts and report whether they can complete this identity's full probe. */
export function cacheFeatureEvidence(
  features: Partial<ResolvedFeatures>,
  perUser: boolean,
  destination?: string,
): boolean {
  const evidence = { ...features };
  delete evidence.releaseProbePending;
  for (const key of FEATURE_KEYS) {
    const status = evidence[key];
    if (
      status?.mode === 'auto' &&
      !status.available &&
      (/network error|not probed|cannot determine/i.test(status.message ?? '') ||
        (perUser && AUTH_FAILURE.test(status.message ?? '')))
    )
      delete evidence[key];
  }
  if (perUser) delete evidence.authProbe;
  if (evidence.textSearch && !evidence.textSearch.available && !evidence.textSearch.unsupported)
    delete evidence.textSearch;
  if (!evidence.discoveryMap?.size) delete evidence.discoveryMap;
  if (Object.values(evidence).some((value) => value !== undefined)) {
    const store = storeFor(destination);
    store.features = { ...store.features, ...evidence };
    if (evidence.discoveryMap) store.discovery = evidence.discoveryMap;
  }
  return !!(
    evidence.textSearch?.available ||
    evidence.discoveryMap ||
    evidence.abapRelease ||
    evidence.systemTypeSource === 'probe' ||
    // One shared identity may retain its denials; PP needs positive ADT evidence.
    (!perUser && (evidence.textSearch || FEATURE_KEYS.some((key) => evidence[key]?.mode === 'auto'))) ||
    ADT_FEATURE_KEYS.some((key) => evidence[key]?.mode === 'auto' && evidence[key]?.available)
  );
}

/** Set validated ADT discovery capability hints (never object data or authorization results). */
export function setCachedDiscovery(map: Map<string, string[]>, destination?: string): void {
  storeFor(destination).discovery = map;
}

/** Get cached ADT discovery capability hints. */
export function getCachedDiscovery(destination?: string): Map<string, string[]> {
  return storeFor(destination).discovery;
}

/** True/false if the ADT /ddic/tables endpoint is advertised by discovery; undefined if not probed. */
export function isTablesEndpointAvailable(destination?: string): boolean | undefined {
  const store = storeFor(destination);
  const map = store.features?.discoveryMap ?? store.discovery;
  if (!map || map.size === 0) return undefined;
  return map.has('/sap/bc/adt/ddic/tables');
}

/**
 * True/false if the ADT /ddic/tabletypes endpoint is advertised by discovery; undefined if not probed.
 * Live-verified absent on NW 7.50 (404 + not in discovery) and present on S/4 758 + ABAP 816 (FEAT-65).
 */
export function isTableTypesEndpointAvailable(destination?: string): boolean | undefined {
  const store = storeFor(destination);
  const map = store.features?.discoveryMap ?? store.discovery;
  if (!map || map.size === 0) return undefined;
  return map.has('/sap/bc/adt/ddic/tabletypes');
}

/** True/false if the ADT lock-object (ENQU) collection is advertised by discovery; undefined if not probed. */
export function isLockObjectsEndpointAvailable(destination?: string): boolean | undefined {
  const store = storeFor(destination);
  const map = store.features?.discoveryMap ?? store.discovery;
  if (!map || map.size === 0) return undefined;
  return map.has('/sap/bc/adt/ddic/lockobjects/sources');
}

/** True/false if the ADT BAdI-implementation (ENHO/XHB) collection is advertised by discovery; undefined if not probed. */
export function isEnhoXhbEndpointAvailable(destination?: string): boolean | undefined {
  const store = storeFor(destination);
  const map = store.features?.discoveryMap ?? store.discovery;
  if (!map || map.size === 0) return undefined;
  return map.has('/sap/bc/adt/enhancements/enhoxhb');
}

/**
 * True/false if the ADT /ddic/domains endpoint is advertised by discovery; undefined if not probed.
 * Live-verified absent on NW 7.50 (404 + not in discovery, on both a dev-edition and a real
 * ECC EhP8 7.50 SP31 system) and present on S/4 758 + ABAP 816.
 */
export function isDomainsEndpointAvailable(destination?: string): boolean | undefined {
  const store = storeFor(destination);
  const map = store.features?.discoveryMap ?? store.discovery;
  if (!map || map.size === 0) return undefined;
  return map.has('/sap/bc/adt/ddic/domains');
}

/**
 * True/false if the ADT /packages endpoint is advertised by discovery; undefined if not probed.
 * The whole resource is absent before 7.52 — even a GET of an existing package 404s there.
 */
export function isPackagesEndpointAvailable(destination?: string): boolean | undefined {
  const store = storeFor(destination);
  const map = store.features?.discoveryMap ?? store.discovery;
  if (!map || map.size === 0) return undefined;
  return map.has('/sap/bc/adt/packages');
}

/** True when the probed system is BTP ABAP Environment. */
export function isBtpSystem(destination?: string): boolean {
  return storeFor(destination).features?.systemType === 'btp';
}
