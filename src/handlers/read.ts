import { appendReadExtensions, EXTENSION_READ_TYPES } from './extension-read.js';
/**
 * SAPRead handler — read ABAP source + DDIC metadata, version/draft resolution, grep, table
 * preview. Exports version helpers shared with the write handler.
 */

import { resolveBspNameAndPath } from '../adt/bsp-path.js';
import type { AdtClient, SourceReadResult, TextElementPart } from '../adt/client.js';
import { DataSourcePolicyError } from '../adt/data-source-policy.js';
import { decodeKtdText, formatKtdNodeIndex, formatKtdShortTexts, KTD_META_MARKER } from '../adt/ddic-xml.js';
import { prefersLegacyTablSource } from '../adt/discovery.js';
import { readDtix } from '../adt/dtix.js';
import {
  describeEnhancementIncludeRevision,
  isEnhancementIncludeName,
  readEnhancementIncludeRevision,
} from '../adt/enhancement-include.js';
import { readActiveEnhancementSpot } from '../adt/enhancement-spot.js';
import { enhancementSourceUnavailable } from '../adt/enhancements.js';
import {
  AdtApiError,
  AdtResponseLimitError,
  extractExceptionType,
  extractUnknownColumn,
  formatUnknownColumnHint,
  isNotFoundError,
} from '../adt/errors.js';
import { detectAbapRelease, mapSapReleaseToAbaplintVersion } from '../adt/features.js';
import { type FmParameter, type FmParameterKind, parseFmSignature } from '../adt/fm-signature.js';
import { readIamDefinition } from '../adt/iam-definition.js';
import { isIamDefinitionType } from '../adt/iam-definition-type.js';
import { internalOperationDenial, internalOperationWarning } from '../adt/internal-data-operations.js';
import { getLockObject } from '../adt/lock-object.js';
import { describePackageListing } from '../adt/package-contents.js';
import { parseReleaseNumber } from '../adt/release.js';
import { RevisionHistoryError } from '../adt/revision-feed.js';
import { isOperationAllowed, OperationType } from '../adt/safety.js';
import {
  ensureServerDrivenSupport,
  getServerDrivenObject,
  isServerDrivenReadType,
  readFormVersion,
  serverDrivenUnavailableMessage,
} from '../adt/server-driven.js';
import { getServiceConsumptionModel } from '../adt/service-consumption-model.js';
import { getServiceBindingInfo } from '../adt/service-info.js';
import { getFormLayout, getFormSchema } from '../adt/sfpf.js';
import { listTableIndexes } from '../adt/table-index.js';
import { buildTableQuerySql } from '../adt/table-query.js';
import { getTableSettings } from '../adt/table-settings.js';
import { getTransactionDefinition, TRANSACTION_DEFINITION_INCLUDE } from '../adt/transaction-definition.js';
import { getTransformation } from '../adt/transformation.js';
import { readTypeGroupSource } from '../adt/type-group.js';
import type { FunctionModuleProperties, InactiveObject } from '../adt/types.js';
import { getAppInfo } from '../adt/ui5-repository.js';
import { getVersionDiff } from '../adt/version-diff.js';
import type { CachingLayer } from '../cache/caching-layer.js';
import { extractCdsElements } from '../context/cds-deps.js';
import { grepSource, MAX_GREP_LINE_LENGTH } from '../context/grep.js';
import { readLineRange } from '../context/line-range.js';
import { extractOwnMethodSignature } from '../context/method-signature.js';
import { extractMethod, formatMethodListing, listMethods } from '../context/method-surgery.js';
import { logger } from '../server/logger.js';
import type { ServerConfig } from '../server/types.js';
import { readApiPackage, readApiPackageAssignment } from './api-package-assignment-read.js';
import { boundedSourceResult } from './bounded-source-result.js';
import { hasLongLine, searchBspFolder } from './bsp-search.js';
import {
  type CacheSecurityContext,
  inactiveListUserKey,
  invalidateInactiveList,
  sharedReadCache,
} from './cache-security.js';
import { readEditableSource } from './editable-source.js';
import { includeSearchHint, readExpandedSource } from './expanded-read.js';
import { getCachedDiscovery, getCachedFeatures, isBtpSystem } from './feature-cache.js';
import {
  detectLocalHandlerInclude,
  functionModuleObjectUrl,
  inferObjectType,
  normalizeObjectType,
  objectUrlForType,
} from './object-types.js';
import { optionalObjectReadError } from './optional-object-read.js';
import { readMethodOptionError } from './read-method-options.js';
import { handleSearchHelp } from './search-help.js';
import { errorResult, type ToolResult, textResult, toolJson } from './shared.js';
import { handleSyntaxCheck } from './syntax.js';

const BTP_HINTS: Record<string, string> = {
  PROG: 'Executable programs (reports) are not available on BTP ABAP Environment. Use CLAS with IF_OO_ADT_CLASSRUN for console applications.',
  INCL: 'Includes are not available on BTP ABAP Environment. Use classes and interfaces instead — INCLUDE is forbidden in ABAP Cloud.',
  VIEW: 'Classic DDIC views are not available on BTP ABAP Environment. Use DDLS (CDS views) instead.',
  TEXT_ELEMENTS:
    'Text elements are not available on BTP ABAP Environment (no classic programs). Use message classes or constant classes instead.',
  VARIANTS: 'Variants are not available on BTP ABAP Environment (no classic programs).',
  SOBJ: 'BOR business objects (SOBJ) are not available on BTP ABAP Environment. Use RAP behavior definitions (BDEF) instead.',
  TRAN: 'Classic transaction metadata is not available on BTP. Use include=transaction_definition for a native definition read.',
};

export type SourceVersion = 'active' | 'inactive';
type RequestedSourceVersion = SourceVersion | 'auto';
const VERSIONED_SOURCE_READ_TYPES = new Set([
  'PROG',
  'CLAS',
  'INTF',
  'FUNC',
  'INCL',
  'DDLS',
  'DCLS',
  'BDEF',
  'SRVD',
  'DDLX',
  'SRVB',
  'SKTD',
  'TABL',
  'VIEW',
]);

function inactiveTypeMatches(readType: string, inactiveType: string): boolean {
  // Includes are exposed as canonical INCL to callers but ADT reports them as
  // PROG/I in the inactive worklist. Function-group structural includes use
  // FUGR/I instead (live-verified on NW 7.50 and SAP_BASIS 7.58). Keep that
  // alias local to draft resolution: globally normalizing FUGR/I to INCL would
  // misroute search hits for a function group's main source when no group is
  // available to build the structural-include URL.
  if (normalizeObjectType(readType) === 'INCL' && inactiveType.trim().toUpperCase() === 'FUGR/I') return true;
  // Normalize both sides instead of comparing only the slash prefix, which
  // incorrectly classified standalone include drafts as PROG.
  return normalizeObjectType(inactiveType) === normalizeObjectType(readType);
}

export async function resolveVersionAndDraftInfo(
  client: AdtClient,
  cachingLayer: CachingLayer | undefined,
  type: string,
  name: string,
  requestedVersion: RequestedSourceVersion,
  cacheSecurity: CacheSecurityContext,
): Promise<{ effectiveVersion: SourceVersion; draft?: InactiveObject; inactiveObjects?: InactiveObject[] }> {
  if (!VERSIONED_SOURCE_READ_TYPES.has(type)) {
    return { effectiveVersion: requestedVersion === 'auto' ? 'active' : requestedVersion };
  }

  let draft: InactiveObject | undefined;
  let inactiveObjects: InactiveObject[] | undefined;
  if (cachingLayer || requestedVersion !== 'active') {
    try {
      inactiveObjects = cachingLayer
        ? await cachingLayer.inactiveLists.getOrFetch(client, inactiveListUserKey(client, cacheSecurity))
        : await client.getInactiveObjects();
      const upperName = name.toUpperCase();
      draft = inactiveObjects.find(
        (object) => inactiveTypeMatches(type, object.type) && object.name.toUpperCase() === upperName,
      );
    } catch (err) {
      logger.debug('Inactive object list unavailable while resolving source version', {
        type,
        name,
        requestedVersion,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // A just-activated object can briefly still appear in the (eventually-consistent) inactive
  // worklist; don't surface a stale "unactivated draft" note (or resolve 'auto' to the now-gone
  // inactive version) for it. Cleared by any subsequent write/force_refresh. See ACTIVATION_FRESH_MS.
  // Skipped for per-user (principal-propagation) clients: the freshness flag is object-keyed, so
  // honoring it cross-user could hide another user's genuine draft (inactive list is per-user keyed).
  if (draft && !cacheSecurity.isPerUserClient && cachingLayer?.wasRecentlyActivated(type, name)) {
    draft = undefined;
  }

  if (requestedVersion === 'auto') {
    return { effectiveVersion: draft ? 'inactive' : 'active', draft, inactiveObjects };
  }
  return { effectiveVersion: requestedVersion, draft, inactiveObjects };
}

/**
 * Version rule of `expand_includes` for each include, the same as for the requested object: `auto`
 * reads the user's own draft where there is one, `inactive` reads every include inactive (SAP returns
 * the active source where none exists). `draft` marks an include read from the user's draft.
 */
function includeVersions(
  requestedVersion: RequestedSourceVersion,
  inactiveObjects: InactiveObject[] | undefined,
  recentlyActivated: (include: string) => boolean,
): (include: string) => { version: SourceVersion; draft: boolean } {
  // Built on the first include read, so other SAPRead types pay nothing for it.
  let drafts: Set<string> | undefined;
  return (include) => {
    drafts ??= new Set(
      (inactiveObjects ?? [])
        .filter((object) => inactiveTypeMatches('INCL', object.type))
        .map((object) => object.name.toUpperCase()),
    );
    const draft = requestedVersion !== 'active' && drafts.has(include.toUpperCase()) && !recentlyActivated(include);
    return { version: requestedVersion === 'inactive' || draft ? 'inactive' : 'active', draft };
  };
}

function sourceVersionWarning(effectiveVersion: SourceVersion, draft?: InactiveObject): string | undefined {
  if (effectiveVersion === 'active' && draft) {
    const deletion = draft.deleted ? ' deletion' : '';
    const transport = draft.transport ? ` (in transport ${draft.transport})` : '';
    return `Note: You have an unactivated${deletion} draft of this object${transport}. The source below is the LAST ACTIVATED version. To work with your draft, activate it first via SAPActivate or re-run with version='inactive' to read it directly.`;
  }
  if (effectiveVersion === 'inactive' && !draft) {
    // Another user's draft is not in the caller's list, so ARC-1 cannot tell which version SAP returned.
    return "Note: Your list of inactive objects does not show this object or could not be read, so this is either the active version or an inactive draft, possibly another user's.";
  }
  return undefined;
}

async function throwFunctionSourceError(
  client: AdtClient,
  group: string,
  name: string,
  error: unknown,
  configuredRelease?: string,
): Promise<never> {
  if (!(error instanceof AdtApiError) || error.statusCode !== 500) throw error;
  const body = error.responseBody ?? '';
  if (extractExceptionType(body) !== 'FUNCTION') throw error;
  const properties = AdtApiError.extractProperties(body);
  if (properties['T100KEY-ID'] !== 'SY' || properties['T100KEY-NO'] !== '530') throw error;

  // The startup probe can still be running when the first SAPRead arrives.
  const release = parseReleaseNumber(
    getCachedFeatures()?.abapRelease ??
      configuredRelease ??
      (await detectAbapRelease(client.http, { deadline: Date.now() + 5000, retryTransientErrors: false })),
  );
  if (release !== 758 && release !== 816) throw error;

  // The source exception is generic. Only the exact module's metadata can confirm FL/110.
  try {
    await client.getFunctionModuleProperties(group, name);
  } catch (metadataError) {
    if (metadataError instanceof AdtApiError && metadataError.statusCode === 404) {
      const metadataBody = metadataError.responseBody ?? '';
      const metadata = AdtApiError.extractProperties(metadataBody);
      if (
        extractExceptionType(metadataBody) === 'ExceptionResourceNotFound' &&
        metadata['T100KEY-ID'] === 'FL' &&
        metadata['T100KEY-NO'] === '110' &&
        metadata['T100KEY-V1']?.toUpperCase() === name.toUpperCase()
      )
        throw metadataError;
    }
  }
  throw error;
}

/**
 * SWOTLV is a declared internal source and BOR method resolution has no alternative in ARC-1, so a
 * policy denial must name the affected feature rather than surfacing a bare policy error.
 */
async function swotlv<T>(minimalErrors: boolean, run: () => Promise<T>): Promise<T | { policyDenial: ToolResult }> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DataSourcePolicyError) {
      return { policyDenial: errorResult(internalOperationDenial('bor_method_lookup', error, minimalErrors)) };
    }
    throw error;
  }
}

export async function handleSAPRead(
  client: AdtClient,
  args: Record<string, unknown>,
  cachingLayer: CachingLayer | undefined,
  cacheSecurity: CacheSecurityContext,
  minimalErrors: boolean,
  config?: ServerConfig,
  useSingleIdentityDiscovery = false,
): Promise<ToolResult> {
  const captured: { version: SourceVersion; source?: string; group?: string } = { version: 'active' };
  const base = await handleSAPReadBase(
    client,
    args,
    cachingLayer,
    cacheSecurity,
    minimalErrors,
    captured,
    useSingleIdentityDiscovery,
    config,
  );
  const type = normalizeObjectType(String(args.type ?? ''));
  if (
    !EXTENSION_READ_TYPES.has(type) ||
    args.action ||
    (args.include && ['indexes', 'text_symbols'].includes(String(args.include).toLowerCase()))
  )
    return base;
  return appendReadExtensions(
    client,
    { ...args, type, ...(captured.group ? { group: captured.group } : {}) },
    base,
    captured.version,
    captured.source,
    config?.abapRelease,
  );
}

async function handleSAPReadBase(
  client: AdtClient,
  args: Record<string, unknown>,
  cachingLayer: CachingLayer | undefined,
  cacheSecurity: CacheSecurityContext,
  minimalErrors: boolean,
  extensionBase: { version: SourceVersion; source?: string; group?: string },
  useSingleIdentityDiscovery: boolean,
  config?: ServerConfig,
): Promise<ToolResult> {
  const configuredRelease = config?.abapRelease;
  const type = normalizeObjectType(String(args.type ?? ''));
  const name = String(args.name ?? '');
  const requestedVersion = (args.version ?? 'active') as RequestedSourceVersion;
  const methodError = readMethodOptionError(args, type);
  if (methodError) return errorResult(methodError);

  if (type === 'SHLP') return handleSearchHelp(client, args);

  if (isIamDefinitionType(type)) {
    if (args.version === 'inactive') return errorResult(`${type} supports the active definition only.`);
    if (args.format !== undefined && args.format !== 'text')
      return errorResult(`${type} returns metadata and native XML as JSON text. Omit format or use text.`);
    const supported = new Set(['type', 'name', 'version', 'format', 'force_refresh']);
    const option = Object.keys(args).find(
      (key) => args[key] !== undefined && args[key] !== false && !supported.has(key),
    );
    if (option) return errorResult(`${type} does not support ${option}.`);
    return textResult(toolJson(await readIamDefinition(client.http, client.safety, type, name)));
  }

  if (type === 'ENHS') return textResult(toolJson(await readActiveEnhancementSpot(client.http, client.safety, name)));

  if (type === 'SRVC') {
    const version = args.version === 'active' || args.version === 'inactive' ? args.version : undefined;
    try {
      return textResult(toolJson(await getServiceConsumptionModel(client.http, client.safety, name, version)));
    } catch (error) {
      if (error instanceof AdtResponseLimitError) return errorResult(error.message);
      throw error;
    }
  }

  const hasLineRange = args.lineStart !== undefined || args.lineEnd !== undefined;
  if (hasLineRange) {
    if (args.lineStart === undefined || args.lineEnd === undefined)
      return errorResult('Both lineStart and lineEnd are required.');
    const start = Number(args.lineStart);
    const end = Number(args.lineEnd);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start)
      return errorResult('lineStart and lineEnd must be positive integers with lineStart <= lineEnd.');
    if (
      ![
        'PROG',
        'CLAS',
        'INTF',
        'FUNC',
        'INCL',
        'DDLS',
        'DCLS',
        'BDEF',
        'SRVD',
        'DDLX',
        'TABL',
        'SOD2',
        'TYPE',
      ].includes(type)
    )
      return errorResult(`Line ranges are not supported for ${type}; read a single source object instead.`);
    for (const option of ['grep', 'method', 'action'] as const) {
      if (args[option] !== undefined) return errorResult(`Do not combine lineStart/lineEnd with ${option}.`);
    }
    if (
      (args.format !== undefined && args.format !== 'text') ||
      args.includeSignature === true ||
      args.expand_includes === true
    )
      return errorResult('Line ranges require a plain source read; omit format, includeSignature and expand_includes.');
    if (
      args.include !== undefined &&
      type !== 'SOD2' &&
      (type !== 'CLAS' || String(args.include).toLowerCase() === 'text_symbols')
    )
      return errorResult('Line ranges support include only for a CLAS source section.');
  }

  if (type === 'SYNTAX')
    return handleSyntaxCheck(client, { type: args.objectType, name, version: args.version, source: args.source });

  if (type === 'TRAN' && String(args.include ?? '').toLowerCase() === TRANSACTION_DEFINITION_INCLUDE) {
    return textResult(toolJson(await getTransactionDefinition(client.http, client.safety, name)));
  }

  // BTP: return helpful error for unavailable types
  if (isBtpSystem() && BTP_HINTS[type]) {
    return errorResult(BTP_HINTS[type]);
  }

  if (type === 'TYPE') {
    const source = await readTypeGroupSource(client.http, client.safety, name, requestedVersion);
    return boundedSourceResult(args, `Type group ${name}`, source);
  }
  if (type === 'SOD1') return readApiPackage(client, args);
  if (type === 'SOD2') return readApiPackageAssignment(client, args);
  if (type === 'DTIX/DF') {
    if (args.action === 'diff' || args.format === 'editable') {
      return errorResult('DTIX/DF supports active source reads only.');
    }
    return textResult(toolJson(await readDtix(client.http, client.safety, name, requestedVersion)));
  }

  if (args.format === 'editable') return readEditableSource(client, args, type, name);

  // action="diff": unified diff between two source versions (single system). Bypasses the
  // cache/draft machinery below on purpose — both sides must be RAW source, or the no-draft
  // banner (sourceVersionWarning) would surface as a spurious hunk.
  // See docs/research/2026-06-15-version-diff-saved-read-action.md.
  if (args.action === 'diff') {
    if (!name) return errorResult('SAPRead action="diff" requires a "name".');
    if (isServerDrivenReadType(type)) {
      return errorResult(
        'SAPRead action="diff" does not support server-driven types; read version="active" and version="inactive" separately.',
      );
    }
    const from = typeof args.from === 'string' && args.from ? args.from : 'active';
    const to = typeof args.to === 'string' && args.to ? args.to : 'inactive';
    const fromLabel = typeof args.fromLabel === 'string' && args.fromLabel ? args.fromLabel : undefined;
    const toLabel = typeof args.toLabel === 'string' && args.toLabel ? args.toLabel : undefined;
    const fromDisplay = fromLabel ?? from;
    const toDisplay = toLabel ?? to;
    try {
      const r = await getVersionDiff(client, type, name, from, to, {
        include: typeof args.include === 'string' ? args.include : undefined,
        group: typeof args.group === 'string' ? args.group : undefined,
        fromLabel,
        toLabel,
      });
      if (args.format === 'structured') {
        return textResult(
          toolJson({
            type,
            name,
            from,
            to,
            fromLabel: fromDisplay,
            toLabel: toDisplay,
            identical: r.identical,
            hasDifferences: !r.identical,
            added: r.added,
            removed: r.removed,
            diff: r.diff,
          }),
        );
      }
      if (r.identical) {
        return textResult(`No differences between ${fromDisplay} and ${toDisplay} for ${type} ${name}.`);
      }
      return textResult(
        `Diff ${type} ${name}: ${fromDisplay} → ${toDisplay}  (+${r.added} -${r.removed})\n\n${r.diff}`,
      );
    } catch (err) {
      if (isNotFoundError(err)) {
        return errorResult(
          `Could not diff ${type} ${name}: object or revision not found.${err instanceof Error ? ` ${err.message}` : ''}`,
        );
      }
      throw err;
    }
  }

  if (type === 'TABL/DTT') {
    if (!name) return errorResult('"name" is required for TABL/DTT.');
    const version = args.version === 'active' || args.version === 'inactive' ? args.version : undefined;
    return textResult(toolJson(await getTableSettings(client.http, client.safety, name, version)));
  }

  if (type === 'TABL' && String(args.include ?? '').toLowerCase() === 'indexes') {
    if (!name) return errorResult('SAPRead TABL include=indexes requires a table name.');
    if (!(await ensureServerDrivenSupport(client.http, client.safety, 'TABL/DTI')))
      return errorResult(serverDrivenUnavailableMessage('SAPRead', 'TABL/DTI'));
    return textResult(toolJson(await listTableIndexes(client.http, client.safety, name)));
  }

  // Publish state and entity sets change outside the object's source version, so this stays uncached.
  if (type === 'SRVB' && String(args.include ?? '').toLowerCase() === 'service_info') {
    if (!name) return errorResult('SAPRead SRVB include=service_info requires a service binding name.');
    return textResult(toolJson(await getServiceBindingInfo(client.http, client.safety, name)));
  }

  // The SFPF layout and data schema are not in the AFF source; they come from server-driven actions.
  const sfpfInclude = type === 'SFPF' ? String(args.include ?? '').toLowerCase() : '';
  if (sfpfInclude === 'layout' || sfpfInclude === 'schema') {
    if (!name) return errorResult(`SAPRead SFPF include=${sfpfInclude} requires a form name.`);
    if (!(await ensureServerDrivenSupport(client.http, client.safety, 'SFPF')))
      return errorResult(serverDrivenUnavailableMessage('SAPRead', 'SFPF'));
    // Prefer active when both exist. Before first activation SAP returns the only available draft.
    const version =
      args.version === 'active' || args.version === 'inactive'
        ? args.version
        : await readFormVersion(client.http, client.safety, name, 'active');
    const read = sfpfInclude === 'layout' ? getFormLayout : getFormSchema;
    return textResult(await read(client.http, client.safety, name, version));
  }

  if (type === 'SMBC') {
    if (!name) return errorResult('"name" is required for SAPRead type=SMBC.');
    const version = args.version === 'active' || args.version === 'inactive' ? args.version : undefined;
    return textResult((await client.getSmbc(name, version)).source);
  }

  if (type === 'XSLT') {
    const version = args.version === 'active' || args.version === 'inactive' ? args.version : undefined;
    return textResult(toolJson(await getTransformation(client, name, version)));
  }

  // Server-driven readers use the discovery-gated engine for metadata and JSON or DDL-text source.
  // Preserve the unversioned developer view for omitted/auto; explicit selection is checked by SAP metadata.
  if (isServerDrivenReadType(type)) {
    if (!name) return errorResult(`"name" is required for SAPRead type=${type}.`);
    const support = await ensureServerDrivenSupport(client.http, client.safety, type);
    if (!support) {
      return errorResult(serverDrivenUnavailableMessage('SAPRead', type));
    }
    const version = args.version === 'active' || args.version === 'inactive' ? args.version : undefined;
    const sdo = await getServerDrivenObject(
      client.http,
      client.safety,
      type,
      name,
      version,
      support.metadataContentType,
    );
    return textResult(toolJson(sdo));
  }

  // Class text symbols (Textelemente): include=text_symbols reads a class's maintained text symbols
  // via the top-level textelements service. Text symbols have no active/inactive version, so bypass
  // the version/draft/cache machinery below (like server-driven objects do).
  if (type === 'CLAS' && (args.include as string | undefined)?.toLowerCase() === 'text_symbols') {
    if (!name) return errorResult('SAPRead type=CLAS include=text_symbols requires a "name".');
    return textResult(await client.getClassTextSymbols(name));
  }

  if (args.force_refresh === true && cachingLayer && VERSIONED_SOURCE_READ_TYPES.has(type)) {
    invalidateInactiveList(cachingLayer, client, cacheSecurity);
    cachingLayer.invalidate(type, name, 'all');
  }

  const { effectiveVersion, draft, inactiveObjects } = await resolveVersionAndDraftInfo(
    client,
    cachingLayer,
    type,
    name,
    requestedVersion,
    cacheSecurity,
  );
  extensionBase.version = effectiveVersion;
  // An empty list selects active normally. If the lookup failed, explain why auto selected active.
  const autoNote =
    requestedVersion === 'auto' && VERSIONED_SOURCE_READ_TYPES.has(type) && !inactiveObjects
      ? "Note: The inactive object list is unavailable. ARC-1 selected the active version. Use version='inactive' to request a draft, which may be another user's."
      : undefined;
  const versionWarning = autoNote ?? sourceVersionWarning(effectiveVersion, draft);
  const withAutoNote = (text: string): string => (autoNote ? `${text}\n\n${autoNote}` : text);

  // Helper: get source with cache support, returns cache hit status
  const cachedGet = async (
    objType: string,
    objName: string,
    version: SourceVersion,
    fetcher: (ifNoneMatch?: string) => Promise<SourceReadResult>,
  ): Promise<{ source: string; cacheHit: boolean; revalidated: boolean }> => {
    const cache = sharedReadCache(cachingLayer, cacheSecurity);
    if (!cache) {
      const result = await fetcher(undefined);
      extensionBase.source = result.source;
      return { source: result.source, cacheHit: false, revalidated: false };
    }
    const { source, hit, revalidated } = await cache.getSource(objType, objName, fetcher, { version });
    extensionBase.source = source;
    return { source, cacheHit: hit, revalidated };
  };

  /** Prepend draft-awareness notes and cache indicator when the server revalidated a cached source. */
  const cachedTextResult = (source: string, cacheHit: boolean, revalidated: boolean, warning?: string): ToolResult => {
    if (hasLineRange) {
      const range = readLineRange(source, Number(args.lineStart), Number(args.lineEnd));
      if (range.invalidRange) return errorResult(withAutoNote(range.output));
      const section = type === 'CLAS' ? `[${name} section=${String(args.include ?? 'main').toLowerCase()}]\n` : '';
      source = section + range.output;
    }

    const note = warning ? `${warning}\n\n` : '';
    const indicator = cacheHit && revalidated ? '[cached:revalidated]\n' : '';
    return textResult(`${note}${indicator}${source}`);
  };

  /** JSON answers (SRVB) carry the draft note and cache indicator as fields, so the text stays parseable. */
  const cachedJsonResult = (json: string, cacheHit: boolean, revalidated: boolean, warning?: string): ToolResult => {
    const indicator = cacheHit && revalidated;
    if (hasLineRange || (!indicator && !warning)) return cachedTextResult(json, cacheHit, revalidated, warning);
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return cachedTextResult(json, cacheHit, revalidated, warning);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return cachedTextResult(json, cacheHit, revalidated, warning);
    }
    return textResult(
      JSON.stringify({ ...(warning ? { warning } : {}), ...(indicator ? { cached: 'revalidated' } : {}), ...parsed }),
    );
  };

  /** When args.grep is set, return only matching source lines (+context) instead of full source. */
  const grepText = (source: string, hint?: string): ToolResult => {
    const g = grepSource(source, String(args.grep));
    return g.invalidPattern
      ? errorResult(withAutoNote(g.output))
      : textResult(withAutoNote(hint ? `${g.output}\n\n${hint}` : g.output));
  };

  // PROG/INCL expansion: every include follows the version rule of the requested object.
  const expandedVersions = {
    root: effectiveVersion,
    rootDraft: effectiveVersion === 'inactive' && draft !== undefined,
    include: includeVersions(
      requestedVersion,
      inactiveObjects,
      (include) => !cacheSecurity.isPerUserClient && cachingLayer?.wasRecentlyActivated('INCL', include) === true,
    ),
  };
  const expandedNotes = { versionNote: versionWarning, grepNote: autoNote };
  const grepArg = args.grep ? String(args.grep) : undefined;

  // Structured ordinary reads: class metadata or a package listing envelope.
  if (args.format === 'structured' && type !== 'CLAS' && type !== 'DEVC') {
    return errorResult(
      'For ordinary reads, format="structured" supports CLAS and DEVC. Retry this read with format="text" or omit format; DDIC metadata is returned by its normal reader.',
    );
  }

  switch (type) {
    case 'PROG': {
      if (args.expand_includes === true) {
        return readExpandedSource(client, 'PROG', name, grepArg, expandedVersions, expandedNotes);
      }
      const { source, cacheHit, revalidated } = await cachedGet('PROG', name, effectiveVersion, (ifNoneMatch) =>
        client.getProgram(name, { ifNoneMatch, version: effectiveVersion }),
      );
      if (args.grep) return grepText(source, includeSearchHint(name, source));
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'CLAS': {
      // grep: return only matching source lines (+context), annotated with the owning class/method.
      if (args.grep) {
        if (args.method) {
          return errorResult(
            'Do not combine grep with method. Use grep to find code, then method="<name>" to read the full method.',
          );
        }
        const rawSection = args.include as string | undefined;
        // 'main' (and the default) live at /source/main, not /includes/main — read via the
        // cached main path; only real sub-includes go through the raw getClassInclude endpoint.
        const section = rawSection && rawSection.toLowerCase() !== 'main' ? rawSection : undefined;
        let clasSource: string;
        if (section) {
          try {
            clasSource = (await client.getClassInclude(name, section, { version: effectiveVersion })).source;
          } catch (err) {
            if (isNotFoundError(err)) {
              return textResult(
                withAutoNote(
                  `Include "${section}" is not available for class ${name}. Run grep without include= to search the full class source.`,
                ),
              );
            }
            throw err;
          }
        } else {
          clasSource = (
            await cachedGet('CLAS', name, effectiveVersion, (ifNoneMatch) =>
              client.getClass(name, undefined, { ifNoneMatch, version: effectiveVersion }),
            )
          ).source;
        }
        const probedAbapRelease = getCachedFeatures()?.abapRelease;
        const abaplintVer = probedAbapRelease ? mapSapReleaseToAbaplintVersion(probedAbapRelease) : undefined;
        // MethodInfo is a structural superset of grepSource's MethodRange — pass through directly.
        extensionBase.source = clasSource;
        const listing = listMethods(clasSource, name, abaplintVer);
        const g = grepSource(clasSource, String(args.grep), listing.success ? { methods: listing.methods } : undefined);
        return g.invalidPattern
          ? errorResult(withAutoNote(g.output))
          : textResult(withAutoNote(`[${name} section=${rawSection ?? 'main'}]\n${g.output}`));
      }
      // Structured format: return JSON with metadata + decomposed source
      if (args.format === 'structured') {
        const structured = await client.getClassStructured(name);
        return textResult(toolJson(structured));
      }
      const methodParam = args.method as string | undefined;
      if (methodParam) {
        // An explicit include is authoritative, including `main`. Only an omitted include may be
        // inferred from a qualified local-class name (the same convention used by edit_method).
        const requestedInclude = (args.include as string | undefined)?.toLowerCase();
        const resolvedInclude =
          requestedInclude === undefined
            ? detectLocalHandlerInclude(methodParam)
            : requestedInclude === 'main'
              ? undefined
              : requestedInclude;
        let methodSource: string;
        if (resolvedInclude) {
          // Include reads bypass the source cache: its key has no class-section dimension, so a
          // cached MAIN body must never satisfy an implementations/testclasses request.
          try {
            methodSource = (
              await client.getClassInclude(name, resolvedInclude, {
                version: effectiveVersion,
              })
            ).source;
          } catch (err) {
            if (isNotFoundError(err)) {
              return errorResult(
                withAutoNote(
                  `Include "${resolvedInclude}" is not available for class ${name}, so method "${methodParam}" cannot be read from it.`,
                ),
              );
            }
            throw err;
          }
        } else {
          methodSource = (
            await cachedGet('CLAS', name, effectiveVersion, (ifNoneMatch) =>
              client.getClass(name, undefined, { ifNoneMatch, version: effectiveVersion }),
            )
          ).source;
        }
        extensionBase.source = methodSource;
        const probedAbapRelease = getCachedFeatures()?.abapRelease;
        const abaplintVer = probedAbapRelease ? mapSapReleaseToAbaplintVersion(probedAbapRelease) : undefined;
        if (args.methodView === 'signature') {
          const result = extractOwnMethodSignature(methodSource, name, methodParam, abaplintVer);
          if (!result.success) return errorResult(withAutoNote(result.error));
          const { success: _success, ...declaration } = result;
          return cachedJsonResult(
            toolJson({ className: name, scope: 'own-declaration', ...declaration }),
            false,
            false,
            versionWarning,
          );
        }
        if (methodParam === '*') {
          const listing = listMethods(methodSource, name, abaplintVer);
          return (listing.success ? textResult : errorResult)(withAutoNote(formatMethodListing(listing)));
        }
        const extracted = extractMethod(methodSource, name, methodParam, abaplintVer);
        if (!extracted.success) {
          const location = resolvedInclude ? ` (read from include=${resolvedInclude})` : '';
          const hint =
            requestedInclude === undefined && !resolvedInclude
              ? ' Methods of class-local classes live in an include: qualify the method as "lhc_x~method" (or "ltc_x~method" for testclasses), or pass include= explicitly.'
              : '';
          return errorResult(
            withAutoNote(`${extracted.error ?? `Method "${methodParam}" not found in ${name}.`}${location}${hint}`),
          );
        }
        return cachedTextResult(extracted.methodSource, false, false, versionWarning);
      }
      // Only cache the full merged source (no include param), not individual includes
      if (!args.include || (hasLineRange && String(args.include).toLowerCase() === 'main')) {
        const { source, cacheHit, revalidated } = await cachedGet('CLAS', name, effectiveVersion, (ifNoneMatch) =>
          client.getClass(name, undefined, { ifNoneMatch, version: effectiveVersion }),
        );
        return cachedTextResult(source, cacheHit, revalidated, versionWarning);
      }
      try {
        const includeResult = hasLineRange
          ? await client.getClassInclude(name, String(args.include).toLowerCase(), { version: effectiveVersion })
          : await client.getClass(name, args.include as string | undefined, { version: effectiveVersion });
        extensionBase.source = includeResult.source;
        // getClass(include) labels its legacy output; the discovery scanner needs the raw selected body.
        const heading = `=== ${String(args.include).trim().toLowerCase()} ===\n`;
        if (extensionBase.source.startsWith(heading)) extensionBase.source = extensionBase.source.slice(heading.length);
        return cachedTextResult(includeResult.source, false, false, versionWarning);
      } catch (err) {
        if (hasLineRange && isNotFoundError(err))
          return errorResult(
            withAutoNote(`No source found for CLAS ${name} include ${args.include}. Check the class name and include.`),
          );
        throw err;
      }
    }
    case 'INTF': {
      const { source, cacheHit, revalidated } = await cachedGet('INTF', name, effectiveVersion, (ifNoneMatch) =>
        client.getInterface(name, { ifNoneMatch, version: effectiveVersion }),
      );
      if (args.grep) return grepText(source);
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'FUNC': {
      let group = String(args.group ?? '');
      if (!group) {
        const resolved = await client.resolveFunctionGroup(name);
        if (!resolved) {
          return errorResult(
            `Cannot resolve function group for "${name}". Provide the group parameter explicitly, or use SAPSearch("${name}") to find the function group.`,
          );
        }
        group = resolved;
      }
      extensionBase.group = group;
      const { source, cacheHit, revalidated } = await cachedGet('FUNC', name, effectiveVersion, (ifNoneMatch) =>
        client
          .getFunction(group, name, { ifNoneMatch, version: effectiveVersion })
          .catch((error: unknown) => throwFunctionSourceError(client, group, name, error, configuredRelease)),
      );
      // Issue #252: when caller asks for includeSignature, return JSON with the
      // source body and the parsed structured signature.
      if (args.includeSignature === true) {
        const parsed = parseFmSignature(source);
        const grouped: Record<FmParameterKind, FmParameter[]> = {
          importing: [],
          exporting: [],
          changing: [],
          tables: [],
          exceptions: [],
          raising: [],
        };
        for (const p of parsed.params) grouped[p.kind].push(p);
        // processingType/updateTaskKind live in the fmodule metadata document, not in the source —
        // without them a caller can set RFC-enablement but never verify it. Best-effort: a metadata
        // hiccup must not break signature reading, which callers already depend on.
        let properties: FunctionModuleProperties | undefined;
        let propertiesError: string | undefined;
        try {
          properties = await client.getFunctionModuleProperties(group, name);
        } catch (err) {
          propertiesError = err instanceof Error ? err.message : String(err);
        }
        const payload = {
          ...(versionWarning ? { warning: versionWarning } : {}),
          source,
          signature: grouped,
          ...(properties?.processingType ? { processingType: properties.processingType } : {}),
          ...(properties?.updateTaskKind ? { updateTaskKind: properties.updateTaskKind } : {}),
          ...(propertiesError ? { propertiesError } : {}),
        };
        return textResult(toolJson(payload));
      }
      if (args.grep) return grepText(source);
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'FUGR': {
      try {
        // Grep implies expansion so it can search the nested function-module bodies.
        if (args.expand_includes === true || grepArg) {
          const btp = config?.systemType === 'btp' || isBtpSystem();
          const grepFollowup = btp
            ? `Search a known function module with SAPRead(type="FUNC", group=${JSON.stringify(name)}, name="...", grep="...").`
            : undefined;
          return await readExpandedSource(client, 'FUGR', name, grepArg, expandedVersions, { grepFollowup });
        }
        const fg = await client.getFunctionGroup(name);
        return textResult(toolJson(fg));
      } catch (error) {
        // A function module name passed as a group: SAP answers 404/422 and SAPSearch(FUGR) lists nothing.
        if (!(error instanceof AdtApiError) || (error.statusCode !== 404 && error.statusCode !== 422)) throw error;
        const group = await client.resolveFunctionGroup(name).catch(() => null);
        if (!group || group.toUpperCase() === name.toUpperCase()) throw error;
        return errorResult(
          `"${name}" is a function module in function group ${group}, not a function group. ` +
            `Use SAPRead(type="FUNC", group="${group}", name="${name}") or SAPRead(type="FUGR", name="${group}").`,
        );
      }
    }
    case 'INCL': {
      if (args.expand_includes === true) {
        return readExpandedSource(client, 'INCL', name, grepArg, expandedVersions, expandedNotes);
      }
      let read: Awaited<ReturnType<typeof cachedGet>>;
      try {
        read = await cachedGet('INCL', name, effectiveVersion, (ifNoneMatch) =>
          client.getInclude(name, { ifNoneMatch, version: effectiveVersion }),
        );
      } catch (error) {
        // Enhancement includes (`<implementation>=…=E`) are not served by /source/main on SAP_BASIS 750;
        // their revision feed still lists the active version. Drafts cannot be read from there.
        if (
          effectiveVersion === 'inactive' ||
          !isEnhancementIncludeName(name) ||
          !enhancementSourceUnavailable(error, getCachedFeatures()?.abapRelease)
        )
          throw error;
        const fallback = await readEnhancementIncludeRevision(client, name).catch((inner: unknown) => {
          if (inner instanceof RevisionHistoryError) return undefined;
          if (inner instanceof AdtApiError && [400, 404, 500].includes(inner.statusCode)) return undefined;
          throw inner;
        });
        if (!fallback) throw error;
        extensionBase.source = fallback.source;
        const provenance = describeEnhancementIncludeRevision(fallback);
        const note = [versionWarning, provenance].filter(Boolean).join('\n');
        if (args.grep) return grepText(fallback.source, autoNote ? provenance : note);
        return cachedTextResult(fallback.source, false, false, note);
      }
      const { source, cacheHit, revalidated } = read;
      if (args.grep) return grepText(source, includeSearchHint(name, source));
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'DDLS': {
      const {
        source: ddlSource,
        cacheHit,
        revalidated,
      } = await cachedGet('DDLS', name, effectiveVersion, (ifNoneMatch) =>
        client.getDdls(name, { ifNoneMatch, version: effectiveVersion }),
      );
      if (ddlSource.trim() === '') {
        return textResult(
          withAutoNote(
            `DDLS ${name} exists in the object directory but has no source code stored. ` +
              `The DDL source may need to be written via SAPWrite(action="create" or "update", type="DDLS", name="${name}", source="...").`,
          ),
        );
      }
      if ((args.include as string | undefined)?.toLowerCase() === 'elements') {
        // Elements extraction is derived from source — no cache indicator
        return cachedTextResult(extractCdsElements(ddlSource, name), false, false, versionWarning);
      }
      if (args.grep) return grepText(ddlSource);
      return cachedTextResult(ddlSource, cacheHit, revalidated, versionWarning);
    }
    case 'DCLS': {
      const { source, cacheHit, revalidated } = await cachedGet('DCLS', name, effectiveVersion, (ifNoneMatch) =>
        client.getDcl(name, { ifNoneMatch, version: effectiveVersion }),
      );
      if (args.grep) return grepText(source);
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'BDEF': {
      const { source, cacheHit, revalidated } = await cachedGet('BDEF', name, effectiveVersion, (ifNoneMatch) =>
        client.getBdef(name, { ifNoneMatch, version: effectiveVersion }),
      );
      extensionBase.source = source;
      if (args.grep) return grepText(source);
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'SRVD': {
      const { source, cacheHit, revalidated } = await cachedGet('SRVD', name, effectiveVersion, (ifNoneMatch) =>
        client.getSrvd(name, { ifNoneMatch, version: effectiveVersion }),
      );
      if (args.grep) return grepText(source);
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'DDLX': {
      try {
        const { source, cacheHit, revalidated } = await cachedGet('DDLX', name, effectiveVersion, (ifNoneMatch) =>
          client.getDdlx(name, { ifNoneMatch, version: effectiveVersion }),
        );
        if (args.grep) return grepText(source);
        return cachedTextResult(source, cacheHit, revalidated, versionWarning);
      } catch (err) {
        return optionalObjectReadError(client, type, name, effectiveVersion, err, config);
      }
    }
    case 'SRVB': {
      const { source, cacheHit, revalidated } = await cachedGet('SRVB', name, effectiveVersion, (ifNoneMatch) =>
        client.getSrvb(name, { ifNoneMatch, version: effectiveVersion }),
      );
      return cachedJsonResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'SKTD': {
      try {
        // ADT returns a <sktd:docu> XML envelope with the Markdown body base64-encoded
        // inside <sktd:text>. Cache the raw envelope (update flow re-uses it) and
        // return the decoded Markdown to the LLM.
        const { source, cacheHit, revalidated } = await cachedGet('SKTD', name, effectiveVersion, (ifNoneMatch) =>
          client.getKtd(name, { ifNoneMatch, version: effectiveVersion }),
        );
        // Full reads use the reversible route-safe representation so their output can
        // be pasted into SAPWrite. Grep searches the stored Markdown without escapes.
        const markdown = decodeKtdText(source, { routeSafe: !args.grep });
        if (args.grep) return grepText(markdown);
        // List copyable names for every writable node, including empty nodes omitted from Markdown.
        // The labels use the same resolver as SAPWrite.
        const index = formatKtdNodeIndex(source);
        const readOnlyContext = [
          versionWarning,
          cacheHit && revalidated ? '[cached:revalidated]' : undefined,
          formatKtdShortTexts(source) || undefined,
          index || undefined,
        ]
          .filter((entry): entry is string => Boolean(entry))
          .join('\n\n');
        const text = readOnlyContext
          ? [markdown || undefined, `${KTD_META_MARKER}\n${readOnlyContext}`]
              .filter((entry): entry is string => Boolean(entry))
              .join('\n\n')
          : markdown;
        return textResult(text);
      } catch (err) {
        return optionalObjectReadError(client, type, name, effectiveVersion, err, config);
      }
    }
    case 'TABL': {
      // The target-level cache can contain another caller's discovery under PP.
      const structureFirst = useSingleIdentityDiscovery && prefersLegacyTablSource(getCachedDiscovery());
      const { source, cacheHit, revalidated } = await cachedGet('TABL', name, effectiveVersion, (ifNoneMatch) =>
        client.getTabl(name, { ifNoneMatch, version: effectiveVersion }, structureFirst),
      );
      extensionBase.source = source;
      if (args.grep) return grepText(source);
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'VIEW': {
      const { source, cacheHit, revalidated } = await cachedGet('VIEW', name, effectiveVersion, (ifNoneMatch) =>
        client.getView(name, { ifNoneMatch, version: effectiveVersion }),
      );
      if (args.grep) return grepText(source);
      return cachedTextResult(source, cacheHit, revalidated, versionWarning);
    }
    case 'DOMA': {
      const domain = await client.getDomain(name);
      return textResult(toolJson(domain));
    }
    case 'DTEL': {
      // SAP's version-less developer view exposes pending drafts for omitted and `auto` reads.
      const dtelVersion = args.version === 'active' || args.version === 'inactive' ? args.version : undefined;
      const dtel = await client.getDataElement(name, dtelVersion);
      return textResult(toolJson(dtel));
    }
    case 'TTYP': {
      const ttyp = await client.getTableType(name);
      return textResult(toolJson(ttyp));
    }
    case 'ENQU': {
      // Omitted/auto keeps SAP's developer view (a pending inactive edit shows up), like DTEL.
      const enquVersion = args.version === 'active' || args.version === 'inactive' ? args.version : undefined;
      const enqu = await getLockObject(client.http, client.safety, name, enquVersion);
      return textResult(toolJson(enqu));
    }
    case 'AUTH': {
      const authField = await client.getAuthorizationField(name);
      return textResult(toolJson(authField));
    }
    case 'FTG2':
    case 'FEATURE_TOGGLE': {
      // FEATURE_TOGGLE is the canonical short type. 'FTG2' is a deprecated alias —
      // see docs/research/abap-types/types/ftg2.md (ARC-1-invented; zero hits in TADIR,
      // abap-file-formats, Eclipse apidoc). Removed in the next minor.
      if (type === 'FTG2') {
        logger.warn('SAPRead type "FTG2" is deprecated — use "FEATURE_TOGGLE" instead', {
          type: 'FTG2',
          replacement: 'FEATURE_TOGGLE',
        });
      }
      const toggle = await client.getFeatureToggle(name);
      return textResult(toolJson(toggle));
    }
    case 'ENHO': {
      if (args.version === 'active' || args.version === 'inactive') {
        return errorResult(
          'ENHO does not support explicit version selection. Omit version or use "auto" for SAP\'s developer view.',
        );
      }
      const enhancement = await client.getEnhancementImplementation(
        name,
        getCachedFeatures()?.abapRelease ?? configuredRelease,
      );
      return textResult(toolJson(enhancement));
    }
    case 'VERSIONS': {
      const include = typeof args.include === 'string' ? args.include : undefined;
      let group = typeof args.group === 'string' ? args.group : undefined;
      const objectType = normalizeObjectType(String(args.objectType ?? '')) || inferObjectType(name) || 'PROG';

      if (objectType === 'FUNC' && !group) {
        const resolved = await client.resolveFunctionGroup(name);
        if (!resolved) {
          return errorResult(
            `Cannot resolve function group for "${name}". Provide the group parameter explicitly, or use SAPSearch("${name}") to find the function group.`,
          );
        }
        group = resolved;
      }

      try {
        const revisions = await client.getRevisions(objectType, name, { include, group });
        return textResult(toolJson(revisions));
      } catch (err) {
        if (isNotFoundError(err)) {
          return textResult(
            `No version history available for ${objectType} "${name}" on this SAP system. ` +
              `This usually means the object does not exist, or the ADT versions endpoint is not supported for ${objectType} on this backend release.`,
          );
        }
        throw err;
      }
    }
    case 'VERSION_SOURCE': {
      const versionUri = String(args.versionUri ?? '');
      if (!versionUri) {
        return errorResult(
          'VERSION_SOURCE requires a versionUri parameter. Get it from SAPRead(type="VERSIONS", name="...") response (.revisions[].uri).',
        );
      }
      try {
        return textResult(await client.getRevisionSource(versionUri));
      } catch (err) {
        if (isNotFoundError(err)) {
          return errorResult(
            `Revision at URI "${versionUri}" was not found. The revision may have been removed, or the URI is malformed. Fetch a fresh list via SAPRead(type="VERSIONS", name="...").`,
          );
        }
        throw err;
      }
    }
    case 'TRAN': {
      const tran = await client.getTransaction(name);
      // Enrich with program name via SQL — only if free SQL is allowed by safety config
      let tranWarning: string | undefined;
      if (isOperationAllowed(client.safety, OperationType.FreeSQL)) {
        try {
          const safeName = name.toUpperCase().replace(/[^A-Z0-9_/]/g, '');
          const data = await client.runQuery(`SELECT TCODE, PGMNA FROM TSTC WHERE TCODE = '${safeName}'`, 1);
          if (data.rows.length > 0) {
            tran.program = String(data.rows[0]!.PGMNA ?? '').trim();
          }
        } catch (error) {
          // Optional enrichment: still return the transaction metadata, but say the program name is
          // missing rather than letting the model read its absence as "this transaction has none".
          if (error instanceof DataSourcePolicyError) {
            tranWarning = internalOperationWarning('tran_program_enrichment', error.code);
          }
          // Other failures (e.g. TSTC absent on BTP) keep the existing silent-metadata behaviour.
        }
      }
      return textResult(toolJson(tranWarning ? { ...tran, warning: tranWarning } : tran));
    }
    case 'API_STATE': {
      // Determine object type for URL construction — use explicit objectType, infer from name, or error
      const explicitType = normalizeObjectType(String(args.objectType ?? ''));
      const inferredType = explicitType || inferObjectType(name);
      if (!inferredType) {
        return errorResult(
          `Cannot infer object type from name "${name}". Please specify objectType explicitly (e.g., objectType="CLAS", "INTF", "PROG", "TABL", "DDLS", "DCLS", "FUGR", "FUNC", "DOMA", "DTEL", "SRVD", "SRVB", "BDEF").`,
        );
      }
      // Object-name segments stay encoded when the whole URI becomes an API-release path segment.
      let objectUri: string;
      if (inferredType === 'FUNC') {
        const group = String(args.group ?? '').trim() || (await client.resolveFunctionGroup(name));
        if (!group) {
          return errorResult(
            `Cannot resolve function group for "${name}". Provide the group parameter explicitly, or use SAPSearch("${name}") to find the function group.`,
          );
        }
        objectUri = functionModuleObjectUrl(group, name);
      } else {
        objectUri = objectUrlForType(inferredType, name);
      }
      const releaseState = await client.getApiReleaseState(objectUri);
      return textResult(toolJson(releaseState));
    }
    case 'TABLE_CONTENTS': {
      const maxRows = Number(args.maxRows ?? 100);
      const data = await client.getTableContents(name, maxRows, args.sqlFilter as string | undefined);
      return textResult(toolJson(data));
    }
    case 'TABLE_QUERY': {
      const maxRows = Number(args.maxRows ?? 100);
      const columns = Array.isArray(args.columns) ? (args.columns as string[]) : undefined;
      const where = Array.isArray(args.where)
        ? (args.where as Array<{ field: string; op: string; value?: string }>)
        : undefined;
      try {
        const data = await client.runTableQuery(name, { columns, where, maxRows });
        return textResult(toolJson(data));
      } catch (err) {
        // Self-correct an unknown-column error (a bad entry in `columns`/`where`) by listing the
        // table's real columns (best-effort).
        const badColumn = extractUnknownColumn(err);
        if (badColumn) {
          try {
            const { columns: valid } = await client.getTableContents(name, 1);
            if (valid.length > 0) return errorResult(formatUnknownColumnHint(badColumn, name, valid));
          } catch {
            // best-effort — fall through to the original error
          }
        }
        throw err;
      }
    }
    case 'SOBJ': {
      const method = String(args.method ?? '');
      const objectName = name.trim();
      const methodName = method.trim();
      if (!/^[A-Za-z0-9_/]+$/.test(objectName)) {
        return errorResult(
          `Invalid BOR object name: "${name}". Only alphanumeric characters, underscores, and slashes are allowed.`,
        );
      }
      if (methodName && methodName !== '*' && !/^[A-Za-z0-9_]+$/.test(methodName)) {
        return errorResult(
          `Invalid BOR method name: "${method}". Only alphanumeric characters and underscores are allowed. Omit method to list all methods.`,
        );
      }

      const safeName = objectName.toUpperCase();
      const safeMethod = methodName === '*' ? '' : methodName.toUpperCase();
      const canFreeSQL = isOperationAllowed(client.safety, OperationType.FreeSQL);
      const canQuery = isOperationAllowed(client.safety, OperationType.Query);
      if (!canFreeSQL && !canQuery) {
        return errorResult(
          minimalErrors
            ? 'BOR object lookup (SOBJ) is blocked by server data access policy. Inspect the BOR object type in SAP GUI (SWO1).'
            : 'BOR object lookup (SOBJ) requires data access permissions. ' +
                'Enable table preview (SAP_ALLOW_DATA_PREVIEW=true / --allow-data-preview=true) or free SQL ' +
                '(SAP_ALLOW_FREE_SQL=true / --allow-free-sql=true), and grant the matching data/sql scope in HTTP auth mode. ' +
                'Without changing permissions, inspect the BOR object type in SAP GUI (SWO1).',
        );
      }

      const querySwotlv = (
        columns: string[],
        where: Array<{ field: string; op: string; value: string }>,
        maxRows: number,
      ) =>
        swotlv(minimalErrors, () =>
          canFreeSQL
            ? client.runQuery(buildTableQuerySql('SWOTLV', columns, where), maxRows)
            : client.runTableQuery('SWOTLV', { columns, where, maxRows }),
        );

      if (safeMethod) {
        // Read specific BOR method implementation via SWOTLV lookup
        const data = await querySwotlv(
          ['PROGNAME', 'FORMNAME'],
          [
            { field: 'LOBJTYPE', op: '=', value: safeName },
            { field: 'VERB', op: '=', value: safeMethod },
          ],
          1,
        );
        if ('policyDenial' in data) return data.policyDenial;
        if (data.rows.length > 0) {
          const prog = String(data.rows[0]!.PROGNAME ?? '').trim();
          if (!prog) {
            return errorResult(`BOR method "${method}" on "${name}" has no program assigned.`);
          }
          const { source } = await client.getProgram(prog);
          return textResult(
            `=== BOR ${name}.${method} (program: ${prog}, form: ${String(data.rows[0]!.FORMNAME ?? '').trim()}) ===\n${source}`,
          );
        }
        return errorResult(
          `BOR method "${method}" not found on object type "${name}". Use SAPRead(type="SOBJ", name="${name}") without method to list all methods.`,
        );
      }
      // List all methods for this BOR object
      const methods = await querySwotlv(
        ['VERB', 'PROGNAME', 'FORMNAME', 'DESCRIPT'],
        [{ field: 'LOBJTYPE', op: '=', value: safeName }],
        100,
      );
      if ('policyDenial' in methods) return methods.policyDenial;
      if (methods.rows.length === 0) {
        return errorResult(`No BOR methods found for object type "${name}". Verify the BOR object type name.`);
      }
      return textResult(toolJson(methods));
    }
    case 'DEVC': {
      const maxResults = args.maxResults != null ? Number(args.maxResults) : undefined;
      const direct =
        args.packageScope === 'direct'
          ? await client.getDirectPackageContents(name, maxResults, args.objectType as string | undefined)
          : undefined;
      const contents = direct?.objects ?? (await client.getPackageContents(name, maxResults));
      const listing = direct?.listing ?? describePackageListing(contents.length, maxResults);
      if (args.format === 'structured') return textResult(toolJson({ objects: contents, listing }));
      const result = textResult(toolJson(contents));
      result.content.push({ type: 'text', text: toolJson({ listing }) });
      return result;
    }
    case 'SYSTEM':
      return textResult(await client.getSystemInfo());
    case 'COMPONENTS': {
      const components = await client.getInstalledComponents();
      return textResult(toolJson(components));
    }
    case 'MESSAGES':
    case 'MSAG': {
      // MSAG is the canonical TADIR R3TR type for message classes; 'MESSAGES' is a
      // deprecated read alias kept for one minor release. See
      // docs/research/abap-types/types/msag.md.
      if (type === 'MESSAGES') {
        logger.warn('SAPRead type "MESSAGES" is deprecated — use "MSAG" instead', {
          type: 'MESSAGES',
          replacement: 'MSAG',
        });
      }
      try {
        const mcInfo = await client.getMessageClassInfo(name);
        return textResult(toolJson(mcInfo));
      } catch {
        // Fall back to legacy endpoint if messageclass endpoint unavailable
        return textResult(await client.getMessages(name));
      }
    }
    case 'TEXT_ELEMENTS': {
      // objectType picks the textelements collection (PROG default, also CLAS/FUGR); include picks
      // one subobject (symbols | selections | headings) instead of the whole pool.
      const part = (args.include as string | undefined)?.toLowerCase() as TextElementPart | undefined;
      return textResult(
        await client.getTextElements(name, {
          objectType: (args.objectType as string | undefined) ?? 'PROG',
          part,
        }),
      );
    }
    case 'VARIANTS':
      return textResult(await client.getVariants(name));
    case 'BSP': {
      const ui5Feature = getCachedFeatures()?.ui5;
      if (ui5Feature && !ui5Feature.available) {
        return errorResult(
          'UI5/Fiori BSP Filestore is not available on this SAP system. Run SAPManage(action="probe") ' +
            'for the reason (often a missing S_ADT_RES authorization), or set SAP_FEATURE_UI5=on to force it on.',
        );
      }
      if (!name) {
        // List all BSP apps (optional search via query param not used here since name is empty)
        const apps = await client.listBspApps();
        return textResult(toolJson(apps));
      }
      const { appName, path } = resolveBspNameAndPath(name, args.include as string | undefined);
      const content = await client.getBspPathContent(appName, path);
      if (content.kind === 'file') {
        if (!args.grep) return textResult(content.content);
        return grepText(
          content.content,
          hasLongLine(content.content)
            ? `INCOMPLETE: only the first ${MAX_GREP_LINE_LENGTH} characters of each line were searched.`
            : undefined,
        );
      }
      return args.grep
        ? searchBspFolder(client, appName, content.nodes, String(args.grep))
        : textResult(toolJson(content.nodes));
    }
    case 'BSP_DEPLOY': {
      const ui5repoFeature = getCachedFeatures()?.ui5repo;
      if (ui5repoFeature && !ui5repoFeature.available) {
        return errorResult(
          'ABAP Repository OData Service is not available on this SAP system. Run SAPManage(action="probe") ' +
            'for the reason, or set SAP_FEATURE_UI5REPO=on to force it on.',
        );
      }
      if (!name) {
        return errorResult('BSP_DEPLOY requires a name parameter (e.g., name="ZAPP_BOOKING").');
      }
      const info = await getAppInfo(client.http, client.safety, name);
      if (!info) {
        return textResult(`App "${name}" not found in ABAP Repository.`);
      }
      return textResult(toolJson(info));
    }
    case 'INACTIVE_OBJECTS': {
      const objects = await client.getInactiveObjects();
      return textResult(toolJson({ count: objects.length, objects }));
    }
    default:
      return errorResult(
        `Unknown SAPRead type: "${type}". Supported types: PROG, CLAS, INTF, FUNC, FUGR, INCL, DDLS, DCLS, DDLX, BDEF, SRVD, SRVB, SKTD, TABL, TYPE, TTYP, ENQU, VIEW, DOMA, DTEL, MSAG, AUTH, FEATURE_TOGGLE, ENHO, VERSIONS, VERSION_SOURCE, TRAN, TABLE_CONTENTS, DEVC, SOBJ, SYSTEM, COMPONENTS, TEXT_ELEMENTS, VARIANTS, BSP, BSP_DEPLOY, API_STATE, INACTIVE_OBJECTS. Deprecated aliases: MESSAGES (use MSAG), FTG2 (use FEATURE_TOGGLE). ` +
          'Tip: Type aliases are auto-normalized (e.g., DDLS/DF → DDLS, DCLS/DL → DCLS, CLAS/OC → CLAS, PROG/P → PROG). ' +
          'Do not pass a URI — use the "type" and "name" parameters instead.',
      );
  }
}
