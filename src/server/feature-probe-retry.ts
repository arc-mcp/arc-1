/** Single-target retry of a startup feature probe that did not complete (#1482). */

import { AdtApiError } from '../adt/errors.js';

const COOLDOWN_MS = 60_000;
/** Offline lint waits for a retry too, so a SAP system that never answers must not hold a call for long. */
const MAX_WAIT_MS = 10_000;

/** `loginCanRecover`: false for the shared credentials, which stay the same until a restart. */
export type FeatureProbeRetry = (
  probe: (loginDeadline: number) => Promise<void>,
  loginCanRecover: boolean,
) => Promise<void>;

/**
 * One instance per process, because HTTP builds an MCP Server per request. `allowed` settles once the
 * startup probe has ended. Callers share one flight, and a retry that failed starts a cooldown.
 * Never rejects: the call goes on with unknown facts.
 */
export function createFeatureProbeRetry(allowed: Promise<boolean>, isComplete: () => boolean): FeatureProbeRetry {
  let ready = false;
  let sharedLoginRejected = false;
  let notBefore = 0;
  let wait: Promise<void> | undefined;
  allowed.then(
    (value) => {
      ready = value;
    },
    () => undefined,
  );
  return async (probe, loginCanRecover) => {
    if (!ready || isComplete() || (sharedLoginRejected && !loginCanRecover)) return;
    if (!wait) {
      if (performance.now() < notBefore) return;
      // One wait per retry: after MAX_WAIT_MS later calls pass straight through, and a late answer still counts.
      wait = new Promise((resolve) => {
        const timer = setTimeout(resolve, MAX_WAIT_MS);
        void probe(Date.now() + MAX_WAIT_MS)
          .catch((err) => {
            // SAP counts every rejected password toward locking the user, so one is enough.
            if (!loginCanRecover && err instanceof AdtApiError && err.statusCode === 401) sharedLoginRejected = true;
          })
          .finally(() => {
            clearTimeout(timer);
            wait = undefined;
            notBefore = performance.now() + COOLDOWN_MS;
            resolve();
          });
      });
    }
    await wait;
  };
}
