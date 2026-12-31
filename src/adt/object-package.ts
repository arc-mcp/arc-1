import { XMLValidator } from 'fast-xml-parser';
import type { AdtClient } from './client.js';
import { AdtApiError, isNotFoundError } from './errors.js';
import type { AdtResponse } from './http.js';
import type { AdtRequestOptions } from './http-deadline.js';
import { ADT_ROOT_PATH, assertCanonicalAdtObjectUri } from './path-safety.js';
import { RELATION_OBJECTS } from './relation-objects.js';
import { parseXml } from './xml-parser.js';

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
    // Retry only object roots whose XML identity we can verify against the requested URI.
    const path = uri.split('?', 1)[0]!;
    const slash = path.lastIndexOf('/');
    const collection = path.slice(ADT_ROOT_PATH.length, slash);
    const spec = RELATION_OBJECTS.find((entry) => entry.resolve === 'path' && entry.path === collection);
    const expectedName = decodeURIComponent(path.slice(slash + 1)).toUpperCase();
    if (!spec || !expectedName) throw error;

    // 7.50 repeats an old 404 for the exact URL for about a minute (#1261). ADT ignores the extra
    // parameter, so this reads the same object, but SAP has to answer from its current state.
    const newUrl = `${uri}${uri.includes('?') ? '&' : '?'}_=${crypto.randomUUID()}`;
    const { body } = await client.http.get(newUrl, headers, options).catch((retryError: unknown) => {
      if (!isNotFoundError(retryError)) throw retryError;
      error.notFoundMayBeReplayed = false; // SAP has just confirmed it.
      throw error;
    });
    if (XMLValidator.validate(body) !== true) throw error;
    const parsed = parseXml(body);
    if (Object.keys(parsed).some((key) => key !== '?xml' && key !== spec.metadataRoot)) throw error;
    const root = parsed[spec.metadataRoot] as Record<string, unknown> | undefined;
    const name = root?.['@_name'];
    const version = root?.['@_version'];
    const ref = root?.packageRef as Record<string, unknown> | undefined;
    const pkg = ref?.['@_name'];
    const container = root?.containerRef as Record<string, unknown> | undefined;
    if (
      root?.['@_type'] !== spec.native ||
      typeof name !== 'string' ||
      name.toUpperCase() !== expectedName ||
      (version !== 'active' && version !== 'inactive') ||
      typeof pkg !== 'string' ||
      !pkg.trim() ||
      (ref?.['@_packageName'] ?? pkg) !== pkg ||
      Array.isArray(container) ||
      (container?.['@_packageName'] ?? pkg) !== pkg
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
