/** What ADT shows for one element on F2: a signature with its ABAP Doc, or the components of an object. */

import { decodeHtmlEntities, stripHtmlTags } from './diagnostics.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseXml, toRecordArray } from './xml-parser.js';

const COLLECTION = '/sap/bc/adt/abapsource/codecompletion/elementinfo';
const NAME = /^(?:\/[A-Z0-9_]+\/)?[A-Z0-9_$]+$/;

export interface ElementInfo {
  type: string;
  name: string;
  documentation?: string;
  properties?: Record<string, string>;
  elements?: ElementInfo[];
}

/** An element is either named by its ABAP full name or found at a cursor in the posted source. */
export type ElementTarget = { fullName: string } | { uri: string; line: number; column: number; source: string };

/** Tags of ABAP full names. Classes, interfaces and dictionary types share one namespace. */
const FULL_NAME_TAGS: Record<string, string> = {
  CLAS: 'TY',
  INTF: 'TY',
  DTEL: 'TY',
  TABL: 'TY',
  TTYP: 'TY',
  FUNC: 'FU',
  DOMA: 'DO',
};

/** CLAS for CLAS/OC; a function module has the ADT type FUGR/FF. */
export function elementKind(type: string): string {
  const adtType = type.trim().toUpperCase();
  return adtType === 'FUGR/FF' ? 'FUNC' : (adtType.split('/', 1)[0] ?? '');
}

/** ABAP full name of an object or of CLASS=>METHOD, where METHOD may be INTERFACE~METHOD. */
export function elementFullName(type: string, name: string): string {
  const [object = '', member, ...rest] = name.trim().toUpperCase().split('=>');
  const parts = member?.split('~') ?? [];
  if (rest.length || parts.length > 2 || ![object, ...parts].every((part) => NAME.test(part))) {
    throw new AdtError(`"${name}" is not an object name or CLASS=>METHOD.`);
  }
  const kind = elementKind(type);
  const tag = type ? FULL_NAME_TAGS[kind] : 'TY';
  if (!tag) {
    throw new AdtError(
      `Element info has no type ${type}. Use ${Object.keys(FULL_NAME_TAGS).join(', ')}, or leave type out.`,
    );
  }
  if (member !== undefined && tag !== 'TY') throw new AdtError('Only classes and interfaces have methods.');
  const method = parts.at(-1);
  return (
    `\\${tag}:${object}` +
    (parts.length === 2 ? `\\IN:${parts[0]}` : '') +
    (method === undefined ? '' : `\\ME:${method}`)
  );
}

function toElementInfo(node: Record<string, unknown>): ElementInfo {
  const docs = toRecordArray(node.documentation);
  // ABAP Doc is HTML that repeats the short text.
  const doc = docs.find((d) => d['@_rel'] === 'abapdoc') ?? docs[0];
  const documentation = doc ? decodeHtmlEntities(stripHtmlTags(String(doc['#text'] ?? ''))).trim() : '';
  const properties = Object.fromEntries(
    toRecordArray(node.properties)
      .flatMap((p) => toRecordArray(p.entry))
      .map((entry) => [String(entry['@_key'] ?? ''), String(entry['#text'] ?? '')]),
  );
  const elements = toRecordArray(node.elementInfo).map(toElementInfo);
  return {
    type: String(node['@_type'] ?? ''),
    name: String(node['@_name'] ?? ''),
    ...(documentation ? { documentation } : {}),
    ...(Object.keys(properties).length ? { properties } : {}),
    ...(elements.length ? { elements } : {}),
  };
}

/** Null when SAP knows no such element: an empty body, or an element without type and name. */
export async function getElementInfo(
  http: AdtHttpClient,
  safety: SafetyConfig,
  target: ElementTarget,
): Promise<ElementInfo | null> {
  checkOperation(safety, OperationType.Intelligence, 'GetElementInfo');
  const [query, source] =
    'fullName' in target
      ? [`fullname=${encodeURIComponent(target.fullName)}`, '']
      : [
          `uri=${encodeURIComponent(`${target.uri.split('#')[0]}#start=${target.line},${target.column}`)}`,
          target.source,
        ];
  const resp = await http.post(`${COLLECTION}?${query}`, source, 'text/plain', {
    Accept: 'application/vnd.sap.adt.elementinfo+xml',
  });
  if (!resp.body.trim()) return null;
  const root = toRecordArray(parseXml(resp.body).elementInfo)[0];
  const info = root && toElementInfo(root);
  return info && (info.type || info.name) ? info : null;
}
