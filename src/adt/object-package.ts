import type { AdtClient } from './client.js';
import { AdtApiError, isNotFoundError } from './errors.js';
import type { AdtResponse } from './http.js';
import type { AdtRequestOptions } from './http-deadline.js';
import { assertCanonicalAdtObjectUri } from './path-safety.js';

/** Read the package from an existing ADT object's own metadata. */
export async function readObjectPackage(
  client: Pick<AdtClient, 'http'>,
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
    // 7.50 repeats an old 404 for the exact URL for about a minute (#1261). ADT ignores the extra
    // parameter, so this reads the same object, but SAP has to answer from its current state.
    const newUrl = `${uri}${uri.includes('?') ? '&' : '?'}_=${crypto.randomUUID()}`;
    response = await client.http.get(newUrl, headers, options).catch((retryError: unknown) => {
      if (!isNotFoundError(retryError)) throw retryError;
      error.notFoundMayBeReplayed = false; // SAP has just confirmed it.
      throw error;
    });
  }
  const packageRefMatch = response.body.match(/adtcore:packageRef[^>]*adtcore:name="([^"]*)"/);
  if (packageRefMatch?.[1]) return packageRefMatch[1];
  // Contained objects (such as FUNC) can carry the package on the container instead.
  const containerRefMatch = response.body.match(/adtcore:containerRef[^>]*adtcore:packageName="([^"]*)"/);
  return containerRefMatch?.[1] ?? '';
}
