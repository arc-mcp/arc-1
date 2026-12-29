/**
 * SAP's ADT generators ("Generate ABAP Repository Objects" in ADT): one database table → a RAP OData
 * UI or Web API service stack, or (smbc) a Fiori maintenance app for a customizing table with its
 * business configuration maintenance object (SMBC) and transport object (TOBJ). Request sequence,
 * all on endpoints the generator feed links:
 *
 *   GET  /sap/bc/adt/repository/generators?referencedObject=<table uri>  → Atom feed, one entry per generator
 *   GET  <content>?referencedObject=…&package=…        → SAP's proposed input (JSON)
 *   POST <validation>?referencedObject=…&package=…     → severity per problem; nothing persisted
 *   POST <preview>?referencedObject=…                  → planned objects; nothing persisted
 *   POST <generator>?referencedObject=…[&corrNr=…]     → creates the objects
 *
 * Ids, paths, media types and response shapes differ per release (7.58: `uiservice` under
 * /businessservices/generators/; 8.16: `ui-service` under /rap/generators/ui/; smbc under
 * /bct/generators/ui/ on 8.16 and BTP). Contract and evidence: docs/research/2026-11-22-rap-service-generators.md,
 * docs/research/2026-12-02-smbc-generator.md.
 */
import { postCreate } from './create-request.js';
import { AdtApiError, AdtError, AdtSafetyError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { canonicalHostRelativeAdtPath } from './path-safety.js';
import { checkObjectTransport, checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseXml } from './xml-parser.js';

/** ARC-1's stable generator names → the ids SAP's feed uses for them (8.16, 7.58). */
export const SERVICE_GENERATORS = {
  'ui-service': ['ui-service', 'uiservice'],
  'webapi-service': ['webapi-service', 'webapiservice'],
  smbc: ['smbc'],
} as const;
export type ServiceGeneratorName = keyof typeof SERVICE_GENERATORS;

// Feed hrefs come from SAP; only <prefix><id> (run) and <prefix><id>/<rel> are ever called.
// smbc: /bct/generators/ui/ on 8.16 and BTP; 7.58 lists it under /bct/generators/ (never run, not allowed).
const SERVICE_PATH_PREFIXES = ['/sap/bc/adt/rap/generators/ui/', '/sap/bc/adt/businessservices/generators/'];
const SMBC_PATH_PREFIXES = ['/sap/bc/adt/bct/generators/ui/'];
const REL = 'http://www.sap.com/adt/repository/generator';
// Both releases advertise exactly these checks on the validation link.
const VALIDATION_CHECKS = 'package,referencedobject,authorization';
// A 7.58 ui-service run and an 8.16 smbc run took 34 s each; leave headroom over the 120 s default.
const RUN_TIMEOUT_MS = 300_000;

type Rel = 'content' | 'validation' | 'preview' | 'generator';
interface Endpoint {
  path: string;
  mediaType: string;
}
export interface ServiceGenerator {
  id: string;
  endpoints: Record<Rel, Endpoint>;
}
export interface GeneratorMessage {
  severity: string;
  text: string;
}
export interface PlannedObject {
  type: string;
  name: string;
  uri: string;
  operation: string;
}

type XmlNode = Record<string, unknown>;
const nodes = (value: unknown): XmlNode[] =>
  value === undefined || value === null ? [] : ((Array.isArray(value) ? value : [value]) as XmlNode[]);

function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value as string)}`)
    .join('&');
  return `${path}?${query}`;
}

/** The table as ADT addresses it in `referencedObject` (lower case, as ADT itself sends it). */
export function tableUri(table: string): string {
  return `/sap/bc/adt/ddic/tables/${encodeURIComponent(table.toLowerCase())}`;
}

/** The href when it is exactly the expected path for this rel (both releases), else undefined. */
function generatorPath(href: string, id: string, rel: Rel): string | undefined {
  const path = canonicalHostRelativeAdtPath(href);
  const prefixes = id === 'smbc' ? SMBC_PATH_PREFIXES : SERVICE_PATH_PREFIXES;
  const expected = prefixes.map((prefix) => (rel === 'generator' ? `${prefix}${id}` : `${prefix}${id}/${rel}`));
  return path && expected.includes(path) ? path : undefined;
}

/**
 * Find the generator in the feed for one table. Returns the ids offered when it is missing;
 * a 404 (no generator framework, e.g. 7.50) propagates to the caller.
 */
export async function findServiceGenerator(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: ServiceGeneratorName,
  table: string,
): Promise<ServiceGenerator | { offered: string[] }> {
  checkOperation(safety, OperationType.Read, 'ListGenerators');
  const resp = await http.get(withQuery('/sap/bc/adt/repository/generators', { referencedObject: tableUri(table) }), {
    Accept: 'application/atom+xml;type=feed',
  });
  const entries = nodes(parseXml(resp.body).feed).flatMap((feed) => nodes(feed.entry));
  const ids: readonly string[] = SERVICE_GENERATORS[name];
  const entry = entries.find((e) => ids.includes(String(e.id ?? '')));
  if (!entry) return { offered: entries.map((e) => String(e.id ?? '')) };
  const id = String(entry.id);
  const endpoints = {} as Record<Rel, Endpoint>;
  for (const rel of ['content', 'validation', 'preview', 'generator'] as const) {
    const link = nodes(entry.link).find((l) => l['@_rel'] === (rel === 'generator' ? REL : `${REL}/${rel}`));
    // SAP's own query (referencedObject, checks) is dropped; ARC-1 builds it per request.
    const href = String(link?.['@_href'] ?? '').split('?')[0] ?? '';
    const path = generatorPath(href, id, rel);
    if (!path || !link?.['@_type']) {
      throw new AdtSafetyError(`Generator '${id}' advertises no usable '${rel}' endpoint (${href || 'none'}).`);
    }
    endpoints[rel] = { path, mediaType: String(link['@_type']) };
  }
  return { id, endpoints };
}

/** SAP's proposed input for the table and target package. */
export async function proposeInput(
  http: AdtHttpClient,
  safety: SafetyConfig,
  gen: ServiceGenerator,
  table: string,
  packageName: string,
): Promise<Record<string, unknown>> {
  checkOperation(safety, OperationType.Read, 'ProposeGeneratorInput');
  const { path, mediaType } = gen.endpoints.content;
  const resp = await http.get(withQuery(path, { referencedObject: tableUri(table), package: packageName }), {
    Accept: mediaType,
  });
  let content: unknown;
  try {
    content = JSON.parse(resp.body);
  } catch {
    throw new AdtError('SAP returned a generator proposal that is not JSON.');
  }
  if (!isObject(content)) throw new AdtError('SAP returned a generator proposal that is not a JSON object.');
  return content;
}

/** Validate the input (a POST that persists nothing, hence Read). */
export async function validateInput(
  http: AdtHttpClient,
  safety: SafetyConfig,
  gen: ServiceGenerator,
  table: string,
  input: Record<string, unknown>,
  packageName: string,
): Promise<GeneratorMessage[]> {
  checkOperation(safety, OperationType.Read, 'ValidateGeneratorInput');
  const { path, mediaType } = gen.endpoints.validation;
  const params = { referencedObject: tableUri(table), package: packageName, checks: VALIDATION_CHECKS };
  const resp = await http.post(withQuery(path, params), JSON.stringify(input), gen.endpoints.content.mediaType, {
    Accept: mediaType,
  });
  const parsed = parseXml(resp.body);
  // 8.16: validationMessages/validationMessage with severity + shorttext.
  const messages = nodes(parsed.validationMessages)
    .flatMap((root) => nodes(root.validationMessage))
    .map((m) => ({ severity: String(m.severity ?? ''), text: String(m.shorttext ?? m.longtext ?? '') }));
  // 7.58: asx:abap StatusMessage with DATA/SEVERITY + SHORT_TEXT.
  const status = nodes(parsed.abap)
    .flatMap((abap) => nodes(abap.values))
    .flatMap((values) => nodes(values.DATA))
    .map((d) => ({ severity: String(d.SEVERITY ?? ''), text: String(d.SHORT_TEXT ?? '') }));
  return [...messages, ...status].map((m) => ({ severity: m.severity.toUpperCase(), text: m.text.trim() }));
}

/** Only an explicit OK passes; an empty or unknown answer never does. */
export function validationPassed(messages: GeneratorMessage[]): boolean {
  return messages.length > 0 && messages.every((m) => m.severity === 'OK');
}

/** The objects the run would create (a POST that persists nothing, hence Read). */
export async function previewObjects(
  http: AdtHttpClient,
  safety: SafetyConfig,
  gen: ServiceGenerator,
  table: string,
  input: Record<string, unknown>,
): Promise<PlannedObject[]> {
  checkOperation(safety, OperationType.Read, 'PreviewGenerator');
  const { path, mediaType } = gen.endpoints.preview;
  const resp = await http.post(
    withQuery(path, { referencedObject: tableUri(table) }),
    JSON.stringify(input),
    gen.endpoints.content.mediaType,
    { Accept: mediaType },
  );
  const parsed = parseXml(resp.body);
  const planned = (ref: XmlNode, operation: unknown): PlannedObject => ({
    type: String(ref['@_type'] ?? ''),
    name: String(ref['@_name'] ?? '').toUpperCase(),
    // Namespaced objects carry %2f in their URI (/sap/bc/adt/ddic/ddl/sources/%2fns%2fr_x).
    uri: canonicalHostRelativeAdtPath(String(ref['@_uri'] ?? ''), undefined, { allowRawEncodedSlash: true }) ?? '',
    operation: String(operation ?? '').toUpperCase(),
  });
  // 7.58: flat adtcore:objectReferences; the operation travels in adtcore:description.
  const flat = nodes(parsed.objectReferences)
    .flatMap((root) => nodes(root.objectReference))
    .map((ref) => planned(ref, ref['@_description']));
  // 8.16: nested massOperation groups; each object carries an "Operation" property.
  const walk = (group: XmlNode): PlannedObject[] => [
    ...nodes(group.object).flatMap((obj) => {
      const op = nodes(obj.property).find((p) => p['@_key'] === 'Operation')?.['#text'];
      return nodes(obj.objectReference).map((ref) => planned(ref, op));
    }),
    ...nodes(group.group).flatMap(walk),
  ];
  const objects = [...flat, ...nodes(parsed.group).flatMap(walk)];
  // Fail closed: an entry ARC-1 cannot name would escape the collision check and the read-back.
  if (objects.length === 0 || objects.some((o) => !o.type || !o.name || !o.uri)) {
    throw new AdtError('SAP returned an empty or incomplete generator preview; nothing was generated.');
  }
  return objects;
}

/**
 * Run the generator once. Never replayed: a lost response must not create a second stack. The
 * response names only part of what was created, so callers read the planned objects back.
 */
export async function runGenerator(
  http: AdtHttpClient,
  safety: SafetyConfig,
  gen: ServiceGenerator,
  table: string,
  input: Record<string, unknown>,
  transport: string | undefined,
): Promise<void> {
  checkOperation(safety, OperationType.Create, 'RunGenerator');
  checkObjectTransport(safety, transport);
  const { path, mediaType } = gen.endpoints.generator;
  const url = withQuery(path, { referencedObject: tableUri(table), corrNr: transport });
  const resp = await postCreate(
    http,
    url,
    JSON.stringify(input),
    gen.endpoints.content.mediaType,
    { Accept: mediaType },
    {
      fetchTimeoutMs: RUN_TIMEOUT_MS,
      noReplay: true,
    },
  );
  // Redirects are not followed (noReplay) and reach here as 3xx: not proof that SAP ran the generator.
  if (resp.statusCode < 200 || resp.statusCode > 299) {
    throw new AdtApiError(`HTTP ${resp.statusCode}: SAP did not confirm the run.`, resp.statusCode, url, undefined, {
      plainText: true,
    });
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The fields naming a table (7.58 / 8.16 service generators; smbc basis, data and text tables);
// SAP's validation does not check them against referencedObject.
const TABLE_NAME_PATH =
  /(^|\.)(referenceObjectName|referencedObjectName|basisTableName)$|^businessObject\.dataModel\.(tables|text_tables)\[\d+\]\.name$/;
const isSapOwned = (key: string) => key === 'sessionId' || key.endsWith('Orgn');
const isPlain = (value: unknown) => value === null || typeof value !== 'object';

// smbc's table lists: ADT's wizard takes further tables as added rows; no other list may grow.
const TABLE_LIST_PATH = /^businessObject\.dataModel\.(tables|text_tables)$/;
const MAX_TABLE_ENTRIES = 20;
const firstEntry = (list: unknown) => (Array.isArray(list) && isObject(list[0]) ? list[0] : undefined);
// An empty text table list: the data table keys plus textFieldName, which SAP requires on 8.16 text table entries.
const textTableTemplate = (key: string, dataModel: Record<string, unknown>) => {
  const table = key === 'text_tables' ? firstEntry(dataModel.tables) : undefined;
  return table && { ...table, textFieldName: '' };
};

/**
 * One overridden value: objects recurse, plain values replace, lists merge entry by entry. Only a
 * table list may grow; an added entry is flat, takes keys of `template` (SAP's first entry) only and
 * is sent in their order, because SAP's parser is order-sensitive.
 */
function mergeValue(proposed: unknown, value: unknown, at: string, template?: Record<string, unknown>): unknown {
  if (Array.isArray(proposed) && Array.isArray(value)) {
    const most = template && TABLE_LIST_PATH.test(at) ? MAX_TABLE_ENTRIES : proposed.length;
    if (value.length < proposed.length || value.length > Math.max(most, proposed.length)) {
      const range = most > proposed.length ? `${proposed.length} to ${most}` : `${proposed.length}`;
      throw new AdtSafetyError(
        `source key "${at}" takes ${range} entries (SAP's proposal: ${proposed.length}); {} keeps one.`,
      );
    }
    return value.map((item, i) => {
      if (i < proposed.length) return mergeValue(proposed[i], item, `${at}[${i}]`);
      const keys = Object.keys(template ?? {}).filter((key) => !isSapOwned(key));
      if (!isObject(item) || Object.entries(item).some(([k, v]) => !isPlain(v) || !keys.includes(k))) {
        throw new AdtSafetyError(`source key "${at}[${i}]" must be a flat entry with the keys of SAP's first entry.`);
      }
      if (!item.name) throw new AdtSafetyError(`source key "${at}[${i}]" needs a table name.`);
      return Object.fromEntries(keys.filter((k) => Object.hasOwn(item, k)).map((k) => [k, item[k]]));
    });
  }
  if (isObject(proposed) && isObject(value)) return applyOverrides(proposed, value, at);
  if (isPlain(proposed) && isPlain(value)) return value;
  throw new AdtSafetyError(`source key "${at}" must keep the shape of SAP's proposal.`);
}

/**
 * Merge caller overrides into SAP's proposal. Only keys SAP proposed, with the same shape (objects
 * recurse, lists merge entry by entry, plain values replace plain values); never `metadata` or a
 * table name. The proposal's key order is kept because SAP's parser is order-sensitive.
 */
export function applyOverrides(
  proposal: Record<string, unknown>,
  overrides: Record<string, unknown>,
  path = '',
): Record<string, unknown> {
  const merged = { ...proposal };
  for (const [key, value] of Object.entries(overrides)) {
    const at = path ? `${path}.${key}` : key;
    const proposed = proposal[key];
    if (at === 'metadata') throw new AdtSafetyError('metadata is set by ARC-1 from "package"; remove it from source.');
    if (!Object.hasOwn(proposal, key)) {
      const fix = at === 'input' ? 'remove the outer "input" key' : 'use the keys shown in dryRun "input"';
      throw new AdtSafetyError(`source key "${at}" is not in SAP's proposal; ${fix}.`);
    }
    if (TABLE_NAME_PATH.test(at) && String(value).toUpperCase() !== String(proposed).toUpperCase()) {
      throw new AdtSafetyError(`source key "${at}" names the table; pass another table as "name" instead.`);
    }
    // 8.16 bookkeeping: sessionId ties the calls together, …Orgn keeps the proposed name SAP renames from.
    if (isSapOwned(key) && value !== proposed) {
      throw new AdtSafetyError(`source key "${at}" is SAP's own; send only the names you change.`);
    }
    merged[key] = mergeValue(proposed, value, at, firstEntry(proposed) ?? textTableTemplate(key, proposal));
  }
  return merged;
}

// smbc: true would let SAP replace existing objects whose package ARC-1 never checked, whoever set it.
const overwrites = (node: unknown): boolean =>
  (isObject(node) || Array.isArray(node)) &&
  Object.entries(node).some(
    ([key, value]) => (key === 'overwriteExistingObjects' && value !== false) || overwrites(value),
  );

/** The input sent to SAP: `metadata` first (SAP's parser expects it first) with ARC-1's package and language. */
export function buildInput(
  proposal: Record<string, unknown>,
  overrides: Record<string, unknown>,
  packageName: string,
  masterLanguage: string,
): Record<string, unknown> {
  const { metadata, ...rest } = applyOverrides(proposal, overrides);
  if (overwrites(rest))
    throw new AdtSafetyError('overwriteExistingObjects must stay false: ARC-1 only creates new objects.');
  return { metadata: { ...(isObject(metadata) ? metadata : {}), package: packageName, masterLanguage }, ...rest };
}
