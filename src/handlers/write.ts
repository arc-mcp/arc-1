/**
 * SAPWrite handler — create/update/delete ABAP source + DDIC metadata, class-section surgery,
 * RAP scaffolding, batch create.
 *
 * This file is the orchestrator: handleSAPWrite resolves the request prologue (object/source URLs
 * + the three shared closures), packs them into a SapWriteContext (./write/context.ts), and
 * dispatches to the per-action handlers in ./write/{create,update-delete,class-surgery,rap}.ts.
 * The context carries everything those action handlers reference.
 */

import type { AdtClient } from '../adt/client.js';
import { AdtSafetyError } from '../adt/errors.js';
import { isServerDrivenObjectType } from '../adt/server-driven.js';
import type { CachingLayer } from '../cache/caching-layer.js';
import type { ServerConfig } from '../server/types.js';
import { type CacheSecurityContext, invalidateInactiveList } from './cache-security.js';
import { dryRunError, sourcePreconditionError } from './editable-source.js';
import {
  isDomainsEndpointAvailable,
  isTablesEndpointAvailable,
  isTableTypesEndpointAvailable,
} from './feature-cache.js';
import { resolveIncludeGroupForMutation } from './include-group.js';
import {
  canonicalTablType,
  functionGroupIncludeObjectUrl,
  functionModuleObjectUrl,
  normalizeClassWriteInclude,
  normalizeWriteObjectType,
  objectUrlForType,
  sourceUrlForType,
} from './object-types.js';
import { errorResult, type ToolResult } from './shared.js';
import { writeApiCatalogObject } from './write/api-catalog.js';
import {
  writeActionAddMethod,
  writeActionChangeMethodVisibility,
  writeActionDeleteMethod,
  writeActionEditClassDefinition,
  writeActionEditMethod,
  writeActionEditMethodSignature,
} from './write/class-surgery.js';
import type { SapWriteContext } from './write/context.js';
import { writeActionBatchCreate, writeActionCreate } from './write/create.js';
import { writeActionGenerate } from './write/generate.js';
import { writeActionGenerateBehaviorImplementation, writeActionScaffoldRapHandlers } from './write/rap.js';
import { writeTableSettings } from './write/table-settings.js';
import { writeUiad } from './write/uiad.js';
import { writeActionUnit } from './write/unit-surgery.js';
import { writeActionDelete, writeActionEditTextSymbols, writeActionUpdate } from './write/update-delete.js';
import {
  DOMA_WRITE_UNAVAILABLE_HINT,
  enforceAllowedPackageForObjectUrl,
  handleServerDrivenObjectWrite,
  NAME_CASE_GUARD_ACTIONS,
  TABL_DT_WRITE_UNAVAILABLE_HINT,
  TTYP_WRITE_UNAVAILABLE_HINT,
} from './write-helpers.js';

export async function handleSAPWrite(
  client: AdtClient,
  args: Record<string, unknown>,
  config: ServerConfig,
  cachingLayer: CachingLayer | undefined,
  cacheSecurity: CacheSecurityContext,
): Promise<ToolResult> {
  const action = String(args.action ?? '');
  const type = normalizeWriteObjectType(String(args.type ?? ''));
  const name = String(args.name ?? '');
  const source = String(args.source ?? '');
  const hasSource = typeof args.source === 'string';
  const include = normalizeClassWriteInclude(args.include);
  // Whether a non-empty include was actually requested. Some MCP clients serialize
  // an omitted optional string as "" — treat empty/whitespace as "not provided" so
  // those clients aren't rejected with a bogus "Invalid CLAS include" on the MAIN path.
  const includeProvided = typeof args.include === 'string' && args.include.trim() !== '';
  const transport = args.transport as string | undefined;
  const lintOverride = args.lintBeforeWrite as boolean | undefined;
  const preflightOverride = args.preflightBeforeWrite as boolean | undefined;
  const checkOverride = args.checkBeforeWrite as boolean | undefined;

  // type and name are required for all actions except batch_create
  if (action !== 'batch_create' && (!type || !name)) {
    return errorResult('"type" and "name" are required for this action.');
  }
  // Before any table resolution: generate refuses without a single SAP request when writes are off.
  if (action === 'generate') return writeActionGenerate(client, args, config, cachingLayer, cacheSecurity);

  // TADIR uppercases names, but mixed-case URLs can miss the canonical lock (#293, ECC 423).
  // Reject mixed-case object names before mutation; batch_create validates each item separately.
  // Source identifiers may still use mixed case, e.g. name="ZC_MYVIEW" with `define view entity Zc_MyView`.
  if (NAME_CASE_GUARD_ACTIONS.has(action) && name && name !== name.toUpperCase()) {
    return errorResult(
      `Object name "${name}" contains lowercase characters. SAP object names must be uppercase (e.g. "${name.toUpperCase()}").\n\n` +
        `Note: the object NAME in TADIR must be uppercase, but the source code inside the object can use mixed case ` +
        `(e.g. for DDLS: name="${name.toUpperCase()}" but source can contain "define view entity ${name}").`,
    );
  }

  const requestError =
    sourcePreconditionError(type, action, args.expectedSourceHash) ?? dryRunError(type, action, args);
  if (requestError) return errorResult(requestError);

  if (type === 'TABL/DTT') return writeTableSettings(client, action, name, args, cachingLayer, cacheSecurity);
  if (type === 'SOD1' || type === 'SOD2')
    return writeApiCatalogObject(client, action, type, name, args, config, cachingLayer, cacheSecurity);

  // Types in SDO_REGISTRY use the shared engine (POST metadata → PUT source → activate).
  if (isServerDrivenObjectType(type)) {
    if (type === 'UIAD' && (action === 'create' || action === 'update')) {
      return writeUiad(client, action, name, args, config, cachingLayer, cacheSecurity);
    }
    return handleServerDrivenObjectWrite(client, action, type, name, args, cachingLayer, cacheSecurity);
  }

  // For TABL update/delete/edit_method, the existing object may live at /tables/
  // (transparent) or /structures/ (DDIC structure). Resolve it fresh from SAP on every
  // mutation (resolveTablObjectUrlForWrite). For 'create' the default /tables/ URL is correct (we only
  // create transparent tables today; structure creation is out of scope).
  //
  // For FUNC, the URL has the parent function group baked into the path:
  //   /sap/bc/adt/functions/groups/{group_lc}/fmodules/{name_lc}
  // `objectBasePath('FUNC')` deliberately throws (PR #223 — generic URL builders
  // must fail loudly for FM since they can't know the parent group). Issue #250:
  // we pre-resolve the URL here from `args.group` (required for create; auto-
  // resolved via search for update/delete) so the action switch downstream uses
  // the correct URL. We also mirror the resolved group back onto args so
  // `buildCreateXml('FUNC', …, properties)` finds it.
  let objectUrl: string;
  let srcUrl: string;
  if (type === 'INCL' && ['update', 'edit_unit', 'add_unit', 'edit_content'].includes(action)) {
    args.group = await resolveIncludeGroupForMutation(client, name, args.group);
  }
  if (
    (type === 'TABL' || type === 'TABL/DT' || type === 'TABL/DS') &&
    action !== 'create' &&
    action !== 'batch_create'
  ) {
    // All TABL forms route through the search-first resolver on update/delete/activate
    // so the PR #286 SE11-hint refusal applies even when callers pass an explicit slash form.
    try {
      objectUrl = await client.resolveTablObjectUrlForWrite(name, {
        tablesEndpointAvailable: isTablesEndpointAvailable(),
      });
    } catch (resolveErr) {
      if (resolveErr instanceof AdtSafetyError) {
        return errorResult(resolveErr.message);
      }
      throw resolveErr;
    }
    srcUrl = `${objectUrl}/source/main`;
  } else if (type === 'FUNC') {
    let group = String(args.group ?? '').trim();
    if (!group) {
      if (action === 'create') {
        return errorResult(
          '"group" is required to create a FUNC. Create the parent function group first (SAPWrite type=FUGR) or pass group explicitly.',
        );
      }
      // For update/delete try to auto-resolve the group via search
      const resolved = cachingLayer
        ? await cachingLayer.resolveFuncGroup(client, name)
        : await client.resolveFunctionGroup(name);
      if (!resolved) {
        return errorResult(
          `Cannot resolve function group for FM "${name}". Provide the "group" parameter explicitly, or use SAPSearch to find the parent group.`,
        );
      }
      group = resolved;
    }
    objectUrl = functionModuleObjectUrl(group, name);
    srcUrl = `${objectUrl}/source/main`;
    // Pass the resolved group through to buildCreateXml via args.group
    (args as Record<string, unknown>).group = group;
  } else if (type === 'INCL' && String(args.group ?? '').trim()) {
    // FUGR structural include (LZ<grp>TOP global data, form/PBO/PAI/event includes): addressed by
    // type=INCL + group=<FUGR>. The include OBJECT is the lock + package-resolution target — its
    // containerRef carries the group's packageName, and locking the GROUP 423s the source PUT
    // (live-verified a4h 816 + 758). A bare INCL with no group stays a standalone /programs/includes/.
    const group = String(args.group).trim();
    if (action === 'create' || action === 'delete') {
      // SAP names includes [namespace/]L<GROUP>…: a different prefix earns an
      // opaque 500 "Attributes for program X have not been saved". Reject it with a usable message.
      const match = group.toUpperCase().match(/^(\/[^/]+\/)(.+)$/);
      const expectedPrefix = match ? `${match[1]}L${match[2]}` : `L${group.toUpperCase()}`;
      if (!name.toUpperCase().startsWith(expectedPrefix)) {
        return errorResult(
          `FUGR structural include names must start with ${expectedPrefix} — got "${name}". ` +
            `SAP derives the include from its function group (e.g. ${expectedPrefix}F01 for subroutines, ` +
            `${expectedPrefix}O01 for PBO modules, ${expectedPrefix}T99 for unit tests).`,
        );
      }
    }
    objectUrl = functionGroupIncludeObjectUrl(group, name);
    srcUrl = `${objectUrl}/source/main`;
  } else if (type === 'INCL' && (action === 'create' || action === 'delete') && name.toUpperCase().startsWith('L')) {
    // SAP rejects L* names on /programs/includes ("reserved for function group includes"), but as a
    // 500 — and ARC-1's generic 500 hint says "often transient, retry in 10-30s", which loops an LLM
    // on a permanent error. Name the fix instead. Non-L names fall through unchanged.
    return errorResult(
      `SAP reserves L* names for function-group includes — pass group=<FUGR> to create or delete ${name}.`,
    );
  } else {
    // Discovery gate: refuse transparent-table creates upfront on systems that
    // don't expose /ddic/tables/ (NW 7.50/7.51). TABL/DS skips this — /structures/
    // has separate backend support (verified on 750/758). See issue #285.
    if ((type === 'TABL' || type === 'TABL/DT') && (action === 'create' || action === 'batch_create')) {
      if (isTablesEndpointAvailable() === false) {
        return errorResult(TABL_DT_WRITE_UNAVAILABLE_HINT);
      }
    }
    // Discovery gate: TTYP (table type) create needs /ddic/tabletypes/, absent on NW 7.50 (FEAT-65).
    if (type === 'TTYP' && action === 'create' && isTableTypesEndpointAvailable() === false) {
      return errorResult(TTYP_WRITE_UNAVAILABLE_HINT);
    }
    // Discovery gate: DOMA create needs /ddic/domains/, absent wholesale on NW 7.50/7.51.
    // Without this the caller gets a raw 404 plus a "not found — use SAPSearch" hint that
    // contradicts the create it just asked for.
    if (type === 'DOMA' && action === 'create' && isDomainsEndpointAvailable() === false) {
      return errorResult(DOMA_WRITE_UNAVAILABLE_HINT);
    }
    objectUrl = objectUrlForType(type, name);
    srcUrl = sourceUrlForType(type, name);
  }

  const invalidateWrittenObject = (objType = type, objName = name): void => {
    // Source cache is keyed by canonical type (SAPRead collapses TABL/DT, TABL/DS).
    cachingLayer?.invalidate(canonicalTablType(objType), objName, 'all');
    invalidateInactiveList(cachingLayer, client, cacheSecurity);
  };

  // Helper: enforce allowedPackages for existing objects (update/delete/edit_method/scaffold_rap_handlers).
  // Only fetches metadata when package restrictions are configured — no extra HTTP call otherwise.
  // Fail-closed: if the package cannot be determined from ADT metadata, refuse the write
  // rather than silently passing through the allowlist gate.
  async function enforcePackageForExistingObject(): Promise<string | undefined> {
    return enforceAllowedPackageForObjectUrl(client, objectUrl, `Operations on ${type} '${name}'`, undefined, {
      includeGroupHint: true,
    });
  }

  const ctx: SapWriteContext = {
    client,
    args,
    config,
    cachingLayer,
    cacheSecurity,
    type,
    name,
    source,
    hasSource,
    include,
    includeProvided,
    transport,
    lintOverride,
    preflightOverride,
    checkOverride,
    objectUrl,
    srcUrl,
    invalidateWrittenObject,
    enforcePackageForExistingObject,
  };

  switch (action) {
    case 'update':
      return writeActionUpdate(ctx);
    case 'create':
      return writeActionCreate(ctx);
    case 'edit_method':
      return writeActionEditMethod(ctx);
    case 'add_unit':
    case 'edit_unit':
    case 'edit_content':
      return writeActionUnit(ctx);

    // Class-section surgery actions (issue #303) — see write/class-surgery.ts.
    case 'edit_class_definition':
      return writeActionEditClassDefinition(ctx);

    case 'edit_method_signature':
      return writeActionEditMethodSignature(ctx);

    case 'add_method':
      return writeActionAddMethod(ctx);

    case 'delete_method':
      return writeActionDeleteMethod(ctx);

    case 'change_method_visibility':
      return writeActionChangeMethodVisibility(ctx);

    case 'scaffold_rap_handlers':
      return writeActionScaffoldRapHandlers(ctx);
    case 'generate_behavior_implementation':
      return writeActionGenerateBehaviorImplementation(ctx);
    case 'delete':
      return writeActionDelete(ctx);
    case 'batch_create':
      return writeActionBatchCreate(ctx);

    // Replace one CLAS/PROG/FUGR text-pool part (on-prem).
    case 'edit_text_symbols':
      return writeActionEditTextSymbols(ctx);
    default:
      return errorResult(
        `Unknown SAPWrite action: ${action}. Supported: create, update, delete, edit_method, edit_unit, add_unit, edit_content, batch_create, scaffold_rap_handlers, generate_behavior_implementation, generate`,
      );
  }
}
