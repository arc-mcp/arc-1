import { XMLValidator } from 'fast-xml-parser';
import type { AdtClient } from './client.js';
import { AdtApiError, AdtSafetyError, isNotFoundError } from './errors.js';
import type { AdtResponse } from './http.js';
import type { AdtRequestOptions } from './http-deadline.js';
import { assertCanonicalAdtObjectUri } from './path-safety.js';
import { parseXml } from './xml-parser.js';

/** Only the requested, saved program's own package can authorize a write after a cached miss. */
function verifiedProgramPackage(xml: string, expectedName: string): string {
  const invalid = new AdtSafetyError('Cannot verify the package from the returned program metadata.');
  if (XMLValidator.validate(xml) !== true) throw invalid;
  const parsed = parseXml(xml);
  const program = parsed.abapProgram as Record<string, unknown> | undefined;
  const name = program?.['@_name'];
  const version = program?.['@_version'];
  const ref = program?.packageRef as Record<string, unknown> | undefined;
  const pkg = ref?.['@_name'];
  const container = program?.containerRef as Record<string, unknown> | undefined;
  if (
    Object.keys(parsed).some((key) => key !== '?xml' && key !== 'abapProgram') ||
    program?.['@_type'] !== 'PROG/P' ||
    typeof name !== 'string' ||
    name.toUpperCase() !== expectedName.toUpperCase() ||
    (version !== 'active' && version !== 'inactive') ||
    typeof pkg !== 'string' ||
    !pkg.trim() ||
    (ref?.['@_packageName'] ?? pkg) !== pkg ||
    Array.isArray(container) ||
    (container?.['@_packageName'] ?? pkg) !== pkg
  )
    throw invalid;
  return pkg;
}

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
    const program = /^\/sap\/bc\/adt\/programs\/programs\/([^/?]+)(?:\?|$)/i.exec(uri)?.[1];
    if (program) return verifiedProgramPackage(response.body, decodeURIComponent(program));
  }
  const packageRefMatch = response.body.match(/adtcore:packageRef[^>]*adtcore:name="([^"]*)"/);
  if (packageRefMatch?.[1]) return packageRefMatch[1];
  // Contained objects (such as FUNC) can carry the package on the container instead.
  const containerRefMatch = response.body.match(/adtcore:containerRef[^>]*adtcore:packageName="([^"]*)"/);
  return containerRefMatch?.[1] ?? '';
}
