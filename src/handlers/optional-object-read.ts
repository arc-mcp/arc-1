import type { AdtClient } from '../adt/client.js';
import { DataResponseBudget } from '../adt/data-result-context.js';
import { AdtApiError, extractExceptionType } from '../adt/errors.js';
import { detectAbapRelease } from '../adt/features.js';
import { parseReleaseNumber } from '../adt/release.js';
import { RequestAttemptBudget } from '../adt/request-attempt-budget.js';
import { checkOperation, OperationType } from '../adt/safety.js';
import { getCurrentContext } from '../server/context.js';
import { isActionDenied } from '../server/deny-actions.js';
import { getCachedFeatures } from './feature-cache.js';
import { objectUrlForType } from './object-types.js';
import { errorResult, textResult } from './shared.js';

type OptionalObjectType = 'DDLX' | 'SKTD';

function isUnresolvedRoute(body: string, path: string): boolean {
  const message = AdtApiError.extractCleanMessage(body);
  const resource =
    /^Resource\s+(\S+) does not exist\.$/i.exec(message)?.[1] ??
    /^Ressource\s+(\S+) existiert nicht$/i.exec(message)?.[1];
  // 750 uses a 50-character T100 slot for the resource path but omits the message key.
  return resource !== undefined && resource.toLowerCase() === path.slice(0, 50).toLowerCase();
}

async function confirmsAbsence(
  client: AdtClient,
  path: string,
  type: OptionalObjectType,
  name: string,
  configuredRelease: string | undefined,
): Promise<boolean> {
  if (isActionDenied('SAPRead', 'VERSIONS', client.safety.denyActions)) return false;
  const deadline = Date.now() + 5000;
  const signal = getCurrentContext()?.signal;
  const release = parseReleaseNumber(
    getCachedFeatures()?.abapRelease ??
      configuredRelease ??
      (await detectAbapRelease(client.http, { deadline, signal, retryTransientErrors: false })),
  );
  if (release !== 758 && release !== 816) return false;

  // The version-list handler checks Workbench existence after authorizing the same object.
  checkOperation(client.safety, OperationType.Read, 'ConfirmOptionalObjectAbsence');
  try {
    await client.http.get(
      `${path}/versions`,
      { Accept: 'application/atom+xml;type=feed' },
      {
        auditPath: 'optional-object-absence',
        deadline,
        signal,
        noReplay: true,
        attemptBudget: new RequestAttemptBudget(1),
        responseBudget: new DataResponseBudget(64 * 1024, 'optional-object-absence', true),
        suppressNotFoundLog: true,
      },
    );
    return false;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (!(error instanceof AdtApiError) || !error.isNotFound || error.notFoundMayBeReplayed) return false;
    const body = error.responseBody ?? '';
    const properties = AdtApiError.extractProperties(body);
    return (
      extractExceptionType(body) === 'ExceptionResourceNotFound' &&
      properties['T100KEY-ID'] === 'WB_VERSIONING' &&
      properties['T100KEY-NO'] === '001' &&
      properties['T100KEY-V1'] === type &&
      properties['T100KEY-V2']?.toUpperCase() === name.toUpperCase()
    );
  }
}

/** Separate the exact DDLX/SKTD read route, a confirmed absence, and an inconclusive 404. */
export async function optionalObjectReadError(
  client: AdtClient,
  type: OptionalObjectType,
  name: string,
  version: 'active' | 'inactive',
  error: unknown,
  configuredRelease: string | undefined,
) {
  if (!(error instanceof AdtApiError) || !error.isNotFound) throw error;
  const objectPath = objectUrlForType(type, name);
  const readPath = type === 'DDLX' ? `${objectPath}/source/main` : objectPath;
  if (error.path.split('?', 1)[0] !== readPath) throw error;

  const body = error.responseBody ?? '';
  if (extractExceptionType(body) === 'ExceptionResourceNotFound') {
    const properties = AdtApiError.extractProperties(body);
    if (!properties['T100KEY-ID'] && isUnresolvedRoute(body, readPath)) {
      return errorResult(
        `SAP could not route this ${type} read. Check whether the ${type} ADT collection is available on the current SAP connection.`,
      );
    }
    if (
      properties['T100KEY-ID'] === 'SWB_TOOL' &&
      properties['T100KEY-NO'] === (type === 'DDLX' ? '027' : '025') &&
      properties['T100KEY-V1']?.toUpperCase() === name.toUpperCase() &&
      (await confirmsAbsence(client, readPath, type, name, configuredRelease))
    ) {
      const label = type === 'DDLX' ? 'metadata extension (DDLX)' : 'Knowledge Transfer Document (SKTD)';
      return textResult(`No ${label} found for "${name}".`);
    }
  }

  return errorResult(
    `SAP returned HTTP 404 while reading the ${version} version of ${type} "${name}". ARC-1 could not confirm whether the object exists.`,
  );
}
