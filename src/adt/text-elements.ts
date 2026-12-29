/**
 * ADT textelements service — an object's text pool.
 *
 * Three collections (`classes`, `programs`, `functiongroups`), each exposing three subobjects that
 * carry their own media type: `symbols` (the numbered `'Text'(001)` literals), `selections` (a
 * report's selection texts — the labels beside PARAMETERS/SELECT-OPTIONS) and `headings` (list
 * header and column headers). Class writes support only `symbols`. Explicit class reads return
 * SAP's raw response, including empty selections and heading placeholders on verified systems.
 *
 * Split out of client.ts, which keeps only the thin delegating methods.
 */

import { XMLValidator } from 'fast-xml-parser';
import { getCurrentContext } from '../server/context.js';
import { logger } from '../server/logger.js';
import { lockObject, unlockObject } from './crud.js';
import { activate } from './devtools.js';
import { resolveAcceptType } from './discovery.js';
import { AdtApiError, AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { throwIfRequestCancelled } from './http-deadline.js';
import { checkObjectTransport, checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { textPartChanges } from './text-part-changes.js';
import { parseDiscoveryDocument, parseXml } from './xml-parser.js';

/** Media type per subobject. Each is used as BOTH Content-Type and Accept on the write PUT (SAP
 *  returns 400 "Accept header missing" otherwise). */
const TEXT_ELEMENT_CT = {
  symbols: 'application/vnd.sap.adt.textelements.symbols.v1',
  selections: 'application/vnd.sap.adt.textelements.selections.v1',
  headings: 'application/vnd.sap.adt.textelements.headings.v1',
} as const;

/** ADT textelements collections, keyed by the SAPRead/SAPWrite object type they serve. */
const TEXT_ELEMENT_COLLECTIONS = {
  CLAS: 'classes',
  PROG: 'programs',
  FUGR: 'functiongroups',
} as const;

/** Which subobject of a text pool to read or write. */
export type TextElementPart = keyof typeof TEXT_ELEMENT_CT;

/** Object types that have a text pool on the textelements service. */
export type TextElementObjectType = keyof typeof TEXT_ELEMENT_COLLECTIONS;

export interface TextElementWriteResult {
  changes: string;
  state: 'active' | 'inactive' | 'unknown';
  unchanged: boolean;
}

export const TEXT_ELEMENT_PARTS = Object.keys(TEXT_ELEMENT_CT) as TextElementPart[];

export const TEXT_ELEMENT_OBJECT_TYPES = Object.keys(TEXT_ELEMENT_COLLECTIONS) as TextElementObjectType[];

export function isTextElementObjectType(type: string): type is TextElementObjectType {
  return Object.hasOwn(TEXT_ELEMENT_COLLECTIONS, type);
}

/** Validate at the HTTP boundary too: JavaScript consumers do not have TypeScript's enums. */
function assertPart(objectType: TextElementObjectType, part: TextElementPart): void {
  if (!isTextElementObjectType(objectType) || !Object.hasOwn(TEXT_ELEMENT_CT, part)) {
    throw new AdtApiError('Invalid text element object type or part.', 400, '/sap/bc/adt/textelements');
  }
}

/** ADT path of the textelements object — the lock target, not the class/program object itself. */
function textElementsObject(objectType: TextElementObjectType, name: string): string {
  return `/sap/bc/adt/textelements/${TEXT_ELEMENT_COLLECTIONS[objectType]}/${encodeURIComponent(name)}`;
}

/** False only when discovery is loaded AND says the collection is missing (e.g. NW 7.50).
 *  A not-yet-populated map answers true, so 757/758/816 is never false-blocked and a real
 *  404 surfaces from SAP instead. */
function serviceAvailable(http: AdtHttpClient, objectType: TextElementObjectType): boolean {
  const collection = `/sap/bc/adt/textelements/${TEXT_ELEMENT_COLLECTIONS[objectType]}`;
  const listed = http.hasDiscoveryCollection(collection);
  return listed === undefined || collectionAdvertised(listed, http.discoveryAcceptFor(collection));
}

function collectionAdvertised(listed: boolean | undefined, mime: string | undefined): boolean {
  return listed === true || mime !== undefined;
}

type ServiceAvailability = 'present' | 'absent' | 'inconclusive';

/** Only the deleted owner's own catalog can establish that its optional pool service is absent. */
function deleteAvailability(
  listed: boolean | undefined,
  mime: string | undefined,
  ownerListed: boolean | undefined,
): ServiceAvailability {
  if (collectionAdvertised(listed, mime)) return 'present';
  return ownerListed === true ? 'absent' : 'inconclusive';
}

async function discoverPoolAvailability(
  session: AdtHttpClient,
  collection: string,
  ownerCollection: string,
  signal?: AbortSignal,
): Promise<ServiceAvailability> {
  try {
    const response = await session.get(
      '/sap/bc/adt/discovery',
      { Accept: 'application/atomsvc+xml' },
      { signal, deadline: Date.now() + 5000, noReplay: true },
    );
    if (XMLValidator.validate(response.body) !== true) return 'inconclusive';
    const map = parseDiscoveryDocument(response.body);
    return deleteAvailability(map.has(collection), resolveAcceptType(map, collection), map.has(ownerCollection));
  } catch (error) {
    if (signal?.aborted) throw error;
    // Failed optional discovery never authorizes skipping the pool lock and metadata check.
    return 'inconclusive';
  }
}

/** Fail clean when the ADT textelements service is absent. */
export function assertTextElementsService(http: AdtHttpClient, objectType: TextElementObjectType): void {
  if (!serviceAvailable(http, objectType)) {
    throw new AdtApiError(
      `Text elements for ${objectType} require the ADT textelements service (not available on this system).`,
      404,
      `/sap/bc/adt/textelements/${TEXT_ELEMENT_COLLECTIONS[objectType]}`,
    );
  }
}

/** Read one subobject. Returns the raw properties-style body: `@MaxLength:NN` then `NNN=text` for
 *  symbols, `PARAM=text` lines for selections, `listHeader=`/`columnHeader_N=` for headings. */
export async function readTextElementPart(
  http: AdtHttpClient,
  safety: SafetyConfig,
  objectType: TextElementObjectType,
  name: string,
  part: TextElementPart,
): Promise<string> {
  checkOperation(safety, OperationType.Read, 'GetTextElements');
  assertPart(objectType, part);
  assertTextElementsService(http, objectType);
  const resp = await http.get(`${textElementsObject(objectType, name)}/source/${part}`, {
    Accept: TEXT_ELEMENT_CT[part],
  });
  return resp.body;
}

/** Read supported parts under `=== part ===` markers. Preserve raw bodies and propagate failures:
 *  HTTP 406 can indicate a source parse/consistency error, not just an unsupported part. */
export async function readTextElements(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  options?: { objectType?: string; part?: TextElementPart },
): Promise<string> {
  checkOperation(safety, OperationType.Read, 'GetTextElements');
  const objectType = (options?.objectType ?? 'PROG').toUpperCase();
  if (!isTextElementObjectType(objectType)) {
    throw new AdtApiError(
      `Text elements exist only for ${TEXT_ELEMENT_OBJECT_TYPES.join(', ')} — got "${objectType}".`,
      400,
      '/sap/bc/adt/textelements',
    );
  }
  assertTextElementsService(http, objectType);
  if (options?.part) return readTextElementPart(http, safety, objectType, name, options.part);

  const chunks: string[] = [];
  const parts: readonly TextElementPart[] = objectType === 'CLAS' ? ['symbols'] : TEXT_ELEMENT_PARTS;
  for (const part of parts) {
    const body = await readTextElementPart(http, safety, objectType, name, part);
    if (body.trim()) chunks.push(`=== ${part} ===\n${body}`);
  }
  if (chunks.length > 1) {
    chunks.push(
      'Edit parts individually: SAPRead include=<part>, then SAPWrite textPart=<part>. Send only the raw part body in source, without the === part === markers.',
    );
  }
  return chunks.length > 0 ? chunks.join('\n\n') : `No text elements maintained for ${objectType} ${name}.`;
}

/** Write one part, unlock, then activate only the text pool in the same stateful session.
 *  Compare native bodies under the lock to report what the replacement removed.
 *  PUT uses the part's media type as BOTH Content-Type and Accept. SAP refuses activation
 *  while the pool is locked; a source read alone cannot distinguish its inactive version.
 *  A never-activated PROG still needs its first owner activation to activate the texts. */
export async function writeTextElementPart(
  http: AdtHttpClient,
  safety: SafetyConfig,
  objectType: TextElementObjectType,
  name: string,
  part: TextElementPart,
  source: string,
  transport?: string,
): Promise<TextElementWriteResult> {
  checkOperation(safety, OperationType.Update, 'WriteTextElements');
  checkObjectTransport(safety, transport);
  assertPart(objectType, part);
  if (objectType === 'CLAS' && part !== 'symbols') {
    throw new AdtApiError(
      `Only symbols can be written for CLAS; ${part} is read-only in ARC-1.`,
      400,
      '/sap/bc/adt/textelements/classes',
    );
  }
  assertTextElementsService(http, objectType);
  const obj = textElementsObject(objectType, name);
  const result: TextElementWriteResult = { changes: '', state: 'unknown', unchanged: false };
  await http.withStatefulSession(async (session) => {
    const lock = await lockObject(session, safety, obj, 'MODIFY');
    const corr = transport ?? (lock.corrNr || undefined);
    let saved = false;
    try {
      try {
        const before = await readTextElementPart(session, safety, objectType, name, part);
        // Initial empty CLAS/FUGR saves can strand an inactive pool in SAP (COMPAT-15).
        // Content equality alone is not enough: an existing draft must never be skipped.
        if (objectType !== 'PROG' && part === 'symbols' && source === '' && before === '') {
          const state = await readTextPoolState(session, obj, objectType, name);
          if (state === 'active') {
            result.state = state;
            result.unchanged = true;
            return;
          }
        }
        let url = `${obj}/source/${part}?lockHandle=${encodeURIComponent(lock.lockHandle)}`;
        if (corr) url += `&corrNr=${encodeURIComponent(corr)}`;
        await session.put(url, source, TEXT_ELEMENT_CT[part], { Accept: TEXT_ELEMENT_CT[part] });
        saved = true;
        const after = await readTextElementPart(session, safety, objectType, name, part);
        result.changes = textPartChanges(part, before, after);
      } finally {
        await unlockObject(session, obj, lock.lockHandle);
      }
    } catch (err) {
      if (saved) {
        throwTextPoolFailure(
          err,
          'Text elements were saved, but read-back or activation was not confirmed. Read the part before retrying.' +
            result.changes,
        );
      }
      throw err;
    }
    await activateTextPool(
      session,
      safety,
      obj,
      name,
      `Text elements were saved, but activation was not confirmed. Inspect the text pool before retrying the same text write.${result.changes}`,
    );
    try {
      result.state = await readTextPoolState(session, obj, objectType, name);
    } catch {
      // The save and activation request completed; do not turn a failed final read into a retry.
      result.state = 'unknown';
    }
  });
  return result;
}

/** Explicit metadata can reveal drafts omitted from the caller's inactive-object feed. */
async function readTextPoolState(
  http: AdtHttpClient,
  uri: string,
  objectType: TextElementObjectType,
  name: string,
): Promise<'active' | 'inactive'> {
  const response = await http.get(`${uri}?version=inactive`);
  const pool = parseXml(response.body).textElement as Record<string, unknown> | undefined;
  const state = pool?.['@_version'];
  if (
    !pool ||
    Array.isArray(pool) ||
    pool['@_name'] !== name ||
    pool['@_type'] !== (objectType === 'CLAS' ? 'CLAS/OCX' : `${objectType}/PX`) ||
    (state !== 'active' && state !== 'inactive')
  ) {
    throw new AdtApiError('Cannot verify the text-pool state.', 409, uri);
  }
  return state;
}

/** Activate one text-pool URI only; on failure, prefix `note` to the error and keep it as the hint. */
export async function activateTextPool(
  http: AdtHttpClient,
  safety: SafetyConfig,
  uri: string,
  name: string,
  note: string,
): Promise<void> {
  try {
    // Do not add other inactive objects suggested by a preaudit response.
    const result = await activate(http, safety, uri, { preaudit: false, name });
    if (!result.success) {
      throw new AdtApiError(result.messages.join('\n') || 'Text-pool activation failed.', 400, uri);
    }
  } catch (err) {
    throwTextPoolFailure(err, note);
  }
}

/** Keep confirmed save state visible even when minimal errors hide SAP diagnostics. */
function throwTextPoolFailure(err: unknown, note: string): never {
  if (err instanceof AdtError) err.extraHint = err.extraHint ? `${note}\n${err.extraHint}` : note;
  if (err instanceof Error) err.message = `${note}\n${err.message}`;
  throw err;
}

/** Caller already holds the owner lock in this session. The pool has an independent lock:
 * hold both from the explicit inactive-version read through owner DELETE. The caller's
 * inactive feed omits other users' drafts and cannot authorize automatic activation. */
export async function withActiveTextPoolForDelete<T>(
  session: AdtHttpClient,
  safety: SafetyConfig,
  objectType: 'PROG' | 'FUGR',
  name: string,
  deleteOwner: () => Promise<T>,
): Promise<T> {
  const collection = `/sap/bc/adt/textelements/${TEXT_ELEMENT_COLLECTIONS[objectType]}`;
  const ownerCollection = objectType === 'PROG' ? '/sap/bc/adt/programs/programs' : '/sap/bc/adt/functions/groups';
  const cached = deleteAvailability(
    session.hasDiscoveryCollection(collection),
    session.discoveryAcceptFor(collection),
    session.hasDiscoveryCollection(ownerCollection),
  );
  const signal = getCurrentContext()?.signal;
  const availability =
    cached === 'inconclusive' ? await discoverPoolAvailability(session, collection, ownerCollection, signal) : cached;
  throwIfRequestCancelled({ signal });
  logger.debug('Text-pool service before deletion', {
    objectType,
    availability,
    discovery: cached === 'inconclusive' ? 'fresh' : 'cached',
  });
  if (availability === 'absent') return deleteOwner();
  const uri = textElementsObject(objectType, name);
  const lock = await lockObject(session, safety, uri, 'MODIFY');
  try {
    const version = await readTextPoolState(session, uri, objectType, name);
    if (version === 'inactive') {
      const hint =
        `${objectType} ${name} was not deleted because its text pool is inactive. ` +
        'Review the draft with its author, then explicitly activate the pool and retry deletion. ' +
        (objectType === 'PROG'
          ? `A newly created program needs its first owner activation. If its source cannot compile and you intend to discard it, replace the source with REPORT ${name}., activate the program, then retry deletion.`
          : 'SAP can leave an empty pool inactive despite a successful activation response. Stop and involve the user; ARC-1 has no verified automatic repair.');
      const error = new AdtApiError('Deletion refused because the text pool is inactive.', 409, uri);
      error.extraHint = hint;
      throw error;
    }
    return await deleteOwner();
  } finally {
    try {
      await unlockObject(session, uri, lock.lockHandle);
    } catch {
      // Owner DELETE also removes the pool; the stateful session closes on every path.
    }
  }
}
