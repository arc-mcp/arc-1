/**
 * Transport of Copies (request type T): target value help and the SE09 "Include Objects" operation.
 *
 * A Transport of Copies has no tasks; its objects sit on the request itself. ARC-1 creates one through
 * `createTransportWithTarget(..., 'T')` and fills it here with the organizer's `addobjectfromrequest`
 * user action, which runs SAP's `TR_COPY_COMM` for the source number. Verified live on SAP_BASIS 7.58 SP02.
 */

import { AdtApiError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { checkOperation, checkTransport, OperationType, type SafetyConfig } from './safety.js';
import {
  CTS_CONTENT_TYPE_ORGANIZER,
  CTS_NAMESPACE_TM,
  collectAllNamedNodes,
  directChildren,
  getTransport,
  parseTransportList,
  transportObject,
} from './transport.js';
import type { TransportObject, TransportTarget, TransportTask } from './types.js';
import { escapeXmlAttr, parseNamedItems, parseXml } from './xml-parser.js';

const RELEASED = new Set(['R', 'N']);
const sameId = (left: string, right: string) => left.trim().toUpperCase() === right.trim().toUpperCase();
const objectKey = (o: TransportObject) => `${o.pgmid} ${o.type} ${o.name}`.toUpperCase();
// PGMID CORR rows are CTS history records (CORR RELE for a released task, CORR MERG for a copy), not objects.
// SAP does not copy them, so they never count as expected or missing (verified live on 7.58).
const isObject = (o: TransportObject) => o.pgmid.toUpperCase() !== 'CORR';

/**
 * List the targets SAP offers for a Transport of Copies: TMS target groups first, then systems.
 *
 * The target value help returns consolidation targets unless `requestType=T` is sent. With it,
 * `targetType=group` returns the TMS target groups (names such as `/GROUP/`) and `targetType=system`
 * the TMS systems, both unfiltered; without `targetType` the two lists are merged and indistinguishable,
 * so ARC-1 asks for each kind separately. Read-only; does not require `allowTransportWrites`.
 */
export async function listCopyTargets(http: AdtHttpClient, safety: SafetyConfig): Promise<TransportTarget[]> {
  checkOperation(safety, OperationType.Read, 'ListTransportTargets');
  const read = async (kind: 'group' | 'system'): Promise<TransportTarget[]> => {
    const resp = await http.get(
      `/sap/bc/adt/cts/transportrequests/valuehelp/target?maxItemCount=200&requestType=T&targetType=${kind}`,
      { Accept: 'application/vnd.sap.adt.nameditems.v1+xml' },
    );
    return parseNamedItems(resp.body)
      .filter((item) => item.name)
      .map((item) => ({ name: item.name, description: item.description, kind }));
  };
  return [...(await read('group')), ...(await read('system'))];
}

/** A request or task whose own object list SAP copies into a Transport of Copies. */
export interface TransportObjectSource {
  id: string;
  kind: 'request' | 'task';
  status: string;
  /** The request's own list (SAP merges a task's objects into it on task release) or the task's list. */
  objects: TransportObject[];
  /** Request only: tasks not released (any status but R/N, empty ones too). SAP copies none of their objects. */
  openTasks: TransportTask[];
}

/**
 * Read a request or a task as a copy source. A task lookup returns the parent request beside a
 * standalone `<tm:task>`, so a task is found among all task nodes rather than inside the request.
 */
export async function readTransportObjectSource(
  http: AdtHttpClient,
  safety: SafetyConfig,
  sourceId: string,
): Promise<TransportObjectSource | null> {
  checkTransport(safety, sourceId, 'GetTransport', false);
  const url = `/sap/bc/adt/cts/transportrequests/${encodeURIComponent(sourceId)}`;
  const resp = await http.get(url, { Accept: CTS_CONTENT_TYPE_ORGANIZER });

  const request = parseTransportList(resp.body, url, 'detail').find((r) => sameId(r.id, sourceId));
  if (request) {
    return {
      id: request.id,
      kind: 'request',
      status: request.status,
      objects: request.requestObjects ?? [],
      openTasks: request.tasks.filter((task) => !RELEASED.has(task.status)),
    };
  }

  const task = collectAllNamedNodes(parseXml(resp.body), 'task').find((node) =>
    sameId(String(node['@_number'] ?? ''), sourceId),
  );
  if (!task) return null;
  return {
    id: String(task['@_number']),
    kind: 'task',
    status: String(task['@_status'] ?? ''),
    objects: directChildren(task.abap_object).map(transportObject),
    openTasks: [],
  };
}

export interface TransportObjectsInclusion {
  targetId: string;
  sourceId: string;
  sourceKind: 'request' | 'task';
  /** Distinct source objects (PGMID, type, name), without CTS history records (PGMID CORR). */
  sourceObjects: number;
  /** Source objects the target already held before the copy (and still holds). */
  alreadyPresent: number;
  /** Source objects that appeared in the target with the copy. */
  added: number;
  /** Source objects missing from the target after the copy. */
  missing: string[];
}

/** A 4xx other than timeout or rate limit means SAP refused the change before applying it. */
function isRejection(error: unknown): boolean {
  return (
    error instanceof AdtApiError &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 408 &&
    error.statusCode !== 429
  );
}

/**
 * Copy the object list of a request or task into a modifiable Transport of Copies (SE09 "Include Objects").
 *
 * SAP copies only the source number's own list. For a request whose task is still open it answers
 * HTTP 200 and copies nothing (verified live on 7.58), so ARC-1 refuses such a request, and a source
 * without objects, before the write. The PUT is sent once, never replayed, and the target is read back:
 * the result lists any source object the target does not hold.
 */
export async function includeTransportObjects(
  http: AdtHttpClient,
  safety: SafetyConfig,
  targetId: string,
  sourceId: string,
): Promise<TransportObjectsInclusion> {
  checkTransport(safety, targetId, 'IncludeTransportObjects', true);
  checkTransport(safety, sourceId, 'IncludeTransportObjects', false);
  if (sameId(targetId, sourceId)) throw new Error('source must be a different request or task than id.');

  const target = await getTransport(http, safety, targetId);
  if (!target) throw new Error(`Transport request ${targetId} not found.`);
  if (target.type !== 'T' || target.status !== 'D') {
    throw new Error(
      `${targetId} must be a modifiable Transport of Copies (type T, status D); it has type ` +
        `${target.type || 'unknown'} and status ${target.status || 'unknown'}.`,
    );
  }

  const source = await readTransportObjectSource(http, safety, sourceId);
  if (!source) throw new Error(`Source ${sourceId} was not found as a transport request or task.`);
  if (source.openTasks.length > 0) {
    const tasks = source.openTasks.map((t) => `${t.id} (${t.status}, ${t.objects.length} objects)`).join(', ');
    throw new Error(
      `Source request ${source.id} has unreleased tasks: ${tasks}. SAP copies only the ` +
        "request's own list, which receives a task's objects when the task is released, so these would be " +
        'left out without an error. Release the tasks first, or pass each task as source.',
    );
  }
  const expected = new Set(source.objects.filter(isObject).map(objectKey));
  if (expected.size === 0) throw new Error(`Source ${source.kind} ${source.id} has no objects for SAP to copy.`);

  const before = new Set((target.requestObjects ?? []).filter(isObject).map(objectKey));
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<tm:root xmlns:tm="${CTS_NAMESPACE_TM}" tm:useraction="addobjectfromrequest" tm:number="${escapeXmlAttr(source.id)}"/>`;
  const unknown = `Including objects from ${source.id} into ${targetId} is unverified. Check SAPTransport get on ${targetId} before retrying.`;
  try {
    await http.put(
      `/sap/bc/adt/cts/transportrequests/${encodeURIComponent(targetId)}`,
      body,
      CTS_CONTENT_TYPE_ORGANIZER,
      { Accept: CTS_CONTENT_TYPE_ORGANIZER },
      { noReplay: true },
    );
  } catch (error) {
    if (isRejection(error)) throw error;
    throw new Error(unknown, { cause: error });
  }

  let after: Awaited<ReturnType<typeof getTransport>>;
  try {
    after = await getTransport(http, safety, targetId);
  } catch (error) {
    throw new Error(unknown, { cause: error });
  }
  if (!after) throw new Error(unknown);
  const now = new Set((after.requestObjects ?? []).filter(isObject).map(objectKey));
  const held = [...expected].filter((key) => now.has(key));
  return {
    targetId,
    sourceId: source.id,
    sourceKind: source.kind,
    sourceObjects: expected.size,
    alreadyPresent: held.filter((key) => before.has(key)).length,
    added: held.filter((key) => !before.has(key)).length,
    missing: [...expected].filter((key) => !now.has(key)),
  };
}
