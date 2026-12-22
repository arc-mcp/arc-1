/** Single-target retry of a startup feature probe that did not complete (#1482). */

import { AdtApiError } from '../adt/errors.js';
import { isLocalOnlyToolCall, needsFeatureProbe } from '../handlers/local-only.js';

const COOLDOWN_MS = 60_000;
/** Calls wait for the retry, offline lint too, so a slow SAP system must not hold them for long. */
const MAX_WAIT_MS = 10_000;

/**
 * `loginCanRecover`: false for the shared credentials, which stay the same until a restart. When SAP rejects
 * those, the calls waiting for SAP fail with that 401. Otherwise the call goes on with unknown facts.
 */
export type FeatureProbeRetry = (
  toolName: string,
  args: Record<string, unknown>,
  loginCanRecover: boolean,
  probe: (deadline: number) => Promise<void>,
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
      wait = probe(Date.now() + MAX_WAIT_MS)
        .catch((err) => {
          if (!loginCanRecover && err instanceof AdtApiError && err.statusCode === 401) rejectedLogin = err;
        })
        .finally(() => {
          wait = undefined;
          notBefore = performance.now() + COOLDOWN_MS;
        });
    }
    await wait;
    // SAP counts every rejected password toward locking the user, so the call must not send it again.
    if (rejectedLogin && !loginCanRecover && !isLocalOnlyToolCall(toolName, args)) throw rejectedLogin;
  };
}
