/**
 * Private registry of ARC-1's own fixed data reads.
 *
 * Some features read SAP tables with statements ARC-1 builds itself: repository lookup,
 * class hierarchy, transaction enrichment, BOR method resolution, authorization-trace decoding and stored text.
 * They are declared here so that code, tests and operator documentation cannot drift apart, and so
 * that "which feature breaks if I block this table?" has one answer.
 *
 * This registry is NOT a bypass. Every entry still goes through the same
 * `checkOperation(Query|FreeSQL)` capability gate, the same caller scopes, and the same data-source
 * blocklist, in that order. The replacement-lineage entry is the fixed catalog read
 * that implements the policy itself: it checks direct catalog blocks without recursive lineage. There is deliberately no `internal=true` argument, no caller-settable
 * flag, and nothing here is reachable from an MCP tool schema — blocking a table listed below really
 * does disable the feature that reads it, which is the intended, documented behaviour.
 *
 * Criticality drives model feedback:
 * - `core`     the feature cannot produce a correct answer without the source, so it must fail with
 *              an actionable reason (and an alternative where one exists);
 * - `optional` the feature degrades to a still-correct but less complete answer, so it must return
 *              its data WITH an explicit warning. Silently swallowing the policy error would let the
 *              model infer success from an incomplete result, which is the failure mode this
 *              registry exists to prevent.
 */

import { canonicalDataSourceNames, DataSourceNameError } from './data-source-name.js';
import type { DataSourcePolicyError } from './data-source-policy.js';

export type InternalDataOperationId =
  | 'replacement_lineage'
  | 'tadir_lookup_db'
  | 'tran_program_enrichment'
  | 'class_hierarchy'
  | 'interface_implementers'
  | 'bor_method_lookup'
  | 'authorization_trace'
  | 'stored_text'
  | 'application_log';

export interface InternalDataOperation {
  /** Exact canonical sources this server-owned operation reads; none for an SAP service with unknown tables. */
  readonly sources: readonly string[];
  /** The user-facing feature that depends on it. */
  readonly consumer: string;
  readonly criticality: 'core' | 'optional';
  /** Model-facing guidance used when the policy denies the read. */
  readonly guidance: string;
}

export const INTERNAL_DATA_OPERATIONS: Record<InternalDataOperationId, InternalDataOperation> = {
  replacement_lineage: {
    sources: ['DD02L', 'DDLDEPENDENCY'],
    consumer: 'Data-source policy replacement lineage',
    criticality: 'core',
    guidance:
      'The policy needs both catalog tables to prove replacement lineage. Keep data access disabled if these metadata reads are not permitted.',
  },
  tadir_lookup_db: {
    sources: ['TADIR'],
    consumer: 'SAPSearch(searchType="tadir_lookup", source="db"|"both")',
    criticality: 'core',
    guidance:
      'Retry with source="adt", which uses the ADT information system instead of TADIR. ' +
      'Note the ADT path cannot see orphan/ghost TADIR rows, so a "db"/"both" split-brain check is not possible while TADIR is blocked.',
  },
  tran_program_enrichment: {
    sources: ['TSTC'],
    consumer: 'SAPRead(type="TRAN") program-name enrichment',
    criticality: 'optional',
    guidance:
      'Transaction metadata is returned without the program name; read the transaction in SAP GUI (SE93) for it.',
  },
  class_hierarchy: {
    sources: ['SEOMETAREL'],
    consumer: 'SAPNavigate(action="hierarchy")',
    criticality: 'core',
    guidance:
      'Class hierarchy is derived from SEOMETAREL and has no alternative source in ARC-1. ' +
      'Use SAPRead(type="CLAS", grep="INTERFACES|INHERITING") on the class MAIN source for declarations, not a complete subclass list.',
  },
  interface_implementers: {
    sources: ['SEOMETAREL'],
    consumer: 'SAPNavigate.references / SAPContext.usages interface-implementer augmentation',
    criticality: 'optional',
    guidance:
      'The native SAP where-used result is returned, but the list of classes implementing this interface may be incomplete.',
  },
  bor_method_lookup: {
    sources: ['SWOTLV'],
    consumer: 'SAPRead(type="SOBJ") BOR method catalogue and implementation lookup',
    criticality: 'core',
    guidance:
      'BOR method resolution requires SWOTLV and has no alternative source in ARC-1. Inspect the object type in SAP GUI (SWO1) instead.',
  },
  authorization_trace: {
    sources: ['SUAUTHVALTRC', 'TOBJ'],
    consumer: 'SAPDiagnose(action="authorization_trace")',
    criticality: 'core',
    guidance:
      'The authorization trace needs SUAUTHVALTRC for the trace rows and TOBJ to decode field names. ' +
      'Both are required: returning positional values without their field names would be ambiguous and misleading, so the action is denied rather than partially answered.',
  },
  stored_text: {
    sources: ['STXH', 'STXL', 'TTXOB', 'TTXID', 'T002'],
    consumer: 'SAPQuery(action="long_text")',
    criticality: 'core',
    guidance:
      'Classic stored text requires STXH/STXL and the TTXOB/TTXID/T002 configuration. ' +
      'Use an application-specific released API when these reads are not permitted; do not bypass the policy with RFC, helpers, or free SQL.',
  },
  application_log: {
    sources: [],
    consumer: 'SAPQuery(action="application_log")',
    criticality: 'core',
    guidance: 'Keep the policy in place and inspect the log in SAP (SLG1).',
  },
};

/** Every distinct source ARC-1 reads for its own features, for docs and operator tooling. */
export function internalDataSources(): string[] {
  return [...new Set(Object.values(INTERNAL_DATA_OPERATIONS).flatMap((op) => [...op.sources]))].sort();
}

/** Registry entries a configured blocklist disables. Without a table list, any active blocklist does. */
export function internalOperationsBlockedBy(
  blockedDataSources: readonly string[],
): Array<{ id: InternalDataOperationId; operation: InternalDataOperation; blocked: string[] }> {
  let blocked: Set<string>;
  try {
    blocked = new Set(canonicalDataSourceNames(blockedDataSources));
  } catch (error) {
    if (!(error instanceof DataSourceNameError)) throw error;
    // Invalid programmatic configuration blocks every operation. Let the guard report the
    // invalid rule through its normal audit and redaction path, without claiming a match.
    return Object.entries(INTERNAL_DATA_OPERATIONS).map(([id, operation]) => ({
      id: id as InternalDataOperationId,
      operation,
      blocked: [],
    }));
  }
  const hits: Array<{ id: InternalDataOperationId; operation: InternalDataOperation; blocked: string[] }> = [];
  for (const [id, operation] of Object.entries(INTERNAL_DATA_OPERATIONS)) {
    const matched = operation.sources.filter((source) => blocked.has(source));
    if (matched.length > 0 || (operation.sources.length === 0 && blocked.size > 0)) {
      hits.push({ id: id as InternalDataOperationId, operation, blocked: matched });
    }
  }
  return hits;
}

/**
 * Model-facing explanation for a denied internal read.
 *
 * Takes the error, not its text, so the policy part always honours `ARC1_MINIMAL_ERRORS`. The added
 * guidance names only the operation's documented sources, never a configured rule or variable.
 */
export function internalOperationDenial(
  id: InternalDataOperationId,
  error: DataSourcePolicyError,
  minimalErrors: boolean,
): string {
  const operation = INTERNAL_DATA_OPERATIONS[id];
  return `${error.clientMessage(minimalErrors)}\n\nAffected: ${operation.consumer}. ${operation.guidance}`;
}

/**
 * Warning appended to a degraded-but-correct result when an optional internal read is denied.
 * `reason` must be stable caller-authored text (normally an error code), never caught policy or
 * backend text: warnings bypass `ARC1_MINIMAL_ERRORS`.
 */
export function internalOperationWarning(id: InternalDataOperationId, reason: string): string {
  const operation = INTERNAL_DATA_OPERATIONS[id];
  return `Incomplete result: ${operation.consumer} could not read ${operation.sources.join(' / ')}. ${operation.guidance} (${reason})`;
}
