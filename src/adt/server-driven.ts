/**
 * Generic "server-driven object" (SDO) read/write path. Most SDO types need ABAP Platform 2025
 * (SAP_BASIS 8.16+), but some (DTDC, DSFD, DRTY, EVTB) also ship on S/4HANA 2023 (758) — availability is
 * discovery-gated per type, never a hardcoded release.
 *
 * These repository object types share ONE AFF generic-object contract:
 *   - metadata: GET …/{name}   (Accept = per-type metadataContentType) → <blue:blueSource> or <dtdc:dtdcSource>
 *   - content : GET …/{name}/source/main                                                → AFF JSON *or* DDL text
 * Rather than per-type plumbing, this module exposes a curated registry of high-value types
 * and ONE generic engine, discovery-gated so pre-8.16 systems degrade cleanly.
 *
 * WRITE (create/update-source/delete) is supported and reuses the verified machinery:
 *   - CREATE = POST <collection-href>  (Content-Type = the type's metadataContentType) with a minimal
 *             metadata body (blue:blueSource / dtdc:dtdcSource; adtcore:type/name/description + packageRef) → 201.
 *   - SOURCE = lock (crud.ts) → PUT <url>/source/main?lockHandle=… → unlock. The Content-Type is
 *             per-type (registry `sourceFormat`): application/json for the AFF-JSON types,
 *             text/plain for entries with sourceFormat='text'. The wrong one is a hard 415.
 *   - DELETE = lock → http.delete(<url>?lockHandle=…) → unlock.
 *   - ACTIVATE is the generic devtools activate() against the object URL (callers use SAPActivate).
 * Create never auto-activates. APLO (and UIAD source) saves are active immediately; the other
 * types stay inactive until SAPActivate.
 *
 * The create `adtcore:type` subtype is NOT uniformly "<code>/TYP" (EVTB=EVTB/EVB, DTDC=DTDC/DF) and
 * the metadata content-type varies (blues v1, EVTO=blues v2, DTDC=ddic.dtdc.v1) — all stored per
 * registry entry, verified live: the blue family on 816, DTDC create→activate on 758 + 816.
 */
import { logger } from '../server/logger.js';
import { postCreate } from './create-request.js';
import { lockObject, unlockObject } from './crud.js';
import { DataResponseBudget } from './data-result-context.js';
import { fetchDiscoveryDocument, resolveAcceptType } from './discovery.js';
import { AdtApiError, AdtError } from './errors.js';
import type { AdtHttpClient, AdtResponse } from './http.js';
import { DIRECT_PACKAGE_NAME } from './package-contents.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { checkObjectTransport, checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseTableIndexName, TABLE_INDEX_COLLECTION, tableIndexParentUrl } from './table-index.js';
import type { DiscoveryMap, ServerDrivenObjectMetadata, ServerDrivenObjectResult } from './types.js';
import { escapeXmlAttr, parseServerDrivenMetadata, parseXml } from './xml-parser.js';

/** Registry entry for a curated server-driven object type. */
export interface SdoRegistryEntry {
  /** ADT collection href (parent URL — the create POST target). */
  href: string;
  /** Human-readable label. */
  label: string;
  /**
   * `adtcore:type` used in the create body. NOT uniformly "<code>/TYP" — EVTB uses EVTB/EVB.
   * Verified live on 816.
   */
  createType: string;
  /**
   * Metadata content-type for BOTH the metadata GET (Accept) and the create POST (Content-Type).
   * Most types use `application/vnd.sap.adt.blues.vN+xml` (version set per entry); DTDC uses its
   * own `application/vnd.sap.adt.ddic.dtdc.v1+xml`. Matched by `discoveryMarker` in the gate.
   */
  metadataContentType: string;
  /**
   * Local name of the metadata root element AFTER the parser strips namespace prefixes
   * (`removeNSPrefix: true`): `blueSource` for the blue family, `dtdcSource` for DTDC. Drives the
   * parse path (`parseServerDrivenMetadata`).
   */
  metadataRootLocalName: string;
  /**
   * Qualified root element name + its namespace URI for the create body. Blue family:
   * `blue:blueSource` / `http://www.sap.com/wbobj/blue`. DTDC: `dtdc:dtdcSource` /
   * `http://www.sap.com/adt/ddic/dtdcsources`. Drives the build path.
   */
  metadataRootQName: string;
  metadataNamespace: string;
  /**
   * Substring the discovery gate matches against the collection's advertised Accept type: `blues`
   * for the blue family, `dtdc` for DTDC. Version-agnostic (matches v1/v2).
   */
  discoveryMarker: string;
  /** Require positive evidence for the collection even when discovery cannot be loaded. */
  requireDiscovery?: true;
  /**
   * Source flavor — drives BOTH the client-side validation and the PUT Content-Type. NOT uniform:
   * the AFF-JSON types 415 on text/plain, and the DDL-text types 415 on
   * application/json. Live-verified per type on 816.
   */
  sourceFormat: SdoSourceFormat;
  /** Object URLs use the lower-case name (SAP's own clients address these types in lower case). */
  lowercaseName?: true;
  /** Required wizard field copied from generalInformation in the AFF source. */
  creationProperty?: { field: string; maxLength?: number };
  /**
   * Full documents require SAP's published schema and its required fields.
   * The original check validates supplied fields and permits a missing schema.
   */
  schemaCheck?: true | 'full';
}

/** AFF JSON body vs plain DDL text. Required per entry — a wrong guess is a hard 415 from SAP. */
export type SdoSourceFormat = 'json' | 'text';

/**
 * Shared metadata-format fields for registry entries using the "blue" family — every
 * blue type has the identical root element/namespace/discovery marker; only its content-type version
 * (v1/v2) and source flavor differ. Spread into each blue entry so the shape can't drift.
 */
const BLUE_METADATA = {
  metadataRootLocalName: 'blueSource',
  metadataRootQName: 'blue:blueSource',
  metadataNamespace: 'http://www.sap.com/wbobj/blue',
  discoveryMarker: 'blues',
} as const;

const BLUES_V1 = 'application/vnd.sap.adt.blues.v1+xml';
const BLUES_V2 = 'application/vnd.sap.adt.blues.v2+xml';

// PCFN reads share the native blue format. Only entries in SDO_REGISTRY can reach mutation builders.
const PCFN_READ = {
  href: '/sap/bc/adt/predefinedfields/objects',
  metadataRootLocalName: BLUE_METADATA.metadataRootLocalName,
  discoveryMarker: BLUE_METADATA.discoveryMarker,
  metadataContentType: BLUES_V1,
  lowercaseName: true,
} as const;
const PCFN_MAX_BYTES = 2 * 1024 * 1024;

/** Content-Type for the source PUT, derived from the type's declared source flavor. */
export function serverDrivenSourceContentType(code: string): string {
  const format = sdoEntry(code).sourceFormat;
  switch (format) {
    case 'json':
      return 'application/json';
    case 'text':
      return 'text/plain';
    default: {
      // A new SdoSourceFormat must map to a content type here — falling through would only
      // surface as a live 415. Exhaustiveness is a compile error, not a runtime surprise.
      const unhandled: never = format;
      throw new AdtApiError(`Unhandled server-driven source format "${String(unhandled)}".`, 500, '');
    }
  }
}

/** Schema validation policy for creates and updates. */
export function serverDrivenSchemaCheck(code: string): SdoRegistryEntry['schemaCheck'] {
  return sdoEntry(code).schemaCheck;
}

/** Declared source flavor for a registered type (drives the client-side JSON parse gate). */
export function serverDrivenSourceFormat(code: string): SdoSourceFormat {
  return sdoEntry(code).sourceFormat;
}

export function serverDrivenCreationProperty(code: string): SdoRegistryEntry['creationProperty'] {
  return sdoEntry(code).creationProperty;
}

/**
 * The registered server-driven type codes, in registry (= LLM tool-surface) order. The SAPRead/
 * SAPWrite rows in src/handlers/tool-registry.ts derive from this tuple, so registering a type
 * here is the ONLY step needed to expose it — `btp: true` by construction (runtime availability is
 * discovery-gated per system, so a type absent on a release degrades cleanly).
 */
export const SDO_TYPES = [
  'DESD',
  'DTSC',
  'CSNM',
  'EVTB',
  'EVTO',
  'COTA',
  'DSFD',
  'DTDC',
  'UIAD',
  'UIST',
  'DRTY',
  'APLO',
  'SAJC',
  'SAJT',
  'RONT',
  'NONT',
  'TABL/DTI',
  'SMBC',
  'UIPG',
  'SFPF',
] as const;

/** Curated registry of high-value server-driven object types — keys are exactly SDO_TYPES. */
export const SDO_REGISTRY = {
  DESD: {
    href: '/sap/bc/adt/ddic/desd',
    label: 'CDS Logical External Schema',
    createType: 'DESD/TYP',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  DTSC: {
    href: '/sap/bc/adt/ddic/dtsc/sources',
    label: 'CDS Static Cache (table-entity buffer)',
    createType: 'DTSC/TYP',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'text',
  },
  CSNM: {
    href: '/sap/bc/adt/csn/csnm',
    label: 'Core Schema Notation Model (CSN)',
    createType: 'CSNM/TYP',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  EVTB: {
    href: '/sap/bc/adt/businessservices/evtbevb',
    label: 'RAP Event Binding',
    createType: 'EVTB/EVB',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  EVTO: {
    href: '/sap/bc/adt/businessservices/evtoevo',
    label: 'RAP Event Object',
    createType: 'EVTO/EVO',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  COTA: {
    href: '/sap/bc/adt/conn/commtargets',
    label: 'Communication Target',
    createType: 'COTA/TYP',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  DSFD: {
    href: '/sap/bc/adt/ddic/dsfd/sources',
    label: 'CDS Scalar Function Definition',
    createType: 'DSFD/SCF',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'text',
  },
  // DTDC is the first NON-blue server-driven type: its own metadata format (<dtdc:dtdcSource> +
  // application/vnd.sap.adt.ddic.dtdc.v1+xml), DDL-text source. Available on 758 + 816.
  DTDC: {
    href: '/sap/bc/adt/ddic/dtdc/sources',
    label: 'CDS Dynamic Cache',
    createType: 'DTDC/DF',
    metadataContentType: 'application/vnd.sap.adt.ddic.dtdc.v1+xml',
    metadataRootLocalName: 'dtdcSource',
    metadataRootQName: 'dtdc:dtdcSource',
    metadataNamespace: 'http://www.sap.com/adt/ddic/dtdcsources',
    discoveryMarker: 'dtdc',
    sourceFormat: 'text',
  },
  // Launchpad content: the LADI replaces the deprecated tile/target-mapping model and is the
  // developer-owned unit on ABAP Cloud. blues.v2 (v1 -> 406, verified on 816).
  // Manual Cloud-language items are editable, including on-prem 816. Generated items and Standard
  // language items can be readonly. The UIAD writer probes the object's root configuration flag.
  UIAD: {
    href: '/sap/bc/adt/fiori/uiad',
    label: 'Launchpad App Descriptor Item (LADI)',
    createType: 'UIAD/TYP',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  UIST: {
    href: '/sap/bc/adt/fiori/uisttop',
    label: 'Launchpad Space Template',
    createType: 'UIST/TOP',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    sourceFormat: 'json',
    lowercaseName: true,
    creationProperty: { field: 'title', maxLength: 100 },
  },
  // Plain blue sibling of DSFD. DRTY/STY covers scalar types AND enums, so create needs no subtype
  // routing. DDL-text source (JSON PUT = 415). Verified 758/816: docs/research/2026-09-18-drty-cds-type-adt-contract.md
  DRTY: {
    href: '/sap/bc/adt/ddic/drty/sources',
    label: 'CDS Type (scalar type / enum)',
    createType: 'DRTY/STY',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'text',
  },
  // Application Log Object (SLG0 successor for ABAP Cloud): header + subobjects in AFF JSON.
  APLO: {
    href: '/sap/bc/adt/applicationlog/objects',
    label: 'Application Log Object',
    createType: 'APLO/TYP',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
    schemaCheck: true,
  },
  // Adobe form object (ADT form, data provider = service definition). The XDP layout is not part of
  // the AFF JSON source; it travels via the server-driven actions in src/adt/sfpf.ts.
  SFPF: {
    href: '/sap/bc/adt/formobjects/sfpf5f',
    label: 'Adobe Form',
    createType: 'SFPF/5F',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  // Application Job Catalog Entry / Template: blues v2, and SAP reports the bare code (no subtype)
  // as adtcore:type. Verified 816: docs/research/2026-09-28-aplo-sajc-sajt-adt-contract.md
  SAJC: {
    href: '/sap/bc/adt/applicationjob/catalogs',
    label: 'Application Job Catalog Entry',
    createType: 'SAJC',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    sourceFormat: 'json',
    creationProperty: { field: 'className' },
  },
  SAJT: {
    href: '/sap/bc/adt/applicationjob/templates',
    label: 'Application Job Template',
    createType: 'SAJT',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    sourceFormat: 'json',
    creationProperty: { field: 'catalogName' },
  },
  // SAP object type and its node types (RAP business object modeling): blues v2, AFF JSON source.
  RONT: {
    href: '/sap/bc/adt/businessobjects/rontrot',
    label: 'SAP Object Type',
    createType: 'RONT/ROT',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  NONT: {
    href: '/sap/bc/adt/businessobjects/nontnot',
    label: 'SAP Object Node Type',
    createType: 'NONT/NOT',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    sourceFormat: 'json',
  },
  'TABL/DTI': {
    href: TABLE_INDEX_COLLECTION,
    label: 'Table secondary index',
    createType: 'TABL/DTI',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
    lowercaseName: true,
  },
  // Business Configuration Maintenance Object. Create, update and delete follow the blue pattern;
  // discovery advertises no $new templates, but `$new/schema` answers. The smbc object generator
  // remains the route when service and data model do not exist yet.
  // Evidence: docs/research/abap-types/types/smbc.md
  SMBC: {
    href: '/sap/bc/adt/bct/smbctyp',
    label: 'Business Configuration Maintenance Object',
    createType: 'SMBC/TYP',
    metadataContentType: BLUES_V1,
    ...BLUE_METADATA,
    sourceFormat: 'json',
    lowercaseName: true,
    schemaCheck: true,
  },
  UIPG: {
    href: '/sap/bc/adt/fiori/uipgtyp',
    label: 'Launchpad Page Template',
    createType: 'UIPG/TYP',
    metadataContentType: BLUES_V2,
    ...BLUE_METADATA,
    requireDiscovery: true,
    sourceFormat: 'json',
    lowercaseName: true,
    creationProperty: { field: 'title', maxLength: 100 },
    schemaCheck: 'full',
  },
} satisfies Record<(typeof SDO_TYPES)[number], SdoRegistryEntry>;

// String-indexed view of the registry for the unknown-code lookups below (the satisfies-typed
// object has exactly the SDO_TYPES keys, which a plain `string` cannot index).
const REGISTRY_BY_CODE: Record<string, SdoRegistryEntry | undefined> = SDO_REGISTRY;

/** True when `code` is one of the registered server-driven object types. */
export function isServerDrivenObjectType(code: string): boolean {
  return Object.hasOwn(SDO_REGISTRY, code);
}

export function isServerDrivenReadType(code: string): boolean {
  return code === 'PCFN' || isServerDrivenObjectType(code);
}

function findReadEntry(
  code: string,
): Pick<SdoRegistryEntry, 'href' | 'metadataContentType' | 'discoveryMarker' | 'requireDiscovery'> | undefined {
  return code === 'PCFN' ? PCFN_READ : REGISTRY_BY_CODE[code];
}

/** Registry lookup that throws a clean 400 for an unknown code (shared by every engine fn). */
function sdoEntry(code: string): SdoRegistryEntry {
  const entry = REGISTRY_BY_CODE[code];
  if (!entry) throw new AdtApiError(`Unknown server-driven object type "${code}".`, 400, '');
  return entry;
}

/** ADT object URL for a server-driven object: collection href + url-encoded name. */
export function serverDrivenObjectUrl(code: string, name: string): string {
  if (code === 'TABL/DTI') parseTableIndexName(name);
  return objectUrlForEntry(sdoEntry(code), name);
}

function objectUrlForEntry(entry: Pick<SdoRegistryEntry, 'href' | 'lowercaseName'>, name: string): string {
  return `${entry.href}/${encodeObjectNameSegment(entry.lowercaseName ? name.toLowerCase() : name)}`;
}

/** Full source schema on create. For UIPG, `$new/schema` only describes the wizard. */
export function serverDrivenCreateSchemaUrl(code: string): string {
  const entry = sdoEntry(code);
  return `${entry.href}/${entry.schemaCheck === 'full' ? '$schema' : '$new/schema'}`;
}

/**
 * The metadata content-type for a type — used as the metadata GET Accept (incl. package resolution,
 * where the metadata root's packageRef only renders under this Accept) and the create POST
 * Content-Type. Per type (EVTO → blues v2, DTDC → its own dtdc type). Throws for an unknown code.
 */
export async function serverDrivenMetadataContentType(
  http: AdtHttpClient,
  safety: SafetyConfig,
  code: string,
): Promise<string> {
  const support = code === 'COTA' && (await ensureServerDrivenSupport(http, safety, code));
  return support ? support.metadataContentType : sdoEntry(code).metadataContentType;
}

/**
 * Capability gate — true iff ADT discovery advertises the type's collection with its per-type
 * metadata accept (the blue family's `blues`, DTDC's `dtdc`; present on the releases that ship the
 * type, absent otherwise). Returns undefined when discovery has not been loaded (caller may attempt
 * and let a 404 surface). Mirrors supportsExplicitTransportTarget() / supportsCdsTestCases().
 * Version-agnostic: `discoveryMarker` is a substring, so it matches v1 and v2.
 */
export function supportsServerDrivenObject(http: AdtHttpClient, code: string): boolean | undefined {
  const entry = findReadEntry(code);
  if (!entry) return false;
  if (!http.hasDiscoveryData()) return undefined;
  if (entry.requireDiscovery && !http.hasDiscoveryCollection(entry.href)) return false;
  const accept = http.discoveryAcceptFor(entry.href);
  // SAP lists a collection without media types for a user who may not create the object type.
  if (!accept && http.hasDiscoveryCollection(entry.href)) return undefined;
  return (accept ?? '').includes(entry.discoveryMarker);
}

/**
 * Return the supported metadata media type, or false when the collection is unavailable.
 *
 * The sync check returns `undefined` on a cold discovery map. Direct CLI calls normally probe
 * before dispatch, but the map may stay cold if the probe is skipped or fails to populate it.
 * Callers that treated only an explicit `false` as "unavailable" fell through to the request and
 * surfaced a raw 404 with a "verify the name exists" hint for a type absent on that release.
 *
 * `safety` is REQUIRED: fetchDiscoveryDocument issues an unguarded GET, and this runs inside a tool
 * call, so it must pass the safety ceiling. Read is always permitted at that layer today, so this is
 * a convention guard (and a real gate if a Read restriction is ever added), not an active control.
 * The fetched map is used locally and deliberately NOT stored: server.ts re-injects the cached map
 * before every tool call, and writing to the shared client would leak one user's capability view
 * under the non-strict principal-propagation fallback.
 *
 * Older types keep their known-path fallback when discovery is unreachable. Types that require
 * discovery need the exact collection. SAP permissions and the package allowlist apply in both cases.
 *
 * Re-check a cached negative with the caller's identity. Keep it if the caller supplies no evidence.
 */
export async function ensureServerDrivenSupport(
  http: AdtHttpClient,
  safety: SafetyConfig,
  code: string,
): Promise<{ metadataContentType: string; discovery?: DiscoveryMap } | false> {
  const entry = findReadEntry(code);
  if (!entry) return false;
  const cached = supportsServerDrivenObject(http, code);
  let accept = http.discoveryAcceptFor(entry.href);
  let discovery: DiscoveryMap | undefined;
  if (cached !== true) {
    checkOperation(safety, OperationType.Read, 'FetchDiscovery');
    const { map } = await fetchDiscoveryDocument(http);
    if (map.size === 0) {
      return cached === false || entry.requireDiscovery
        ? false
        : { metadataContentType: entry.metadataContentType, discovery: map };
    }
    discovery = map;
    if (entry.requireDiscovery && !map.has(entry.href)) return false;
    accept = entry.requireDiscovery ? map.get(entry.href)?.[0] : resolveAcceptType(map, entry.href);
    if (accept ? !accept.includes(entry.discoveryMarker) : !map.has(entry.href)) return false;
  }
  return {
    metadataContentType: code === 'COTA' && accept === BLUES_V2 ? BLUES_V2 : entry.metadataContentType,
    discovery,
  };
}

/** Shared "this release does not have this type" message for the three SDO entry points. */
export function serverDrivenUnavailableMessage(tool: string, code: string): string {
  return (
    `${tool} type=${code} (server-driven object): this system does not advertise ADT support for it. ` +
    'These types are discovery-gated and depend on the SAP release / support package ' +
    '(e.g. DTSC/CSNM/EVTO ship on ABAP Platform 2025 / SAP_BASIS 8.16+, while DTDC/DSFD/EVTB and UIAD backports also ship on S/4HANA 2023 / 758).'
  );
}

function confirmServerDrivenVersion(
  metadata: ServerDrivenObjectMetadata,
  code: string,
  name: string,
  version?: string,
) {
  // SAP can substitute the other version when the requested one does not exist.
  if (version && metadata.version !== version) {
    throw new AdtError(
      `Cannot confirm ${version} version of ${code} ${name}: SAP metadata reports ${metadata.version || 'no version'}. ` +
        'No source returned. Use version="auto" for the available developer view.',
    );
  }
}

/**
 * SAP 816 returns the available version when the requested form version does not exist.
 * Only a successful metadata response identifying this form and version proves that fallback.
 */
export async function readFormVersion(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  requested: 'active' | 'inactive',
): Promise<'active' | 'inactive'> {
  checkOperation(safety, OperationType.Read, 'ReadFormVersion');
  const entry = SDO_REGISTRY.SFPF;
  const response = await http.get(`${serverDrivenObjectUrl('SFPF', name)}?version=${requested}`, {
    Accept: entry.metadataContentType,
    'Cache-Control': 'no-cache',
  });
  const metadata = parseServerDrivenMetadata(response.body, entry.metadataRootLocalName);
  if (
    metadata.name.toUpperCase() !== name.toUpperCase() ||
    metadata.type !== entry.createType ||
    (metadata.version !== 'active' && metadata.version !== 'inactive')
  ) {
    throw new AdtError(`SAP returned unexpected version metadata for form ${name}.`);
  }
  return metadata.version;
}

/**
 * SFPF source save of an active form, as Eclipse ADT does it (816): PUT the AFF source, then PUT the
 * active metadata back under the same lock. The metadata PUT gives the new inactive version the
 * layout; without it activation fails with "Please upload layout". SAP takes the description only
 * from `adtcore:description`, so the metadata carries `header.description` of the source.
 * Returns undefined for a form without an active version (source PUT only). Refuses a pending draft.
 */
async function activeFormMetadataForSave(
  session: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  source: string,
): Promise<string | undefined> {
  // An explicit inactive lookup also sees drafts which the developer view can hide.
  if ((await readFormVersion(session, safety, name, 'inactive')) === 'inactive') {
    if ((await readFormVersion(session, safety, name, 'active')) === 'inactive') return undefined;
    throw new AdtError(
      `Cannot update the AFF source of form ${name}: it has an active version and a pending inactive version, ` +
        'which may have lost its layout (SAP_BASIS 816). Review the draft first. If ready, use SAPActivate. If activation fails, resolve it in ADT.',
    );
  }
  const entry = SDO_REGISTRY.SFPF;
  const response = await session.get(`${serverDrivenObjectUrl('SFPF', name)}?version=active`, {
    Accept: entry.metadataContentType,
    'Cache-Control': 'no-cache',
  });
  const metadata = parseServerDrivenMetadata(response.body, entry.metadataRootLocalName);
  if (
    metadata.name.toUpperCase() !== name.toUpperCase() ||
    metadata.type !== entry.createType ||
    metadata.version !== 'active'
  ) {
    throw new AdtError(`SAP returned unexpected active metadata for form ${name}. Nothing was saved.`);
  }
  let description: unknown;
  try {
    description = (JSON.parse(source) as { header?: { description?: unknown } } | null)?.header?.description;
  } catch {
    // The source PUT reports invalid JSON; keep the stored description.
  }
  // SAP 816 accepts a blank AFF description but rejects a blank metadata description after saving the source.
  return typeof description === 'string' && description.trim()
    ? withRootDescription(response.body, entry.metadataRootQName, description)
    : response.body;
}

/** Set `adtcore:description` on the metadata root element (replaced in place, or added). */
function withRootDescription(xml: string, rootQName: string, description: string): string {
  const root = new RegExp(`<${rootQName}\\b[^>]*>`).exec(xml);
  if (!root) throw new AdtError(`SAP returned metadata without a ${rootQName} element.`);
  const attribute = `adtcore:description="${escapeXmlAttr(description)}"`;
  const existing = /(\s)adtcore:description="[^"]*"/;
  const tag = existing.test(root[0])
    ? root[0].replace(existing, (_, space: string) => `${space}${attribute}`)
    : `<${rootQName} ${attribute}${root[0].slice(rootQName.length + 1)}`;
  return xml.slice(0, root.index) + tag + xml.slice(root.index + root[0].length);
}

/** The AFF source of an active form was saved, but its metadata wasn't: the draft may have no layout. */
export class SfpfMetadataSaveError extends AdtError {}

async function putActiveFormMetadata(session: AdtHttpClient, url: string, name: string, xml: string): Promise<void> {
  let failure: string;
  try {
    const { statusCode } = await session.put(url, xml, SDO_REGISTRY.SFPF.metadataContentType);
    if (statusCode === 200 || statusCode === 204) return;
    failure = `HTTP ${statusCode}`;
  } catch (error) {
    // Only the status: the error message carries the request URL with the lock handle.
    failure = error instanceof AdtApiError ? `HTTP ${error.statusCode}` : 'request failed';
  }
  throw new SfpfMetadataSaveError(
    `SFPF ${name}: the AFF source was saved, but the metadata save failed (${failure}). The pending inactive ` +
      'version may have no layout and fail to activate. Check the form in ADT.',
  );
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parsePcfnSource(response: AdtResponse): Record<string, unknown> {
  const media = response.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
  if (media !== 'application/json') throw new AdtError('SAP returned an unexpected media type for the PCFN source.');
  let source: unknown;
  try {
    source = JSON.parse(response.body);
  } catch {
    throw new AdtError('SAP returned invalid JSON source for the predefined field enabling.');
  }
  if (
    !isJsonObject(source) ||
    typeof source.formatVersion !== 'string' ||
    !source.formatVersion ||
    !isJsonObject(source.header) ||
    !isJsonObject(source.persistence) ||
    typeof source.persistence.databaseTable !== 'string' ||
    typeof source.persistence.persistenceInclude !== 'string' ||
    typeof source.persistence.fieldPrefix !== 'string' ||
    !Array.isArray(source.predefinedFields) ||
    !source.predefinedFields.every(isJsonObject) ||
    !Array.isArray(source.relatedViewEntities) ||
    !source.relatedViewEntities.every(isJsonObject)
  ) {
    throw new AdtError('SAP returned an unexpected JSON source structure for the predefined field enabling.');
  }
  return source;
}

async function readPcfn(
  http: AdtHttpClient,
  name: string,
  version?: 'active' | 'inactive',
): Promise<ServerDrivenObjectResult> {
  const url = objectUrlForEntry(PCFN_READ, name);
  const query = version ? `?version=${version}` : '';
  const options = { responseBudget: new DataResponseBudget(PCFN_MAX_BYTES, 'pcfn-read', true) };
  const meta = await http.get(`${url}${query}`, { Accept: PCFN_READ.metadataContentType }, options);
  const metadata = parseServerDrivenMetadata(meta.body, PCFN_READ.metadataRootLocalName);
  if (metadata.type !== 'PCFN/PCF' || metadata.name.toUpperCase() !== name.toUpperCase()) {
    throw new AdtError('SAP returned unexpected metadata for the predefined field enabling name or type.');
  }
  if (
    !metadata.package ||
    metadata.package.trim() !== metadata.package ||
    !DIRECT_PACKAGE_NAME.test(metadata.package)
  ) {
    throw new AdtError('SAP did not report a valid package for the predefined field enabling.');
  }
  if (metadata.version !== 'active' && metadata.version !== 'inactive') {
    throw new AdtError('SAP did not report an active or inactive version for the predefined field enabling.');
  }
  confirmServerDrivenVersion(metadata, 'PCFN', name, version);
  const source = await http.get(`${url}/source/main${query}`, { Accept: 'application/json' }, options);
  return { ...metadata, source: parsePcfnSource(source) };
}

/**
 * Read a server-driven object: its metadata (blue:blueSource or dtdc:dtdcSource) + source (AFF JSON
 * or DDL text). The source is JSON-parsed when possible (raw text otherwise). Throws AdtApiError 404
 * for a nonexistent object. Explicit versions must match the returned metadata; omission keeps
 * SAP's developer view. Gate availability with supportsServerDrivenObject() on unknown systems.
 */
export async function getServerDrivenObject(
  http: AdtHttpClient,
  safety: SafetyConfig,
  code: string,
  name: string,
  version?: 'active' | 'inactive',
  metadataContentType?: string,
): Promise<ServerDrivenObjectResult> {
  checkOperation(safety, OperationType.Read, 'GetServerDrivenObject');
  if (code === 'PCFN') return readPcfn(http, name, version);
  const entry = sdoEntry(code);
  const objUrl = serverDrivenObjectUrl(code, name);

  const selectedVersion = version ?? (code === 'TABL/DTI' ? 'inactive' : undefined);
  const query = selectedVersion ? `?version=${selectedVersion}` : '';
  const metaResp = await http.get(`${objUrl}${query}`, {
    Accept: metadataContentType ?? (await serverDrivenMetadataContentType(http, safety, code)),
  });
  const metadata = parseServerDrivenMetadata(metaResp.body, entry.metadataRootLocalName);
  confirmServerDrivenVersion(metadata, code, name, version);

  const srcResp = await http.get(`${objUrl}/source/main${query}`, { Accept: 'application/json, */*' });
  let source: unknown = srcResp.body;
  try {
    source = JSON.parse(srcResp.body);
  } catch {
    // Non-JSON source — keep the raw text.
  }
  return { ...metadata, source };
}

/**
 * Build the minimal metadata create body for a server-driven object — the per-type root element
 * (blue:blueSource or dtdc:dtdcSource) with the verified `createType` for `adtcore:type`
 * (e.g. DESD/TYP, EVTB/EVB, DTDC/DF) + the package ref.
 *
 * NOTE — no `adtcore:masterLanguage`: live-verified on a4h-2025 (816) that ADT *silently ignores*
 * that attribute for these objects (create with masterLanguage="DE" → object still read back as the
 * session language). The object's master language comes from the `sap-language` request param (the
 * session = `config.language` / SAP_LANGUAGE), as with other source-based objects (cf. #343). Emitting
 * it would be an ADT-ignored attribute — so the body here is exactly the form proven to create every
 * registered type.
 */
export type UiadLanguageVersion = 'standard' | 'keyUser' | 'cloudDevelopment';

/**
 * Types whose create body carries `adtcore:abapLanguageVersion`. SFPF: SAP takes the version only from
 * the create body (the AFF header is not applied), and the released form reader CL_FP_FORM_READER
 * refuses forms that are not ABAP for Cloud Development (live 816).
 */
const CREATE_LANGUAGE_VERSION_TYPES = new Set(['UIAD', 'SFPF']);
const LANGUAGE_VERSIONS: readonly string[] = ['standard', 'keyUser', 'cloudDevelopment'];

/** `header.abapLanguageVersion` of an AFF JSON source when it is a known value; otherwise undefined. */
export function affHeaderLanguageVersion(json: unknown): UiadLanguageVersion | undefined {
  const header = (json as { header?: { abapLanguageVersion?: unknown } } | null | undefined)?.header;
  const version = header?.abapLanguageVersion;
  return typeof version === 'string' && LANGUAGE_VERSIONS.includes(version)
    ? (version as UiadLanguageVersion)
    : undefined;
}

export function buildServerDrivenMetadataXml(
  code: string,
  name: string,
  pkg: string,
  description: string,
  languageVersion?: UiadLanguageVersion,
  creationProperties?: Record<string, string>,
): string {
  const entry = sdoEntry(code);
  const [prefix] = entry.metadataRootQName.split(':');
  const container =
    code === 'TABL/DTI'
      ? `  <adtcore:containerRef adtcore:name="${escapeXmlAttr(parseTableIndexName(name).table)}" adtcore:type="TABL/DT" adtcore:uri="${escapeXmlAttr(tableIndexParentUrl(name))}"/>\n`
      : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<${entry.metadataRootQName} xmlns:${prefix}="${entry.metadataNamespace}" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:type="${escapeXmlAttr(entry.createType)}" adtcore:name="${escapeXmlAttr(name)}" adtcore:description="${escapeXmlAttr(description)}"${CREATE_LANGUAGE_VERSION_TYPES.has(code) && languageVersion ? ` adtcore:abapLanguageVersion="${escapeXmlAttr(languageVersion)}"` : ''}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
${container}${creationProperties ? `  <blue:additionalCreationProperties><adtcore:content adtcore:type="application/vnd.sap.adt.objecttype.new.content.additional.v1+json">${escapeXmlAttr(JSON.stringify(creationProperties))}</adtcore:content></blue:additionalCreationProperties>\n` : ''}</${entry.metadataRootQName}>`;
}

/** Options shared by the SDO write operations. */
export interface ServerDrivenWriteOptions {
  transport?: string;
  /** Internal mutation accounting; never a tool input. */
  onSourceWrite?: (state: 'attempted' | 'confirmed') => void;
  onUnlockFailure?: () => void;
}

/**
 * Create a server-driven object (metadata only — POST the <blue:blueSource> body to the collection
 * href with the type's metadata content-type). APLO is immediately active; other generic types
 * need activation. Job objects also need their creation reference. Returns the raw response body.
 */
export async function createServerDrivenObject(
  http: AdtHttpClient,
  safety: SafetyConfig,
  code: string,
  name: string,
  opts: {
    package: string;
    description: string;
    transport?: string;
    languageVersion?: UiadLanguageVersion;
    creationProperties?: Record<string, string>;
    metadataContentType?: string;
  },
): Promise<string> {
  checkOperation(safety, OperationType.Create, 'CreateServerDrivenObject');
  checkObjectTransport(safety, opts.transport);
  const entry = sdoEntry(code);
  const body = buildServerDrivenMetadataXml(
    code,
    name,
    opts.package,
    opts.description,
    opts.languageVersion,
    opts.creationProperties,
  );
  const url = opts.transport ? `${entry.href}?corrNr=${encodeURIComponent(opts.transport)}` : entry.href;
  const resp = await postCreate(
    http,
    url,
    body,
    opts.metadataContentType ?? (await serverDrivenMetadataContentType(http, safety, code)),
  );
  return resp.body;
}

/**
 * Write the source of a server-driven object: lock → PUT …/source/main → unlock (guaranteed via
 * try-finally). The Content-Type comes from the type's declared sourceFormat — AFF-JSON types take
 * application/json, entries with sourceFormat='text' take text/plain; the wrong one is a 415.
 * Auto-propagates the lock's corrNr when no explicit transport is supplied (same contract as
 * crud.ts safeUpdateSource).
 */
export async function updateServerDrivenObjectSource(
  http: AdtHttpClient,
  safety: SafetyConfig,
  code: string,
  name: string,
  source: string,
  opts: ServerDrivenWriteOptions = {},
): Promise<void> {
  checkOperation(safety, OperationType.Update, 'UpdateServerDrivenObjectSource');
  checkObjectTransport(safety, opts.transport);
  const objUrl = serverDrivenObjectUrl(code, name);
  await http.withStatefulSession(async (session) => {
    const lock = await lockObject(session, safety, objUrl, 'MODIFY');
    const transport = opts.transport ?? (lock.corrNr || undefined);
    let unconfirmedStatus: number | undefined;
    let unlockError: unknown;
    let metadataError: SfpfMetadataSaveError | undefined;
    try {
      // Read under the same modify lock as the PUTs.
      const formMetadata = code === 'SFPF' ? await activeFormMetadataForSave(session, safety, name, source) : undefined;
      const params = [`lockHandle=${encodeURIComponent(lock.lockHandle)}`];
      if (transport) params.push(`corrNr=${encodeURIComponent(transport)}`);
      opts.onSourceWrite?.('attempted');
      const { statusCode } = await session.put(
        `${objUrl}/source/main?${params.join('&')}`,
        source,
        serverDrivenSourceContentType(code),
        undefined,
        // Keep an uncertain index save as one attempt; report its state instead of replaying it.
        code === 'TABL/DTI' ? { retryTransientErrors: false } : undefined,
      );
      // HTTP 200 and 204 confirm an existing resource's PUT (RFC 9110 §9.3.4).
      if (statusCode === 200 || statusCode === 204) opts.onSourceWrite?.('confirmed');
      else unconfirmedStatus = statusCode;
      if (formMetadata !== undefined && unconfirmedStatus === undefined) {
        try {
          await putActiveFormMetadata(session, `${objUrl}?${params.join('&')}`, name, formMetadata);
        } catch (error) {
          // Reported after the unlock, together with an unlock failure if there is one.
          if (!(error instanceof SfpfMetadataSaveError)) throw error;
          metadataError = error;
        }
      }
    } finally {
      try {
        await unlockObject(session, objUrl, lock.lockHandle);
      } catch (error) {
        unlockError = error;
        logger.warn('Server-driven object unlock failed; a SAP lock may remain.', {
          objectUrl: objUrl,
          ...(error instanceof AdtApiError ? { statusCode: error.statusCode } : {}),
        });
        opts.onUnlockFailure?.();
      }
    }
    // A thrown PUT error still takes precedence over any unlock error.
    if (unconfirmedStatus !== undefined) {
      const response =
        unconfirmedStatus === 202
          ? 'SAP accepted the source update (HTTP 202).'
          : `SAP returned unexpected HTTP ${unconfirmedStatus} for the source update.`;
      const unlockStatus = unlockError instanceof AdtApiError ? ` (HTTP ${unlockError.statusCode})` : '';
      const cleanup = unlockError === undefined ? '' : ` Unlock failed${unlockStatus} and a SAP lock may remain.`;
      throw new AdtError(`${response} The source save is unconfirmed.${cleanup} Read the object before editing again.`);
    }
    if (metadataError !== undefined) {
      if (unlockError === undefined) throw metadataError;
      const unlockStatus = unlockError instanceof AdtApiError ? ` (HTTP ${unlockError.statusCode})` : '';
      throw new SfpfMetadataSaveError(
        `${metadataError.message} Unlock failed${unlockStatus} and a SAP lock may remain.`,
      );
    }
    if (unlockError !== undefined) throw unlockError;
  });
}

/** Check only when advertised; older targets still receive the post-delete absence check. */
async function checkServerDrivenDeletion(
  http: AdtHttpClient,
  safety: SafetyConfig,
  objUrl: string,
  lockHandle: string,
  discovery?: DiscoveryMap,
): Promise<void> {
  const path = '/sap/bc/adt/deletion/check';
  const contentType = 'application/vnd.sap.adt.deletion.check.request.v1+xml';
  checkOperation(safety, OperationType.Read, 'CheckDeletion');
  let advertised = http.discoveryAcceptFor(path);
  if (discovery || !http.hasDiscoveryData()) {
    const map = discovery ?? (await fetchDiscoveryDocument(http)).map;
    if (map.size === 0) throw new AdtError('Deletion check availability could not be determined. No DELETE was sent.');
    advertised = resolveAcceptType(map, path);
  }
  if (!(advertised ?? '').includes(contentType)) return;
  const response = await http.post(
    path,
    `<del:checkRequest xmlns:del="http://www.sap.com/adt/deletion" xmlns:adtcore="http://www.sap.com/adt/core"><del:object adtcore:uri="${escapeXmlAttr(objUrl)}"><del:lockHandle>${escapeXmlAttr(lockHandle)}</del:lockHandle></del:object></del:checkRequest>`,
    contentType,
    { Accept: 'application/vnd.sap.adt.deletion.check.response.v1+xml' },
  );
  const root = parseXml(response.body).checkResponse as Record<string, unknown> | undefined;
  const objects = Array.isArray(root?.object) ? root.object : root?.object ? [root.object] : [];
  const object = objects[0] as Record<string, unknown> | undefined;
  if (objects.length !== 1 || object?.['@_uri'] !== objUrl || object?.['@_isDeletable'] !== 'true') {
    throw new AdtError(
      'SAP did not confirm that this object can be deleted. Review its deletion check in ADT and resolve dependencies or other refusals. No DELETE was sent.',
    );
  }
  // This path deletes only the locked object. ADT can include children in the same deletion.
  const included = Array.isArray(object.includedObject) ? object.includedObject : [object.includedObject];
  for (const child of included) {
    if (child?.['@_type'] === 'SKTD/TYP') {
      const name = String(child['@_name'] ?? '');
      throw new AdtError(
        `SAP lists the knowledge transfer document ${name} as part of this deletion. Delete it first with SAPWrite(action="delete", type="SKTD", name="${name}"), then retry. No DELETE was sent.`,
      );
    }
    if (child?.['@_mustBeDeletedWithParent'] === 'true') {
      throw new AdtError(
        'SAP requires an included object to be deleted with its parent. Review the deletion in ADT. No DELETE was sent.',
      );
    }
  }
}

/** Delete under a lock, then verify canonical metadata absence in a fresh request. */
export async function deleteServerDrivenObject(
  http: AdtHttpClient,
  safety: SafetyConfig,
  code: string,
  name: string,
  opts: ServerDrivenWriteOptions & { metadataContentType?: string; discovery?: DiscoveryMap } = {},
): Promise<void> {
  checkOperation(safety, OperationType.Delete, 'DeleteServerDrivenObject');
  checkObjectTransport(safety, opts.transport);
  let { metadataContentType, discovery } = opts;
  if (code === 'COTA' && !metadataContentType) {
    const support = await ensureServerDrivenSupport(http, safety, code);
    if (support) ({ metadataContentType, discovery } = support);
  }
  const objUrl = serverDrivenObjectUrl(code, name);
  await http.withStatefulSession(async (session) => {
    const lock = await lockObject(session, safety, objUrl, 'MODIFY');
    const transport = opts.transport ?? (lock.corrNr || undefined);
    try {
      await checkServerDrivenDeletion(session, safety, objUrl, lock.lockHandle, discovery);
      let url = `${objUrl}?lockHandle=${encodeURIComponent(lock.lockHandle)}`;
      if (transport) url += `&corrNr=${encodeURIComponent(transport)}`;
      await session.delete(url);
    } finally {
      try {
        await unlockObject(session, objUrl, lock.lockHandle);
      } catch {
        // Best-effort cleanup: deleted objects can reject unlock. The session closes next.
      }
    }
  });
  checkOperation(safety, OperationType.Read, 'ConfirmDeletion');
  try {
    await http.get(
      objUrl,
      {
        Accept: metadataContentType ?? sdoEntry(code).metadataContentType,
        'Cache-Control': 'no-cache',
      },
      { suppressNotFoundLog: true },
    );
  } catch (error) {
    if (error instanceof AdtApiError && error.isNotFound) return;
    // A failed confirmation is not proof of absence; keep SAP details out of this guidance.
    throw new AdtError(
      `SAP accepted DELETE for ${code} ${name}, but absence could not be verified. Inspect the object in ADT before taking further action; do not blindly repeat DELETE.`,
    );
  }
  throw new AdtError(
    `SAP accepted DELETE for ${code} ${name}, but the object still exists. Deletion is incomplete. Inspect dependencies and its package entry in ADT; do not blindly repeat DELETE.`,
  );
}
