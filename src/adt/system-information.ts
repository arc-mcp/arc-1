import { DataResponseBudget } from './data-result-context.js';
import type { AdtHttpClient } from './http.js';
import { throwIfRequestCancelled } from './http-deadline.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';

/** Read the ABAP user from the current ADT session. Older backends may lack this resource. */
export async function getSystemInformationUser(
  http: AdtHttpClient,
  safety: SafetyConfig,
  signal?: AbortSignal,
): Promise<string | undefined> {
  checkOperation(safety, OperationType.Read, 'GetSystemInformation');
  let user: unknown;
  try {
    const response = await http.get(
      '/sap/bc/adt/core/http/systeminformation',
      { Accept: 'application/vnd.sap.adt.core.http.systeminformation.v1+json' },
      {
        signal,
        auditPath: 'system-information',
        responseBudget: new DataResponseBudget(16 * 1024, 'system-information', true),
        suppressNotFoundLog: true,
      },
    );
    user = JSON.parse(response.body)?.userName;
  } catch {
    // Let callers use their existing fallback when the read is unavailable or unparseable.
  }
  throwIfRequestCancelled({ signal });
  return typeof user === 'string' ? user.trim() || undefined : undefined;
}
