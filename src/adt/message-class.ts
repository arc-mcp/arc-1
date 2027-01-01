import type { AdtHttpClient } from './http.js';
import { readObject } from './object-read.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { getNestedArray, parseMessageClass, parseXml } from './xml-parser.js';

// T002 LAISO -> SPRAS (alphanumeric keys). The ADT query consumes ONE character:
// ?language=ES silently returns English. The XML body, in contrast, takes ES.
const sprasByIso = new Map(
  Object.entries({
    AR: 'A',
    BG: 'W',
    CS: 'C',
    DA: 'K',
    DE: 'D',
    EL: 'G',
    EN: 'E',
    ES: 'S',
    ET: '9',
    FI: 'U',
    FR: 'F',
    HE: 'B',
    HR: '6',
    HU: 'H',
    IT: 'I',
    JA: 'J',
    KO: '3',
    LT: 'X',
    LV: 'Y',
    MS: '7',
    NL: 'N',
    NO: 'O',
    PL: 'L',
    PT: 'P',
    RO: '4',
    RU: 'R',
    SK: 'Q',
    SL: '5',
    SR: '0',
    SV: 'V',
    TH: '2',
    TR: 'T',
    UK: '8',
    ZF: 'M',
    ZH: '1',
  }),
);
export const supportsMessageLanguage = (language: string) => sprasByIso.has(language);

export async function getMessageClass(http: AdtHttpClient, safety: SafetyConfig, name: string, language?: string) {
  checkOperation(safety, OperationType.Read, 'GetMessageClassInfo');
  return parseMessageClass((await readObject(http, messageClassReadUrl(name, language))).body);
}
export function messageClassReadUrl(name: string, language?: string) {
  const key = language === undefined ? undefined : sprasByIso.get(language);
  if (language !== undefined && !key) throw new Error('Unsupported MSAG language. Check the message in SAP.');
  const url = `/sap/bc/adt/messageclass/${encodeURIComponent(name)}`;
  return key ? `${url}?language=${key}` : url;
}

export async function getMessageLanguages(http: AdtHttpClient, safety: SafetyConfig, name: string) {
  checkOperation(safety, OperationType.Read, 'GetMessageClassInfo');
  const { body } = await http.get(`/sap/bc/adt/messageclass/${encodeURIComponent(name)}?all_languages=X`);
  const parsed = parseXml(body);
  const root = parsed.messageClass;
  // Empty classes return a self-closing messageClass. A normal GET instead of
  // a language list is not proof that there are no other texts.
  if (root === '') return [];
  if (!root || typeof root !== 'object' || Object.keys(root).some((k) => k !== 'languages'))
    throw new Error('Could not verify the MSAG language list.');
  const rows = getNestedArray(parsed, 'messageClass', 'languages');
  if (!rows.length) throw new Error('Invalid MSAG language list.');
  return rows.map((row) => String(row['@_language'] ?? ''));
}
