/**
 * Object-type normalization + ADT URL building (static utilities, with server-driven paths from the shared registry).
 *
 * Slash-form alias maps, friendly aliases, canonical-type normalization, the objectBasePath/URL builders,
 * LLM arg-stripping, and class-include helpers.
 */

import { encodeObjectNameSegment } from '../adt/path-safety.js';
import { isServerDrivenObjectType, SDO_REGISTRY, serverDrivenObjectUrl } from '../adt/server-driven.js';

// ─── Object URL Mapping ──────────────────────────────────────────────

// Every entry verified against either Eclipse ADT apidoc 3.58.1, live a4h S/4HANA
// 2023 + npl NW 7.50 ADT responses (captured 2026-05-08 — both systems agree), or
// abap-file-formats schemas. Per-entry evidence in docs/research/abap-types/types/<x>.md.
// SLASH_TYPE_EVIDENCE below MUST stay key-equal (anti-cargo-cult guard, enforced by
// tests/unit/handlers/slash-type-map.test.ts — see issue #218 follow-up).
// Exported for tests only — the citation guard
// (tests/unit/handlers/slash-type-map.test.ts) needs to assert key-equality
// against SLASH_TYPE_EVIDENCE so a new entry without evidence fails CI.
// Production callers should keep using normalizeObjectType().
export const SLASH_TYPE_MAP: Record<string, string> = {
  'PROG/P': 'PROG', // docs/research/abap-types/types/prog.md
  'PROG/PX': 'REPT', // program text pool — docs/research/abap-types/types/rept.md
  'PROG/I': 'INCL', // docs/research/abap-types/types/incl.md
  'CLAS/OC': 'CLAS', // docs/research/abap-types/types/clas.md
  // 'CLAS/LI' removed — invented; absent from Eclipse apidoc; no live ADT response
  // emits it. Pass-through means schema validation rejects it loudly.
  'INTF/OI': 'INTF', // docs/research/abap-types/types/intf.md
  // 'FUNC/FM' removed — invented; ADT emits FUGR/FF for function modules, not
  // FUNC/FM. Function modules are LIMU FUNC under R3TR FUGR.
  'FUGR/F': 'FUGR', // function group container — docs/research/abap-types/types/fugr.md
  // FUGR/FF is a function module (LIMU FUNC under FUGR), not the function group.
  // Live a4h: GET .../groups/su_user/fmodules/bapi_user_getlist returns
  // adtcore:type="FUGR/FF" with <adtcore:containerRef adtcore:type="FUGR/F"/>.
  'FUGR/FF': 'FUNC', // docs/research/abap-types/types/fugr.md + func.md
  'DDLS/DF': 'DDLS', // docs/research/abap-types/types/ddls.md
  'DCLS/DL': 'DCLS', // docs/research/abap-types/types/dcls.md
  'BDEF/BDO': 'BDEF', // docs/research/abap-types/types/bdef.md
  'SRVD/SRV': 'SRVD', // docs/research/abap-types/types/srvd.md
  'SRVB/SVB': 'SRVB', // docs/research/abap-types/types/srvb.md
  'DDLX/EX': 'DDLX', // docs/research/abap-types/types/ddlx.md (live a4h + npl 2026-05-08)
  // DDIC TABL: ADT exposes /DT (transparent table) and /DS (DDIC structure)
  // subtypes. Both share TADIR R3TR TABL (DD02L-TABCLASS = TRANSP vs INTTAB).
  // ARC-1 collapses both into the canonical short type 'TABL' (Model B — see
  // docs/plans/completed/2026-05-07-collapse-stru-into-tabl.md).
  'TABL/DT': 'TABL', // docs/research/abap-types/types/tabl.md
  'TABL/DS': 'TABL', // docs/research/abap-types/types/tabl.md
  // Legacy slash-form alias — ADT never actually returns this, but pre-Model-B
  // ARC-1 prompts learned it from older docs. Kept so they normalize to TABL
  // instead of producing a schema error. Bare 'STRU' is NOT aliased.
  'STRU/DS': 'TABL', // docs/research/abap-types/types/tabl.md (legacy alias)
  'DOMA/DD': 'DOMA', // docs/research/abap-types/types/doma.md
  'DTEL/DE': 'DTEL', // docs/research/abap-types/types/dtel.md
  'SHLP/DH': 'SHLP', // metadata only — docs/research/abap-types/types/shlp.md
  'MSAG/N': 'MSAG', // docs/research/abap-types/types/msag.md
  'DEVC/K': 'DEVC', // docs/research/abap-types/types/devc.md
  // TRAN/T (was TRAN/O — invented). Live a4h + npl 2026-05-08 both return
  // adtcore:type="TRAN/T" for SE38, SU01, etc.
  'TRAN/T': 'TRAN', // docs/research/abap-types/types/tran.md
  // VIEW/DV (was VIEW/V — invented). Live a4h + npl 2026-05-08 both return
  // adtcore:type="VIEW/DV" for V_USR_NAME.
  'VIEW/DV': 'VIEW', // docs/research/abap-types/types/view.md
  'SKTD/TYP': 'SKTD', // docs/research/abap-types/types/sktd.md
  'SMBC/TYP': 'SMBC', // docs/research/abap-types/types/smbc.md
  'UIPG/TYP': 'UIPG', // docs/research/abap-types/types/uipg.md
  'UIST/TOP': 'UIST', // docs/research/abap-types/types/uist.md
  'TTYP/DA': 'TTYP', // docs/research/abap-types/types/ttyp.md — live a4h 758 + 816 return adtcore:type="TTYP/DA"
  'ENQU/DL': 'ENQU', // docs/research/abap-types/types/enqu.md — live 758 + 816 return adtcore:type="ENQU/DL"
  'SFPF/5F': 'SFPF', // docs/research/abap-types/types/sfpf.md — live 816 returns adtcore:type="SFPF/5F"
};

/**
 * Citation guard companion for SLASH_TYPE_MAP. Keys MUST stay key-equal to
 * SLASH_TYPE_MAP (enforced by tests/unit/handlers/slash-type-map.test.ts). Each
 * value points at a research evidence file or a fixture that backs the slash code.
 * Adding an entry without evidence is the anti-cargo-cult guard.
 */
export const SLASH_TYPE_EVIDENCE: Record<string, string> = {
  'PROG/P': 'docs/research/abap-types/types/prog.md',
  'PROG/PX': 'docs/research/abap-types/types/rept.md',
  'PROG/I': 'docs/research/abap-types/types/incl.md',
  'CLAS/OC': 'docs/research/abap-types/types/clas.md',
  'INTF/OI': 'docs/research/abap-types/types/intf.md',
  'FUGR/F': 'docs/research/abap-types/types/fugr.md',
  'FUGR/FF': 'docs/research/abap-types/types/fugr.md',
  'DDLS/DF': 'docs/research/abap-types/types/ddls.md',
  'DCLS/DL': 'docs/research/abap-types/types/dcls.md',
  'BDEF/BDO': 'docs/research/abap-types/types/bdef.md',
  'SRVD/SRV': 'docs/research/abap-types/types/srvd.md',
  'SRVB/SVB': 'docs/research/abap-types/types/srvb.md',
  'DDLX/EX': 'docs/research/abap-types/types/ddlx.md',
  'TABL/DT': 'docs/research/abap-types/types/tabl.md',
  'TABL/DS': 'docs/research/abap-types/types/tabl.md',
  'STRU/DS': 'docs/research/abap-types/types/tabl.md',
  'DOMA/DD': 'docs/research/abap-types/types/doma.md',
  'DTEL/DE': 'docs/research/abap-types/types/dtel.md',
  'SHLP/DH': 'docs/research/abap-types/types/shlp.md',
  'MSAG/N': 'docs/research/abap-types/types/msag.md',
  'DEVC/K': 'docs/research/abap-types/types/devc.md',
  'TRAN/T': 'docs/research/abap-types/types/tran.md',
  'VIEW/DV': 'docs/research/abap-types/types/view.md',
  'SKTD/TYP': 'docs/research/abap-types/types/sktd.md',
  'SMBC/TYP': 'docs/research/abap-types/types/smbc.md',
  'UIPG/TYP': 'docs/research/abap-types/types/uipg.md',
  'UIST/TOP': 'docs/research/abap-types/types/uist.md',
  'TTYP/DA': 'docs/research/abap-types/types/ttyp.md',
  'ENQU/DL': 'docs/research/abap-types/types/enqu.md',
  'SFPF/5F': 'docs/research/abap-types/types/sfpf.md',
};

const FRIENDLY_TYPE_ALIAS_MAP: Record<string, string> = {
  // Human-facing alias for SAP Knowledge Transfer Documents. SKTD remains the canonical
  // ADT/TADIR type; KTD is accepted so callers do not need to know SAP's technical short code.
  KTD: 'SKTD',
};

/**
 * Set of canonical short types that MUST have a working `objectBasePath` case.
 * Drives the exhaustiveness guard inside `objectBasePath` so a new canonical type
 * added to SAPRead/SAPWrite enums without an URL builder fails loudly. The VIEW
 * silent-fallthrough bug (docs/research/abap-types/types/view.md) is exactly what this
 * guard prevents from reoccurring.
 */
export const KNOWN_BASE_TYPES = new Set([
  'SHLP',
  'PROG',
  'REPT',
  'CLAS',
  'INTF',
  'INCL',
  'FUGR',
  'FUNC',
  'DDLS',
  'DCLS',
  'BDEF',
  'SRVD',
  'SRVB',
  'DDLX',
  'TABL',
  'TABL/DTT',
  'DOMA',
  'DTEL',
  'MSAG',
  'DEVC',
  'TRAN',
  'VIEW',
  'SKTD',
  'SMBC',
  'UIPG',
  'UIST',
  'SFPF',
  'SOD1',
  'SOD2',
  'TTYP',
  'ENQU',
  'ENHO',
]);

const READ_TYPE_ALIASES = new Map<string, string>([
  ['PCFN/PCF', 'PCFN'],
  ['SRVC/SVM', 'SRVC'],
  ['TYPE/DG', 'TYPE'],
  ['XSLT/VT', 'XSLT'],
]);

/** Normalize ADT type codes and aliases to ARC-1 canonical short types. */
export function normalizeObjectType(type: string): string {
  const normalized = String(type).trim().toUpperCase();
  if (!normalized) return '';
  return FRIENDLY_TYPE_ALIAS_MAP[normalized] ?? SLASH_TYPE_MAP[normalized] ?? normalized;
}

export function pcfnReadInputIssue(type: string, name: string | undefined) {
  if (
    type !== 'PCFN' ||
    (name && name === name.trim() && name.length <= 30 && /^(?:\/[A-Z0-9_]+\/)?[A-Z0-9_]+$/i.test(name))
  )
    return;
  return { key: 'name', message: 'PCFN requires an exact ABAP object name (1–30 characters).' };
}

/** Object search accepts SAP slash subtypes; only friendly aliases may collapse. */
export function normalizeSearchObjectType(type: string): string {
  const normalized = type.trim().toUpperCase();
  return FRIENDLY_TYPE_ALIAS_MAP[normalized] ?? normalized;
}

/** TABL subtypes that SAPWrite preserves (instead of collapsing to bare 'TABL' via
 *  SLASH_TYPE_MAP) so the create path can route TABL/DT → /ddic/tables and
 *  TABL/DS → /ddic/structures. See docs/plans/completed/2026-05-27-fix-tabl-ds-create-routing.md. */
const TABL_WRITE_SUBTYPES = new Set(['TABL/DT', 'TABL/DS']);

/** Legacy slash-form aliases SAPWrite remaps to a canonical subtype before
 *  SLASH_TYPE_MAP runs — otherwise STRU/DS would collapse to bare 'TABL' and
 *  route the structure create to /ddic/tables. */
const SAPWRITE_TABL_ALIAS: Record<string, string> = {
  'STRU/DS': 'TABL/DS',
};

/** SAPWrite-only normalizer: preserves TABL/DT and TABL/DS and remaps STRU/DS
 *  to TABL/DS. Every other tool keeps the global collapsing behaviour of
 *  `normalizeObjectType`. */
export function normalizeWriteObjectType(type: string): string {
  const normalized = String(type).trim().toUpperCase();
  if (!normalized) return '';
  const friendlyAlias = FRIENDLY_TYPE_ALIAS_MAP[normalized];
  if (friendlyAlias) return friendlyAlias;
  const aliased = SAPWRITE_TABL_ALIAS[normalized];
  if (aliased) return aliased;
  if (TABL_WRITE_SUBTYPES.has(normalized)) return normalized;
  return SLASH_TYPE_MAP[normalized] ?? normalized;
}

/** Collapse TABL/DT and TABL/DS back to bare 'TABL' for downstream Set-membership
 *  checks (DDIC hints, RAP preflight, CDS dependency hints, cache invalidation)
 *  that only know about canonical types. The slash form survives at URL routing
 *  + XML envelope sites. */
export function canonicalTablType(type: string): string {
  return type === 'TABL/DT' || type === 'TABL/DS' ? 'TABL' : type;
}

/**
 * Fields whose handler INTENTIONALLY treats an explicit empty string as a meaningful
 * signal distinct from "omitted", so the pre-validation strip must keep an empty-STRING
 * value (a `null` is still stripped — the handlers treat null as omitted):
 *  - `target` — SAPTransport create rejects a "provided but empty" target as a caller
 *    mistake (vs omitted → local); see `targetProvided` in handleSAPTransport.
 *  - `proposalUserContent` — SAPDiagnose apply_quickfix forwards an empty
 *    `<userContent></userContent>` verbatim.
 * Keep this set minimal: it only needs entries where a handler distinguishes ""-present
 * from absent. Empty strings on enums/numbers/everything-else are safe to strip.
 */
const EMPTY_STRING_MEANINGFUL_FIELDS = new Set(['target', 'proposalUserContent']);

/**
 * Strip GPT/OpenAI "overpopulation" pollution before Zod validation:
 *  - `null` values — OpenAI Structured Outputs / `strict` mode (the default for the
 *    Responses API) emulates an optional field as a `["type","null"]` union and emits
 *    `null` for every unused optional. `z.X().optional()` rejects `null`, so a strict
 *    caller otherwise cannot make a clean call (every unused optional becomes null →
 *    rejected). `null` is ALWAYS stripped (handlers treat null as omitted).
 *  - empty / whitespace-only strings — many callers serialize an omitted optional as
 *    `""`. On optional enums that hard-rejects; on optional numbers `z.coerce.number("")`
 *    silently becomes `0`. Stripped, EXCEPT for the EMPTY_STRING_MEANINGFUL_FIELDS above.
 *
 * Preserves real `false` and `0` — ONLY `null` and empty/whitespace strings are removed.
 * Shallow at the top level, plus one level into each `objects[]` item (SAPWrite
 * `batch_create` / SAPActivate batch). Deliberately does NOT recurse into leaf data
 * arrays (`messages`/`fixedValues`/`parameters`/`where`) — those carry user data where
 * an empty string or null may be meaningful. See issue #360.
 */
export function stripLlmEmptyValues(args: Record<string, unknown>): Record<string, unknown> {
  const isStrippable = (key: string, v: unknown): boolean =>
    v === null || (typeof v === 'string' && v.trim() === '' && !EMPTY_STRING_MEANINGFUL_FIELDS.has(key));
  const cleanShallow = (obj: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (!isStrippable(k, v)) out[k] = v;
    }
    return out;
  };
  const cleaned = cleanShallow(args);
  if (Array.isArray(cleaned.objects)) {
    cleaned.objects = cleaned.objects.map((o) =>
      o && typeof o === 'object' && !Array.isArray(o) ? cleanShallow(o as Record<string, unknown>) : o,
    );
  }
  return cleaned;
}

/**
 * Drop FUNC-only processing metadata that cannot apply to this write (issue #664).
 *
 * `processingType`/`updateTaskKind` are enum-only optionals with no `null` in their advertised
 * type (the portable default since #526), so a strict-mode caller — which must emit a value for
 * every schema property — has to invent an enum member (`normal`/`startImmediate`). That is not
 * `null` or `""`, so `stripLlmEmptyValues` cannot see it, and the schema's superRefine then
 * hard-rejects the whole call. Same fix as the inapplicable-`include` drop below: normalize the
 * unusable field away instead of failing the write the caller actually asked for.
 *
 * `processingType="update"` with no `updateTaskKind` is deliberately NOT repaired here — SAP needs
 * an explicit update-task kind and ARC-1 must not guess one, so that error survives.
 */
function dropInapplicableFunctionProcessing(obj: Record<string, unknown>, funcCreate: boolean): void {
  if (!funcCreate) {
    delete obj.processingType;
    delete obj.updateTaskKind;
    return;
  }
  // updateTaskKind is meaningless unless the module is an update-task module.
  if (obj.processingType !== 'update') delete obj.updateTaskKind;
}

/** Normalize type fields before schema validation so slash/case aliases are accepted.
 *  Also strips GPT/OpenAI pollution (null + empty strings) via stripLlmEmptyValues so the
 *  same normalization runs for every tool — standard, hyperfocused, and the CLI all route
 *  through handleToolCall, which calls this once before scope derivation + Zod (issue #360).
 *  Exported for unit tests (the include-drop + strip behavior). */
export function normalizeTypeArgsForValidation(
  toolName: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const cleaned = stripLlmEmptyValues(args);
  switch (toolName) {
    case 'SAPRead': {
      const type = normalizeObjectType(String(cleaned.type ?? ''));
      return {
        ...cleaned,
        type: READ_TYPE_ALIASES.get(type) ?? type,
        objectType:
          cleaned.objectType === undefined
            ? undefined
            : type === 'DEVC' && cleaned.packageScope === 'direct'
              ? String(cleaned.objectType).trim().toUpperCase()
              : normalizeObjectType(String(cleaned.objectType)),
      };
    }
    case 'SAPManage':
      // Strict-schema clients populate optional fields on unrelated actions and revoke.
      // Only a release consumes this selection; keep [] meaningful there.
      if (cleaned.action !== 'set_api_state' || cleaned.apiState === 'NOT_RELEASED') delete cleaned.apiVisibility;
      return cleaned;
    case 'SAPWrite': {
      const action = String(cleaned.action ?? '');
      // A text-pool PUT replaces the selected part; an explicit empty string clears it.
      // Null/omitted source remains a missing-source error; other actions keep normal stripping.
      if (action === 'edit_text_symbols' && typeof args.source === 'string') cleaned.source = args.source;
      if (action === 'edit_content') {
        if (typeof args.oldContent === 'string') cleaned.oldContent = args.oldContent;
        if (typeof args.newContent === 'string') cleaned.newContent = args.newContent;
      }
      // SAPWrite preserves TABL/DT and TABL/DS so the create path can route by subtype.
      const normType = cleaned.type === undefined ? undefined : normalizeWriteObjectType(String(cleaned.type ?? ''));
      // Drop an inapplicable `include` ONLY when (a) the type has no writable include
      // sub-resources (not CLAS/SFPF) AND (b) the value is one of the schema's advertised
      // SAPWRITE_INCLUDES enum values (which strict-mode GPT/OpenAI callers sometimes
      // fabricate as a placeholder on DDLS/PROG/DTEL/batch_create, issue #360).
      // Non-enum values (e.g. `indexes` on TABL, `text_symbols` on PROG) are never
      // fabricated by strict-mode enum fillers and indicate caller sub-resource intent,
      // so keep them for Zod to reject instead of retargeting to the whole object.
      // For CLAS and SFPF, `include` always selects a distinct sub-resource (CCDEF/CCIMP/
      // macros/testclasses or XDP layout): preserve any non-empty value so
      // validateSapWriteInput rejects unsupported combinations (delete, MAIN-only surgery,
      // create, wrong include) upfront before any SAP call (null/"" are already stripped).
      if (
        normType !== 'CLAS' &&
        normType !== 'SFPF' &&
        typeof cleaned.include === 'string' &&
        (SAPWRITE_INCLUDES as readonly string[]).includes(cleaned.include)
      ) {
        delete cleaned.include;
      }
      dropInapplicableFunctionProcessing(cleaned, normType === 'FUNC' && action === 'create');
      return {
        ...cleaned,
        type: normType,
        objects: Array.isArray(cleaned.objects)
          ? cleaned.objects.map((obj) => {
              if (typeof obj !== 'object' || obj === null) return obj;
              const item = {
                ...(obj as Record<string, unknown>),
                type: normalizeWriteObjectType(String((obj as Record<string, unknown>).type ?? '')),
              };
              // `objects[]` only ever creates (batch_create), so FUNC alone decides applicability.
              dropInapplicableFunctionProcessing(item, item.type === 'FUNC');
              return item;
            })
          : cleaned.objects,
      };
    }
    case 'SAPActivate':
      return {
        ...cleaned,
        type: cleaned.type === undefined ? undefined : normalizeObjectType(String(cleaned.type ?? '')),
        objects: Array.isArray(cleaned.objects)
          ? cleaned.objects.map((obj) =>
              typeof obj === 'object' && obj !== null
                ? {
                    ...obj,
                    type: normalizeObjectType(String((obj as Record<string, unknown>).type ?? '')),
                  }
                : obj,
            )
          : cleaned.objects,
      };
    case 'SAPNavigate':
      // Strict-schema clients fill in optional fields for unrelated actions (#360).
      // Relations-only controls must not break ordinary navigation or reach its handler.
      if (cleaned.action !== 'relations') {
        delete cleaned.direction;
        delete cleaned.depth;
        delete cleaned.expandPackages;
      }
      // Only normalize `type` (for URL building). Keep `objectType` in slash format
      // (e.g., CLAS/OC) for where-used filtering; normalizing it would lose the subtype.
      return {
        ...cleaned,
        type: cleaned.type === undefined ? undefined : normalizeObjectType(String(cleaned.type ?? '')),
      };
    case 'SAPDiagnose':
      // Empty optional filter selections preserve the ordinary call, including strict-client filler.
      if (Array.isArray(cleaned.filters) && cleaned.filters.length === 0) delete cleaned.filters;
      // Strict-schema clients may supply an empty placeholder on single-object
      // or unrelated actions. An actual empty ATC/syntax batch remains a validation error.
      if (
        Array.isArray(cleaned.objects) &&
        cleaned.objects.length === 0 &&
        (!['atc', 'syntax'].includes(String(cleaned.action)) ||
          cleaned.name !== undefined ||
          cleaned.type !== undefined ||
          cleaned.url !== undefined)
      ) {
        delete cleaned.objects;
      }
      return {
        ...cleaned,
        type: cleaned.type === undefined ? undefined : normalizeObjectType(String(cleaned.type ?? '')),
        objects: Array.isArray(cleaned.objects)
          ? cleaned.objects.map((obj) => {
              if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return obj;
              const item = obj as Record<string, unknown>;
              return {
                ...item,
                type: typeof item.type === 'string' ? normalizeObjectType(item.type.trim()) : item.type,
                name:
                  typeof item.name === 'string'
                    ? item.name.trim().replace(/[a-z]/g, (char) => char.toUpperCase())
                    : item.name,
              };
            })
          : cleaned.objects,
      };
    case 'SAPContext':
      return {
        ...cleaned,
        type: cleaned.type === undefined ? undefined : normalizeObjectType(String(cleaned.type ?? '')),
      };
    case 'SAPTransport':
      // Normalize `type` for SAPTransport actions that route through
      // objectBasePath (e.g. when a future action accepts a slash-form
      // workbench type). Codex review of PR #223 flagged this gap: without
      // normalization, a caller passing `type: 'FUNC/FM'` would slip past the
      // string-typed schema and hit the slash-form throw inside objectBasePath,
      // which is correct as a last-resort fence but not as a friendly error.
      return {
        ...cleaned,
        type: cleaned.type === undefined ? undefined : normalizeObjectType(String(cleaned.type ?? '')),
      };
    default:
      return cleaned;
  }
}

/**
 * Base path for an object type. Returns path prefix without trailing name segment.
 * Exported for tests (Plan A Task 4 — exhaustiveness guard regression test).
 */
export function functionGroupObjectUrl(group: string): string {
  const normalizedGroup = group.trim();
  if (!normalizedGroup) {
    throw new Error('functionGroupObjectUrl requires a function group.');
  }
  return `/sap/bc/adt/functions/groups/${encodeObjectNameSegment(normalizedGroup.toLowerCase())}`;
}

export function functionGroupIncludeObjectUrl(group: string, name: string): string {
  return `${functionGroupObjectUrl(group)}/includes/${encodeObjectNameSegment(name.toLowerCase())}`;
}

export function functionModuleObjectUrl(group: string, name: string): string {
  return `${functionGroupObjectUrl(group)}/fmodules/${encodeObjectNameSegment(name.toLowerCase())}`;
}

export function objectBasePath(type: string): string {
  if (normalizeObjectType(type) === 'SHLP') {
    throw new Error('SHLP has a specialized metadata reader; generic source URLs and operations are unsupported.');
  }
  if (Object.hasOwn(SDO_REGISTRY, type)) return `${SDO_REGISTRY[type as keyof typeof SDO_REGISTRY].href}/`;
  switch (type) {
    case 'SMBC':
      return '/sap/bc/adt/bct/smbctyp/';
    case 'PROG':
      return '/sap/bc/adt/programs/programs/';
    case 'REPT':
      return '/sap/bc/adt/textelements/programs/';
    case 'CLAS':
      return '/sap/bc/adt/oo/classes/';
    case 'INTF':
      return '/sap/bc/adt/oo/interfaces/';
    case 'FUNC':
      // Codex review of PR #223 follow-up: function modules cannot be
      // addressed with a single base path — they live at
      // /sap/bc/adt/functions/groups/{group}/fmodules/{fm} and require the
      // parent function group. Returning the group prefix for FUNC was the
      // pre-PR behaviour and silently mis-routed a real ADT search result
      // `{ type: "FUGR/FF", name: "BAPI_USER_GETLIST" }` (which now
      // canonicalises to FUNC) to /functions/groups/BAPI_USER_GETLIST. Throw
      // so generic URL builders (SAPActivate / SAPDiagnose / SAPTransport via
      // objectUrlForType) fail loudly. SAPRead and SAPNavigate handle FUNC
      // through dedicated `case 'FUNC'` branches that take a `group` arg and
      // build the correct URL via client.getFunction(group, name) — those
      // paths do not call objectBasePath and remain unaffected.
      throw new Error(
        `objectBasePath: type 'FUNC' (function module) cannot be resolved to a ` +
          `single base path — it requires the parent function group via ` +
          `client.getFunction(group, name) or an explicit /sap/bc/adt/functions/` +
          `groups/{group}/fmodules/{name} URI. Caller must take the FUNC-aware ` +
          `path and resolve the function group first. See PR #223 codex follow-up.`,
      );
    case 'INCL':
      return '/sap/bc/adt/programs/includes/';
    case 'FUGR':
      return '/sap/bc/adt/functions/groups/';
    case 'DDLS':
      return '/sap/bc/adt/ddic/ddl/sources/';
    case 'DCLS':
      return '/sap/bc/adt/acm/dcl/sources/';
    case 'BDEF':
      return '/sap/bc/adt/bo/behaviordefinitions/';
    case 'SRVD':
      return '/sap/bc/adt/ddic/srvd/sources/';
    case 'DDLX':
      return '/sap/bc/adt/ddic/ddlx/sources/';
    case 'SRVB':
      return '/sap/bc/adt/businessservices/bindings/';
    case 'TABL':
    case 'TABL/DT':
      // Bare TABL defaults to transparent table. For reads, callers should use
      // AdtClient.resolveTablObjectUrl(name) which falls back to /structures/ on 404.
      return '/sap/bc/adt/ddic/tables/';
    case 'TABL/DTT':
      return '/sap/bc/adt/ddic/db/settings/';
    case 'TABL/DS':
      // DDIC structures only route through this collection; see follow-up to #285.
      return '/sap/bc/adt/ddic/structures/';
    case 'DOMA':
      return '/sap/bc/adt/ddic/domains/';
    case 'DTEL':
      return '/sap/bc/adt/ddic/dataelements/';
    case 'TTYP':
      // DDIC table types. Live a4h 758 + 816 confirm GET/POST/DELETE here; XML-metadata
      // (no source/main). docs/research/abap-types/types/ttyp.md.
      return '/sap/bc/adt/ddic/tabletypes/';
    case 'ENQU':
      // DDIC lock objects: XML metadata, no source/main. Live 8.16: docs/research/abap-types/types/enqu.md.
      return '/sap/bc/adt/ddic/lockobjects/sources/';
    case 'ENHO':
      // BAdI enhancement implementations (XHB), the only writable ENHO subtype. SAPRead routes
      // XHH/XH itself (src/adt/enhancements.ts). docs/research/abap-types/types/enho.md.
      return '/sap/bc/adt/enhancements/enhoxhb/';
    case 'MSAG':
      return '/sap/bc/adt/messageclass/';
    case 'DEVC':
      return '/sap/bc/adt/packages/';
    case 'TRAN':
      // VIT generic-object endpoint. The 'trant' infix is the ADT workbench type
      // for transactions; live a4h + npl 2026-05-08 confirm GET with this prefix
      // returns 200 for SE38/SU01.
      return '/sap/bc/adt/vit/wb/object_type/trant/object_name/';
    case 'VIEW':
      // VIT generic-object endpoint for DDIC views. /sap/bc/adt/ddic/views/
      // returns HTTP 500 on a4h + npl (verified 2026-05-08); only the VIT URL
      // works. Without this case, VIEW reads silently fell through to
      // /programs/programs/ — see docs/research/abap-types/types/view.md.
      return '/sap/bc/adt/vit/wb/object_type/viewdv/object_name/';
    case 'SKTD':
      return '/sap/bc/adt/documentation/ktd/documents/';
    case 'SOD1':
      // API packages; Eclipse ADT 3.60 on 8.16. docs/research/abap-types/types/sod1.md.
      return '/sap/bc/adt/aps/com/sod1/';
    case 'SOD2':
      // API package assignments; Eclipse ADT 3.60 on 8.16. docs/research/abap-types/types/sod2.md.
      return '/sap/bc/adt/aps/com/sod2/';
    default:
      // Exhaustiveness guard: canonical types in KNOWN_BASE_TYPES MUST have a
      // switch case — that catches the silent-fallthrough bug class (VIEW pre-PR).
      if (KNOWN_BASE_TYPES.has(type)) {
        throw new Error(
          `objectBasePath: canonical type '${type}' is in KNOWN_BASE_TYPES but ` +
            `has no switch case. Add a case here or remove it from KNOWN_BASE_TYPES. ` +
            `See docs/plans/completed/2026-05-08-audit-purge-invented-adt-types.md.`,
        );
      }
      // Slash-form guard: a normalized slash code (e.g. 'FUNC/FM', 'CLAS/LI',
      // 'VIEW/V', 'TRAN/O') must NEVER reach here. If it did, normalizeObjectType
      // failed to map it and we'd silently route the request to the program
      // endpoint. Tools like SAPNavigate/SAPActivate/SAPDiagnose/SAPTransport
      // accept `type: string` (no enum), so the schema layer can't catch this
      // for them — only this guard can. Throw with a hint pointing at the
      // citation guard so the contributor adds the alias correctly. Codex
      // review of PR #223 caught that the previous default-fallback could
      // still silently route removed aliases via these non-enum tools.
      if (type.includes('/')) {
        throw new Error(
          `objectBasePath: refusing to build URL for slash-form type '${type}' — ` +
            `this normally indicates an invented or unmapped ADT slash code. Add ` +
            `it to SLASH_TYPE_MAP + SLASH_TYPE_EVIDENCE (with a research entry) ` +
            `if it is real, or correct the caller. See ` +
            `docs/plans/completed/2026-05-08-audit-purge-invented-adt-types.md and ` +
            `tests/unit/handlers/slash-type-map.test.ts.`,
        );
      }
      // Unknown raw inputs (no slash, not canonical) fall through to the
      // program path so legacy callers like inferObjectType keep working.
      return '/sap/bc/adt/programs/programs/';
  }
}

/** Map object type + name to the ADT object URL used by CRUD/DevTools/etc. Name is URI-encoded. */
export function objectUrlForType(type: string, name: string): string {
  if (isServerDrivenObjectType(type)) return serverDrivenObjectUrl(type, name);
  // KTD and API catalog objects use lowercase names in their verified ADT paths.
  const effectiveName = ['SKTD', 'SOD1', 'SOD2'].includes(type) ? name.toLowerCase() : name;
  return `${objectBasePath(type)}${encodeObjectNameSegment(effectiveName)}`;
}

/** Infer SAP object type from naming conventions. Returns empty string if type cannot be determined. */
export function inferObjectType(name: string): string {
  const upper = name.toUpperCase();
  if (upper.startsWith('IF_') || upper.startsWith('ZIF_') || upper.startsWith('YIF_')) return 'INTF';
  if (upper.startsWith('CL_') || upper.startsWith('ZCL_') || upper.startsWith('YCL_')) return 'CLAS';
  if (upper.startsWith('CX_') || upper.startsWith('ZCX_') || upper.startsWith('YCX_')) return 'CLAS';
  return '';
}

/** Get the source URL for an object (appends /source/main) */
export function sourceUrlForType(type: string, name: string): string {
  return `${objectUrlForType(type, name)}/source/main`;
}

export type ClassWriteInclude = 'definitions' | 'implementations' | 'macros' | 'testclasses';
export const CLASS_WRITE_INCLUDES: readonly ClassWriteInclude[] = [
  'definitions',
  'implementations',
  'macros',
  'testclasses',
];

/** SAPWrite include values: the CLAS local includes plus `layout` (SFPF XDP layout, action=update). */
export const SAPWRITE_INCLUDES = [...CLASS_WRITE_INCLUDES, 'layout'] as const;

/** SAPRead types whose include accepts a fixed value set (DDLS is handled in schemas.ts). */
export const SAPREAD_TYPE_INCLUDES: Readonly<Record<string, readonly string[]>> = {
  SRVB: ['service_info'],
  SFPF: ['layout', 'schema'],
};

/** Why a SAPWrite include does not fit type/action: include=layout is the SFPF XDP upload, all others are CLAS includes. */
export function sapWriteIncludeError(type: string | undefined, action: string, include: string): string | undefined {
  const fits = include === 'layout' ? type === 'SFPF' && action === 'update' : type === 'CLAS';
  return fits
    ? undefined
    : 'SAPWrite include is only supported for type="CLAS", or include="layout" with type="SFPF" and action="update".';
}

/** Get a CLAS include URL (definitions/implementations/macros/testclasses) */
export function classIncludeUrl(name: string, include: ClassWriteInclude): string {
  return `/sap/bc/adt/oo/classes/${encodeObjectNameSegment(name)}/includes/${include}`;
}

export function normalizeClassWriteInclude(include: unknown): ClassWriteInclude | undefined {
  if (typeof include !== 'string') return undefined;
  const normalized = include.toLowerCase() as ClassWriteInclude;
  return CLASS_WRITE_INCLUDES.includes(normalized) ? normalized : undefined;
}

/**
 * Auto-detect which class include a method specifier targets, based on the
 * local-class prefix on the LHS of `<localclass>~<method>`. Used by method-level
 * reads and `edit_method` so callers can pass `lhc_project~approve_project` and
 * have ARC-1 transparently route to `/includes/implementations` instead of
 * `/source/main`.
 *
 * Prefix → include mapping (intentionally narrow; extend via explicit
 * `include` parameter when a code-base uses other conventions):
 *   - `lhc_*`  → implementations (RAP behavior pool handler classes)
 *   - `lcl_*`  → implementations (local helper classes)
 *   - `ltc_*`  → testclasses    (ABAP Unit local test classes)
 *
 * Returns `undefined` for:
 *   - Specifiers with no `~` (route to MAIN)
 *   - Global-interface methods like `zif_order~create`, `if_oo_adt_classrun~main`
 *     (route to MAIN — the impl lives in a global class)
 *   - `lif_*` local interfaces (interfaces only declare methods — there's no
 *     impl in CCDEF; an `lhc_*`/`lcl_*` class implements them and the call
 *     site uses that class's prefix instead)
 */
export function detectLocalHandlerInclude(method: string): ClassWriteInclude | undefined {
  if (!method.includes('~')) return undefined;
  const lhs = method.slice(0, method.indexOf('~')).trim().toLowerCase();
  if (/^(lhc|lcl)_/.test(lhs)) return 'implementations';
  if (/^ltc_/.test(lhs)) return 'testclasses';
  return undefined;
}
