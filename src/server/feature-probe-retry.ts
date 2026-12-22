/** Single-target retry of a startup feature probe that did not complete (#1482). */

import { AdtApiError } from '../adt/errors.js';
import { isLocalOnlyToolCall, needsFeatureProbe } from '../handlers/local-only.js';

const COOLDOWN_MS = 60_000;
/** Offline lint waits for a retry too, so a SAP system that never answers must not hold a call for long. */
const MAX_WAIT_MS = 10_000;

/**
 * `loginCanRecover`: false for the shared credentials, which stay the same until a restart. When SAP rejects
 * those, the calls waiting for SAP fail with that 401. Otherwise the call goes on with unknown facts.
 */
export type FeatureProbeRetry = (
  toolName: string,
  args: Record<string, unknown>,
  loginCanRecover: boolean,
  probe: (loginDeadline: number) => Promise<void>,
) => Promise<void>;

/**
 * One instance per process, because HTTP builds an MCP Server per request. `allowed` settles once the
 * startup probe has ended. Callers share one flight, and a retry that failed starts a cooldown.
 */
export function createFeatureProbeRetry(allowed: Promise<boolean>, isComplete: () => boolean): FeatureProbeRetry {
  let ready = false;
  let rejectedLogin: AdtApiError | undefined;
  let notBefore = 0;
  let wait: Promise<void> | undefined;
  allowed.then(
    (value) => {
      ready = value;
    },
    () => undefined,
  );
  return async (toolName, args, loginCanRecover, probe) => {
    if (!ready || isComplete() || !needsFeatureProbe(toolName, args) || (rejectedLogin && !loginCanRecover)) return;
    if (!wait) {
      if (performance.now() < notBefore) return;
      // One wait per retry: after MAX_WAIT_MS later calls pass straight through, and a late answer still counts.
      wait = new Promise((resolve) => {
        const timer = setTimeout(resolve, MAX_WAIT_MS);
        void probe(Date.now() + MAX_WAIT_MS)
          .catch((err) => {
            if (!loginCanRecover && err instanceof AdtApiError && err.statusCode === 401) rejectedLogin = err;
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
    // SAP counts every rejected password toward locking the user, so the call must not send it again.
    if (rejectedLogin && !loginCanRecover && !isLocalOnlyToolCall(toolName, args)) throw rejectedLogin;
  };
}
