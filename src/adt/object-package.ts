import type { AdtClient } from './client.js';
import { AdtSafetyError } from './errors.js';
import type { AdtResponse } from './http.js';
import type { AdtRequestOptions } from './http-deadline.js';
import { retryCachedMiss } from './object-read.js';
import { assertCanonicalAdtObjectUri } from './path-safety.js';
import { parseServerDrivenMetadata } from './xml-parser.js';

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
    response = await retryCachedMiss(error, client.http, uri, headers, options);
    // Keep the program recovery contract: only a saved copy of the requested program can override a 404.
    const program = /^\/sap\/bc\/adt\/programs\/programs\/([^/?]+)(?:\?|$)/i.exec(uri)?.[1];
    if (program) {
      const meta = parseServerDrivenMetadata(response.body, 'abapProgram');
      if (
        meta.type !== 'PROG/P' ||
        meta.name.toUpperCase() !== decodeURIComponent(program).toUpperCase() ||
        (meta.version !== 'active' && meta.version !== 'inactive') ||
        !meta.package?.trim()
      ) {
        throw new AdtSafetyError('Cannot verify the package from the returned program metadata.');
      }
      return meta.package;
    }
  }
  const packageRefMatch = response.body.match(/adtcore:packageRef[^>]*adtcore:name="([^"]*)"/);
  if (packageRefMatch?.[1]) return packageRefMatch[1];
  // Contained objects (such as FUNC) can carry the package on the container instead.
  const containerRefMatch = response.body.match(/adtcore:containerRef[^>]*adtcore:packageName="([^"]*)"/);
  return containerRefMatch?.[1] ?? '';
}
