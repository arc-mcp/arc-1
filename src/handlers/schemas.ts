import { extensionReadFields, validateExtensionReadInput } from './extension-input.js';
import {
  batchMessageClassFields,
  messageClassFields,
  messageLanguage,
  validateMessageClassInput,
} from './message-class-input.js';

/**
 * Zod v4 input schemas for all 12 MCP tools.
 *
 * These schemas provide runtime validation via safeParse() in handleToolCall().
 * The JSON Schema the LLM sees is hand-written in tools.ts (NOT generated from these). Generating
 * it via z.toJSONSchema() was evaluated and rejected — the 263 LLM-facing descriptions live only in
 * tools.ts (these schemas carry ~zero .describe()), and `.transform()` fields can't be represented;
 * see docs/research/2026-06-12-zod-to-jsonschema-spike.md. The two are kept in sync by schema-key-sync,
 * registry-sync, zod-jsonschema-parity, and tool-definitions-snapshot tests, not by generation.
 *
 * Numeric fields use z.coerce.number() for MCP client compatibility
 * (clients may send "100" as a string).
 */

import { z } from 'zod';
import { API_RELEASE_VISIBILITIES } from '../adt/api-release.js';
import {
  ATC_BATCH_MAX_OBJECTS,
  ATC_BATCH_NAME_MAX_LENGTH,
  ATC_BATCH_NAME_PATTERN,
  ATC_BATCH_TYPES,
} from '../adt/atc-batch.js';
import { ATC_MARKER_PATTERN, ATC_PROPOSAL_ACTION, ATC_WORKLIST_ID_PATTERN } from '../adt/atc-exemption-proposal.js';
import { DTEL_MAX_LABEL_LENGTHS, TABLE_TYPE_DIMENSION_MAX } from '../adt/ddic-xml.js';
import { isValidFmParameterDescription } from '../adt/fm-parameter-docs.js';
import { DIRECT_PACKAGE_NAME, DIRECT_PACKAGE_TYPE } from '../adt/package-contents.js';
import { canonicalRevisionSourcePath, isCanonicalHostRelativeAdtPath } from '../adt/path-safety.js';
import { isServerDrivenObjectType } from '../adt/server-driven.js';
import { SYNTAX_BATCH_TYPES } from '../adt/syntax-batch.js';
import { TEXT_ELEMENT_PARTS as SAPREAD_TEXT_ELEMENT_INCLUDES } from '../adt/text-elements.js';
import { isTransactionName, TRANSACTION_DEFINITION_INCLUDE } from '../adt/transaction-definition.js';
import { MAX_GREP_PATTERN_LENGTH } from '../context/grep.js';
import { type DataPreviewInput, validateDataPreviewInput } from './data-preview-input.js';
import { CI_PACKAGES_SCHEMA, DIAGNOSE_ADT_ID_SCHEMA, DIAGNOSE_OBJECT_NAME_SCHEMA } from './diagnose-fields.js';
import { dumpFilters, validateDumpFilterInputs } from './dump-filter-inputs.js';
import { resultHashError, sourcePreconditionError, supportsEditContent } from './editable-source.js';
import { FUNCTION_PROCESSING_TYPES, FUNCTION_UPDATE_TASK_KINDS } from './function-processing.js';
import { MANAGE_OBJECT_URI_SCHEMA, SAPMANAGE_ACTIONS, validateManageInput } from './manage-fields.js';
import { KNOWN_BASE_TYPES, SAPREAD_TYPE_INCLUDES, SAPWRITE_INCLUDES, sapWriteIncludeError } from './object-types.js';
import { SAPQuerySchema, SAPQuerySchemaBtp } from './query-input.js';
import { readMethodOptionError } from './read-method-options.js';
import { readObjectNameIssue, SAPREAD_INPUT_CHECKS } from './read-object-input.js';
import { LiveRelationsInput, relationNumber } from './relation-input.js';
import { searchHelpInputIssue } from './search-help-input.js';
import {
  ATC_BATCH_TYPES_BTP,
  SAPCONTEXT_TYPES_BTP,
  SAPCONTEXT_TYPES_ONPREM,
  SAPREAD_TYPES_BTP,
  SAPREAD_TYPES_ONPREM,
  SAPWRITE_BATCH_TYPES,
  SAPWRITE_TYPES_BTP,
  SAPWRITE_TYPES_ONPREM,
} from './tool-registry.js';
import * as Transport from './transport-input.js';
import { BATCH_CREATE_MAX_OBJECTS } from './write/batch-results.js';

// Re-export the write-type matrix for schema consumers.
export { SAPWRITE_TYPES_BTP, SAPWRITE_TYPES_ONPREM };

/**
 * Optional boolean that accepts real JSON booleans AND string-serialized booleans from
 * MCP/LLM clients, but — unlike `z.coerce.boolean()` — correctly maps "false"/"0"/"no"/""
 * to `false` (`z.coerce.boolean()` runs `Boolean()`, so the string "false" becomes `true`,
 * silently inverting intent — live-proven DDIC corruption, issue #360). This is the standard
 * for EVERY optional boolean field in this file. Do NOT use `z.coerce.boolean()` (inverts
 * stringified false) or `z.stringbool()` (rejects real JSON booleans, which compliant clients
 * like Claude send). Defined at the top because the SAPRead/SAPSearch schemas below reference it.
 */
const looseOptionalBoolean = z
  .preprocess((v) => {
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
      if (s === 'false' || s === '0' || s === 'no' || s === 'off' || s === '') return false;
    }
    // Numeric 0/1 (some clients send numeric booleans). Other numbers fall through to
    // z.boolean() and are rejected — unlike z.coerce.boolean() which would map them to true.
    if (typeof v === 'number') {
      if (v === 0) return false;
      if (v === 1) return true;
    }
    return v;
  }, z.boolean())
  .optional();

// ─── SAPRead ────────────────────────────────────────────────────────

const SAPREAD_CLAS_INCLUDES = ['main', 'testclasses', 'definitions', 'implementations', 'macros'] as const;
// CLAS reads also accept `text_symbols` (routed to the textelements service, not a source include).
// Kept separate from SAPREAD_CLAS_INCLUDES so VERSIONS (which shares that list) stays strict.
const SAPREAD_CLAS_READ_INCLUDES = [...SAPREAD_CLAS_INCLUDES, 'text_symbols'] as const;
const SAPREAD_DDLS_INCLUDES = ['elements'] as const;
function validateSapReadInput(
  input: DataPreviewInput & {
    action?: string;
    include?: string;
    versionUri?: string;
    objectType?: string;
    source?: string;
    version?: string;
    packageScope?: string;
    grep?: string;
    format?: string;
  },
  ctx: { addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void },
  btp = false,
): void {
  if (input.type === 'TRAN') {
    if (input.include?.toLowerCase() === TRANSACTION_DEFINITION_INCLUDE) {
      if (!isTransactionName(input.name ?? '')) {
        ctx.addIssue({ code: 'custom', path: ['name'], message: 'A valid transaction code is required.' });
      }
      for (const [key, value] of Object.entries(input)) {
        if (value !== undefined && !['type', 'name', 'include'].includes(key)) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'A native transaction definition read takes only type, name, and include.',
          });
        }
      }
      return;
    }
    if (btp) {
      ctx.addIssue({
        code: 'custom',
        path: ['include'],
        message: 'On BTP, TRAN requires include=transaction_definition.',
      });
      return;
    }
  }
  const methodError = readMethodOptionError(input, input.type);
  if (methodError) ctx.addIssue({ code: 'custom', path: ['method'], message: methodError });
  const validateType = SAPREAD_INPUT_CHECKS.get(input.type ?? '');
  if (validateType) {
    const issue = validateType(input);
    if (issue) ctx.addIssue({ code: 'custom', path: [issue.key], message: issue.message });
    return;
  }
  const nameIssue = readObjectNameIssue(input.type, input.name);
  if (nameIssue) ctx.addIssue({ code: 'custom', path: [nameIssue.key], message: nameIssue.message });
  validateExtensionReadInput(input as Record<string, unknown>, ctx);
  if (input.packageScope !== undefined) {
    const allowed = new Set(['type', 'name', 'packageScope', 'objectType', 'maxResults', 'format']);
    if (input.type !== 'DEVC')
      ctx.addIssue({ code: 'custom', path: ['packageScope'], message: 'packageScope requires type=DEVC.' });
    if (!DIRECT_PACKAGE_NAME.test(input.name ?? ''))
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: 'Direct browsing requires an exact package name (1–30 characters).',
      });
    if (input.objectType !== undefined && !DIRECT_PACKAGE_TYPE.test(input.objectType))
      ctx.addIssue({
        code: 'custom',
        path: ['objectType'],
        message: 'Use an exact advertised folder type, for example CLAS/OC.',
      });
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined && (!allowed.has(key) || (key === 'format' && value === 'editable')))
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `Direct package browsing does not accept ${key}=${value}.`,
        });
    }
  } else if (input.type === 'DEVC' && input.objectType !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['objectType'], message: 'DEVC objectType requires packageScope="direct".' });
  }
  if (input.type === 'SYNTAX') {
    for (const key of ['name', 'objectType'] as const) {
      if (!input[key]?.trim()) ctx.addIssue({ code: 'custom', path: [key], message: `SYNTAX requires ${key}.` });
    }
    if (input.objectType && !KNOWN_BASE_TYPES.has(input.objectType) && !isServerDrivenObjectType(input.objectType)) {
      ctx.addIssue({
        code: 'custom',
        path: ['objectType'],
        message: 'SYNTAX requires a supported repository object type.',
      });
    }
    const allowed = new Set(['type', 'name', 'objectType', 'version', 'source']);
    for (const [key, value] of Object.entries<unknown>(input)) {
      // Ignore strict-client filler, but reject options that would change the requested check.
      const filler =
        value === false ||
        (Array.isArray(value) && value.length === 0) ||
        (key === 'format' && value === 'text') ||
        (key === 'maxResults' && value === 0);
      if (value !== undefined && !allowed.has(key) && !filler) {
        ctx.addIssue({ code: 'custom', path: [key], message: `SYNTAX does not accept ${key}.` });
      }
    }
    if (input.version === 'auto')
      ctx.addIssue({ code: 'custom', path: ['version'], message: 'SYNTAX version must be active or inactive.' });
  } else if (input.source !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['source'], message: 'SAPRead source is only supported for type=SYNTAX.' });
  }

  if (input.action === 'diff' && !input.name) {
    ctx.addIssue({ code: 'custom', path: ['name'], message: 'SAPRead action="diff" requires a "name".' });
  }

  if (input.include) {
    const include = input.include.toLowerCase();
    if (
      include === 'indexes' &&
      (input.type !== 'TABL' || input.action === 'diff' || (input.version && input.version !== 'auto'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['include'],
        message: 'include=indexes requires type=TABL and lists available indexes without a version or diff selector.',
      });
    }
    if (
      include === 'service_info' &&
      (input.type !== 'SRVB' || input.action || input.version || input.grep || input.format)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['include'],
        message: 'include=service_info requires type=SRVB, without action, version, grep or format.',
      });
    }
    if (
      input.type === 'CLAS' &&
      !SAPREAD_CLAS_READ_INCLUDES.includes(include as (typeof SAPREAD_CLAS_READ_INCLUDES)[number])
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['include'],
        message: `Invalid include value "${input.include}" for type CLAS. Valid values: ${SAPREAD_CLAS_READ_INCLUDES.join(', ')}`,
      });
    }

    if (
      input.type === 'VERSIONS' &&
      !SAPREAD_CLAS_INCLUDES.includes(include as (typeof SAPREAD_CLAS_INCLUDES)[number])
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['include'],
        message: `Invalid include value "${input.include}" for type VERSIONS. Valid values: ${SAPREAD_CLAS_INCLUDES.join(', ')}`,
      });
    }

    if (
      input.type === 'TEXT_ELEMENTS' &&
      !SAPREAD_TEXT_ELEMENT_INCLUDES.includes(include as (typeof SAPREAD_TEXT_ELEMENT_INCLUDES)[number])
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['include'],
        message: `Invalid include value "${input.include}" for type TEXT_ELEMENTS. Valid values: ${SAPREAD_TEXT_ELEMENT_INCLUDES.join(', ')}`,
      });
    }

    const validIncludes: readonly string[] | undefined =
      input.type === 'DDLS' ? SAPREAD_DDLS_INCLUDES : SAPREAD_TYPE_INCLUDES[input.type ?? ''];
    if (validIncludes && !validIncludes.includes(include)) {
      ctx.addIssue({
        code: 'custom',
        path: ['include'],
        message: `Invalid include value "${input.include}" for type ${input.type}. Valid values: ${validIncludes.join(', ')}`,
      });
    }
  }

  if (input.type === 'VERSION_SOURCE') {
    const versionUri = String(input.versionUri ?? '');
    if (!versionUri) {
      ctx.addIssue({
        code: 'custom',
        path: ['versionUri'],
        message: 'VERSION_SOURCE requires versionUri.',
      });
      return;
    }
    if (!canonicalRevisionSourcePath(versionUri)) {
      ctx.addIssue({
        code: 'custom',
        path: ['versionUri'],
        message:
          'VERSION_SOURCE versionUri must be a canonical source URI under /sap/bc/adt/ from a VERSIONS response.',
      });
    }
  }

  validateDataPreviewInput(input, ctx);
}

const TableQueryWhereItemSchema = z.object({
  field: z.string(),
  op: z.string(),
  value: z.string().optional(),
});

const sapReadBase = z
  .object({
    type: z.enum(SAPREAD_TYPES_ONPREM),
    name: z.string().optional(),
    /** Set to "diff" for a unified source diff between two versions (uses from/to). */
    action: z.enum(['diff']).optional(),
    /** For action="diff": OLD side — "active" (default), "inactive", a revision id, or a /sap/bc/adt/ URI. */
    from: z.string().optional(),
    /** For action="diff": NEW side — defaults to "inactive". Same accepted values as from. */
    to: z.string().optional(),
    /** For action="diff": optional display label for the OLD side. */
    fromLabel: z.string().optional(),
    /** For action="diff": optional display label for the NEW side. */
    toLabel: z.string().optional(),
    include: z.string().optional(),
    group: z.string().optional(),
    method: z.string().optional(),
    methodView: z.enum(['signature']).optional(),
    grep: z.string().max(MAX_GREP_PATTERN_LENGTH).optional(),
    /** 1-based, inclusive start line for a raw line-range read. Requires lineEnd; mutually exclusive with grep. */
    lineStart: z.coerce.number().int().positive().optional(),
    /** 1-based, inclusive end line for a raw line-range read. Clamped to the source's last line. */
    lineEnd: z.coerce.number().int().positive().optional(),
    ...extensionReadFields,
    format: z.enum(['text', 'structured', 'editable']).optional(),
    // Keep omission observable: source handlers still default it to active, while DTEL/ENQU
    // use SAP's version-less developer view for read-after-write consistency.
    version: z.enum(['active', 'inactive', 'auto']).optional(),
    force_refresh: looseOptionalBoolean,
    maxRows: z.coerce.number().optional(),
    /** For type=DEVC: max number of objects to list. Default 200, clamped to [1, 1000]. */
    maxResults: z.coerce.number().optional(),
    packageScope: z.enum(['direct']).optional(),
    sqlFilter: z.string().optional(),
    objectType: z.string().optional(),
    source: z.string().optional(),
    versionUri: z.string().optional(),
    /** For type=FUNC: when true, response is JSON {source, signature: {importing, exporting, ...}}. */
    includeSignature: looseOptionalBoolean,
    /** For TABLE_QUERY: columns to select (default: all). */
    columns: z.array(z.string()).optional(),
    /** For TABLE_QUERY: structured WHERE conditions ANDed together. */
    where: z.array(TableQueryWhereItemSchema).optional(),
  })
  .strict();

export const SAPReadSchema = sapReadBase
  .extend({ expand_includes: looseOptionalBoolean })
  .superRefine((input, ctx) => validateSapReadInput(input, ctx));

export const SAPReadSchemaBtp = sapReadBase
  .extend({ type: z.enum(SAPREAD_TYPES_BTP) })
  .superRefine((input, ctx) => validateSapReadInput(input, ctx, true));

// ─── SAPSearch ──────────────────────────────────────────────────────

export const SAPSearchSchema = z
  .object({
    query: z.string().optional(),
    maxResults: z.coerce.number().optional(),
    searchType: z.enum(['object', 'source_code', 'tadir_lookup']).optional(),
    objectType: z.string().max(64).optional(),
    objectTypes: z.array(z.string()).optional(),
    packageName: z.string().optional(),
    names: z.array(z.string()).optional(),
    source: z
      .enum(['adt', 'db', 'both'])
      .optional()
      .describe(
        'tadir_lookup data source: "adt" (default) uses the ADT info-system endpoint (workbench-visible only); ' +
          '"db" issues SQL against TADIR (also sees orphan "ghost" rows; requires sql scope and SAP_ALLOW_FREE_SQL=true); ' +
          '"both" runs both and reports divergence via a splitBrain array (requires sql scope).',
      ),
  })
  .strict()
  .superRefine((input, ctx) => {
    const searchType = input.searchType ?? 'object';
    if (searchType === 'tadir_lookup') {
      const hasNames = Array.isArray(input.names) && input.names.some((n) => n.trim());
      const hasQuery = typeof input.query === 'string' && input.query.trim().length > 0;
      if (!hasNames && !hasQuery) {
        ctx.addIssue({
          code: 'custom',
          path: ['names'],
          message: 'tadir_lookup requires either names[] or query.',
        });
      }
      return;
    }
    if (!input.query || input.query.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: `${searchType} search requires query.`,
      });
    }
  });

export const SAPSearchSchemaNoSource = z
  .object({
    query: z.string().optional(),
    maxResults: z.coerce.number().optional(),
    searchType: z.enum(['object', 'tadir_lookup']).optional(),
    objectType: z.string().max(64).optional(),
    objectTypes: z.array(z.string()).optional(),
    names: z.array(z.string()).optional(),
    source: z
      .enum(['adt', 'db', 'both'])
      .optional()
      .describe(
        'tadir_lookup data source: "adt" (default) uses the ADT info-system endpoint (workbench-visible only); ' +
          '"db" issues SQL against TADIR (also sees orphan "ghost" rows; requires sql scope and SAP_ALLOW_FREE_SQL=true); ' +
          '"both" runs both and reports divergence via a splitBrain array (requires sql scope).',
      ),
  })
  .superRefine((input, ctx) => {
    const searchType = input.searchType ?? 'object';
    if (searchType === 'tadir_lookup') {
      const hasNames = Array.isArray(input.names) && input.names.some((n) => n.trim());
      const hasQuery = typeof input.query === 'string' && input.query.trim().length > 0;
      if (!hasNames && !hasQuery) {
        ctx.addIssue({
          code: 'custom',
          path: ['names'],
          message: 'tadir_lookup requires either names[] or query.',
        });
      }
      return;
    }
    if (!input.query || input.query.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: 'object search requires query.',
      });
    }
  });

// ─── SAPQuery ───────────────────────────────────────────────────────

export { SAPQuerySchema, SAPQuerySchemaBtp } from './query-input.js';

// ─── SAPWrite ───────────────────────────────────────────────────────

// Exported so tests/unit/handlers/schemas.test.ts can derive its read/write
// symmetry guard from a single source of truth (audit Plan B / PR #224).

const ddicFixedValueSchema = z.object({
  low: z.string().max(10, 'Domain fixed-value low is limited to 10 characters (DD07L-DOMVALUE_L). Use a shorter code.'),
  high: z
    .string()
    .max(10, 'Domain fixed-value high is limited to 10 characters (DD07L-DOMVALUE_H). Use a shorter code.')
    .optional(),
  description: z
    .string()
    .max(60, 'Domain fixed-value description is limited to 60 characters (DD07T-DDTEXT).')
    .optional(),
});

/** batch_create has no preview; a stripped item-level dryRun would otherwise create the object. */
const batchItemDryRunUsage = 'batch_create has no dryRun preview; remove dryRun from objects[]. No write was made.';
const batchItemDryRun = looseOptionalBoolean.refine((v) => v !== true, batchItemDryRunUsage);
// A batch creates whole objects. Stripping an item-level include would change the target.
const batchItemInclude = z
  .never('batch_create creates whole objects and does not support objects[].include.')
  .optional();
const functionProcessingTypeSchema = z.enum(FUNCTION_PROCESSING_TYPES);
const functionUpdateTaskKindSchema = z.enum(FUNCTION_UPDATE_TASK_KINDS);
const ktdShortTextSchema = z.object({
  node: z.string().trim().min(1),
  // Length is enforced after the XML helper normalizes this single-line value.
  // A raw max here would reject valid input containing collapsible whitespace.
  text: z.string(),
});

/**
 * Actions that may target a CLAS local include (CCDEF/CCIMP/macros/testclasses).
 *
 * `update` + `edit_method` operate on a single include body/method. `edit_class_definition`
 * accepts include= to whole-replace a local include. The four MAIN-only class-section
 * surgery actions (`add_method`, `edit_method_signature`, `delete_method`,
 * `change_method_visibility`, issue #303) and `delete` operate on `/source/main` or the
 * whole class — so include= is rejected for them. `SFPF` (`update` + `include="layout"`)
 * is validated separately in `sapWriteIncludeError`.
 */
const SAPWRITE_INCLUDE_AWARE_ACTIONS = new Set(['update', 'edit_method', 'edit_class_definition']);

function validateSapWriteInput(
  input: {
    action: string;
    type?: string;
    include?: string;
    processingType?: string;
    updateTaskKind?: string;
    shortTexts?: unknown[];
    deleteMessages?: string[];
    language?: string;
    messages?: unknown[];
    description?: string;
    oldContent?: string;
    newContent?: string;
    expectedSourceHash?: string;
    rowTypeKind?: string;
    rowTypeLength?: number;
    rowTypeDecimals?: number;
  },
  ctx: z.RefinementCtx,
): void {
  validateMessageClassInput(input, ctx);
  if (input.type === 'TABL/DTT' && input.action !== 'update') {
    ctx.addIssue({
      code: 'custom',
      path: ['action'],
      message: 'TABL/DTT supports update only; create or delete the parent TABL instead.',
    });
  }
  if (input.action === 'edit_content') {
    const fail = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
    if (!supportsEditContent(input.type ?? '')) fail('type', 'edit_content supports PROG, INCL, TABL or FUNC only.');
    if (!input.oldContent) fail('oldContent', 'oldContent must be non-empty exact source text.');
    if (input.newContent === undefined)
      fail('newContent', 'newContent is required; an empty string deletes the matched text.');
    if (input.oldContent === input.newContent) fail('newContent', 'oldContent and newContent must differ.');
  }
  const preconditionError = sourcePreconditionError(input.type ?? '', input.action, input.expectedSourceHash);
  if (preconditionError) ctx.addIssue({ code: 'custom', path: ['expectedSourceHash'], message: preconditionError });
  const resultError = resultHashError(input);
  if (resultError) ctx.addIssue({ code: 'custom', path: ['expectedResultHash'], message: resultError });
  // Treat empty/whitespace include as "not provided" — some MCP clients serialize
  // an omitted optional string as "" and shouldn't trip the include validation.
  if (input.include && input.include.trim() !== '') {
    const includeError =
      sapWriteIncludeError(input.type, input.action, input.include) ??
      (input.action === 'delete'
        ? 'SAPWrite delete operates on the entire class and does not support include=. Omit include= to delete the class, or use action="update" with include= to edit a local include.'
        : !SAPWRITE_INCLUDE_AWARE_ACTIONS.has(input.action)
          ? 'SAPWrite include is only supported for action in {update, edit_method, edit_class_definition}. add_method/edit_method_signature/delete_method/change_method_visibility operate on the global class /source/main only.'
          : undefined);
    if (includeError) ctx.addIssue({ code: 'custom', path: ['include'], message: includeError });
  }

  if (input.shortTexts !== undefined && input.shortTexts.length > 0) {
    if (input.type !== 'SKTD') {
      ctx.addIssue({
        code: 'custom',
        path: ['shortTexts'],
        message: 'shortTexts is only supported for type="SKTD" (alias "KTD").',
      });
    }
    if (input.action !== 'update' && input.action !== 'create') {
      ctx.addIssue({
        code: 'custom',
        path: ['shortTexts'],
        message: 'shortTexts is only supported with action="update" or action="create".',
      });
    }
  }

  validateFunctionProcessingInput(input, ctx);
  validateTableTypeDimensions(input, ctx);
}

function validateTableTypeDimensions(
  input: { type?: string; action?: string; rowTypeKind?: string; rowTypeLength?: number; rowTypeDecimals?: number },
  ctx: { addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void },
): void {
  if (input.rowTypeLength === undefined && input.rowTypeDecimals === undefined) return;
  if (input.type !== 'TTYP' || (input.action !== undefined && !['create', 'update'].includes(input.action))) {
    ctx.addIssue({
      code: 'custom',
      path: ['rowTypeLength'],
      message: 'rowTypeLength/rowTypeDecimals are only supported for TTYP create/update.',
    });
  }
  if (input.rowTypeKind === 'structure') {
    ctx.addIssue({
      code: 'custom',
      path: ['rowTypeKind'],
      message: 'rowTypeLength/rowTypeDecimals require a built-in row type.',
    });
  }
}

function validateFunctionProcessingInput(
  input: {
    action?: string;
    type?: string;
    processingType?: string;
    updateTaskKind?: string;
  },
  ctx: { addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void },
): void {
  if (input.processingType === undefined && input.updateTaskKind === undefined) return;

  if (input.type !== 'FUNC') {
    ctx.addIssue({
      code: 'custom',
      path: ['processingType'],
      message: 'processingType and updateTaskKind are only supported for type="FUNC".',
    });
  }
  if (input.action !== undefined && input.action !== 'create') {
    ctx.addIssue({
      code: 'custom',
      path: ['processingType'],
      message: 'Function-module processing metadata is creation-time only; use action="create".',
    });
  }
  if (input.processingType !== 'update' && input.updateTaskKind !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['updateTaskKind'],
      message: 'updateTaskKind requires processingType="update".',
    });
  }
  if (input.processingType === 'update' && input.updateTaskKind === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['updateTaskKind'],
      message: 'processingType="update" requires an explicit updateTaskKind.',
    });
  }
}

// Structured FM parameters, serialized into /source/main by fm-signature.ts.
const fmParameterSchema = z
  .object({
    kind: z.enum(['importing', 'exporting', 'changing', 'tables', 'exceptions', 'raising']),
    name: z.string(),
    description: z
      .string()
      .min(1)
      .max(60)
      .refine(isValidFmParameterDescription, 'Use 1–60 printable characters; blank descriptions are not supported.')
      .optional(),
    type: z.string().optional(),
    /** Emit `VALUE(name)` wrapper. Default false (pass-by-reference). */
    byValue: looseOptionalBoolean,
    /** Raw ABAP literal — IMPORTING/CHANGING only. Emitted verbatim. */
    default: z.string().optional(),
    optional: looseOptionalBoolean,
  })
  .refine(
    (parameter) =>
      parameter.description === undefined || (parameter.kind !== 'exceptions' && parameter.kind !== 'raising'),
    { path: ['description'], message: 'description is supported only for importing/exporting/changing/tables.' },
  )
  .refine((parameter) => parameter.kind === 'exceptions' || parameter.kind === 'raising' || !!parameter.type?.trim(), {
    path: ['type'],
    message: 'A non-empty type is required for importing/exporting/changing/tables.',
  });

const dtelShortLengthSchema = z.coerce.number().int().min(0).max(DTEL_MAX_LABEL_LENGTHS.short).optional();
const dtelMediumLengthSchema = z.coerce.number().int().min(0).max(DTEL_MAX_LABEL_LENGTHS.medium).optional();
const dtelLongLengthSchema = z.coerce.number().int().min(0).max(DTEL_MAX_LABEL_LENGTHS.long).optional();
const dtelHeadingLengthSchema = z.coerce.number().int().min(0).max(DTEL_MAX_LABEL_LENGTHS.heading).optional();

const tableTypeDimensionSchema = z
  .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().min(0).max(TABLE_TYPE_DIMENSION_MAX))
  .optional();

const batchObjectSchemaOnprem = z
  .object({
    type: z.enum(SAPWRITE_BATCH_TYPES.onprem),
    name: z.string(),
    source: z.string().optional(),
    description: z.string().optional(),
    package: z.string().optional(),
    transport: z.string().optional(),
    group: z.string().optional(),
    dataType: z.string().optional(),
    rowType: z.string().optional(),
    rowTypeKind: z.enum(['builtin', 'structure']).optional(),
    rowTypeLength: tableTypeDimensionSchema,
    rowTypeDecimals: tableTypeDimensionSchema,
    length: z.coerce.number().optional(),
    decimals: z.coerce.number().optional(),
    outputLength: z.coerce.number().optional(),
    conversionExit: z.string().optional(),
    signExists: looseOptionalBoolean,
    lowercase: looseOptionalBoolean,
    fixedValues: z.array(ddicFixedValueSchema).optional(),
    valueTable: z.string().optional(),
    typeKind: z.enum(['domain', 'predefinedAbapType']).optional(),
    typeName: z.string().optional(),
    domainName: z.string().optional(),
    shortLabel: z.string().optional(),
    shortLength: dtelShortLengthSchema,
    mediumLabel: z.string().optional(),
    mediumLength: dtelMediumLengthSchema,
    longLabel: z.string().optional(),
    longLength: dtelLongLengthSchema,
    headingLabel: z.string().optional(),
    headingLength: dtelHeadingLengthSchema,
    searchHelp: z.string().optional(),
    searchHelpParameter: z.string().optional(),
    setGetParameter: z.string().optional(),
    defaultComponentName: z.string().optional(),
    deactivateInputHistory: looseOptionalBoolean,
    changeDocument: looseOptionalBoolean,
    ...batchMessageClassFields,
    dryRun: batchItemDryRun,
    include: batchItemInclude,
    serviceDefinition: z.string().optional(),
    bindingType: z.string().optional(),
    odataVersion: z.enum(['V2', 'V4']).optional(),
    category: z.enum(['0', '1']).optional(),
    version: z.string().optional(),
    /** FUNC creation kind as represented by ADT. */
    processingType: functionProcessingTypeSchema.optional(),
    /** Required for processingType=update. */
    updateTaskKind: functionUpdateTaskKindSchema.optional(),
    /** FUNC structured signature parameters (issue #252). */
    parameters: z.array(fmParameterSchema).optional(),
  })
  .superRefine((input, ctx) => {
    validateFunctionProcessingInput(input, ctx);
    validateTableTypeDimensions(input, ctx);
  });

const batchObjectSchemaBtp = z
  .object({
    type: z.enum(SAPWRITE_BATCH_TYPES.btp),
    name: z.string(),
    source: z.string().optional(),
    description: z.string().optional(),
    package: z.string().optional(),
    transport: z.string().optional(),
    dataType: z.string().optional(),
    rowType: z.string().optional(),
    rowTypeKind: z.enum(['builtin', 'structure']).optional(),
    rowTypeLength: tableTypeDimensionSchema,
    rowTypeDecimals: tableTypeDimensionSchema,
    length: z.coerce.number().optional(),
    decimals: z.coerce.number().optional(),
    outputLength: z.coerce.number().optional(),
    conversionExit: z.string().optional(),
    signExists: looseOptionalBoolean,
    lowercase: looseOptionalBoolean,
    fixedValues: z.array(ddicFixedValueSchema).optional(),
    valueTable: z.string().optional(),
    typeKind: z.enum(['domain', 'predefinedAbapType']).optional(),
    typeName: z.string().optional(),
    domainName: z.string().optional(),
    shortLabel: z.string().optional(),
    shortLength: dtelShortLengthSchema,
    mediumLabel: z.string().optional(),
    mediumLength: dtelMediumLengthSchema,
    longLabel: z.string().optional(),
    longLength: dtelLongLengthSchema,
    headingLabel: z.string().optional(),
    headingLength: dtelHeadingLengthSchema,
    searchHelp: z.string().optional(),
    searchHelpParameter: z.string().optional(),
    setGetParameter: z.string().optional(),
    defaultComponentName: z.string().optional(),
    deactivateInputHistory: looseOptionalBoolean,
    changeDocument: looseOptionalBoolean,
    ...batchMessageClassFields,
    dryRun: batchItemDryRun,
    include: batchItemInclude,
    serviceDefinition: z.string().optional(),
    bindingType: z.string().optional(),
    odataVersion: z.enum(['V2', 'V4']).optional(),
    category: z.enum(['0', '1']).optional(),
    version: z.string().optional(),
    /** FUNC structured signature parameters (issue #252). */
    parameters: z.array(fmParameterSchema).optional(),
  })
  .superRefine(validateTableTypeDimensions);

export const SAPWriteSchema = z
  .object({
    action: z.enum([
      'create',
      'update',
      'delete',
      'edit_method',
      'edit_unit',
      'add_unit',
      'edit_content',
      'edit_class_definition',
      'add_method',
      'edit_method_signature',
      'delete_method',
      'change_method_visibility',
      'batch_create',
      'scaffold_rap_handlers',
      'generate_behavior_implementation',
      'edit_text_symbols',
      'generate',
    ]),
    type: z.enum(SAPWRITE_TYPES_ONPREM).optional(),
    name: z.string().optional(),
    source: z.string().optional(),
    expectedSourceHash: z.string().optional(),
    expectedResultHash: z.string().optional(),
    include: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.enum(SAPWRITE_INCLUDES).optional(),
    ),
    /** For action="edit_text_symbols": which textpool subobject to write. Defaults to symbols. */
    textPart: z.enum(SAPREAD_TEXT_ELEMENT_INCLUDES).optional(),
    method: z.string().optional(),
    oldContent: z.string().optional(),
    newContent: z.string().optional(),
    /** For edit_unit/add_unit: FORM or MODULE name to replace/add. */
    unit: z.string().optional(),
    /**
     * Visibility section. For action="add_method": the section to insert into (default 'public').
     * For action="change_method_visibility": the TARGET section to move the method to (required).
     * (Issue #303)
     */
    visibility: z.enum(['public', 'protected', 'private']).optional(),
    /** For action="add_method": when true, no METHOD/ENDMETHOD stub is inserted into IMPLEMENTATION. (Issue #303) */
    abstract: looseOptionalBoolean,
    description: z.string().optional(),
    package: z.string().optional(),
    transport: z.string().optional(),
    // Required for FUNC create (the parent function-group name); optional for FUNC
    // update/delete (auto-resolved via search). Also used by INCL to address a
    // FUGR structural include (see tools.ts description) — ignored for all other types.
    group: z.string().optional(),
    /** FUNC creation kind as represented by ADT: normal, RFC-enabled, or update task. */
    processingType: functionProcessingTypeSchema.optional(),
    /** Required for processingType=update; maps to the ADT update-task mode. */
    updateTaskKind: functionUpdateTaskKindSchema.optional(),
    dataType: z.string().optional(),
    rowType: z.string().optional(),
    rowTypeKind: z.enum(['builtin', 'structure']).optional(),
    rowTypeLength: tableTypeDimensionSchema,
    rowTypeDecimals: tableTypeDimensionSchema,
    length: z.coerce.number().optional(),
    decimals: z.coerce.number().optional(),
    outputLength: z.coerce.number().optional(),
    conversionExit: z.string().optional(),
    signExists: looseOptionalBoolean,
    lowercase: looseOptionalBoolean,
    fixedValues: z.array(ddicFixedValueSchema).optional(),
    valueTable: z.string().optional(),
    typeKind: z.enum(['domain', 'predefinedAbapType']).optional(),
    typeName: z.string().optional(),
    domainName: z.string().optional(),
    shortLabel: z.string().optional(),
    shortLength: dtelShortLengthSchema,
    mediumLabel: z.string().optional(),
    mediumLength: dtelMediumLengthSchema,
    longLabel: z.string().optional(),
    longLength: dtelLongLengthSchema,
    headingLabel: z.string().optional(),
    headingLength: dtelHeadingLengthSchema,
    searchHelp: z.string().optional(),
    searchHelpParameter: z.string().optional(),
    setGetParameter: z.string().optional(),
    defaultComponentName: z.string().optional(),
    deactivateInputHistory: looseOptionalBoolean,
    changeDocument: looseOptionalBoolean,
    ...messageClassFields,
    language: messageLanguage,
    serviceDefinition: z.string().optional(),
    bindingType: z.string().optional(),
    odataVersion: z.enum(['V2', 'V4']).optional(),
    category: z.enum(['0', '1']).optional(),
    version: z.string().optional(),
    lintBeforeWrite: looseOptionalBoolean,
    preflightBeforeWrite: looseOptionalBoolean,
    checkBeforeWrite: looseOptionalBoolean,
    refObjectType: z.string().optional(),
    refObjectName: z.string().optional(),
    refObjectDescription: z.string().optional(),
    shortTexts: z.array(ktdShortTextSchema).optional(),
    bdefName: z.string().optional(),
    autoApply: looseOptionalBoolean,
    targetAlias: z.string().optional(),
    activate: looseOptionalBoolean,
    /** Applies only to action='batch_create'. Default `false` keeps the existing per-object inline
     * activation (each object is created → source written → activated, in sequence). When `true`,
     * ARC-1 writes inactive drafts for every object then issues a single terminal `activateBatch`
     * once the whole batch has been written. Use this for interdependent objects where parent →
     * child cross-references would fail per-object activation (e.g. composition-linked DDLS,
     * RAP behavior stacks where a BDEF references a not-yet-active SRVD). Has no effect on other
     * actions. Partial-failure semantics are unchanged: a write-phase failure still breaks the
     * loop and only the already-written subset is batch-activated. */
    activateAtEnd: looseOptionalBoolean,
    dryRun: looseOptionalBoolean,
    /** For action="generate": SAP's RAP service or smbc generator (handlers/write/generate.ts). */
    generator: z.enum(['ui-service', 'webapi-service', 'smbc']).optional(),
    /** FUNC structured signature parameters (issue #252). When provided, ARC-1 builds the
     * IMPORTING/EXPORTING/CHANGING/TABLES/EXCEPTIONS/RAISING clause from the array and
     * splices it into the FM source body. Backward-compatible: when omitted, the existing
     * source-only path runs unchanged. */
    parameters: z.array(fmParameterSchema).optional(),
    objects: z.array(batchObjectSchemaOnprem).max(BATCH_CREATE_MAX_OBJECTS).optional(),
  })
  .strict()
  .superRefine((input, ctx) => validateSapWriteInput(input, ctx));

export const SAPWriteSchemaBtp = z
  .object({
    action: z.enum([
      'create',
      'update',
      'delete',
      'edit_method',
      'edit_class_definition',
      'add_method',
      'edit_method_signature',
      'delete_method',
      'change_method_visibility',
      'batch_create',
      'scaffold_rap_handlers',
      'generate_behavior_implementation',
      'edit_text_symbols',
      'generate',
    ]),
    type: z.enum(SAPWRITE_TYPES_BTP).optional(),
    name: z.string().optional(),
    source: z.string().optional(),
    expectedSourceHash: z.string().optional(),
    expectedResultHash: z.string().optional(),
    include: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.enum(SAPWRITE_INCLUDES).optional(),
    ),
    textPart: z.enum(['symbols']).optional(),
    method: z.string().optional(),
    /**
     * Visibility section. For action="add_method": the section to insert into (default 'public').
     * For action="change_method_visibility": the TARGET section to move the method to (required).
     * (Issue #303)
     */
    visibility: z.enum(['public', 'protected', 'private']).optional(),
    /** For action="add_method": when true, no METHOD/ENDMETHOD stub is inserted into IMPLEMENTATION. (Issue #303) */
    abstract: looseOptionalBoolean,
    description: z.string().optional(),
    package: z.string().optional(),
    transport: z.string().optional(),
    // Same as on-prem; FUGR/FUNC write is on-prem-only but harmless to expose here.
    group: z.string().optional(),
    dataType: z.string().optional(),
    rowType: z.string().optional(),
    rowTypeKind: z.enum(['builtin', 'structure']).optional(),
    rowTypeLength: tableTypeDimensionSchema,
    rowTypeDecimals: tableTypeDimensionSchema,
    length: z.coerce.number().optional(),
    decimals: z.coerce.number().optional(),
    outputLength: z.coerce.number().optional(),
    conversionExit: z.string().optional(),
    signExists: looseOptionalBoolean,
    lowercase: looseOptionalBoolean,
    fixedValues: z.array(ddicFixedValueSchema).optional(),
    valueTable: z.string().optional(),
    typeKind: z.enum(['domain', 'predefinedAbapType']).optional(),
    typeName: z.string().optional(),
    domainName: z.string().optional(),
    shortLabel: z.string().optional(),
    shortLength: dtelShortLengthSchema,
    mediumLabel: z.string().optional(),
    mediumLength: dtelMediumLengthSchema,
    longLabel: z.string().optional(),
    longLength: dtelLongLengthSchema,
    headingLabel: z.string().optional(),
    headingLength: dtelHeadingLengthSchema,
    searchHelp: z.string().optional(),
    searchHelpParameter: z.string().optional(),
    setGetParameter: z.string().optional(),
    defaultComponentName: z.string().optional(),
    deactivateInputHistory: looseOptionalBoolean,
    changeDocument: looseOptionalBoolean,
    ...messageClassFields,
    serviceDefinition: z.string().optional(),
    bindingType: z.string().optional(),
    odataVersion: z.enum(['V2', 'V4']).optional(),
    category: z.enum(['0', '1']).optional(),
    version: z.string().optional(),
    lintBeforeWrite: looseOptionalBoolean,
    preflightBeforeWrite: looseOptionalBoolean,
    checkBeforeWrite: looseOptionalBoolean,
    refObjectType: z.string().optional(),
    refObjectName: z.string().optional(),
    refObjectDescription: z.string().optional(),
    shortTexts: z.array(ktdShortTextSchema).optional(),
    bdefName: z.string().optional(),
    autoApply: looseOptionalBoolean,
    targetAlias: z.string().optional(),
    activate: looseOptionalBoolean,
    /** Applies only to action='batch_create'. Default `false` keeps per-object inline activation;
     * `true` defers to a single terminal `activateBatch` so SAP resolves cross-references in one
     * pass. See SAPWriteSchema (on-prem) for the full contract. */
    activateAtEnd: looseOptionalBoolean,
    dryRun: looseOptionalBoolean,
    generator: z.enum(['ui-service', 'webapi-service', 'smbc']).optional(),
    /** FUNC structured signature parameters — same shape as on-prem. Harmless on BTP since FUNC write
     * is on-prem-only. */
    parameters: z.array(fmParameterSchema).optional(),
    objects: z.array(batchObjectSchemaBtp).max(BATCH_CREATE_MAX_OBJECTS).optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    validateSapWriteInput(input, ctx);
    if (input.action === 'edit_text_symbols' && input.type !== 'CLAS') {
      ctx.addIssue({ code: 'custom', path: ['type'], message: 'BTP edit_text_symbols requires type=CLAS.' });
    }
  });

// ─── SAPActivate ────────────────────────────────────────────────────

export const SAPActivateSchema = z
  .object({
    action: z.enum(['activate', 'publish_srvb', 'unpublish_srvb']).optional(),
    name: z.string().optional(),
    type: z.string().optional(),
    group: z.string().optional(),
    version: z.string().optional(),
    service_type: z.enum(['odatav2', 'odatav4']).optional(),
    preaudit: looseOptionalBoolean,
    objects: z
      .array(
        z.object({
          type: z.string(),
          name: z.string(),
          group: z.string().optional(),
        }),
      )
      .optional(),
  })
  .strict();

// ─── SAPNavigate ────────────────────────────────────────────────────

export const SAPNavigateSchema = z
  .object({
    action: z.enum(['definition', 'references', 'completion', 'hierarchy', 'relations']),
    uri: z.string().optional(),
    type: z.string().optional(),
    name: z.string().optional(),
    objectType: z.string().optional(),
    packages: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .min(1)
          .max(30)
          .regex(/^\$?[A-Z0-9_/]+$/),
      )
      .min(1)
      .max(20)
      .optional(),
    detail: z.enum(['objects', 'positions', 'snippets']).optional(),
    maxResults: relationNumber.optional(),
    line: z.coerce.number().optional(),
    column: z.coerce.number().optional(),
    source: z.string().optional(),
    direction: z.enum(['incoming', 'outgoing']).optional(),
    depth: relationNumber.optional(),
    expandPackages: z.array(z.string()).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.action !== 'references' && (value.packages !== undefined || value.detail !== undefined)) {
      ctx.addIssue({ code: 'custom', message: 'packages and detail apply only to references.' });
    }
    if (value.action === 'relations') {
      const checked = LiveRelationsInput.safeParse(value);
      if (!checked.success)
        for (const issue of checked.error.issues)
          ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
    }
  });

// ─── SAPLint ────────────────────────────────────────────────────────

// abaplint compiles text options into regexes, which are slow only with groups or repetition, and repeats spaces by
// numeric ones. It may append text to a number (3 + "e8"), so text has no digits (security-model R28).
const lintRuleOption = z.preprocess(
  (value) => (typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value) ? Number(value) : value),
  z
    .unknown()
    .refine(
      (value) =>
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1000) ||
        (typeof value === 'string' && /^[^(*+?{\d]{0,128}$/.test(value)) ||
        (Array.isArray(value) && value.length === 0),
      'expected a boolean, an integer from 0 to 1000, an empty list, or up to 128 characters without digits or ( * + ? {. ' +
        'Only the administrator can set other values, in SAP_ABAPLINT_CONFIG',
    ),
);

export const SAPLintSchema = z
  .object({
    action: z.enum([
      'lint',
      'lint_and_fix',
      'list_rules',
      'format',
      'get_formatter_settings',
      'set_formatter_settings',
    ]),
    source: z.string().optional(),
    name: z.string().max(4096).optional(), // The CLI passes a file path.
    indentation: looseOptionalBoolean,
    style: z.enum(['keywordUpper', 'keywordLower', 'keywordAuto', 'none']).optional(),
    rules: z
      .record(
        z.string(),
        z.union([z.boolean(), z.record(z.string(), lintRuleOption)], 'expected true, false or an object of options'),
      )
      .optional(),
  })
  .strict();

// ─── SAPDiagnose ────────────────────────────────────────────────────

const QuickfixAffectedObjectSchema = z.object({
  uri: z.string(),
  type: z.string().optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  content: z.string().optional(),
});

const atcBatchObjectsSchema = (types: readonly string[]) =>
  z
    .array(
      z
        .object({
          type: z.enum(types),
          name: z.string().min(1).max(ATC_BATCH_NAME_MAX_LENGTH).regex(new RegExp(ATC_BATCH_NAME_PATTERN)),
        })
        .strict(),
    )
    .min(1)
    .max(ATC_BATCH_MAX_OBJECTS)
    .optional();

const sapDiagnoseInput = z
  .object({
    action: z.enum([
      'syntax',
      'unittest',
      'unittest_ci',
      'atc',
      'atc_exemption_proposal',
      'atc_ci',
      'atc_variants',
      'cds_testcases',
      'dumps',
      'feed_schema',
      'traces',
      'trace_start',
      'trace_requests',
      'trace_cancel',
      'system_messages',
      'gateway_errors',
      'object_state',
      'quickfix',
      'apply_quickfix',
      'odata_perf',
      'cds_sql',
      'sql_trace_state',
      'set_sql_trace_state',
      'sql_trace_directory',
      'authorization_trace',
    ]),
    name: DIAGNOSE_OBJECT_NAME_SCHEMA.optional(),
    url: z.string().optional(),
    type: z.string().optional(),
    objects: atcBatchObjectsSchema(ATC_BATCH_TYPES),
    source: z.string().optional(),
    sourceUri: z.string().optional(),
    line: z.coerce.number().optional(),
    column: z.coerce.number().optional(),
    version: z.enum(['active', 'inactive']).optional(),
    proposalUri: z.string().optional(),
    proposalUserContent: z.string().optional(),
    proposalAffectedObjects: z.array(QuickfixAffectedObjectSchema).optional(),
    variant: z.string().optional(),
    worklistId: z.string().regex(new RegExp(ATC_WORKLIST_ID_PATTERN)).optional(),
    markerId: z.string().regex(new RegExp(ATC_MARKER_PATTERN)).optional(),
    id: DIAGNOSE_ADT_ID_SCHEMA.optional(),
    detailUrl: z.string().optional(),
    errorType: z.string().optional(),
    user: z.string().optional(),
    filters: dumpFilters.optional(),
    authObject: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    maxResults: z.coerce.number().optional(),
    sections: z.array(z.string()).optional(),
    includeFullText: looseOptionalBoolean,
    coverage: looseOptionalBoolean,
    includeSubpackages: looseOptionalBoolean,
    resultFormat: z.enum(['legacy', 'structured', 'junit']).optional(),
    timeoutSeconds: z.coerce.number().int().min(1).max(3600).optional(),
    sqlOn: looseOptionalBoolean,
    onlyFailures: looseOptionalBoolean,
    analysis: z.enum(['hitlist', 'statements', 'dbAccesses']).optional(),
    // trace_start / trace_requests (arm a profiler trace, then read it back via action="traces")
    traceUser: z.string().optional(),
    processType: z.enum(['any', 'http', 'dialog', 'batch', 'rfc']).optional(),
    objectType: z.enum(['any', 'url', 'transaction', 'report', 'functionModule']).optional(),
    maxExecutions: z.coerce.number().optional(),
    expiresHours: z.coerce.number().optional(),
    sqlTrace: looseOptionalBoolean,
    aggregate: looseOptionalBoolean,
    description: z.string().optional(),
    packages: CI_PACKAGES_SCHEMA.optional(),
    packageTrees: CI_PACKAGES_SCHEMA.optional(),
    configuration: z.string().min(1).max(128).optional(),
    failOnSeverity: z.enum(['error', 'warning', 'info']).optional(),
    includeReportXml: looseOptionalBoolean,
  })
  .strict();

function validateSapDiagnoseInput(input: z.output<typeof sapDiagnoseInput>, ctx: z.RefinementCtx): void {
  const proposalKeys = ['worklistId', 'markerId'] as const;
  if (input.action === ATC_PROPOSAL_ACTION) {
    for (const key of proposalKeys) {
      if (input[key] === undefined) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required.` });
    }
    for (const [key, value] of Object.entries(input)) {
      if (
        value !== undefined &&
        key !== 'action' &&
        !proposalKeys.some((field) => field === key) &&
        !(key === 'includeSubpackages' && value === false)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is not supported for ATC proposal preparation.`,
        });
      }
    }
    return;
  }
  for (const key of proposalKeys) {
    if (input[key] !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: `${key} is only supported for ATC proposal preparation.`,
      });
  }
  validateDumpFilterInputs(input, ctx);
  if (input.action === 'syntax' && input.objects !== undefined) {
    if (input.objects.some((object) => !(SYNTAX_BATCH_TYPES as readonly string[]).includes(object.type)))
      ctx.addIssue({
        code: 'custom',
        path: ['objects'],
        message: 'Syntax batches support CLAS, INTF, PROG and DDLS.',
      });
    for (const [key, value] of Object.entries(input)) {
      const filler =
        value === false || (Array.isArray(value) && value.length === 0) || (key === 'maxResults' && value === 0);
      if (value !== undefined && !['action', 'objects', 'version'].includes(key) && !filler)
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is not supported for syntax batches.` });
    }
    return;
  }

  // These actions have a complete allowlist above, including harmless strict-client defaults.
  if (input.action === 'feed_schema' || (input.action === 'dumps' && input.filters !== undefined)) return;
  const ci = input.action === 'atc_ci' || input.action === 'unittest_ci';
  if (ci) {
    const count = (input.packages?.length ?? 0) + (input.packageTrees?.length ?? 0);
    if (count < 1 || count > 50)
      ctx.addIssue({
        code: 'custom',
        path: ['packages'],
        message: 'CI actions require 1..50 packages or packageTrees in total.',
      });
    const allowed = new Set([
      'action',
      'packages',
      'packageTrees',
      'timeoutSeconds',
      'includeReportXml',
      ...(input.action === 'atc_ci' ? ['variant', 'configuration', 'failOnSeverity'] : []),
    ]);
    for (const [key, value] of Object.entries(input))
      if (value !== undefined && !allowed.has(key) && !(key === 'includeSubpackages' && value === false))
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is not supported for ${input.action}.` });
    if (input.variant !== undefined && (input.variant.length === 0 || input.variant.length > 128))
      ctx.addIssue({ code: 'custom', path: ['variant'], message: 'CI variant must contain 1..128 characters.' });
  } else {
    for (const key of ['packages', 'packageTrees', 'configuration', 'failOnSeverity', 'includeReportXml'] as const)
      if (input[key] !== undefined)
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is only supported for CI actions.` });
  }

  if (
    input.objects !== undefined &&
    (input.action !== 'atc' || input.name !== undefined || input.type !== undefined || input.url !== undefined)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['objects'],
      message: 'objects is only supported for atc and cannot be combined with name, type, or url.',
    });
  }
  if (input.action === 'atc' && input.objects === undefined && input.url !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['url'],
      message:
        'SAPDiagnose action="atc" does not accept url. Select the object with type and name, or pass objects for a batch.',
    });
  }
  if (input.action === 'unittest' && input.type !== undefined) {
    const type = input.type.toUpperCase().split('/')[0];
    if (!['CLAS', 'PROG', 'FUGR', 'DEVC'].includes(type ?? '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['type'],
        message: 'SAPDiagnose action="unittest" supports CLAS, PROG, FUGR, and DEVC package targets.',
      });
    }
  }
  if (
    input.includeSubpackages === true &&
    (input.action !== 'unittest' || input.type?.toUpperCase().split('/')[0] !== 'DEVC')
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['includeSubpackages'],
      message: 'SAPDiagnose includeSubpackages is only supported for action="unittest" with type="DEVC".',
    });
  }
  if (
    input.timeoutSeconds !== undefined &&
    input.action !== 'unittest' &&
    input.action !== 'atc' &&
    input.action !== 'unittest_ci' &&
    input.action !== 'atc_ci'
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['timeoutSeconds'],
      message: 'SAPDiagnose timeoutSeconds is only supported for action="unittest", "atc", "unittest_ci", or "atc_ci".',
    });
  }
  if (input.resultFormat !== undefined) {
    if (input.action === 'atc' && input.resultFormat === 'junit') {
      ctx.addIssue({
        code: 'custom',
        path: ['resultFormat'],
        message:
          'SAPDiagnose action="atc" resultFormat must be "legacy" or "structured"; "junit" is only supported for action="unittest".',
      });
    } else if (input.action !== 'atc' && input.action !== 'unittest') {
      ctx.addIssue({
        code: 'custom',
        path: ['resultFormat'],
        message: 'SAPDiagnose resultFormat is only supported for action="unittest" or action="atc".',
      });
    }
  }

  if (
    input.action === 'gateway_errors' &&
    input.detailUrl !== undefined &&
    !isCanonicalHostRelativeAdtPath(input.detailUrl, '/sap/bc/adt/gw/errorlog/')
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['detailUrl'],
      message: 'gateway_errors detailUrl must be a canonical host-relative gateway-error ADT path.',
    });
  }
}

export const SAPDiagnoseSchema = sapDiagnoseInput.superRefine(validateSapDiagnoseInput);
const SAPDiagnoseSchemaBtp = sapDiagnoseInput
  .omit({ worklistId: true, markerId: true })
  .extend({
    action: sapDiagnoseInput.shape.action.exclude([ATC_PROPOSAL_ACTION]),
    objects: atcBatchObjectsSchema(ATC_BATCH_TYPES_BTP),
  })
  .superRefine(validateSapDiagnoseInput);

// ─── SAPTransport ───────────────────────────────────────────────────

const transportBase = z
  .object({
    action: z.enum([...Transport.transportReadActions, ...Transport.transportWriteActions]),
    id: z.string().optional(),
    description: z.string().optional(),
    name: z.string().optional(),
    pgmid: z.string().optional(),
    package: z.string().optional(),
    target: z.string().optional(),
    requestType: z.enum(['K', 'W']).optional(),
    transportLayer: z.string().optional(),
    user: z.string().optional(),
    status: z.string().optional(),
    type: z.string().optional(),
    // Parent FUGR for FUNC or group-scoped INCL check/history.
    group: z.string().optional(),
    operation: z.enum(['create', 'modify']).optional(),
    owner: z.string().optional(),
    // looseOptionalBoolean (not z.boolean()) so GPT/OpenAI clients sending stringified
    // "true"/"false" coerce instead of erroring at validation (CLAUDE.md boolean guidance).
    recursive: looseOptionalBoolean,
    removeLockedObjects: looseOptionalBoolean,
    // For list: headers-only view — omit each transport's object lists (keep an objectCount).
    summary: looseOptionalBoolean,
    maxResults: z.coerce.number().optional(),
    resultFormat: z.enum(['legacy', 'structured']).optional(),
    timeoutSeconds: z.coerce.number().int().min(1).max(1800).optional(),
    // For diff: object-level paging (cap 40, matching SAP's own transport-diff pageSize ceiling).
    offset: z.coerce.number().optional(),
    limit: z.coerce.number().optional(),
  })
  .strict();

// The BTP schema excludes both the mutations and their fields. A strict schema
// rejects misplaced attribute values before an unrelated CTS operation runs.
const withAttributes = transportBase.extend({
  action: z.enum([...transportBase.shape.action.options, ...Transport.attributeActions]),
  ...Transport.attributeFields,
});

function validateTransport(input: z.infer<typeof withAttributes>, ctx: z.RefinementCtx) {
  if (input.requestType !== undefined && input.action !== 'create') {
    ctx.addIssue({ code: 'custom', path: ['requestType'], message: 'requestType is only supported for create.' });
  }
  // `type` is the object type; a request category there would silently create a Workbench request.
  if (input.action === 'create' && /^[KWT]$/i.test(input.type ?? '')) {
    ctx.addIssue({ code: 'custom', path: ['type'], message: 'type is an object type. Use requestType (K or W).' });
  }
  if (input.requestType === 'W' && (input.package !== undefined || input.transportLayer !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['requestType'],
      message: 'package and transportLayer apply to Workbench requests only. Use target to set the destination.',
    });
  }
  if (input.timeoutSeconds !== undefined && input.action !== 'release' && input.action !== 'release_recursive') {
    ctx.addIssue({
      code: 'custom',
      path: ['timeoutSeconds'],
      message: 'SAPTransport timeoutSeconds is only supported for release and release_recursive.',
    });
  }
}

export const SAPTransportSchema = withAttributes
  .superRefine(validateTransport)
  .superRefine(Transport.validateAttributeFields);
const SAPTransportSchemaBtp = transportBase.superRefine(validateTransport);

// ─── SAPGit ─────────────────────────────────────────────────────────

export const SAPGitSchema = z
  .object({
    action: z.enum([
      'list_repos',
      'whoami',
      'config',
      'branches',
      'external_info',
      'history',
      'objects',
      'check',
      'stage',
      'clone',
      'pull',
      'push',
      'switch_branch',
      'create_branch',
      'unlink',
    ]),
    repoId: z.string().optional(),
    url: z.string().optional(),
    branch: z.string().optional(),
    package: z.string().optional(),
    transport: z.string().optional(),
    commit: z.string().optional(),
    message: z.string().optional(),
    objects: z
      .array(
        z.object({
          type: z.string(),
          name: z.string(),
          package: z.string().optional(),
          path: z.string().optional(),
          state: z.string().optional(),
          operation: z.string().optional(),
        }),
      )
      .optional(),
    user: z.string().optional(),
    password: z.string().optional(),
    token: z.string().optional(),
    backend: z.enum(['gcts', 'abapgit']).optional(),
    limit: z.coerce.number().optional(),
  })
  .strict();

// ─── SAPContext ─────────────────────────────────────────────────────

const SAPCONTEXT_SIBLING_MAX_CANDIDATES_CAP = 10;
const siblingMaxCandidatesSchema = z.coerce
  .number()
  .int()
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    return Math.min(Math.max(value, 1), SAPCONTEXT_SIBLING_MAX_CANDIDATES_CAP);
  });

export const SAPContextSchema = z
  .object({
    action: z.enum(['deps', 'usages', 'impact', 'structure']).optional(),
    type: z.enum(SAPCONTEXT_TYPES_ONPREM).optional(),
    name: z.string(),
    source: z.string().optional(),
    group: z.string().optional(),
    maxResults: z.coerce.number().optional(),
    maxDeps: z.coerce.number().optional(),
    depth: z.coerce.number().min(1).max(3).optional(),
    includeIndirect: z.boolean().optional(),
    siblingCheck: z.boolean().optional(),
    siblingMaxCandidates: siblingMaxCandidatesSchema,
    includeKtd: looseOptionalBoolean,
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.type !== 'SHLP') return;
    const issue = searchHelpInputIssue(input, true);
    if (issue) ctx.addIssue({ code: 'custom', path: [issue.key], message: issue.message });
  });

export const SAPContextSchemaBtp = z
  .object({
    action: z.enum(['deps', 'usages', 'impact', 'structure']).optional(),
    type: z.enum(SAPCONTEXT_TYPES_BTP).optional(),
    name: z.string(),
    source: z.string().optional(),
    maxResults: z.coerce.number().optional(),
    maxDeps: z.coerce.number().optional(),
    depth: z.coerce.number().min(1).max(3).optional(),
    includeIndirect: z.boolean().optional(),
    siblingCheck: z.boolean().optional(),
    siblingMaxCandidates: siblingMaxCandidatesSchema,
    includeKtd: looseOptionalBoolean,
  })
  .strict();

// ─── SAPManage ──────────────────────────────────────────────────────

const flpTileSchema = z.object({
  id: z.string(),
  title: z.string(),
  icon: z.string().optional(),
  semanticObject: z.string(),
  semanticAction: z.string(),
  url: z.string().optional(),
  subtitle: z.string().optional(),
  info: z.string().optional(),
});

export const SAPManageSchema = z
  .object({
    action: z.enum(SAPMANAGE_ACTIONS),
    apiState: z.enum(['RELEASED', 'NOT_RELEASED']).optional(),
    apiVisibility: z
      .array(z.enum(API_RELEASE_VISIBILITIES))
      .max(2)
      .refine((values) => new Set(values).size === values.length, 'Visibility selections must be unique.')
      .optional(),
    contract: z.enum(['C0', 'C1', 'C2', 'C3', 'C4']).optional(),
    catalogId: z.string().optional(),
    groupId: z.string().optional(),
    title: z.string().optional(),
    domainId: z.string().optional(),
    tileInstanceId: z.string().optional(),
    tile: flpTileSchema.optional(),
    name: z.string().optional(),
    description: z.string().optional(),
    superPackage: z.string().optional(),
    softwareComponent: z.string().optional(),
    responsible: z.string().optional(),
    transportLayer: z.string().optional(),
    recordChanges: z.boolean().optional(),
    packageType: z.enum(['development', 'structure', 'main']).optional(),
    transport: z.string().optional(),
    objectUri: MANAGE_OBJECT_URI_SCHEMA.optional(),
    objectType: z.string().optional(),
    objectName: z.string().optional(),
    oldPackage: z.string().optional(),
    newPackage: z.string().optional(),
  })
  .strict()
  .superRefine(validateManageInput);

// ─── Hyperfocused SAP ───────────────────────────────────────────────

export const SAPHyperfocusedSchema = z
  .object({
    action: z.string(),
    type: z.string().optional(),
    name: z.string().optional(),
    version: z.enum(['active', 'inactive', 'auto']).optional(),
    params: z.record(z.string(), z.any()).optional(),
  })
  .strict();

// ─── Schema Lookup ──────────────────────────────────────────────────

/**
 * Get the Zod schema for a given tool name.
 * Returns BTP or on-prem variant based on isBtp flag.
 * When textSearchAvailable is false, returns a restricted SAPSearch schema.
 */
export function getToolSchema(toolName: string, isBtp: boolean, textSearchAvailable?: boolean): z.ZodType | undefined {
  switch (toolName) {
    case 'SAPRead':
      return isBtp ? SAPReadSchemaBtp : SAPReadSchema;
    case 'SAPSearch':
      return textSearchAvailable === false ? SAPSearchSchemaNoSource : SAPSearchSchema;
    case 'SAPQuery':
      return isBtp ? SAPQuerySchemaBtp : SAPQuerySchema;
    case 'SAPWrite':
      return isBtp ? SAPWriteSchemaBtp : SAPWriteSchema;
    case 'SAPActivate':
      return SAPActivateSchema;
    case 'SAPNavigate':
      return SAPNavigateSchema;
    case 'SAPLint':
      return SAPLintSchema;
    case 'SAPDiagnose':
      return isBtp ? SAPDiagnoseSchemaBtp : SAPDiagnoseSchema;
    case 'SAPTransport':
      return isBtp ? SAPTransportSchemaBtp : SAPTransportSchema;
    case 'SAPGit':
      return SAPGitSchema;
    case 'SAPContext':
      return isBtp ? SAPContextSchemaBtp : SAPContextSchema;
    case 'SAPManage':
      return SAPManageSchema;
    case 'SAP':
      return SAPHyperfocusedSchema;
    default:
      return undefined;
  }
}
