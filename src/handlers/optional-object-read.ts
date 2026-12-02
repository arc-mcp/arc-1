import { XMLValidator } from 'fast-xml-parser';
import type { AdtClient } from '../adt/client.js';
import { DataResponseBudget } from '../adt/data-result-context.js';
import { AdtApiError } from '../adt/errors.js';
import { type RequestDeadlineOptions, throwIfRequestCancelled } from '../adt/http-deadline.js';
import { RequestAttemptBudget } from '../adt/request-attempt-budget.js';
import { checkOperation, OperationType } from '../adt/safety.js';
import { parseXml } from '../adt/xml-parser.js';
import { getCurrentContext } from '../server/context.js';
import { isActionDenied } from '../server/deny-actions.js';
import type { ServerConfig } from '../server/types.js';
import { getCachedFeatures } from './feature-cache.js';
import { objectUrlForType } from './object-types.js';
import { errorResult, textResult } from './shared.js';

type OptionalObjectType = 'DDLX' | 'SKTD';

const ATOM_FEED_MEDIA_TYPE = 'application/atom+xml;type=feed';
const ATOM_NAMESPACE = 'http://www.w3.org/2005/Atom';
const ATOM_PAGING_RELATION = /^(?:http:\/\/www\.iana\.org\/assignments\/relation\/)?(?:first|last|next|prev|previous)$/;
const RESPONSE_LIMIT = 64 * 1024;
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function nativeRoot(xml: string, rootName: string, namespaceAttribute: string, namespace: string) {
  if (!xml || xml.length > RESPONSE_LIMIT || xml.includes('<!') || XMLValidator.validate(xml) !== true)
    return undefined;
  const document = parseXml(xml, false, true);
  if (Object.keys(document).length !== 1) return undefined;
  const root = record(document[rootName]);
  return root?.[namespaceAttribute] === namespace ? root : undefined;
}

function messageText(node: unknown): string | undefined {
  if (typeof node === 'string') return node;
  const message = record(node);
  if (!message || Object.keys(message).some((key) => key !== '#text' && key !== '@_lang')) return undefined;
  return typeof message['#text'] === 'string' ? message['#text'] : undefined;
}

/** One native exception with its own direct property set. Details and repeated keys are inconclusive. */
function nativeNotFound(error: AdtApiError) {
  try {
    const root = nativeRoot(
      error.responseBody ?? '',
      'exc:exception',
      '@_xmlns:exc',
      'http://www.sap.com/abapxml/types/communicationframework',
    );
    if (!root || Object.keys(root).length !== 6) return undefined;
    const namespace = record(root.namespace);
    const type = record(root.type);
    if (!namespace || Object.keys(namespace).length !== 1 || namespace['@_id'] !== 'com.sap.adt') return undefined;
    if (!type || Object.keys(type).length !== 1 || type['@_id'] !== 'ExceptionResourceNotFound') return undefined;
    const message = messageText(root.message);
    if (!message || message !== messageText(root.localizedMessage)) return undefined;

    const properties = new Map<string, string>();
    if (root.properties === '') return { message, properties };
    const container = record(root.properties);
    if (!container || Object.keys(container).length !== 1 || container.entry === undefined) return undefined;
    const entries = Array.isArray(container.entry) ? container.entry : [container.entry];
    for (const value of entries) {
      const entry = record(value);
      if (!entry || Object.keys(entry).length !== 2) return undefined;
      const key = entry['@_key'];
      const text = entry['#text'];
      if (
        typeof key !== 'string' ||
        !/^T100KEY-(?:ID|NO|V[1-4])$/.test(key) ||
        typeof text !== 'string' ||
        !text ||
        properties.has(key)
      )
        return undefined;
      properties.set(key, text);
    }
    return { message, properties };
  } catch {
    return undefined;
  }
}

function isUnresolvedRoute(message: string, path: string): boolean {
  const resource =
    /^Resource\s+(\S+) does not exist\.$/i.exec(message)?.[1] ??
    /^Ressource\s+(\S+) existiert nicht$/i.exec(message)?.[1];
  // 750 uses a 50-character T100 slot for the resource path but omits the message key.
  return resource !== undefined && resource.toLowerCase() === path.slice(0, 50).toLowerCase();
}

function supplementalReadOptions(request: RequestDeadlineOptions) {
  return {
    ...request,
    auditPath: 'optional-object-absence',
    noReplay: true,
    attemptBudget: new RequestAttemptBudget(1),
    responseBudget: new DataResponseBudget(RESPONSE_LIMIT, 'optional-object-absence', true),
    suppressNotFoundLog: true,
  };
}

function atomChildren(node: Record<string, unknown>, localName: string, parent?: Record<string, unknown>): unknown[] {
  const children: unknown[] = [];
  for (const [name, value] of Object.entries(node)) {
    const separator = name.indexOf(':');
    if (name.startsWith('@_') || separator !== name.lastIndexOf(':') || name.slice(separator + 1) !== localName)
      continue;
    const declaration = separator === -1 ? '@_xmlns' : `@_xmlns:${name.slice(0, separator)}`;
    for (const child of Array.isArray(value) ? value : [value]) {
      if ((record(child)?.[declaration] ?? node[declaration] ?? parent?.[declaration]) === ATOM_NAMESPACE) {
        children.push(child);
      }
    }
  }
  return children;
}

function atomText(fields: unknown[]): string | undefined {
  if (fields.length !== 1) return undefined;
  const [field] = fields;
  if (typeof field === 'string') return field;
  const leaf = record(field);
  if (!leaf || Object.keys(leaf).some((key) => key !== '#text' && !key.startsWith('@_'))) return undefined;
  if (leaf['@_type'] !== undefined && leaf['@_type'] !== 'text') return undefined;
  return typeof leaf['#text'] === 'string' ? leaf['#text'] : undefined;
}

function componentFeedRelease(feed: Record<string, unknown>): string | undefined {
  // Another page in either direction could carry SAP_CLOUD. This check reads only one page.
  const isPaged = atomChildren(feed, 'link').some((link) => {
    const relation = record(link)?.['@_rel'];
    return typeof relation === 'string' && ATOM_PAGING_RELATION.test(relation);
  });
  if (isPaged) return undefined;

  const components = new Map<string, string>();
  for (const child of atomChildren(feed, 'entry')) {
    const entry = record(child);
    if (!entry) return undefined;
    const name = atomText(atomChildren(entry, 'id', feed))?.toUpperCase();
    const title = atomText(atomChildren(entry, 'title', feed));
    if (!name || !title || components.has(name)) return undefined;
    components.set(name, title);
  }
  if (components.has('SAP_ABA') && !components.has('SAP_CLOUD')) {
    return /^([0-9]{3});/.exec(components.get('SAP_BASIS') ?? '')?.[1];
  }
  return undefined;
}

async function installedOnPremRelease(client: AdtClient, request: RequestDeadlineOptions): Promise<string | undefined> {
  try {
    const response = await client.http.get(
      '/sap/bc/adt/system/components',
      { Accept: ATOM_FEED_MEDIA_TYPE },
      supplementalReadOptions(request),
    );
    if (
      response.statusCode !== 200 ||
      !/^application\/atom\+xml(?:\s*;|$)/i.test(response.headers['content-type'] ?? '')
    )
      return undefined;
    const feed = nativeRoot(response.body, 'atom:feed', '@_xmlns:atom', ATOM_NAMESPACE);
    if (feed) return componentFeedRelease(feed);
  } catch {
    // Unavailable components evidence leaves the response inconclusive. Preserve cancellation below.
    throwIfRequestCancelled({ signal: request.signal });
  }
  return undefined;
}

async function confirmsAbsence(
  client: AdtClient,
  path: string,
  type: OptionalObjectType,
  name: string,
  request: RequestDeadlineOptions,
): Promise<boolean> {
  // The version-list handler checks Workbench existence after authorizing the same object.
  try {
    await client.http.get(`${path}/versions`, { Accept: ATOM_FEED_MEDIA_TYPE }, supplementalReadOptions(request));
    throwIfRequestCancelled({ signal: request.signal });
    return false;
  } catch (error) {
    throwIfRequestCancelled({ signal: request.signal });
    if (!(error instanceof AdtApiError) || !error.isNotFound || error.sapCacheControl !== '+0') return false;
    const properties = nativeNotFound(error)?.properties;
    return (
      properties?.size === 4 &&
      properties.get('T100KEY-ID') === 'WB_VERSIONING' &&
      properties.get('T100KEY-NO') === '001' &&
      properties.get('T100KEY-V1') === type &&
      properties.get('T100KEY-V2')?.toUpperCase() === name.toUpperCase()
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
  config?: Pick<ServerConfig, 'denyActions' | 'systemType'>,
) {
  if (!(error instanceof AdtApiError) || !error.isNotFound) throw error;
  const objectPath = objectUrlForType(type, name);
  const readPath = type === 'DDLX' ? `${objectPath}/source/main` : objectPath;
  if (error.path.split('?', 1)[0] !== readPath) throw error;

  const diagnostic = nativeNotFound(error);
  const properties = diagnostic?.properties;
  const isRouteCandidate =
    diagnostic !== undefined && diagnostic.properties.size === 0 && isUnresolvedRoute(diagnostic.message, readPath);
  const isAbsenceCandidate =
    properties?.size === 3 &&
    properties.get('T100KEY-ID') === 'SWB_TOOL' &&
    properties.get('T100KEY-NO') === (type === 'DDLX' ? '027' : '025') &&
    properties.get('T100KEY-V1')?.toUpperCase() === name.toUpperCase();
  const denyActions = [...client.safety.denyActions, ...(config?.denyActions ?? [])];
  if (
    (isRouteCandidate || (isAbsenceCandidate && !isActionDenied('SAPRead', 'VERSIONS', denyActions))) &&
    !isActionDenied('SAPRead', 'COMPONENTS', denyActions) &&
    config?.systemType !== 'btp' &&
    getCachedFeatures()?.systemType !== 'btp'
  ) {
    checkOperation(client.safety, OperationType.Read, 'QualifyOptionalObjectRead');
    const request = { deadline: Date.now() + 5000, signal: getCurrentContext()?.signal };
    // A selected-client component GET has provenance the general feature cache and parser ETag lack.
    const release = await installedOnPremRelease(client, request);
    throwIfRequestCancelled({ signal: request.signal });
    if (isRouteCandidate && release === '750') {
      return errorResult(
        `SAP could not route this ${type} read. Check whether the ${type} ADT collection is available on the current SAP connection.`,
      );
    }
    if (
      isAbsenceCandidate &&
      (release === '758' || release === '816') &&
      (await confirmsAbsence(client, readPath, type, name, request))
    ) {
      const label = type === 'DDLX' ? 'metadata extension (DDLX)' : 'Knowledge Transfer Document (SKTD)';
      return textResult(`No ${label} found for "${name}".`);
    }
  }

  return errorResult(
    `SAP returned HTTP 404 while reading the ${version} version of ${type} "${name}". ARC-1 could not confirm whether the object exists.`,
  );
}
