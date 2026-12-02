/**
 * SAPWrite and SAPLint helpers for content types, metadata, validation and package enforcement.
 * The shared server-driven write handler also lives here.
 */

import type { AdtClient } from '../adt/client.js';
import { DataResponseBudget } from '../adt/data-result-context.js';
import {
  adtResponsibleAttr,
  buildDataElementXml,
  buildDomainXml,
  buildMessageClassXml,
  buildServiceBindingXml,
  buildTableTypeXml,
  type DataElementCreateParams,
  type DomainCreateParams,
  type MessageClassCreateParams,
  normalizeAdtLanguage,
  normalizeAdtResponsible,
  type ServiceBindingCreateParams,
} from '../adt/ddic-xml.js';
import { syntaxCheck } from '../adt/devtools.js';
import {
  type BadiImplementationDefinition,
  buildBadiImplementationXml,
  ENHO_XHB_CONTENT_TYPE,
  getBadiEnhancementImplementation,
  mergeBadiImplementationDefinition,
  parseBadiImplementationDefinition,
  resolveBadiFilters,
} from '../adt/enhancement-impl.js';
import { AdtApiError, AdtError, AdtSafetyError } from '../adt/errors.js';
import {
  buildLockObjectXml,
  getLockObject,
  LOCKOBJECT_CONTENT_TYPE,
  type LockObjectDefinition,
  mergeLockObjectDefinition,
  parseLockObjectDefinition,
} from '../adt/lock-object.js';
import { checkAgainstObjectSchema, getObjectSchema } from '../adt/object-schema.js';
import { formatRapPreflightFindings, validateRapSource } from '../adt/rap-preflight.js';
import { checkPackage } from '../adt/safety.js';
import {
  createServerDrivenObject,
  deleteServerDrivenObject,
  ensureServerDrivenSupport,
  serverDrivenCreateSchemaUrl,
  serverDrivenCreationProperty,
  serverDrivenObjectUrl,
  serverDrivenSchemaCheck,
  serverDrivenSourceFormat,
  serverDrivenUnavailableMessage,
  updateServerDrivenObjectSource,
} from '../adt/server-driven.js';
import { tableIndexParentUrl } from '../adt/table-index.js';
import type { ResolvedFeatures, SystemType } from '../adt/types.js';
import { escapeXmlAttr } from '../adt/xml-parser.js';
import type { CachingLayer } from '../cache/caching-layer.js';
import type { LintConfigOptions, RuleOverrides } from '../lint/config-builder.js';
import { validateBeforeWrite } from '../lint/lint.js';
import type { ServerConfig } from '../server/types.js';
import { type CacheSecurityContext, invalidateInactiveList } from './cache-security.js';
import { getCachedFeatures } from './feature-cache.js';
import { isFunctionProcessingType, isFunctionUpdateTaskKind } from './function-processing.js';
import { canonicalTablType, objectUrlForType } from './object-types.js';
import { errorResult, type ToolResult, textResult } from './shared.js';
import { hasDuplicateUistPages } from './write/uist.js';

/**
 * Build LintConfigOptions from server config and cached features.
 *
 * Uses cachedFeatures (from SAPManage probe) when available, but falls back
 * to config.systemType so that --system-type btp works even before the first
 * probe. Without this fallback, cloud lint rules wouldn't apply until a probe
 * populates cachedFeatures.
 */
export function buildLintConfigOptions(config: ServerConfig, ruleOverrides?: RuleOverrides): LintConfigOptions {
  // Probe-detected system type is most accurate; fall back to CLI config
  const cachedFeatures = getCachedFeatures();
  const systemType = cachedFeatures?.systemType ?? (config.systemType !== 'auto' ? config.systemType : undefined);
  const systemTypeSource = cachedFeatures?.systemType
    ? (cachedFeatures.systemTypeSource ?? 'probe')
    : config.systemType !== 'auto'
      ? 'config'
      : 'default';
  return {
    systemType,
    systemTypeSource,
    abapRelease: cachedFeatures?.abapRelease ?? config.abapRelease,
    abapReleaseSource: cachedFeatures?.abapRelease ? 'probe' : config.abapRelease ? 'config' : 'unknown',
    configFile: config.abaplintConfig,
    ruleOverrides,
  };
}

// ─── Object Creation XML ─────────────────────────────────────────────

export const DOMAIN_V2_CONTENT_TYPE = 'application/vnd.sap.adt.domains.v2+xml; charset=utf-8';
export const DATAELEMENT_V2_CONTENT_TYPE = 'application/vnd.sap.adt.dataelements.v2+xml; charset=utf-8';
export const SERVICEBINDING_V2_CONTENT_TYPE =
  'application/vnd.sap.adt.businessservices.servicebinding.v2+xml; charset=utf-8';
// Accept variant WITHOUT media-type parameters. On-prem 758 rejects an Accept that carries
// "; charset=utf-8" on the bindings resource with 406 SADT_RESOURCE 037 ("The message content
// is not acceptable", no accepted-types list — so the generic negotiation retry cannot infer a
// fallback either). Live-verified on S/4HANA 2023: bare type → 200, charset-suffixed → 406.
// Use this for reads (the publish/unpublish package gate); keep the charset form for PUT/POST
// Content-Type only.
export const SERVICEBINDING_V2_ACCEPT = 'application/vnd.sap.adt.businessservices.servicebinding.v2+xml';
const BDEF_CONTENT_TYPE = 'application/vnd.sap.adt.blues.v1+xml';
const MESSAGECLASS_CONTENT_TYPE = 'application/vnd.sap.adt.mc.messageclass+xml';
export const SKTD_V2_CONTENT_TYPE = 'application/vnd.sap.adt.sktdv2+xml';
// Table type (TTYP) create/read — verified live on a4h 758 + 816 (POST → 201).
const TABLETYPE_CONTENT_TYPE = 'application/vnd.sap.adt.tabletype.v1+xml';
// Function group + function module content types — verified live on a4h S/4HANA 2023
// (issue #250). FUGR uses the v3 group envelope; FUNC uses the unversioned fmodule envelope.
const FUNCTION_GROUP_CONTENT_TYPE = 'application/vnd.sap.adt.functions.groups.v3+xml';
const FUNCTION_MODULE_CONTENT_TYPE = 'application/vnd.sap.adt.functions.fmodules+xml';
// FUGR structural include create. The unversioned type is refused by SAP with an explicit
// "Supported Media Types: …fincludes.v2+xml" — verified on npl 7.50 and a4h 758.
const FUNCTION_INCLUDE_CONTENT_TYPE = 'application/vnd.sap.adt.functions.fincludes.v2+xml';
// Measured APLO v1 schemas were about 2.5 KiB. Leave room for schema growth and negotiation responses.
const APLO_SCHEMA_LIMIT_BYTES = 64 * 1024;

export function isMetadataWriteType(type: string): boolean {
  return (
    type === 'DOMA' ||
    type === 'DTEL' ||
    type === 'MSAG' ||
    type === 'SRVB' ||
    type === 'TTYP' ||
    type === 'ENQU' ||
    type === 'ENHO'
  );
}

/** Types that require a specific vendor content type for creation (not application/*) */
function needsVendorContentType(type: string): boolean {
  return (
    type === 'DOMA' ||
    type === 'DTEL' ||
    type === 'BDEF' ||
    type === 'MSAG' ||
    type === 'SKTD' ||
    type === 'TTYP' ||
    type === 'ENQU' ||
    type === 'ENHO' ||
    type === 'FUGR' ||
    type === 'FUNC'
  );
}

/** Content type used for create POST */
export function createContentTypeForType(type: string, cloud = false, fugrInclude = false): string {
  // A FUGR structural include posts to the group's /includes collection, which accepts ONLY the
  // versioned fincludes type (the unversioned one is refused with an explicit "Supported Media
  // Types" message). A bare INCL keeps the wildcard so standalone program includes are unchanged.
  if (type === 'INCL') return fugrInclude ? FUNCTION_INCLUDE_CONTENT_TYPE : 'application/*';
  // Cloud INTF create needs the v5 ST: `application/*` routes to an older ST that silently drops the
  // cloud abapLanguageVersion → HTTP 500 "ABAP language version  is not allowed in this software
  // component". On-prem INTF create keeps `application/*` (unchanged). Live-verified BTP 919.
  if (type === 'INTF' && cloud) return 'application/vnd.sap.adt.oo.interfaces.v5+xml';
  // SRVB creation works with wildcard content type; updates use vendor v2 type.
  if (type === 'SRVB') return 'application/*';
  return needsVendorContentType(type) ? vendorContentTypeForType(type) : 'application/*';
}

export function vendorContentTypeForType(type: string): string {
  switch (type) {
    case 'DOMA':
      return DOMAIN_V2_CONTENT_TYPE;
    case 'DTEL':
      return DATAELEMENT_V2_CONTENT_TYPE;
    case 'SRVB':
      return SERVICEBINDING_V2_CONTENT_TYPE;
    case 'BDEF':
      return BDEF_CONTENT_TYPE;
    case 'MSAG':
      return MESSAGECLASS_CONTENT_TYPE;
    case 'SKTD':
      return SKTD_V2_CONTENT_TYPE;
    case 'TTYP':
      return TABLETYPE_CONTENT_TYPE;
    case 'ENQU':
      return LOCKOBJECT_CONTENT_TYPE;
    case 'ENHO':
      return ENHO_XHB_CONTENT_TYPE;
    case 'FUGR':
      return FUNCTION_GROUP_CONTENT_TYPE;
    case 'FUNC':
      return FUNCTION_MODULE_CONTENT_TYPE;
    default:
      // Wildcard lets the SAP server resolve the correct handler.
      // Sending 'application/xml' causes 415 on DDL-based endpoints
      // (DDLS, SRVD, DDLX) whose resource classes reject that literal type.
      return 'application/*';
  }
}

function toBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return undefined;
}

export function getMetadataWriteProperties(input: Record<string, unknown>): Record<string, unknown> {
  const props: Record<string, unknown> = {
    dataType: input.dataType,
    length: input.length,
    decimals: input.decimals,
    outputLength: input.outputLength,
    conversionExit: input.conversionExit,
    signExists: input.signExists,
    lowercase: input.lowercase,
    fixedValues: input.fixedValues,
    valueTable: input.valueTable,
    typeKind: input.typeKind,
    typeName: input.typeName,
    rowType: input.rowType,
    rowTypeKind: input.rowTypeKind,
    rowTypeLength: input.rowTypeLength,
    rowTypeDecimals: input.rowTypeDecimals,
    domainName: input.domainName,
    shortLabel: input.shortLabel,
    shortLength: input.shortLength,
    mediumLabel: input.mediumLabel,
    mediumLength: input.mediumLength,
    longLabel: input.longLabel,
    longLength: input.longLength,
    headingLabel: input.headingLabel,
    headingLength: input.headingLength,
    searchHelp: input.searchHelp,
    searchHelpParameter: input.searchHelpParameter,
    setGetParameter: input.setGetParameter,
    defaultComponentName: input.defaultComponentName,
    deactivateInputHistory: input.deactivateInputHistory,
    changeDocument: input.changeDocument,
    messages: input.messages,
    deleteMessages: input.deleteMessages,
    serviceDefinition: input.serviceDefinition,
    bindingType: input.bindingType,
    category: input.category,
    version: input.version,
    odataVersion: input.odataVersion,
    // Function-module create needs the parent function-group name for the
    // <adtcore:containerRef> in the create payload (issue #250).
    group: input.group,
    // Function-module execution semantics are creation metadata, not part of
    // /source/main. Preserve the ADT wire values exactly.
    processingType: input.processingType,
    updateTaskKind: input.updateTaskKind,
    // ENQU carries its definition as JSON in "source" (the same shape SAPRead returns).
    lockObjectSource: input.source,
    // ENHO (BAdI implementation, XHB) likewise takes SAPRead's JSON in "source".
    enhancementSource: input.source,
  };

  return props;
}

/**
 * Fetch existing DDIC metadata and merge with provided properties.
 * This ensures that updating a single field (e.g., shortLabel) doesn't
 * reset other fields (e.g., dataType, typeKind) to defaults, since
 * DDIC updates are full-XML-replace operations.
 *
 * Internal _description and _package fields carry the existing values
 * for the caller to use as fallbacks.
 */
function normalizeSrvbCategory(value: unknown): '0' | '1' | undefined {
  if (value === '0' || value === 0 || value === 'UI') return '0';
  if (value === '1' || value === 1 || value === 'Web API') return '1';
  return undefined;
}

export async function mergeMetadataWriteProperties(
  client: AdtClient,
  type: string,
  name: string,
  provided: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (type === 'MSAG') {
    const existing = await client.getMessageClassInfo(name);
    const deleted = new Set(provided.deleteMessages as string[] | undefined);
    const changes = provided.messages as MessageClassCreateParams['messages'];
    if (deleted.size) {
      const overlap = changes?.find((message) => deleted.has(message.number.padStart(3, '0')));
      if (overlap)
        throw new Error(`Message ${overlap.number} occurs in both messages and deleteMessages; nothing was changed.`);
      const stored = new Set(existing.messages.map((message) => message.number.padStart(3, '0')));
      for (const number of deleted) {
        if (!stored.has(number)) throw new Error(`Message ${number} does not exist in ${name}; nothing was changed.`);
      }
    }
    return {
      _description: existing.description,
      _package: existing.package,
      // A deletion-only save sends no message elements: SAP keeps every message it is not told to change.
      messages: changes ?? (deleted.size ? [] : existing.messages),
      deleteMessages: provided.deleteMessages,
    };
  }
  if (type === 'DOMA') {
    const existing = await client.getDomain(name);
    return {
      _description: existing.description,
      _package: existing.package,
      dataType: provided.dataType ?? existing.dataType,
      length: provided.length ?? existing.length,
      decimals: provided.decimals ?? existing.decimals,
      // When length changes but outputLength isn't given, follow the new length (mirrors the create
      // default of `outputLength ?? length`) — otherwise SAP warns "Output length < calculated length".
      outputLength: provided.outputLength ?? provided.length ?? existing.outputLength,
      conversionExit: provided.conversionExit ?? existing.conversionExit,
      signExists: provided.signExists ?? existing.signExists,
      lowercase: provided.lowercase ?? existing.lowercase,
      fixedValues: provided.fixedValues ?? existing.fixedValues,
      valueTable: provided.valueTable ?? existing.valueTable,
    };
  }
  if (type === 'DTEL') {
    const existing = await client.getDataElement(name);
    const shortLabel = provided.shortLabel ?? existing.shortLabel;
    const mediumLabel = provided.mediumLabel ?? existing.mediumLabel;
    const longLabel = provided.longLabel ?? existing.longLabel;
    const headingLabel = provided.headingLabel ?? existing.headingLabel;
    const searchHelp = provided.searchHelp ?? existing.searchHelp;
    return {
      _description: existing.description,
      _package: existing.package,
      dataType: provided.dataType ?? existing.dataType,
      length: provided.length ?? existing.length,
      decimals: provided.decimals ?? existing.decimals,
      typeKind: provided.typeKind ?? existing.typeKind,
      typeName: provided.typeName ?? existing.typeName,
      domainName: provided.domainName ?? existing.typeName, // DTEL stores domain in typeName
      shortLabel,
      shortLength: provided.shortLength ?? (shortLabel === existing.shortLabel ? existing.shortLength : undefined),
      mediumLabel,
      mediumLength: provided.mediumLength ?? (mediumLabel === existing.mediumLabel ? existing.mediumLength : undefined),
      longLabel,
      longLength: provided.longLength ?? (longLabel === existing.longLabel ? existing.longLength : undefined),
      headingLabel,
      headingLength:
        provided.headingLength ?? (headingLabel === existing.headingLabel ? existing.headingLength : undefined),
      searchHelp,
      // A search-help parameter belongs to its search help: keep it only while that is unchanged.
      searchHelpParameter:
        provided.searchHelpParameter ??
        (String(searchHelp).toUpperCase() === existing.searchHelp.toUpperCase()
          ? existing.searchHelpParameter
          : undefined),
      setGetParameter: provided.setGetParameter ?? existing.setGetParameter,
      defaultComponentName: provided.defaultComponentName ?? existing.defaultComponentName,
      deactivateInputHistory: provided.deactivateInputHistory ?? existing.deactivateInputHistory,
      changeDocument: provided.changeDocument ?? existing.changeDocument,
      // No public inputs: carry SAP's stored bidi flags through the full-XML replace.
      leftToRightDirection: existing.leftToRightDirection,
      deactivateBIDIFiltering: existing.deactivateBIDIFiltering,
    };
  }
  if (type === 'ENQU') {
    // Merge over the developer view so consecutive unactivated edits accumulate.
    const existing = await getLockObject(client.http, client.safety, name);
    const source = provided.lockObjectSource;
    const definition =
      source === undefined || source === null || String(source).trim() === ''
        ? {}
        : parseLockObjectDefinition(String(source));
    return {
      _description: existing.description,
      _package: existing.package,
      lockObjectDefinition: mergeLockObjectDefinition(existing, definition),
    };
  }
  if (type === 'ENHO') {
    // Merge over the developer view so consecutive unactivated edits accumulate.
    const existing = await getBadiEnhancementImplementation(client.http, client.safety, name);
    const source = provided.enhancementSource;
    const definition =
      source === undefined || source === null || String(source).trim() === ''
        ? {}
        : parseBadiImplementationDefinition(String(source));
    return {
      _description: existing.description,
      _package: existing.package,
      enhancementDefinition: await resolveBadiFilters(
        client.http,
        client.safety,
        mergeBadiImplementationDefinition(existing, definition),
      ),
    };
  }
  if (type === 'SRVB') {
    const { source: existingRaw } = await client.getSrvb(name);
    const existing = JSON.parse(existingRaw) as Record<string, unknown>;
    return {
      _description: existing.description,
      _package: existing.package,
      serviceDefinition: provided.serviceDefinition ?? existing.serviceDefinition,
      bindingType: provided.bindingType ?? existing.bindingType,
      category: provided.category ?? normalizeSrvbCategory(existing.bindingCategory),
      version: provided.version ?? existing.serviceVersion,
      odataVersion: provided.odataVersion ?? existing.odataVersion,
    };
  }
  if (type === 'TTYP') {
    const existing = await client.getTableType(name).catch((err: unknown) => {
      // SAP and transport failures are reported as they are; an unreadable shape has to say why the update stops.
      if (err instanceof AdtError) throw err;
      throw new Error(
        `Cannot update TTYP ${name}: ARC-1 could not read its stored metadata ` +
          `(${err instanceof Error ? err.message : String(err)}) and will not overwrite it blind. ` +
          'Nothing was written. Change this table type in ADT or SE11.',
      );
    });
    // The two row kinds buildTableTypeXml writes, as rowTypeKind values. Ref and range rows have none.
    const storedKind =
      existing.rowTypeKind === 'predefinedAbapType'
        ? 'builtin'
        : existing.rowTypeKind === 'dictionaryType'
          ? 'structure'
          : undefined;
    const requested = String(provided.rowType ?? '').trim();
    // Without rowType the caller keeps the stored definition, so ARC-1 must be able to write it back unchanged.
    if (!requested && !(storedKind && existing.plainStandardTable)) {
      const lost = storedKind ? 'its access type, keys or initial row count' : `its ${existing.rowTypeKind} row type`;
      throw new Error(
        `Cannot update TTYP ${name} without "rowType": ARC-1 rewrites a table type as a standard table with a ` +
          `non-unique standard key and cannot keep ${lost}. Nothing was written. ` +
          'Pass rowType to accept that rewrite, or change this table type in ADT or SE11.',
      );
    }
    // The stored kind and built-in length describe the stored row type: keep them only while it is unchanged.
    const unchanged = !!storedKind && (!requested || requested.toUpperCase() === existing.rowType.toUpperCase());
    const rowTypeKind = provided.rowTypeKind ?? (unchanged ? storedKind : undefined);
    const keepDimensions = unchanged && rowTypeKind === 'builtin' && storedKind === 'builtin';
    return {
      _description: existing.description,
      _package: existing.package,
      rowType: requested || existing.rowType,
      rowTypeKind,
      rowTypeLength: provided.rowTypeLength ?? (keepDimensions ? existing.rowTypeLength : undefined),
      rowTypeDecimals: provided.rowTypeDecimals ?? (keepDimensions ? existing.rowTypeDecimals : undefined),
    };
  }
  return provided;
}

/**
 * Build the type-specific XML body for ADT object creation.
 *
 * SAP ADT requires each object type to have its own root XML element.
 * Using a generic body (e.g. adtcore:objectReferences) returns 400:
 *   "System expected the element '{http://www.sap.com/adt/programs/programs}abapProgram'"
 */

/**
 * Resolve the system type for a write. Prefers the probed feature cache, then an explicit
 * non-`auto` config, and finally falls back to `'btp'` for bearer-token auth (which is only
 * ever the BTP ABAP Environment) when the startup probe hasn't resolved yet — so a create can
 * never silently emit on-prem XML on the ABAP Environment if a write races/precedes the probe (G-3).
 */
export function resolveWriteSystemType(config: ServerConfig, client: AdtClient): SystemType | undefined {
  const probed =
    getCachedFeatures()?.systemType ?? (config.systemType !== 'auto' ? (config.systemType as SystemType) : undefined);
  return probed ?? (client.usesBearerAuth ? 'btp' : undefined);
}

/**
 * Build the create-XML body, applying BTP/Steampunk corrections when `cloud` is set.
 *
 * On the ABAP Environment the create body is ABAP-for-Cloud: it MUST carry
 * `adtcore:abapLanguageVersion="cloudDevelopment"` and MUST NOT hardcode the on-prem
 * `adtcore:masterSystem="H00"`, or SAP rejects it with HTTP 400 `ExceptionInvalidData`
 * "error deserializing in CLASS_TRANSFORMATION". CLAS additionally needs explicit
 * class attributes. The on-prem body is left byte-for-byte unchanged. Driven by
 * systemType=btp. See docs/research/2026-06-26-btp-live-validation-and-gaps.md (G-3).
 */
export function buildCreateXml(
  type: string,
  name: string,
  pkg: string,
  description: string,
  properties?: Record<string, unknown>,
  language?: string,
  responsible?: string,
  cloud = false,
): string {
  const xml = buildCreateXmlBody(type, name, pkg, description, properties, language, responsible);
  return cloud ? cloudifyCreateBody(xml, type) : xml;
}

/**
 * Rewrite an on-prem create body into the Steampunk-correct form (G-3). The input is always
 * an ARC-1-generated body, so the string anchors below are guaranteed where they apply.
 *
 * Live-verified on BTP SAP_BASIS 919: the cloud object-create simple transformations
 * (CLASS_TRANSFORMATION, INTF_TRANSFORMATION, SBD_*, …) REJECT `adtcore:responsible` — when it
 * is present the ST fails to deserialize at the first child element (HTTP 400 ExceptionInvalidData
 * "error deserializing in <ST>"). Cloud assigns the object owner from the request JWT, so the
 * create body must NOT carry a responsible. On-prem still needs it, so this strip is cloud-only.
 */
function cloudifyCreateBody(xml: string, type: string): string {
  let out = xml
    // On-prem master system is invalid on cloud — drop it (and its leading whitespace/newline).
    .replace(/\s*adtcore:masterSystem="H00"/, '')
    // Cloud assigns the owner from the JWT; an explicit responsible breaks the create ST.
    .replace(/\s*adtcore:responsible="[^"]*"/, '')
    // Every cloud object is ABAP for Cloud Development; an ENHO update already carries its stored version.
    .replace(
      /(adtcore:masterLanguage="[^"]*")(?![^>]*adtcore:abapLanguageVersion=)/,
      '$1 adtcore:abapLanguageVersion="cloudDevelopment"',
    );
  if (type === 'CLAS') {
    // Cloud CLAS create schema requires explicit class attributes (live: GET cl_abap_random).
    out = out.replace(
      'adtcore:type="CLAS/OC"',
      'adtcore:type="CLAS/OC" class:final="true" class:visibility="public" class:category="generalObjectType"',
    );
  }
  return out;
}

function buildCreateXmlBody(
  type: string,
  name: string,
  pkg: string,
  description: string,
  properties?: Record<string, unknown>,
  language?: string,
  responsible?: string,
): string {
  // Master/original language for the created object. Derived from the configured
  // SAP_LANGUAGE (passed by callers as config.language) so the create-XML body
  // matches the sap-language URL param ARC-1 already sends. Defaults to "EN" when
  // unset, preserving legacy output. See issue #343.
  const masterLanguage = normalizeAdtLanguage(language);
  // Person responsible for the created object, from the configured logon user (config.username).
  // Omitted when it cannot be an on-prem user name — notably the email-style principal under
  // principal propagation, which overflows XUBNAME (CHAR12) and kills the create ST (#636).
  // ADT then assigns the logged-on user, which under PP is the propagated one.
  const responsibleUser = normalizeAdtResponsible(responsible);
  const responsibleAttr = adtResponsibleAttr(responsible);
  switch (type) {
    case 'PROG':
      return `<?xml version="1.0" encoding="UTF-8"?>
<program:abapProgram xmlns:program="http://www.sap.com/adt/programs/programs"
                     xmlns:adtcore="http://www.sap.com/adt/core"
                     adtcore:description="${escapeXmlAttr(description)}"
                     adtcore:name="${escapeXmlAttr(name)}"
                     adtcore:type="PROG/P"
                     adtcore:masterLanguage="${masterLanguage}"
                     adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</program:abapProgram>`;
    case 'CLAS':
      return `<?xml version="1.0" encoding="UTF-8"?>
<class:abapClass xmlns:class="http://www.sap.com/adt/oo/classes"
                 xmlns:adtcore="http://www.sap.com/adt/core"
                 adtcore:description="${escapeXmlAttr(description)}"
                 adtcore:name="${escapeXmlAttr(name)}"
                 adtcore:type="CLAS/OC"
                 adtcore:masterLanguage="${masterLanguage}"
                 adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</class:abapClass>`;
    case 'INTF':
      return `<?xml version="1.0" encoding="UTF-8"?>
<intf:abapInterface xmlns:intf="http://www.sap.com/adt/oo/interfaces"
                    xmlns:adtcore="http://www.sap.com/adt/core"
                    adtcore:description="${escapeXmlAttr(description)}"
                    adtcore:name="${escapeXmlAttr(name)}"
                    adtcore:type="INTF/OI"
                    adtcore:masterLanguage="${masterLanguage}"
                    adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</intf:abapInterface>`;
    case 'INCL': {
      // With a parent group this is a FUGR STRUCTURAL include: a different collection
      // (/functions/groups/{g}/includes), a different envelope, and Content-Type
      // …fincludes.v2+xml. No packageRef — it inherits the group's package. Default main-program
      // INCLUDE insertion was verified for Z groups on 7.50/758; callers must check their group (#904).
      const fugrGroup = String(properties?.group ?? '')
        .trim()
        .toUpperCase();
      if (fugrGroup) {
        const fugrGroupLc = encodeURIComponent(fugrGroup.toLowerCase());
        return `<?xml version="1.0" encoding="UTF-8"?>
<finclude:abapFunctionGroupInclude xmlns:finclude="http://www.sap.com/adt/functions/fincludes" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${escapeXmlAttr(description)}" adtcore:name="${escapeXmlAttr(name)}" adtcore:type="FUGR/I">
  <adtcore:containerRef adtcore:name="${escapeXmlAttr(fugrGroup)}" adtcore:type="FUGR/F" adtcore:uri="/sap/bc/adt/functions/groups/${fugrGroupLc}"/>
</finclude:abapFunctionGroupInclude>`;
      }
      return `<?xml version="1.0" encoding="UTF-8"?>
<include:abapInclude xmlns:include="http://www.sap.com/adt/programs/includes"
                     xmlns:adtcore="http://www.sap.com/adt/core"
                     adtcore:description="${escapeXmlAttr(description)}"
                     adtcore:name="${escapeXmlAttr(name)}"
                     adtcore:type="PROG/I"
                     adtcore:masterLanguage="${masterLanguage}"
                     adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</include:abapInclude>`;
    }
    case 'DDLS':
      return `<?xml version="1.0" encoding="UTF-8"?>
<ddl:ddlSource xmlns:ddl="http://www.sap.com/adt/ddic/ddlsources"
               xmlns:adtcore="http://www.sap.com/adt/core"
               adtcore:description="${escapeXmlAttr(description)}"
               adtcore:name="${escapeXmlAttr(name)}"
               adtcore:type="DDLS/DF"
               adtcore:masterLanguage="${masterLanguage}"
               adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</ddl:ddlSource>`;
    case 'DCLS':
      return `<?xml version="1.0" encoding="UTF-8"?>
<dcl:dclSource xmlns:dcl="http://www.sap.com/adt/acm/dclsources"
               xmlns:adtcore="http://www.sap.com/adt/core"
               adtcore:description="${escapeXmlAttr(description)}"
               adtcore:name="${escapeXmlAttr(name)}"
               adtcore:type="DCLS/DL"
               adtcore:masterLanguage="${masterLanguage}"
               adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</dcl:dclSource>`;
    case 'TABL':
    case 'TABL/DT':
    case 'TABL/DS': {
      // Bare TABL is the legacy alias for TABL/DT (transparent table). The same
      // <blue:blueSource> envelope works for both subtypes — only adtcore:type
      // and the POST URL differ. See docs/plans/completed/2026-05-27-fix-tabl-ds-create-routing.md.
      const adtType = type === 'TABL/DS' ? 'TABL/DS' : 'TABL/DT';
      return `<?xml version="1.0" encoding="UTF-8"?>
<blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue"
                 xmlns:adtcore="http://www.sap.com/adt/core"
                 adtcore:description="${escapeXmlAttr(description)}"
                 adtcore:name="${escapeXmlAttr(name)}"
                 adtcore:type="${adtType}"
                 adtcore:masterLanguage="${masterLanguage}"
                 adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</blue:blueSource>`;
    }
    case 'BDEF': {
      // BDEF uses SAP's "blue" framework — blue:blueSource with http://www.sap.com/wbobj/blue namespace.
      // Confirmed by vibing-steampunk (Go) and fr0ster (TypeScript) reference implementations.
      // A behavior EXTENSION (`extend behavior for …`) is still adtcore:type BDEF/BDO, but its create
      // POST carries an `adtcore:adtTemplate` naming the base BDEF — and it MUST precede packageRef
      // (the elements are schema-ordered; a trailing template is silently ignored — live-verified a4h
      // 816). Without it SAP scaffolds a plain definition; with it SAP scaffolds `extend behavior for`.
      const baseBdef = String(properties?.baseBdef ?? '').trim();
      if (properties?.behaviorExtension && !baseBdef) {
        throw new Error('BDEF behavior extension create requires a non-empty baseBdef metadata property.');
      }
      const extTemplate = properties?.behaviorExtension
        ? `\n  <adtcore:adtTemplate>\n    <adtcore:adtProperty adtcore:key="base_bdef">${escapeXmlAttr(baseBdef)}</adtcore:adtProperty>\n  </adtcore:adtTemplate>`
        : '';
      return `<?xml version="1.0" encoding="UTF-8"?>
<blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue"
                 xmlns:adtcore="http://www.sap.com/adt/core"
                 adtcore:description="${escapeXmlAttr(description)}"
                 adtcore:name="${escapeXmlAttr(name)}"
                 adtcore:type="BDEF/BDO"
                 adtcore:masterLanguage="${masterLanguage}"
                 adtcore:masterSystem="H00"${responsibleAttr}>${extTemplate}
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</blue:blueSource>`;
    }
    case 'SRVD':
      return `<?xml version="1.0" encoding="UTF-8"?>
<srvd:srvdSource xmlns:srvd="http://www.sap.com/adt/ddic/srvdsources"
                 xmlns:adtcore="http://www.sap.com/adt/core"
                 adtcore:description="${escapeXmlAttr(description)}"
                 adtcore:name="${escapeXmlAttr(name)}"
                 adtcore:type="SRVD/SRV"
                 adtcore:masterLanguage="${masterLanguage}"
                 adtcore:masterSystem="H00"${responsibleAttr}
                 srvd:srvdSourceType="S">
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</srvd:srvdSource>`;
    case 'SRVB': {
      const serviceDefinition = String(properties?.serviceDefinition ?? '').trim();
      if (!serviceDefinition) {
        throw new Error('SRVB create/update requires "serviceDefinition" (referenced SRVD name).');
      }
      const categoryRaw = properties?.category;
      const category =
        categoryRaw === '1' || categoryRaw === 1 ? '1' : categoryRaw === '0' || categoryRaw === 0 ? '0' : undefined;
      const params: ServiceBindingCreateParams = {
        name,
        description,
        package: pkg,
        serviceDefinition,
        bindingType: properties?.bindingType ? String(properties.bindingType) : undefined,
        category,
        version: properties?.version ? String(properties.version) : undefined,
        odataVersion: properties?.odataVersion ? String(properties.odataVersion) : undefined,
        language: masterLanguage,
        responsible: responsibleUser,
      };
      return buildServiceBindingXml(params);
    }
    case 'DDLX':
      return `<?xml version="1.0" encoding="UTF-8"?>
<ddlx:ddlxSource xmlns:ddlx="http://www.sap.com/adt/ddic/ddlxsources"
                 xmlns:adtcore="http://www.sap.com/adt/core"
                 adtcore:description="${escapeXmlAttr(description)}"
                 adtcore:name="${escapeXmlAttr(name)}"
                 adtcore:type="DDLX/EX"
                 adtcore:masterLanguage="${masterLanguage}"
                 adtcore:masterSystem="H00"${responsibleAttr}>
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</ddlx:ddlxSource>`;
    case 'DOMA': {
      const fixedValuesRaw = Array.isArray(properties?.fixedValues) ? properties.fixedValues : [];
      const fixedValues = fixedValuesRaw
        .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null)
        .map((value) => ({
          low: String(value.low ?? ''),
          high: value.high === undefined ? undefined : String(value.high),
          description: value.description === undefined ? undefined : String(value.description),
        }));

      const params: DomainCreateParams = {
        name,
        description,
        package: pkg,
        dataType: String(properties?.dataType ?? 'CHAR'),
        length: (properties?.length as string | number | undefined) ?? 0,
        decimals: properties?.decimals as string | number | undefined,
        outputLength: properties?.outputLength as string | number | undefined,
        conversionExit: properties?.conversionExit ? String(properties.conversionExit) : undefined,
        signExists: toBoolean(properties?.signExists),
        lowercase: toBoolean(properties?.lowercase),
        fixedValues,
        valueTable: properties?.valueTable ? String(properties.valueTable) : undefined,
        language: masterLanguage,
        responsible: responsibleUser,
      };
      return buildDomainXml(params);
    }
    case 'TTYP': {
      const rowType = String(properties?.rowType ?? '').trim();
      if (!rowType) {
        throw new Error(
          'SAPWrite create type=TTYP requires "rowType" — a built-in ABAP type (STRING, I, …) or a DDIC structure/type name.',
        );
      }
      const rowTypeKindRaw = String(properties?.rowTypeKind ?? '');
      const rowTypeKind = rowTypeKindRaw === 'builtin' || rowTypeKindRaw === 'structure' ? rowTypeKindRaw : undefined;
      return buildTableTypeXml({
        name,
        description,
        package: pkg,
        rowType,
        rowTypeKind,
        rowTypeLength: properties?.rowTypeLength as string | number | undefined,
        rowTypeDecimals: properties?.rowTypeDecimals as string | number | undefined,
        language: masterLanguage,
        responsible: responsibleUser,
      });
    }
    case 'ENQU': {
      // Update passes the merged definition; create parses the caller's JSON source.
      const definition =
        (properties?.lockObjectDefinition as LockObjectDefinition | undefined) ??
        parseLockObjectDefinition(String(properties?.lockObjectSource ?? '{}'));
      return buildLockObjectXml({ name, description, package: pkg, definition, masterLanguage, responsibleAttr });
    }
    case 'ENHO': {
      // Update passes the merged definition; create parses the caller's JSON source.
      const definition =
        (properties?.enhancementDefinition as BadiImplementationDefinition | undefined) ??
        parseBadiImplementationDefinition(String(properties?.enhancementSource ?? '{}'));
      return buildBadiImplementationXml({
        name,
        description,
        package: pkg,
        definition,
        masterLanguage,
        responsibleAttr,
      });
    }
    case 'DTEL': {
      const typeKindRaw = String(properties?.typeKind ?? '');
      const typeKind: DataElementCreateParams['typeKind'] =
        typeKindRaw === 'domain' || typeKindRaw === 'predefinedAbapType' ? typeKindRaw : undefined;
      const params: DataElementCreateParams = {
        name,
        description,
        package: pkg,
        typeKind,
        typeName: properties?.typeName ? String(properties.typeName) : undefined,
        domainName: properties?.domainName ? String(properties.domainName) : undefined,
        dataType: properties?.dataType ? String(properties.dataType) : undefined,
        length: properties?.length as string | number | undefined,
        decimals: properties?.decimals as string | number | undefined,
        shortLabel: properties?.shortLabel ? String(properties.shortLabel) : undefined,
        shortLength: properties?.shortLength as string | number | undefined,
        mediumLabel: properties?.mediumLabel ? String(properties.mediumLabel) : undefined,
        mediumLength: properties?.mediumLength as string | number | undefined,
        longLabel: properties?.longLabel ? String(properties.longLabel) : undefined,
        longLength: properties?.longLength as string | number | undefined,
        headingLabel: properties?.headingLabel ? String(properties.headingLabel) : undefined,
        headingLength: properties?.headingLength as string | number | undefined,
        searchHelp: properties?.searchHelp ? String(properties.searchHelp) : undefined,
        searchHelpParameter: properties?.searchHelpParameter ? String(properties.searchHelpParameter) : undefined,
        setGetParameter: properties?.setGetParameter ? String(properties.setGetParameter) : undefined,
        defaultComponentName: properties?.defaultComponentName ? String(properties.defaultComponentName) : undefined,
        deactivateInputHistory: toBoolean(properties?.deactivateInputHistory),
        changeDocument: toBoolean(properties?.changeDocument),
        leftToRightDirection: toBoolean(properties?.leftToRightDirection),
        deactivateBIDIFiltering: toBoolean(properties?.deactivateBIDIFiltering),
        language: masterLanguage,
        responsible: responsibleUser,
      };
      return buildDataElementXml(params);
    }
    case 'MSAG': {
      const messagesRaw = Array.isArray(properties?.messages) ? properties.messages : [];
      const messages = messagesRaw
        .filter((m): m is Record<string, unknown> => typeof m === 'object' && m !== null)
        .map((m) => ({
          number: String(m.number ?? ''),
          shortText: String(m.shortText ?? ''),
        }));
      const params: MessageClassCreateParams = {
        name,
        description,
        package: pkg,
        messages: messages.length > 0 ? messages : undefined,
        deleteMessages: properties?.deleteMessages as string[] | undefined,
        // Thread the configured language into the body (same spirit as #343).
        // Live-verified on a4h 7.58: the MSAG handler keys T100.SPRSL by the
        // BODY adtcore:language — without it the messages are stored under a
        // BLANK language key (texts never resolve at runtime; ATC/SLIN flags
        // every number as missing). The sap-language URL param alone does NOT
        // prevent this.
        language: masterLanguage,
      };
      return buildMessageClassXml(params);
    }
    case 'FUGR':
      // Function group create envelope. POSTed to /sap/bc/adt/functions/groups
      // with Content-Type: application/vnd.sap.adt.functions.groups.v3+xml.
      // Verified live on a4h S/4HANA 2023 (issue #250).
      return `<?xml version="1.0" encoding="UTF-8"?>
<group:abapFunctionGroup xmlns:group="http://www.sap.com/adt/functions/groups" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${escapeXmlAttr(description)}" adtcore:language="${masterLanguage}" adtcore:name="${escapeXmlAttr(name)}" adtcore:type="FUGR/F" adtcore:masterLanguage="${masterLanguage}">
  <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
</group:abapFunctionGroup>`;
    case 'FUNC': {
      // Function module create envelope. POSTed to
      // /sap/bc/adt/functions/groups/{group_lc}/fmodules with
      // Content-Type: application/vnd.sap.adt.functions.fmodules+xml.
      // No <adtcore:packageRef> — FM inherits package from the parent FUGR.
      // adtcore:uri must be lowercase (verified live on a4h).
      const group = String(properties?.group ?? '').trim();
      if (!group) {
        throw new Error(
          'FUNC create requires "group" property — pass it via SAPWrite args (the parent function group must already exist).',
        );
      }
      const processingType = properties?.processingType;
      const updateTaskKind = properties?.updateTaskKind;
      if (processingType !== undefined && !isFunctionProcessingType(processingType)) {
        throw new Error(`Unsupported FUNC processingType "${String(processingType)}".`);
      }
      if (updateTaskKind !== undefined && !isFunctionUpdateTaskKind(updateTaskKind)) {
        throw new Error(`Unsupported FUNC updateTaskKind "${String(updateTaskKind)}".`);
      }
      if (updateTaskKind !== undefined && processingType !== 'update') {
        throw new Error('FUNC updateTaskKind requires processingType="update".');
      }
      if (processingType === 'update' && updateTaskKind === undefined) {
        throw new Error('FUNC processingType="update" requires an explicit updateTaskKind.');
      }
      // The collection POST is deliberately free of processing attributes: SAP
      // accepts them and still creates a `normal` shell (live-verified on 758),
      // so sending them is inert on the releases we can test and unproven on the
      // ones we cannot. The locked metadata PUT in write/create.ts persists them.
      const groupLc = encodeURIComponent(group.toLowerCase());
      return `<?xml version="1.0" encoding="UTF-8"?>
<fmodule:abapFunctionModule xmlns:fmodule="http://www.sap.com/adt/functions/fmodules" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${escapeXmlAttr(description)}" adtcore:name="${escapeXmlAttr(name)}" adtcore:type="FUGR/FF">
  <adtcore:containerRef adtcore:name="${escapeXmlAttr(group)}" adtcore:type="FUGR/F" adtcore:uri="/sap/bc/adt/functions/groups/${groupLc}"/>
</fmodule:abapFunctionModule>`;
    }
    default:
      // Fallback — generic objectReferences using the correct URL for the type
      return `<?xml version="1.0" encoding="UTF-8"?>
<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">
  <adtcore:objectReference adtcore:uri="${escapeXmlAttr(objectUrlForType(type, name))}" adtcore:type="${escapeXmlAttr(type)}" adtcore:name="${escapeXmlAttr(name)}" adtcore:packageName="${escapeXmlAttr(pkg)}"/>
</adtcore:objectReferences>`;
  }
}

/**
 * Strip SAPGUI-style function-module parameter comment blocks from an FM source body.
 *
 * SAP rejects PUT-to-source/main with parameter comment blocks (verified live on a4h
 * S/4HANA 2023 — issue #250):
 *   HTTP 400 / com.sap.adt.sedi / ExceptionResourceScanDuringSaveFailure
 *   "Parameter comment blocks are not allowed" (T100KEY FUNC_ADT028)
 *
 * The signature is metadata, not source. LLMs frequently emit the SAPGUI block out
 * of muscle memory (every released FM ships with one). This helper strips lines whose
 * first non-whitespace tokens are `*"` so the PUT succeeds, and reports back whether
 * stripping occurred so the caller can append a warning to the response.
 *
 * Only `*"…` lines are stripped — single `*` ABAP comments and inline `"` comments
 * are preserved. Exported for unit tests.
 */
export function stripFmParamCommentBlock(source: string): { source: string; wasStripped: boolean } {
  const lines = source.split('\n');
  const kept = lines.filter((line) => !/^\s*\*"/.test(line));
  return { source: kept.join('\n'), wasStripped: kept.length !== lines.length };
}

// ─── SAPWrite Handler ────────────────────────────────────────────────

/**
 * Single-object actions whose top-level `name` is an SAP object name and must be
 * uppercase (TADIR convention). `batch_create` is excluded — its names live in
 * the `objects[]` items and are validated per item in the batch_create branch.
 */
export const NAME_CASE_GUARD_ACTIONS = new Set([
  'create',
  'update',
  'edit_method',
  'edit_unit',
  'add_unit',
  'edit_content',
  'delete',
  'edit_text_symbols',
]);

/**
 * Enforce the `allowedPackages` ceiling for an EXISTING object addressed by its
 * ADT object URL. Resolves the object's REAL package from ADT metadata and gates
 * it via `checkPackage`. Fail-closed: if the package can't be determined, refuse
 * the operation rather than passing the gate. No-op (and no HTTP round-trip) when
 * no package restrictions are configured.
 *
 * Shared by every mutating operation that targets an existing object —
 * update/delete/surgery (via `enforcePackageForExistingObject`), activation, and
 * change_package — so they all honor the same package boundary against the
 * object's true package, never a caller-supplied package string.
 */
export async function enforceAllowedPackageForObjectUrl(
  client: AdtClient,
  objectUrl: string,
  label: string,
  accept?: string,
  options?: import('../adt/http.js').AdtRequestOptions & { includeGroupHint?: boolean },
): Promise<string | undefined> {
  if (client.safety.allowedPackages.length === 0 && !client.safety.multiTargetWrite) return undefined;
  const { includeGroupHint, ...requestOptions } = options ?? {};
  const pkg = await client.resolveObjectPackage(objectUrl, accept, options ? requestOptions : undefined);
  if (!pkg) {
    const hint =
      includeGroupHint && objectUrl.startsWith('/sap/bc/adt/programs/includes/')
        ? ' For a function-group include, pass group=<FUGR> to SAPWrite or SAPActivate.'
        : '';
    throw new AdtSafetyError(
      `${label} blocked: ARC-1 could not determine the object's package from ADT metadata ` +
        `(no adtcore:packageRef/containerRef). Fail-closed: cannot authorize this operation without a verified package.${hint}`,
    );
  }
  await checkPackage(client.safety, pkg, client.getPackageHierarchyResolver());
  return pkg;
}

/**
 * The server-driven write engine enforces discovery and write safety. Create checks the supplied
 * package. Update and delete resolve the real package using the object's metadata Accept type.
 * The registry selects AFF JSON or DDL text. SAP controls activation.
 */
export async function handleServerDrivenObjectWrite(
  client: AdtClient,
  action: string,
  type: string,
  name: string,
  args: Record<string, unknown>,
  cachingLayer: CachingLayer | undefined,
  cacheSecurity: CacheSecurityContext,
): Promise<ToolResult> {
  const support = await ensureServerDrivenSupport(client.http, client.safety, type);
  if (!support) return errorResult(serverDrivenUnavailableMessage('SAPWrite', type));

  const transport = args.transport as string | undefined;
  const objUrl = serverDrivenObjectUrl(type, name);
  const schemaCheck = serverDrivenSchemaCheck(type);
  const { metadataContentType } = support;
  const activationHint =
    type === 'APLO'
      ? 'APLO changes are active immediately; no activation is required.'
      : `Next step: SAPActivate(type="${type}", name="${name}").`;

  const invalidate = ({ bestEffort = false } = {}): void => {
    try {
      invalidateInactiveList(cachingLayer, client, cacheSecurity);
      cachingLayer?.invalidate(type, name, 'all');
    } catch (error) {
      // Cache bookkeeping must not obscure the SAP outcome on cleanup paths.
      if (!bestEffort) throw error;
    }
  };

  const source = String(args.source ?? '');
  const hasSourceArg = typeof args.source === 'string' && source.trim() !== '';
  const parseSource = (): { json: unknown } | { error: ToolResult } => {
    if (serverDrivenSourceFormat(type) !== 'json') return { json: undefined };
    try {
      const json: unknown = JSON.parse(source);
      if (type === 'UIST' && hasDuplicateUistPages(json)) {
        return { error: errorResult('UIST source.pages contains a duplicate page assignment.') };
      }
      return { json };
    } catch {
      return {
        error: errorResult(
          `SAPWrite ${action} for ${type} ${name}: "source" must be valid AFF JSON ` +
            '(e.g. {"formatVersion":"1","header":{"description":"…","originalLanguage":"en"}}).',
        ),
      };
    }
  };

  // A string is a note to include after a successful write. A tool error stops the write.
  const checkSchema = async (schemaUrl: string, json: unknown): Promise<string | ToolResult> => {
    if (!schemaCheck) return '';
    const responseBudget =
      type === 'APLO' ? new DataResponseBudget(APLO_SCHEMA_LIMIT_BYTES, 'object-schema', true) : undefined;
    const schema = await getObjectSchema(client.http, client.safety, schemaUrl, responseBudget);
    if (schema === undefined) {
      if (schemaCheck === 'full') {
        return errorResult(`SAP's source schema for ${type} is unavailable. Nothing was written.`);
      }
      return `\nSAP's schema for ${type} could not be read; values SAP does not accept may have been dropped. Read the source back to compare.`;
    }
    const problems = checkAgainstObjectSchema(schema, json, schemaCheck === 'full');
    if (!problems.length) return '';
    return errorResult(
      `SAPWrite ${action} for ${type} ${name}: the source does not match SAP's schema for this object. Nothing was written.\n- ${problems.join('\n- ')}`,
    );
  };

  switch (action) {
    case 'create': {
      let pkg = String(args.package ?? '$TMP');
      if (type === 'TABL/DTI') {
        const parentPackage = await client.resolveObjectPackage(tableIndexParentUrl(name));
        if (!parentPackage) return errorResult('Cannot determine the parent table package. No index was created.');
        if (args.package !== undefined && args.package !== parentPackage)
          return errorResult(
            `Index package must match its parent table (${parentPackage}). Omit package to inherit it.`,
          );
        pkg = parentPackage;
      }
      await checkPackage(client.safety, pkg, client.getPackageHierarchyResolver());
      if (type === 'APLO' && name.length > 20) {
        return errorResult('APLO names must be at most 20 characters. Nothing was created.');
      }
      const description = String(args.description ?? name);
      // Validate BEFORE the create POST — validating after would leave an inactive orphan on SAP
      // that the caller never asked for and has to clean up by hand.
      const parsed = hasSourceArg ? parseSource() : undefined;
      if (parsed && 'error' in parsed) return parsed.error;
      let creationProperties: Record<string, string> | undefined;
      const property = serverDrivenCreationProperty(type);
      if (property) {
        const { field, maxLength } = property;
        const document = parsed?.json as { generalInformation?: Record<string, unknown> } | null | undefined;
        const value = document?.generalInformation?.[field];
        if (typeof value !== 'string' || !value.trim()) {
          return errorResult(`Creating ${type} requires source.generalInformation.${field} in the AFF JSON source.`);
        }
        if (maxLength !== undefined && value.length > maxLength) {
          return errorResult(
            `Creating ${type} requires source.generalInformation.${field} to be at most ${maxLength} characters.`,
          );
        }
        creationProperties = { [field]: value };
      }
      const schemaNote = parsed ? await checkSchema(serverDrivenCreateSchemaUrl(type), parsed.json) : '';
      if (typeof schemaNote !== 'string') return schemaNote;
      await createServerDrivenObject(client.http, client.safety, type, name, {
        package: pkg,
        description,
        transport,
        metadataContentType,
        creationProperties,
      });
      try {
        if (hasSourceArg) {
          await updateServerDrivenObjectSource(client.http, client.safety, type, name, source, { transport });
        }
      } catch (cause) {
        // The POST succeeded; both HTTP and network failures can leave the object with a partial source.
        const err =
          cause instanceof AdtError ? cause : new AdtError(cause instanceof Error ? cause.message : String(cause));
        err.creationOutcome = 'confirmed';
        err.extraHint = `${type} ${name} was created in package ${pkg}${type === 'APLO' ? ' and is active' : ''}, but the follow-up source step failed. Check it with SAPRead before using SAPWrite(action="update") — do not repeat create.`;
        throw err;
      } finally {
        invalidate({ bestEffort: true });
      }
      return textResult(
        `Created ${type} ${name} in package ${pkg}${hasSourceArg ? ' and wrote source' : ''}.${schemaNote}\n${activationHint}`,
      );
    }
    case 'update': {
      if (!hasSourceArg) {
        return errorResult(
          `SAPWrite update for ${type} ${name} requires "source" (AFF JSON or DDL text, per the object type).`,
        );
      }
      const parsed = parseSource();
      if ('error' in parsed) return parsed.error;
      await enforceAllowedPackageForObjectUrl(client, objUrl, `Operations on ${type} '${name}'`, metadataContentType);
      const schemaNote = await checkSchema(`${objUrl}/schema`, parsed.json);
      if (typeof schemaNote !== 'string') return schemaNote;
      let sourceSaved = false;
      try {
        await updateServerDrivenObjectSource(client.http, client.safety, type, name, source, {
          transport,
          onSourceWrite: (state) => {
            sourceSaved = state === 'confirmed';
          },
        });
      } catch (error) {
        if (!sourceSaved) throw error;
        invalidate({ bestEffort: true });
        const status = error instanceof AdtApiError ? ` (HTTP ${error.statusCode})` : '';
        return errorResult(
          `SAP confirmed the source save for ${type} ${name}. Unlock failed${status} and a SAP lock may remain. Inspect the object and lock state before further edits.`,
        );
      }
      invalidate();
      return textResult(
        `Updated source of ${type} ${name}.${schemaNote}\n${activationHint}` +
          (type === 'TABL/DTI' ? ' The complete index definition replaces any pending definition.' : ''),
      );
    }
    case 'delete': {
      await enforceAllowedPackageForObjectUrl(client, objUrl, `Operations on ${type} '${name}'`, metadataContentType);
      try {
        await deleteServerDrivenObject(client.http, client.safety, type, name, { transport, ...support });
      } finally {
        invalidate({ bestEffort: true });
      }
      return textResult(`Deleted ${type} ${name}.`);
    }
    default:
      return errorResult(
        `Action "${action}" is not supported for server-driven object type ${type}. ` +
          'Supported: create, update, delete.',
      );
  }
}

/** Pre-write lint check result */
export interface PreWriteLintResult {
  /** Whether the write was blocked by lint errors */
  blocked: boolean;
  /** Error result to return if blocked */
  result?: ToolResult;
  /** Warning text to append to success message */
  warnings?: string;
}

/** Pre-write RAP preflight check result */
interface PreWriteRapPreflightResult {
  /** Whether the write was blocked by RAP preflight errors */
  blocked: boolean;
  /** Error result to return if blocked */
  result?: ToolResult;
  /** Warning text to append to success message */
  warnings?: string;
}

/**
 * Run deterministic RAP preflight checks for non-ABAP RAP artifact types.
 *
 * Unlike lint, this check is intentionally narrow and rule-based. It focuses on
 * known activation churn patterns (TABL curr/quan semantics, BDEF enum/header
 * misuse, DDLX scope/duplicate annotations) and can cover types that offline
 * abaplint does not parse well.
 */
export function runRapPreflightValidation(
  source: string,
  type: string,
  name: string,
  features: Pick<ResolvedFeatures, 'systemType' | 'abapRelease'> | undefined,
  configSystemType: ServerConfig['systemType'],
  perCallOverride?: boolean,
): PreWriteRapPreflightResult {
  const enabled = perCallOverride ?? true;
  if (!enabled || !source) {
    return { blocked: false };
  }

  const systemType = features?.systemType ?? (configSystemType !== 'auto' ? configSystemType : undefined);
  // Canonicalize so validateRapSource's 'TABL' case matches TABL/DT and TABL/DS.
  const result = validateRapSource(canonicalTablType(type), source, {
    systemType,
    abapRelease: features?.abapRelease,
  });

  if (result.errors.length > 0) {
    const details = formatRapPreflightFindings(result.errors);
    return {
      blocked: true,
      result: errorResult(
        `RAP preflight validation failed for ${type} ${name}. Fix these issues before writing:\n${details}\n\n` +
          'Set preflightBeforeWrite=false only when you intentionally need to bypass these checks.',
      ),
    };
  }

  if (result.warnings.length > 0) {
    return {
      blocked: false,
      warnings: `RAP preflight warnings:\n${formatRapPreflightFindings(result.warnings)}`,
    };
  }

  return { blocked: false };
}

export function mergePreWriteWarnings(...warnings: Array<string | undefined>): string | undefined {
  const parts = warnings.filter((w): w is string => Boolean(w));
  if (parts.length === 0) return undefined;
  return parts.join('\n\n');
}

/**
 * Run pre-write lint validation on source code.
 *
 * This is a "lint-before-lock" optimization (pattern from vibing-steampunk):
 * by validating locally before acquiring the SAP object lock, we avoid
 * holding locks on objects that would fail validation anyway.
 *
 * Only runs a strict subset of correctness rules (parser_error, cloud_types, etc.)
 * — not style/formatting rules. This prevents false rejections from opinionated
 * style checks while catching genuine errors that would fail server-side anyway.
 *
 * If lint itself throws (e.g., abaplint bug on unusual syntax), we don't block
 * the write — we let the SAP server-side syntax check handle it instead.
 */
export function runPreWriteLint(
  source: string,
  type: string,
  name: string,
  config: ServerConfig,
  perCallOverride?: boolean,
): PreWriteLintResult {
  // Per-call override takes precedence over server config
  const enabled = perCallOverride ?? config.lintBeforeWrite;
  if (!enabled || !source) {
    return { blocked: false };
  }

  // abaplint supports ABAP source (PROG/CLAS/INTF/INCL) and CDS views (DDLS) via
  // its CDS parser. DDLS lint catches syntax errors (cds_parser_error) like missing commas,
  // wrong keywords, and invalid DDL constructs. BDEF has a parser as of abaplint 2.120.84,
  // but remains outside this automatic gate; its semantic checks need related objects.
  // SRVD/SRVB/DDLX have no parser. TABL (define
  // table syntax) is not supported by the CDS parser and produces false cds_parser_error.
  // For unsupported types, SAP server-side compilation handles validation.
  //
  // FUNC is intentionally excluded: abaplint's FM-source parser does not understand
  // source-based signatures (`FUNCTION X\n  IMPORTING …\n.`) and emits a structural
  // parser_error that blocks the write. Issue #252 made this visible — once we
  // started emitting real signatures from structured `parameters`, every FUNC PUT
  // hit the lint gate. Pre-#252 lint coverage was effectively trivial (only
  // signature-less FUNCTION/ENDFUNCTION stubs passed). Validation falls back to
  // SAP's server-side syntax check (opt-in via `SAP_CHECK_BEFORE_WRITE`) and the
  // activate step.
  const lintExtensions = new Map([
    ['PROG', 'prog.abap'],
    ['CLAS', 'clas.abap'],
    ['INTF', 'intf.abap'],
    ['INCL', 'prog.abap'],
    ['DDLS', 'ddls.asddls'],
  ]);
  const extension = lintExtensions.get(type);
  if (!extension) {
    return { blocked: false };
  }

  try {
    // The known object type selects the parser, even for comment headers, INCLUDE-led programs,
    // and source fragments. Content detection is only needed by callers without an object type.
    const filename = `${name.toLowerCase()}.${extension}`;
    // Reuse the single systemType/abapRelease/configFile resolution (avoids drift with SAPLint's
    // own config — a release-ceiling fix applied to one copy only would split lint behavior).
    const configOptions = buildLintConfigOptions(config);
    const result = validateBeforeWrite(source, filename, configOptions);

    if (!result.pass) {
      const errorLines = result.errors.map((e) => `  Line ${e.line}: [${e.rule}] ${e.message}`).join('\n');
      const parserRules = ['parser_error', 'cds_parser_error', 'structure'];
      const hasParserFindings = result.errors.some((e) => parserRules.includes(e.rule));
      const hasOtherFindings = result.errors.some((e) => !parserRules.includes(e.rule));
      const parserAdvice = hasParserFindings
        ? 'Parser findings can mean invalid source, a mismatched lint syntax (see SAPLint action="list_rules"), ' +
          'or grammar abaplint does not support. For an existing object, check the proposed source with ' +
          `SAPRead(type="SYNTAX", objectType=${JSON.stringify(type)}, name=${JSON.stringify(name)}, source=<full source>). ` +
          'Correct what SAP rejects; do not rewrite statements SAP accepts just to satisfy abaplint. '
        : 'Correct genuine errors; check the target SAP release and lint configuration if a finding looks wrong. ';
      const fixAdvice = hasOtherFindings
        ? `Use SAPLint action="lint_and_fix" for fixable ${hasParserFindings ? 'non-parser ' : ''}findings. `
        : '';
      const overrideAdvice = config.multiTargetWrite
        ? 'ask the administrator to review the configured lint policy.'
        : 'use lintBeforeWrite=false to skip this check for this call.';
      return {
        blocked: true,
        result: errorResult(
          `Pre-write lint check failed for ${type} ${name} (abaplint syntax ${JSON.stringify(result.syntaxVersion)}). ` +
            `Review these findings before writing:\n${errorLines}\n\n` +
            parserAdvice +
            fixAdvice +
            (hasParserFindings ? 'If SAP confirms the proposed source is valid, ' : 'For a verified false positive, ') +
            overrideAdvice,
        ),
      };
    }

    if (result.warnings.length > 0) {
      const warningLines = result.warnings.map((w) => `  Line ${w.line}: [${w.rule}] ${w.message}`).join('\n');
      return {
        blocked: false,
        warnings: `Lint warnings:\n${warningLines}`,
      };
    }

    return { blocked: false };
  } catch {
    // If lint itself fails, don't block the write
    return { blocked: false };
  }
}

/** Types that carry source code that SAP's /checkruns endpoint can meaningfully compile.
 *  Metadata-write types (DOMA/DTEL/MSAG/DEVC/SKTD) have no /source/main artifact. TABL (DDL
 *  source) is checked at the URL the write path resolved (/ddic/tables/ or /ddic/structures/). */
const SYNTAX_CHECKABLE_TYPES = new Set([
  'TABL',
  'PROG',
  'CLAS',
  'INTF',
  'FUNC',
  'FUGR',
  'INCL',
  'DDLS',
  'DCLS',
  'DDLX',
  'BDEF',
  'SRVD',
]);

/** Pre-write SAP server-side syntax check via /checkruns with inline <chkrun:content>.
 *  Sends the proposed source to SAP's compiler without writing. Surfaces errors AND
 *  warnings as informational text appended to the write's success message — never
 *  blocks the write. Rationale: multi-file edits have inter-object dependencies, so
 *  intermediate writes legitimately trip compile errors that resolve once the whole
 *  sequence lands. Real blocking is deferred to SAPActivate, which runs after all
 *  dependencies are in place. Best-effort: network/endpoint failures return ''. */
export async function runPreWriteSyntaxCheck(
  client: Pick<AdtClient, 'http' | 'safety'>,
  type: string,
  source: string,
  objectUrl: string,
  config: ServerConfig,
  perCallOverride?: boolean,
  requestOptions?: import('../adt/http.js').AdtRequestOptions,
): Promise<string> {
  const enabled = perCallOverride ?? config.checkBeforeWrite;
  if (!enabled || !source) return '';
  const checkType = canonicalTablType(type.toUpperCase());
  if (!SYNTAX_CHECKABLE_TYPES.has(checkType)) return '';

  try {
    const result = await syntaxCheck(
      client.http,
      client.safety,
      objectUrl,
      { content: source, version: 'active' },
      requestOptions,
    );
    // Object not created yet → SAP checked nothing. Silent unless this call asked for the check.
    if (!result.checked)
      return perCallOverride === true ? syntaxCheckUnconfirmed('SAP returned no processed check report') : '';
    if (result.messages.length === 0) return '';

    const errors = result.messages.filter((m) => m.severity === 'error');
    const warnings = result.messages.filter((m) => m.severity === 'warning');
    const parts: string[] = [];

    if (errors.length > 0) {
      const lines = errors.map((m) => `  Line ${m.line || '?'}${m.column ? `:${m.column}` : ''}: ${m.text}`).join('\n');
      parts.push(
        `Server syntax check errors (source was still written — activate to confirm whether these resolve once dependencies are in place):\n${lines}`,
      );
    }
    if (warnings.length > 0) {
      const lines = warnings.map((m) => `  Line ${m.line || '?'}: ${m.text}`).join('\n');
      parts.push(`Server syntax check warnings:\n${lines}`);
    }
    return parts.join('\n\n');
  } catch (err) {
    // Best-effort: never let a failing pre-check fail the write, but say so when it was requested.
    if (perCallOverride !== true) return '';
    // This note rides a success payload, so ARC1_MINIMAL_ERRORS must withhold SAP text here.
    const detail =
      err instanceof AdtApiError
        ? config.minimalErrors
          ? `SAP request failed (status ${err.statusCode})`
          : err.message.split('\n')[0]!.slice(0, 200)
        : config.minimalErrors
          ? 'request failed'
          : err instanceof Error
            ? err.message.split('\n')[0]!.slice(0, 200)
            : String(err);
    return syntaxCheckUnconfirmed(detail);
  }
}

/** A timeout can arrive after SAP ran the check, so ARC-1 reports that it could not confirm it. */
function syntaxCheckUnconfirmed(detail: string): string {
  return `Server syntax check not confirmed (checkBeforeWrite=true): ${detail}. ARC-1 cannot confirm that SAP checked this source.`;
}

// ─── Post-save syntax check ───
const DDIC_POST_SAVE_CHECK_TYPES = new Set(['TABL', 'DDLS', 'DCLS', 'BDEF', 'SRVD', 'SRVB', 'DDLX']);

/** Run a syntax check on the inactive version and format the errors for appending to an
 *  error message. Returns '' on any failure or when no errors are reported. */
export async function inactiveSyntaxDiagnostic(client: AdtClient, type: string, name: string): Promise<string> {
  try {
    const checkResult = await syntaxCheck(client.http, client.safety, objectUrlForType(type, name), {
      version: 'inactive',
    });
    if (!checkResult.checked || !checkResult.hasErrors) return '';

    const errors = checkResult.messages.filter((msg) => msg.severity === 'error');
    if (errors.length === 0) return '';

    const lines = errors.map((msg) => {
      const prefix = msg.line ? `[line ${msg.line}] ` : '';
      const suffix = msg.uri ? ` (${msg.uri})` : '';
      return `- ${prefix}${msg.text}${suffix}`;
    });

    return `\nServer syntax check (inactive):\n${lines.join('\n')}`;
  } catch {
    return '';
  }
}

export async function tryPostSaveSyntaxCheck(client: AdtClient, type: string, name: string): Promise<string> {
  if (!DDIC_POST_SAVE_CHECK_TYPES.has(canonicalTablType(type.toUpperCase()))) return '';
  return inactiveSyntaxDiagnostic(client, type, name);
}

// Stable hint surfaced when ARC-1 refuses a TABL/DT write because the connected system does not
// expose /sap/bc/adt/ddic/tables/. Shared by the discovery gate (write.ts prologue) and batch create.
export const TABL_DT_WRITE_UNAVAILABLE_HINT =
  'Transparent table writes via ADT REST are not available on this system ' +
  '(/sap/bc/adt/ddic/tables/ is not exposed — NW 7.50/7.51 ship the DDIC ' +
  'structures endpoint only; the table editor was added in NW 7.52). ' +
  'Use SE11 in SAPGUI, or connect ARC-1 to an SAP_BASIS ≥ 7.52 system. ' +
  'Writing the source via /sap/bc/adt/ddic/structures/ would silently flip ' +
  'DD02L-TABCLASS to INTTAB and corrupt the table.';

export const ENQU_WRITE_UNAVAILABLE_HINT =
  'Lock object (ENQU) writes are not available on this system ' +
  '(/sap/bc/adt/ddic/lockobjects/sources is not exposed by ADT discovery). ' +
  'Use SE11 in SAPGUI, or connect ARC-1 to a system that exposes the lock-object endpoint.';

/** ENHO create: parse the JSON source, check it against the spot and build new filter trees (before any write). */
export async function prepareEnhoCreateProperties(
  client: AdtClient,
  properties: Record<string, unknown>,
  name: string,
): Promise<void> {
  const definition = parseBadiImplementationDefinition(String(properties.enhancementSource ?? '{}'));
  properties.enhancementDefinition = await resolveBadiFilters(client.http, client.safety, definition, name);
}

export const ENHO_WRITE_UNAVAILABLE_HINT =
  'BAdI implementation (ENHO) writes are not available on this system ' +
  '(/sap/bc/adt/enhancements/enhoxhb is not exposed by ADT discovery). ' +
  'Use SE19 in SAPGUI or Eclipse ADT, or connect ARC-1 to a system that exposes the endpoint.';

export const TTYP_WRITE_UNAVAILABLE_HINT =
  'Table type (TTYP) writes are not available on this system ' +
  '(/sap/bc/adt/ddic/tabletypes/ is not exposed by ADT discovery — verified absent on NW 7.50). ' +
  'Use SE11 in SAPGUI, or connect ARC-1 to a system that exposes the table-type endpoint (S/4HANA 2023 / ABAP Platform 2025 verified).';

// Domains have NO ADT resource before 7.52 — reads 404 too, so there is no partial support.
export const DOMA_WRITE_UNAVAILABLE_HINT =
  'Domain (DOMA) writes are not available on this system ' +
  '(/sap/bc/adt/ddic/domains/ is not exposed — NW 7.50/7.51 ship no domain endpoint at all; ' +
  'it arrived in NW 7.52). Use SE11 in SAPGUI, or connect ARC-1 to an SAP_BASIS >= 7.52 system. ' +
  'Data elements that reference a domain cannot be created here either until the domain exists.';

export const DEVC_WRITE_UNAVAILABLE_HINT =
  'Package (DEVC) creation is not available on this system ' +
  '(/sap/bc/adt/packages is not exposed — NW 7.50/7.51 ship no package endpoint at all; it ' +
  'arrived in NW 7.52). Create the package in SE80/SE21 in SAPGUI, or connect ARC-1 to an ' +
  'SAP_BASIS >= 7.52 system. This is not a SICF misconfiguration.';
