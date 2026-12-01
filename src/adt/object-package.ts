import type { AdtClient } from './client.js';
import { AdtApiError } from './errors.js';
import type { AdtResponse } from './http.js';
import type { AdtRequestOptions } from './http-deadline.js';
import { assertCanonicalAdtObjectUri } from './path-safety.js';
import { parseXml } from './xml-parser.js';

/** Read the package from an existing ADT object's own metadata. */
export async function readObjectPackage(
  client: Pick<AdtClient, 'http' | 'searchObject'>,
  objectUrl: string,
  accept?: string,
  options?: AdtRequestOptions,
): Promise<string> {
  // Server-driven objects can require a specific media type. Parameters on that type
  // select nothing here and can give a 406 on-premises (verified for SRVB on 7.58/8.16).
  const bareAccept = accept?.split(';')[0]?.trim();
  const headers = bareAccept ? { Accept: bareAccept } : undefined;
  const uri = assertCanonicalAdtObjectUri(objectUrl);
  let response: AdtResponse;
  try {
    response = await client.http.get(uri, headers, options);
  } catch (error) {
    if (!(error instanceof AdtApiError && error.notFoundMayBeReplayed)) throw error;
    const encodedName = /^\/sap\/bc\/adt\/programs\/programs\/([^/?]+)$/.exec(uri)?.[1];
    if (!encodedName) throw error;

    // A genuinely absent program would leave a cached 404 at both URLs. Only try the
    // inactive view once repository search confirms the program exists.
    const expectedName = decodeURIComponent(encodedName).toUpperCase();
    const matches = await client.searchObject(expectedName, 2, 'PROG/P', options).catch((searchError: unknown) => {
      // Some SAP roles can maintain a program but cannot search the repository.
      // Keep the original metadata error so those callers get the cache-expiry hint.
      if (searchError instanceof AdtApiError && searchError.isForbidden) throw error;
      throw searchError;
    });
    if (!matches.some((match) => match.objectType === 'PROG/P' && match.objectName.toUpperCase() === expectedName)) {
      throw error;
    }

    // Only the program's own metadata authorizes its package. After activation,
    // SAP can return the active metadata through the inactive view.
    const alternate = await client.http.get(`${uri}?version=inactive`, headers, options);
    const program = parseXml(alternate.body).abapProgram as Record<string, unknown> | undefined;
    const packageRef = program?.packageRef as Record<string, unknown> | undefined;
    const pkg = packageRef?.['@_name'];
    const name = program?.['@_name'];
    const version = program?.['@_version'];
    if (
      program?.['@_type'] !== 'PROG/P' ||
      typeof name !== 'string' ||
      name.toUpperCase() !== expectedName ||
      (version !== 'active' && version !== 'inactive') ||
      typeof pkg !== 'string' ||
      !pkg.trim()
    ) {
      throw error;
    }
    return pkg;
  }
  const packageRefMatch = response.body.match(/adtcore:packageRef[^>]*adtcore:name="([^"]*)"/);
  if (packageRefMatch?.[1]) return packageRefMatch[1];
  // Contained objects (such as FUNC) can carry the package on the container instead.
  const containerRefMatch = response.body.match(/adtcore:containerRef[^>]*adtcore:packageName="([^"]*)"/);
  return containerRefMatch?.[1] ?? '';
}
