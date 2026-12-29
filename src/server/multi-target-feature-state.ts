/** Authorization-safe, success-only feature state for discovered targets and embedded hosts. */
import { createHash } from 'node:crypto';
import { hasCompletedFeatureProbe } from '../handlers/feature-cache.js';

const probeFlights = new Map<string, { caller: string | undefined; promise: Promise<void> }>();

/** One probe at a time per target. A waiting identity may still need to fill missing facts. */
export async function ensureMultiTargetFeatureProbe(
  target: string | undefined,
  identity: string | undefined,
  probe: (caller: string | undefined) => Promise<void>,
): Promise<void> {
  if (!target) return;
  // PP supplies its verified credential, embed its host user. Never retain either value.
  const caller = identity ? createHash('sha256').update(identity).digest('base64url') : undefined;
  while (!hasCompletedFeatureProbe(target, caller)) {
    const current = probeFlights.get(target);
    if (current) {
      if (current.caller === caller) return current.promise;
      // A login failure under a different credential says nothing about this caller.
      await current.promise.catch(() => undefined);
      continue;
    }
    const promise = probe(caller);
    probeFlights.set(target, { caller, promise });
    try {
      return await promise;
    } finally {
      probeFlights.delete(target);
    }
  }
}
