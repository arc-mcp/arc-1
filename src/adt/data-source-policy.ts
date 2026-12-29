/** Experimental exact-name data-source blocklist and live CDS-lineage evaluation. */

import { randomBytes } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import type { DataSourcePolicyDecisionEvent } from '../server/audit.js';
import { logger } from '../server/logger.js';
import type { SourceReadResult } from './client.js';
import {
  asciiTrim,
  canonicalDataSourceName,
  DataSourceNameError,
  dataSourcePolicyFingerprint,
} from './data-source-name.js';
import { AdtApiError, AdtNetworkError, AdtSafetyError } from './errors.js';
import { INTERNAL_DATA_OPERATIONS } from './internal-data-operations.js';
import {
  analyzeSqlDataSources,
  IMPLICIT_DATA_FUNCTIONS,
  TABLE_INDEPENDENT_SQL_FUNCTIONS,
} from './sql-source-analyzer.js';

const MAX_GRAPH_XML_CHARS = 5_000_000;
const MAX_GRAPH_DEPTH = 64;
const MAX_GRAPH_NODES = 1_000;
const MAX_DIRECT_SOURCES = 64;
const MAX_REPLACEMENT_SOURCES = 256;
const MAX_RESOLUTION_ROOTS = 64;
const MAX_ACTIVE_DDL_SOURCES = 64;
const MAX_ACTIVE_DDL_SOURCE_CHARS = 1_000_000;
const EXTENDED_VIEW_REL = 'http://www.sap.com/adt/relations/ddic/ddl/extendedView';
const IMPLICIT_DATA_IDENTIFIER = new RegExp(`\\b(?:${[...IMPLICIT_DATA_FUNCTIONS].join('|')})\\b`, 'i');
const CDS_TABLE_INDEPENDENT_CALLS = new Set([
  ...TABLE_INDEPENDENT_SQL_FUNCTIONS,
  'CAST',
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'CHAR',
  'STRING',
  'NUMC',
  'CUKY',
  'CURR',
  'DATS',
  'DATN',
  'TIMS',
  'TIMN',
  'DEC',
  'DF16_DEC',
  'DF34_DEC',
  'QUAN',
  'RAW',
  'RAWSTRING',
  'SSTRING',
  'INT1',
  'INT2',
  'INT4',
  'INT8',
  'FLTP',
  'UTCLONG',
  'CLNT',
  'LANG',
  'UNIT',
  'IN',
  'EXISTS',
  // Parenthesized CDS conditions, CASE branches and join groups are syntax, not callable functions.
  'WHEN',
  'THEN',
  'ELSE',
  'WHERE',
  'HAVING',
  'AND',
  'OR',
  'NOT',
  'ON',
  'JOIN',
  'ALL',
  'UNION',
  'EXCEPT',
  'INTERSECT',
]);

/** Preserve token positions and replace each literal with a scalar placeholder for annotation parsing. */
function executableDdlText(source: string): string {
  const chars = source.split('');
  const mask = (index: number) => {
    if (chars[index] !== '\n' && chars[index] !== '\r') chars[index] = ' ';
  };
  for (let i = 0; i < source.length; ) {
    if (source.startsWith('//', i) || source.startsWith('--', i)) {
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') mask(i++);
      continue;
    }
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new DataSourceLineageError('active DDLS source has an unterminated comment');
      while (i < end + 2) mask(i++);
      continue;
    }
    if (source[i] === "'") {
      chars[i++] = '0';
      let closed = false;
      while (i < source.length) {
        if (source[i] === "'") {
          mask(i++);
          if (source[i] === "'") {
            mask(i++);
            continue;
          }
          closed = true;
          break;
        }
        mask(i++);
      }
      if (!closed) throw new DataSourceLineageError('active DDLS source has an unterminated literal');
      continue;
    }
    i += 1;
  }
  return chars.join('');
}

/** Locate the view declaration after leading annotations without parsing or rewriting its SELECT. */
function activeViewDeclaration(text: string): RegExpExecArray | null {
  const annotation = /\s*@\s*[A-Za-z_][\w/]*(?:\s*\.\s*[A-Za-z_][\w/]*)*(?:\s*:\s*)?/y;
  const scalar = /(?:#[\w.]+|true\b|false\b|[+-]?\d+(?:\.\d+)?)/iy;
  let offset = 0;
  for (;;) {
    annotation.lastIndex = offset;
    const entry = annotation.exec(text);
    if (!entry) break;
    offset = annotation.lastIndex;
    if (!entry[0].trimEnd().endsWith(':')) continue;
    if (text[offset] === '{' || text[offset] === '[') {
      // CDS annotation records and arrays can nest across lines. Comments and literals are already masked.
      const closing: string[] = [];
      do {
        const char = text[offset++];
        if (char === '{' || char === '[') closing.push(char === '{' ? '}' : ']');
        else if ((char === '}' || char === ']') && closing.pop() !== char) return null;
      } while (closing.length && offset < text.length);
      if (closing.length) return null;
    } else {
      scalar.lastIndex = offset;
      if (!scalar.test(text)) return null;
      offset = scalar.lastIndex;
    }
  }
  const declaration =
    /\s*(?:define\s+)?(?:writable\s+)?(?:root\s+)?view\s+(?:entity\s+)?([A-Za-z0-9_/$]+)(?:\s*(\()|(?=\s+(?:as|with|provider)\b))/iy;
  declaration.lastIndex = offset;
  return declaration.exec(text);
}

const graphParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  isArray: (name) => name === 'elementInfo' || name === 'entry',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
});

class DataSourceLineageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataSourceLineageError';
  }
}

/**
 * Stable, distinct client-facing outcomes.
 *
 * - `DATA_SOURCE_BLOCKED`      an exact configured rule matched.
 * - `DATA_POLICY_UNAVAILABLE`  SAP cannot expose metadata required to enforce the policy safely.
 * - `DATA_LINEAGE_UNRESOLVED`  SAP metadata/identity/graph/replacement lineage could not be proven.
 * - `DATA_SQL_UNSUPPORTED`     the caller's SQL is outside the strict accepted grammar.
 *
 * They stay distinguishable on purpose: a model that cannot tell "blocked by policy" from "SQL not
 * supported" cannot self-correct. That does permit coarse membership probing, which is a documented,
 * deliberate trade rather than an oversight.
 */
export type DataSourcePolicyErrorCode =
  'DATA_SOURCE_BLOCKED' | 'DATA_POLICY_UNAVAILABLE' | 'DATA_LINEAGE_UNRESOLVED' | 'DATA_SQL_UNSUPPORTED';

/** Opaque, bounded, non-secret correlation id shared by the client error and the audit record. */
export function newDecisionId(): string {
  return `dsp_${randomBytes(8).toString('hex')}`;
}

export class DataSourcePolicyError extends AdtSafetyError {
  readonly decisionId: string;
  readonly matchedSource?: string;
  readonly reason: string;
  /** Always false: the requested data query has not run; metadata reads may have run. */
  readonly executed = false;

  constructor(
    readonly code: DataSourcePolicyErrorCode,
    readonly directSource: string,
    readonly sourcePath: string[],
    reason: string,
    options: { decisionId?: string; matchedSource?: string } = {},
  ) {
    const path = sourcePath.length > 0 ? sourcePath.join(' -> ') : directSource;
    const decisionId = options.decisionId ?? newDecisionId();
    const operatorAction =
      code === 'DATA_POLICY_UNAVAILABLE'
        ? 'Keep data access disabled until this target can supply the required catalog metadata. Clearing SAP_BLOCKED_DATA_SOURCES leaves every otherwise authorized source eligible and requires security approval.'
        : 'Use a permitted static source, or change SAP_BLOCKED_DATA_SOURCES only after security review.';
    super(
      `${code}: request denied before data execution (executed=false, decisionId=${decisionId}). ` +
        `Source path: ${path}. Reason: ${reason}. ` +
        `Operator action: ${operatorAction}`,
    );
    this.name = 'DataSourcePolicyError';
    this.decisionId = decisionId;
    this.reason = reason;
    if (options.matchedSource) this.matchedSource = options.matchedSource;
  }

  /**
   * Client-facing text.
   *
   * `ARC1_MINIMAL_ERRORS` is a CLIENT DISCLOSURE control only: it removes the direct root, the
   * matched rule, the dependency path and the configuration variable name, keeping just enough for
   * the model to act (stable code, executed=false, decision id, and a safe alternative). It does not
   * change the decision and does not reduce what the audit event records.
   *
   * The four codes stay distinguishable even in minimal mode, which does permit coarse membership
   * probing. That is a deliberate, documented trade: a model that cannot tell "blocked by policy"
   * from "SQL not supported" cannot correct itself.
   */
  clientMessage(minimalErrors: boolean): string {
    if (!minimalErrors) return this.message;
    return (
      `${this.code}: the request was denied by the administrator's data-source policy before the requested SAP ` +
      `data query was executed (executed=false, decisionId=${this.decisionId}). ` +
      `${this.safeAlternative()} Details are recorded in the server audit log; ask an operator to ` +
      'correlate the decision id.'
    );
  }

  /** Guidance that does not reveal policy-sensitive names. */
  private safeAlternative(): string {
    switch (this.code) {
      case 'DATA_SQL_UNSUPPORTED':
        return 'Rewrite the request as one complete static SELECT/WITH without comments, host expressions or dynamic sources, or use the structured SAPRead(type="TABLE_QUERY") parameters.';
      case 'DATA_POLICY_UNAVAILABLE':
        return 'This SAP target did not supply the metadata the policy needs. Retrying unchanged will be denied; ask an operator.';
      case 'DATA_LINEAGE_UNRESOLVED':
        return 'Query a source whose lineage ARC-1 can resolve, or use the structured SAPRead(type="TABLE_QUERY") parameters.';
      default:
        return 'Use a different data source.';
    }
  }
}

/**
 * SQL node kinds from SAP_BASIS 750/758/816 captures. View-entity and projection kinds are verified
 * on 758 SP02 and 816 SP01 (#912), not 750.
 * Anything outside this set inside a SQL branch fails closed.
 */
const CDS_VIEW_KINDS = ['CDS_VIEW', 'CDS_VIEW_ENTITY', 'CDS_PROJECTION_VIEW'] as const;
export const SQL_NODE_KINDS = [...CDS_VIEW_KINDS, 'TABLE', 'CDS_TABLE_FUNCTION'] as const;
export type SqlNodeKind = (typeof SQL_NODE_KINDS)[number] | 'TABLE_ENTITY';

// SAP emits these operands without a repository identity. NODE_NAME is only a display label.
const SET_OPERAND_LABELS = new Map([
  ['SELECT', 'SELECT'],
  ['UNION', 'UNION'],
  ['UNION_ALL', 'UNION ALL'],
  ['EXCEPT', 'EXCEPT'],
  ['INTERSECT', 'INTERSECT'],
]);
type SetOperandLayout = 'flat' | 'binary';
const SET_OPERAND_LAYOUTS: Partial<Record<SqlNodeKind, SetOperandLayout>> = {
  CDS_VIEW: 'flat',
  CDS_VIEW_ENTITY: 'binary',
};

/** Internal proof request; an empty TYPE is never an authorization. */
class TableEntityCandidate extends DataSourceLineageError {
  constructor(readonly entity: string) {
    super(`CDS dependency graph node ${entity} is missing TYPE; active table-entity proof is required`);
  }
}

/**
 * The EXACT auxiliary chain SAP emits for access-control metadata, verified live on 758/816 for the
 * released standard view I_BUSINESSPARTNER:
 *
 *   RELATED_OBJECTS_TREE -> RELATED_OBJECTS_ENTRY -> DCLS_OBJECT_LIST -> DCLS/DL leaf
 *
 * These carry no application data, so they are validated and then dropped from lineage. Matching is
 * on the exact TYPE value and exact nesting — never on a name merely containing "RELATED" or "DCLS",
 * which would let an attacker-shaped subtree hide a real data source.
 */
const AUXILIARY_CHILD_KIND: Record<string, string> = {
  RELATED_OBJECTS_TREE: 'RELATED_OBJECTS_ENTRY',
  RELATED_OBJECTS_ENTRY: 'DCLS_OBJECT_LIST',
  DCLS_OBJECT_LIST: 'DCLS_OBJECT',
};

/** adtcore:type of the terminal access-control object; it legitimately carries no properties. */
const DCL_OBJECT_ADTCORE_TYPE = 'DCLS/DL';

export interface CdsDependencyNode {
  name: string;
  aliases: string[];
  kind: SqlNodeKind;
  /** Exact DDLS identity from this graph node's own ADT URI, when SAP supplies one. */
  ddlSource?: string;
  /** Declared CDS entity from the graph's ENTITY_NAME, distinct from the DDLS and generated SQL view. */
  entityName?: string;
  relation?: string;
  databaseExists?: boolean;
  /** Active-source inspection refuses a view with unproven access-control dependencies. */
  accessControlled: boolean;
  children: CdsDependencyNode[];
}

export type ResolvedDirectDataSource =
  | { kind: 'table'; name: string }
  | { kind: 'cds'; name: string; ddlSource: string }
  | { kind: 'classic-view' | 'structure' | 'unknown'; name: string };

export interface DataSourcePolicyResolver {
  resolveDirectSource(name: string): Promise<ResolvedDirectDataSource>;
  readTableReplacement(name: string): Promise<TableReplacement | PhysicalTableContainer | undefined>;
  readCdsDependencyGraph(ddlSource: string): Promise<CdsDependencyNode>;
}

export interface DataSourcePolicyBackend {
  searchObject(
    name: string,
    maxResults: number,
  ): Promise<Array<{ objectName: string; objectType: string; uri: string }>>;
  readTableReplacement(name: string): Promise<TableReplacement | PhysicalTableContainer | undefined>;
  dependencyGraphAccept(): string | undefined;
  readDependencyGraph(path: string, accept: string): Promise<string>;
  readActiveDdlMetadata(name: string): Promise<string>;
  readActiveDdlSource(name: string): Promise<Pick<SourceReadResult, 'statusCode' | 'source'>>;
}

/** Keep the denial and its audit event on the same decision ID, even without SAP metadata. */
function denyDataRequest(
  error: DataSourcePolicyError,
  evidence: Pick<
    DataSourcePolicyDecisionEvent,
    'directRoots' | 'policyFingerprint' | 'metadataRequests' | 'graphNodes' | 'durationMs'
  >,
): never {
  logger.emitAudit({
    timestamp: new Date().toISOString(),
    level: 'warn',
    event: 'data_source_policy_decision',
    decision: 'deny',
    decisionId: error.decisionId,
    code: error.code,
    executed: false,
    ...(error.matchedSource ? { matchedSource: error.matchedSource } : {}),
    ...(error.sourcePath.length > 0 ? { sourcePath: error.sourcePath } : {}),
    reason: error.reason,
    ...evidence,
  });
  throw error;
}

/** Native service exits may read custom persistence. There is no fixed table root to evaluate. */
export function enforceApplicationLogPolicy(blockedSources: readonly string[]): void {
  if (blockedSources.length === 0) return;
  const started = Date.now();
  const reason = `${INTERNAL_DATA_OPERATIONS.application_log.consumer} has no provable table lineage through the native service`;
  denyDataRequest(new DataSourcePolicyError('DATA_LINEAGE_UNRESOLVED', 'UNKNOWN', [], reason), {
    directRoots: [],
    policyFingerprint: dataSourcePolicyFingerprint(blockedSources),
    metadataRequests: 0,
    graphNodes: 0,
    durationMs: Date.now() - started,
  });
}

/** Request-scoped adapter from ADT metadata reads to the pure lineage evaluator. */
export class DataSourceBlocklistGuard {
  /** Per-decision instrumentation. The guard is constructed per logical request and never reused. */
  private metadataRequests = 0;
  private graphNodes = 0;
  private readonly inspectedDdlSources = new Map<string, string>();

  constructor(
    private readonly blockedSources: string[],
    private readonly backend: DataSourcePolicyBackend,
  ) {}

  /**
   * Run one policy decision and record exactly one audit event for it, allow or deny.
   *
   * The audit record is the protected copy: it always carries the complete normalized decision, so
   * an operator can reconstruct a denial even when the client was told almost nothing.
   */
  private async decide(
    directRootsHint: string[],
    run: (recordDirectRoots: (roots: string[]) => void) => Promise<string[]>,
  ): Promise<void> {
    const decisionId = newDecisionId();
    const started = Date.now();
    const fingerprint = dataSourcePolicyFingerprint(this.blockedSources);
    let directRoots = directRootsHint;
    try {
      directRoots = await run((roots) => {
        directRoots = roots;
      });
      logger.emitAudit({
        timestamp: new Date().toISOString(),
        level: 'info',
        event: 'data_source_policy_decision',
        decision: 'allow',
        decisionId,
        directRoots,
        policyFingerprint: fingerprint,
        metadataRequests: this.metadataRequests,
        graphNodes: this.graphNodes,
        durationMs: Date.now() - started,
      });
    } catch (error) {
      if (!(error instanceof DataSourcePolicyError)) {
        // Unexpected failures still deny (fail closed), but the client only ever sees a generic,
        // redacted reason. Log the real error here so a genuine defect cannot hide behind
        // "lineage could not be proven" with no diagnostic anywhere.
        logger.error(
          `data-source policy decision ${decisionId} failed unexpectedly: ${
            error instanceof Error ? `${error.name}: ${error.message}` : String(error)
          }`,
        );
      }
      const policyError =
        error instanceof DataSourcePolicyError
          ? error
          : new DataSourcePolicyError(
              'DATA_LINEAGE_UNRESOLVED',
              directRoots[0] ?? 'UNKNOWN',
              [],
              safeLineageFailureReason(error),
              { decisionId },
            );
      denyDataRequest(policyError, {
        directRoots,
        policyFingerprint: fingerprint,
        metadataRequests: this.metadataRequests,
        graphNodes: this.graphNodes,
        durationMs: Date.now() - started,
      });
    }
  }

  async enforceTableContents(tableName: string, sqlFilter?: string): Promise<void> {
    if (this.blockedSources.length === 0) return;
    if (!sqlFilter?.trim()) return this.enforceSources([tableName]);

    // A filtered DDIC preview is refused whatever the table is, but a directly blocked table still
    // reports as blocked so the operator sees the real reason.
    await this.decide([tableName], async () => {
      const source = canonicalDataSourceName(tableName, 'TABLE_CONTENTS table name');
      // Canonicalize the configured list here too. resolveConfig() already stores canonical entries,
      // but enforceBlockedDataSources() re-normalizes defensively and this branch must not be the one
      // place that trusts its input shape.
      const blocked = this.blockedSources.map((name) => canonicalDataSourceName(name));
      if (blocked.includes(source)) {
        throw new DataSourcePolicyError(
          'DATA_SOURCE_BLOCKED',
          source,
          [source],
          `exact source ${source} matches the configured blocklist`,
          {
            matchedSource: source,
          },
        );
      }
      throw new DataSourcePolicyError(
        'DATA_SQL_UNSUPPORTED',
        source,
        [source],
        'the TABLE_CONTENTS sqlFilter condition language is outside the strict analyzed subset; use the structured TABLE_QUERY where/columns parameters instead',
      );
    });
  }

  /**
   * Authorize every statement of one logical request together.
   *
   * The union of canonical direct sources is deduplicated before any SAP call, so N chunks that all
   * read the same table cost exactly one lineage resolution, and a source appearing in only one chunk
   * still denies the whole batch.
   */
  async enforceSqlBatch(statements: string[]): Promise<void> {
    if (this.blockedSources.length === 0) return;
    await this.decide([], async (recordDirectRoots) => {
      const union: string[] = [];
      const seen = new Set<string>();
      for (const statement of statements) {
        for (const source of this.analyzeOrThrow(statement)) {
          if (!seen.has(source)) {
            seen.add(source);
            union.push(source);
          }
        }
      }
      recordDirectRoots(union);
      await this.evaluate(union);
      return union;
    });
  }

  private analyzeOrThrow(sql: string): string[] {
    try {
      return analyzeSqlDataSources(sql);
    } catch (error) {
      throw new DataSourcePolicyError(
        'DATA_SQL_UNSUPPORTED',
        'SQL',
        [],
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async enforceSources(directSources: string[]): Promise<void> {
    if (this.blockedSources.length === 0) return;
    await this.decide(directSources, async () => {
      await this.evaluate(directSources);
      return directSources;
    });
  }

  /** The evaluation itself, without audit framing, so exactly one event is emitted per request. */
  private async evaluate(directSources: string[]): Promise<void> {
    await enforceBlockedDataSources(directSources, this.blockedSources, {
      resolveDirectSource: (name) => this.resolveDirectSource(name),
      readTableReplacement: (name) => {
        this.metadataRequests += 1;
        return this.backend.readTableReplacement(name);
      },
      readCdsDependencyGraph: (ddlSource) => this.readCdsDependencyGraph(ddlSource),
    });
  }

  private async resolveDirectSource(name: string): Promise<ResolvedDirectDataSource> {
    const requested = canonicalDataSourceName(name);
    const canonicalSearchName = (displayName: string): string | undefined => {
      // 7.50 decorates names with a parenthesized type label. Extract only that known suffix,
      // then validate the RAW technical name before ASCII folding. Unicode uppercasing can turn
      // invalid repository metadata such as `ſCARR` into an apparently exact `SCARR` match.
      const match = asciiTrim(displayName).match(/^([^ ()]+)(?: \([^)]*\))?$/);
      if (!match) return undefined;
      try {
        return canonicalDataSourceName(match[1]!, 'ADT repository search result');
      } catch {
        return undefined;
      }
    };
    // NW 7.50 decorates exact names (for example "SCARR (Database Table)"
    // and "X (Entity)"). Fuzzy search hits cannot prove source identity.
    this.metadataRequests += 1;
    const matches = (await this.backend.searchObject(requested, 100)).filter(
      (match) => canonicalSearchName(match.objectName) === requested,
    );
    const stobMatches = matches.filter((match) => match.objectType.toUpperCase().startsWith('STOB/'));
    const ddlsMatches = matches.filter((match) => match.objectType.toUpperCase() === 'DDLS/DF');
    const tableMatches = matches.filter((match) => match.objectType.toUpperCase() === 'TABL/DT');
    const structureMatches = matches.filter((match) => match.objectType.toUpperCase() === 'TABL/DS');
    const viewMatches = matches.filter((match) => match.objectType.toUpperCase() === 'VIEW/DV');

    const competingKinds =
      Number(stobMatches.length > 0) + Number(tableMatches.length > 0) + Number(viewMatches.length > 0);
    if (competingKinds > 1) return { kind: 'unknown', name };

    if (stobMatches.length > 0) {
      const ddlSources = new Set<string>();
      for (const match of [...stobMatches, ...ddlsMatches]) {
        const sourceMatch = match.uri.match(/\/ddic\/ddl\/sources\/([^/?#]+)(?:\/source\/main)?(?:#|$)/i);
        if (!sourceMatch?.[1]) continue;
        try {
          ddlSources.add(canonicalDataSourceName(decodeURIComponent(sourceMatch[1])));
        } catch {
          return { kind: 'unknown', name };
        }
      }
      if (ddlSources.size !== 1) return { kind: 'unknown', name };
      return { kind: 'cds', name, ddlSource: [...ddlSources][0]! };
    }

    if (tableMatches.length === 1) return { kind: 'table', name };
    if (tableMatches.length > 1) return { kind: 'unknown', name };
    if (viewMatches.length > 0) return { kind: 'classic-view', name };
    if (structureMatches.length > 0) return { kind: 'structure', name };
    return { kind: 'unknown', name };
  }

  private async proveTableEntity(name: string): Promise<CdsDependencyNode> {
    const resolved = await this.resolveDirectSource(name);
    if (resolved.kind !== 'cds' || resolved.ddlSource !== name) {
      throw new DataSourceLineageError('table entity requires an unambiguous matching entity and DDLS identity');
    }
    this.metadataRequests += 1;
    const xml = await this.backend.readActiveDdlMetadata(name);
    if (xml.length > MAX_GRAPH_XML_CHARS) throw new DataSourceLineageError('DDLS metadata exceeds input limit');
    const raw = asRecord((graphParser.parse(xml) as Record<string, unknown>).ddlSource);
    if (
      !raw ||
      attribute(raw, 'name')?.toUpperCase() !== name ||
      attribute(raw, 'type') !== 'DDLS/DF' ||
      attribute(raw, 'version') !== 'active' ||
      attribute(raw, 'source_type') !== 'table entity'
    ) {
      throw new DataSourceLineageError(`active DDLS metadata did not prove table entity ${name}`);
    }
    return { name, aliases: [name], kind: 'TABLE_ENTITY', databaseExists: true, accessControlled: false, children: [] };
  }

  private async parseProvenGraph(xml: string): Promise<CdsDependencyNode> {
    const candidates = new Set<string>();
    let graph: CdsDependencyNode;
    for (;;) {
      try {
        // Classify the complete shape before doing proof reads. This tree is local only:
        // no caller can authorize it until every candidate has been proven below.
        graph = parseCdsDependencyGraph(xml, candidates);
        break;
      } catch (error) {
        if (!(error instanceof TableEntityCandidate)) throw error;
        if (candidates.size >= MAX_DIRECT_SOURCES)
          throw new DataSourceLineageError('table-entity proof limit exceeded');
        candidates.add(error.entity);
      }
    }
    const countNodes = (node: CdsDependencyNode): number =>
      1 + node.children.reduce((n, child) => n + countNodes(child), 0);
    // A blocked descendant is refused below, before parseProvenGraph returns. Count the parsed
    // graph now so denied decisions report the metadata work that actually happened.
    this.graphNodes += countNodes(graph);
    const blocked = new Set(this.blockedSources.map((name) => canonicalDataSourceName(name)));
    const checkBlocked = (node: CdsDependencyNode, path: string[]): void => {
      const matched = node.aliases.find((alias) => blocked.has(canonicalDataSourceName(alias)));
      if (matched) {
        throw new DataSourcePolicyError(
          'DATA_SOURCE_BLOCKED',
          graph.name,
          path,
          `exact source ${matched} matches the configured blocklist`,
          { matchedSource: matched },
        );
      }
      for (const child of node.children) checkBlocked(child, [...path, child.name]);
    };
    // A known blocked sibling needs no metadata proof and remains the useful denial reason
    // even when SAP would refuse the first table entity's metadata request.
    checkBlocked(graph, [graph.name]);
    for (const name of candidates) await this.proveTableEntity(name);
    return graph;
  }

  private async inspectActiveDdlSources(graph: CdsDependencyNode): Promise<void> {
    // DCL predicates can read association targets and user-defined aspect sources that are absent
    // from SAP's SQL graph. Until DCL lineage is proven, an access-controlled view cannot pass.
    const hasAccessControl = (node: CdsDependencyNode): boolean =>
      node.accessControlled || node.children.some(hasAccessControl);
    if (hasAccessControl(graph)) {
      throw new DataSourceLineageError(
        'CDS access-control predicate lineage is not proven by the SQL dependency graph',
      );
    }
    // The evaluator below already refuses an inactive database node before any data POST. Preserve
    // that more precise reason instead of reporting a conversion marker in an unusable view.
    const hasInactiveNode = (node: CdsDependencyNode): boolean =>
      node.databaseExists === false || node.children.some(hasInactiveNode);
    if (hasInactiveNode(graph)) return;
    const graphSources = new Set<string>();
    const collectSources = (node: CdsDependencyNode): void => {
      graphSources.add(node.name);
      for (const alias of node.aliases) graphSources.add(alias);
      for (const child of node.children) collectSources(child);
    };
    collectSources(graph);
    const visit = async (node: CdsDependencyNode): Promise<void> => {
      if ((CDS_VIEW_KINDS as readonly string[]).includes(node.kind)) {
        const source = node.ddlSource;
        if (!source) throw new DataSourceLineageError(`CDS node ${node.name} has no verified DDLS source identity`);
        const entity = node.entityName;
        const inspected = this.inspectedDdlSources.get(source);
        if (!entity || (inspected && inspected !== entity)) {
          throw new DataSourceLineageError(`CDS graph did not prove a consistent entity for DDLS source ${source}`);
        }
        if (!inspected) {
          if (this.inspectedDdlSources.size >= MAX_ACTIVE_DDL_SOURCES) {
            throw new DataSourceLineageError('active DDLS source inspection limit exceeded');
          }
          this.metadataRequests += 1;
          const metadataXml = await this.backend.readActiveDdlMetadata(source);
          if (!metadataXml || metadataXml.length > MAX_GRAPH_XML_CHARS) {
            throw new DataSourceLineageError(`active DDLS metadata ${source} is empty or exceeds the input limit`);
          }
          const metadata = asRecord((graphParser.parse(metadataXml) as Record<string, unknown>).ddlSource);
          let metadataName: string | undefined;
          try {
            metadataName = canonicalDataSourceName(attribute(metadata ?? {}, 'name') ?? '');
          } catch {
            // Invalid active metadata identity fails the exact check below.
          }
          if (
            !metadata ||
            metadataName !== source ||
            attribute(metadata, 'type') !== 'DDLS/DF' ||
            attribute(metadata, 'version') !== 'active'
          ) {
            throw new DataSourceLineageError(`active DDLS metadata did not prove source ${source}`);
          }
          const links = Array.isArray(metadata.link) ? metadata.link : metadata.link ? [metadata.link] : [];
          if (links.some((link) => asRecord(link) && attribute(asRecord(link)!, 'rel') === EXTENDED_VIEW_REL)) {
            throw new DataSourceLineageError(`active DDLS source ${source} has an extension outside the SQL graph`);
          }
          this.metadataRequests += 1;
          const { source: text, statusCode } = await this.backend.readActiveDdlSource(source);
          if (statusCode !== 200 || !text || text.length > MAX_ACTIVE_DDL_SOURCE_CHARS) {
            throw new DataSourceLineageError(
              `active DDLS source ${source} requires a complete response within the input limit`,
            );
          }
          const executable = executableDdlText(text);
          const declaration = activeViewDeclaration(executable);
          if (!declaration || canonicalDataSourceName(declaration[1]!) !== entity) {
            throw new DataSourceLineageError(`active DDLS source ${source} did not declare the expected CDS entity`);
          }
          if (IMPLICIT_DATA_IDENTIFIER.test(executable)) {
            throw new DataSourceLineageError(
              `active DDLS source ${source} contains a function with implicit data dependencies`,
            );
          }
          // A classic field list follows the verified declaration. Scan every later call normally.
          const bodyStart = declaration.index + declaration[0].length;
          let callText = declaration[2]
            ? `${executable.slice(0, bodyStart - 1)} ${executable.slice(bodyStart)}`
            : executable;
          // A parameterized CDS FROM/JOIN operand is part of the proven graph, not a scalar
          // function. Only exclude an exact graph identity in that syntactic position.
          callText = callText.replace(/\b(from|join)\s+([A-Za-z0-9_/$]+)\s*\(/gi, (whole, _keyword, name: string) =>
            graphSources.has(name.toUpperCase()) ? whole.replace(/\($/, ' ') : whole,
          );
          for (const match of callText.matchAll(/(?<![A-Za-z0-9_/$])([A-Za-z0-9_/$]+)\s*\(/g)) {
            const name = match[1]!.toUpperCase();
            if (!CDS_TABLE_INDEPENDENT_CALLS.has(name)) {
              throw new DataSourceLineageError(`active DDLS source ${source} calls an unverified function ${name}`);
            }
          }
          this.inspectedDdlSources.set(source, entity);
        }
      }
      for (const child of node.children) await visit(child);
    };
    await visit(graph);
  }

  private async readCdsDependencyGraph(ddlSource: string): Promise<CdsDependencyNode> {
    const collection = CDS_DEPENDENCY_GRAPH_PATH;
    const requestGraph = async (accept: string): Promise<CdsDependencyNode> => {
      const params = new URLSearchParams({ ddlsourceName: ddlSource });
      // Metrics add roughly 40% payload without changing topology, and authorization only needs
      // topology. Live-verified: the v3 media type returns 406 on SAP_BASIS 750, which is what
      // drives the element-info fallback below.
      if (/SQLDependencyModel/i.test(accept)) params.set('addMetrics', 'false');
      this.metadataRequests += 1;
      let graph: CdsDependencyNode;
      try {
        graph = await this.parseProvenGraph(
          await this.backend.readDependencyGraph(`${collection}?${params.toString()}`, accept),
        );
      } catch (error) {
        if (
          !(error instanceof AdtApiError) ||
          error.statusCode !== 400 ||
          !/<type\s+id="NoDependencyGraphDataCalculationPossible"\s*\/>/.test(error.responseBody ?? '')
        )
          throw error;
        graph = await this.proveTableEntity(ddlSource);
        this.graphNodes += 1;
      }
      await this.inspectActiveDdlSources(graph);
      return graph;
    };

    const discoveredAccept = this.backend.dependencyGraphAccept();
    if (discoveredAccept) return requestGraph(discoveredAccept);
    try {
      return await requestGraph('application/vnd.sap.adt.ddl.SQLDependencyModel.v3+xml');
    } catch (error) {
      if (!(error instanceof AdtApiError) || ![406, 415].includes(error.statusCode)) throw error;
      return requestGraph('application/vnd.sap.adt.elementinfo+xml');
    }
  }
}

/** Endpoint the SQL dependency graph is served from. */
export const CDS_DEPENDENCY_GRAPH_PATH = '/sap/bc/adt/ddic/ddl/dependencies/graphdata';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function firstRecord(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value)) return asRecord(value[0]);
  return asRecord(value);
}

function attribute(node: Record<string, unknown>, name: string): string | undefined {
  const value = node[`@_${name}`];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseProperties(node: Record<string, unknown>): Map<string, string> {
  const properties = firstRecord(node.properties);
  const entries = Array.isArray(properties?.entry) ? properties.entry : properties?.entry ? [properties.entry] : [];
  const result = new Map<string, string>();
  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const key = attribute(entry, 'key')?.toUpperCase();
    const text = entry['#text'];
    const value = attribute(entry, 'value') ?? (typeof text === 'string' && text.trim() ? text.trim() : undefined);
    // Empty DB_EXISTS is SAP's false value; an omitted property is a different (legacy) case.
    if (key) result.set(key, value ?? '');
  }
  return result;
}

/**
 * Parse SAP dependency-analyzer XML (750 element-info and 758/816 SQLDependencyModel v3) into one
 * bounded, explicitly classified tree.
 *
 * Every node is classified before it can influence a decision. SQL sources enter lineage, including
 * the sources inside validated set operands. The verified auxiliary access-control chain is validated
 * and dropped. Unrecognized kinds fail closed.
 */
export function parseCdsDependencyGraph(xml: string, provenTableEntities?: ReadonlySet<string>): CdsDependencyNode {
  if (xml.length > MAX_GRAPH_XML_CHARS) {
    throw new DataSourceLineageError(`CDS dependency graph exceeds input limit ${MAX_GRAPH_XML_CHARS} characters`);
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = graphParser.parse(xml) as Record<string, unknown>;
  } catch {
    throw new DataSourceLineageError('CDS dependency graph XML is malformed');
  }
  const root = firstRecord(parsed.elementInfo);
  if (!root) throw new DataSourceLineageError('CDS dependency graph is missing its root elementInfo node');

  let nodeCount = 0;

  const rawChildren = (raw: Record<string, unknown>): Record<string, unknown>[] => {
    const kids = Array.isArray(raw.elementInfo) ? raw.elementInfo : raw.elementInfo ? [raw.elementInfo] : [];
    return kids.map((child) => {
      const record = asRecord(child);
      if (!record) throw new DataSourceLineageError('CDS dependency graph contains a malformed child node');
      return record;
    });
  };

  const countNode = (depth: number): void => {
    if (depth > MAX_GRAPH_DEPTH)
      throw new DataSourceLineageError(`CDS dependency graph exceeds depth limit ${MAX_GRAPH_DEPTH}`);
    nodeCount += 1;
    if (nodeCount > MAX_GRAPH_NODES)
      throw new DataSourceLineageError(`CDS dependency graph exceeds node limit ${MAX_GRAPH_NODES}`);
  };

  /** Validate one node of the auxiliary access-control chain and everything under it. */
  const visitAuxiliary = (raw: Record<string, unknown>, expected: string, depth: number): void => {
    countNode(depth);
    const properties = parseProperties(raw);
    const declared = properties.get('TYPE')?.trim().toUpperCase();

    if (expected === 'DCLS_OBJECT') {
      // The terminal DCL object carries an adtcore:type and, live, no properties at all.
      if (declared !== undefined) {
        throw new DataSourceLineageError(`access-control object declares unexpected TYPE ${declared}`);
      }
      if (attribute(raw, 'type')?.toUpperCase() !== DCL_OBJECT_ADTCORE_TYPE) {
        throw new DataSourceLineageError('access-control branch terminal is not a DCLS/DL object');
      }
      if (rawChildren(raw).length > 0) {
        throw new DataSourceLineageError('access-control object has unexpected children');
      }
      return;
    }

    if (declared !== expected) {
      throw new DataSourceLineageError(
        `access-control branch expected ${expected} but found ${declared ?? 'a node with no TYPE'}`,
      );
    }
    const nextExpected = AUXILIARY_CHILD_KIND[expected]!;
    for (const child of rawChildren(raw)) visitAuxiliary(child, nextExpected, depth + 1);
  };

  type GraphElement = { raw: Record<string, unknown>; properties: Map<string, string> };
  const graphElement = (raw: Record<string, unknown>): GraphElement => ({ raw, properties: parseProperties(raw) });

  const visitSources = (sources: GraphElement[], depth: number, layout?: SetOperandLayout): CdsDependencyNode[] => {
    const kinds = sources.map(({ properties }) => properties.get('TYPE') ?? '');
    if (!kinds.some((kind) => SET_OPERAND_LABELS.has(kind))) {
      return sources.map((source) => visit(source, depth));
    }

    // Classic CDS emits a flat SELECT/UNION list. View entities emit binary pairs and
    // either operand can hold another pair. A partial or mixed group proves no lineage.
    if (
      !layout ||
      kinds[0] !== 'SELECT' ||
      kinds.length < 2 ||
      (layout === 'binary' && kinds.length !== 2) ||
      kinds.slice(1).some((kind) => kind === 'SELECT' || !SET_OPERAND_LABELS.has(kind)) ||
      (layout === 'flat' && kinds.slice(1).some((kind) => kind !== 'UNION' && kind !== 'UNION_ALL'))
    ) {
      throw new DataSourceLineageError('CDS dependency graph has an unsupported set-operand group');
    }

    return sources.flatMap(({ raw, properties }, index) => {
      countNode(depth);
      const kind = kinds[index]!;
      const entries = asRecord(raw.properties)?.entry;
      if (
        Object.keys(raw).some((key) => key !== 'properties' && key !== 'elementInfo') ||
        !Array.isArray(entries) ||
        entries.length !== (properties.has('AC_STATE') ? 5 : 4) ||
        properties.get('RELATION') !== kind ||
        properties.get('ENTITY_NAME') !== '' ||
        properties.get('NODE_NAME') !== SET_OPERAND_LABELS.get(kind) ||
        (properties.get('AC_STATE') ?? 'NA') !== 'NA'
      ) {
        throw new DataSourceLineageError('CDS dependency graph has an invalid set operand');
      }
      const children = rawChildren(raw);
      if (children.length === 0) throw new DataSourceLineageError('CDS dependency graph has an empty set operand');
      return visitSources(children.map(graphElement), depth + 1, layout === 'binary' ? layout : undefined);
    });
  };

  const visit = ({ raw, properties }: GraphElement, depth: number): CdsDependencyNode => {
    countNode(depth);

    let declared = properties.get('TYPE')?.trim().toUpperCase();
    let provenName: string | undefined;
    if (
      declared === '' &&
      !attribute(raw, 'name') &&
      !attribute(raw, 'type') &&
      rawChildren(raw).length === 0 &&
      ['FROM', 'INNER_JOIN'].includes(properties.get('RELATION') ?? '') &&
      properties.get('AC_STATE') === 'NA' &&
      !properties.has('DB_EXISTS')
    ) {
      const entity = canonicalDataSourceName(properties.get('ENTITY_NAME') ?? '');
      if (entity !== canonicalDataSourceName(properties.get('NODE_NAME') ?? '')) {
        throw new DataSourceLineageError('untyped graph leaf has conflicting identities');
      }
      if (!provenTableEntities?.has(entity)) throw new TableEntityCandidate(entity);
      declared = 'TABLE_ENTITY';
      provenName = entity;
    }
    if (!declared) {
      throw new DataSourceLineageError('CDS dependency graph node is missing TYPE');
    }
    if (!provenName && !(SQL_NODE_KINDS as readonly string[]).includes(declared)) {
      throw new DataSourceLineageError(`CDS dependency graph node declares unsupported kind ${declared}`);
    }
    const kind = declared as SqlNodeKind;

    const rawName = provenName ?? attribute(raw, 'name');
    if (!rawName) throw new DataSourceLineageError('CDS dependency graph node is missing its name');
    let name: string;
    try {
      name = canonicalDataSourceName(rawName, 'CDS dependency graph node');
    } catch {
      throw new DataSourceLineageError('CDS dependency graph node has an invalid technical name');
    }

    // ENTITY_NAME is mixed case live (I_BusinessPartner) and can be empty on table nodes.
    const aliases = new Set<string>([name]);
    let entityName: string | undefined;
    for (const key of ['ENTITY_NAME', 'NODE_NAME']) {
      const value = properties.get(key);
      if (!value) continue;
      try {
        const alias = canonicalDataSourceName(value, `CDS dependency graph ${key}`);
        aliases.add(alias);
        if (key === 'ENTITY_NAME') entityName = alias;
      } catch {
        throw new DataSourceLineageError(`CDS dependency graph node ${name} has an invalid ${key}`);
      }
    }

    let ddlSource: string | undefined;
    if ((CDS_VIEW_KINDS as readonly string[]).includes(kind)) {
      const uri = attribute(raw, 'uri');
      const adtType = attribute(raw, 'type')?.toUpperCase();
      const sourceMatch = uri?.match(/^\/sap\/bc\/adt\/ddic\/ddl\/sources\/([^/?#]+)(?:\/source\/main)?(?:#.*)?$/i);
      if (sourceMatch?.[1] && (adtType === 'DDLS/DF' || adtType === 'STOB/DO')) {
        try {
          const candidate = canonicalDataSourceName(decodeURIComponent(sourceMatch[1]), 'CDS graph DDLS URI');
          if (aliases.has(candidate)) ddlSource = candidate;
        } catch {
          // A malformed or mismatched identity is refused by active-source inspection.
        }
      }
    }

    const accessState = properties.get('AC_STATE')?.trim().toUpperCase();
    const hasDcl = properties.get('HAS_DCL')?.trim().toUpperCase() === 'X';
    let accessControlled = hasDcl || (accessState !== undefined && !['NA', 'NONE', ''].includes(accessState));

    const sources: GraphElement[] = [];
    for (const child of rawChildren(raw).map(graphElement)) {
      const childType = child.properties.get('TYPE')?.trim().toUpperCase();
      if (childType !== undefined && childType in AUXILIARY_CHILD_KIND) {
        // A recognized auxiliary branch: validate its exact shape, record that access control is
        // present, and drop it. It contributes no application data and must never enter lineage.
        visitAuxiliary(child.raw, childType, depth + 1);
        accessControlled = true;
        continue;
      }
      sources.push(child);
    }

    const children = visitSources(sources, depth + 1, SET_OPERAND_LAYOUTS[kind]);
    // Deterministic ordering so the same graph always reports the same first blocked path,
    // regardless of the order SAP happens to serialize siblings in.
    children.sort((a, b) => (a.name === b.name ? 0 : a.name < b.name ? -1 : 1));

    const dbExists = properties.get('DB_EXISTS');
    return {
      name,
      aliases: [...aliases],
      kind,
      ...(ddlSource ? { ddlSource } : {}),
      ...(ddlSource && entityName ? { entityName } : {}),
      ...(properties.get('RELATION') ? { relation: properties.get('RELATION')!.toUpperCase() } : {}),
      ...(dbExists !== undefined ? { databaseExists: dbExists.toUpperCase() === 'X' } : {}),
      accessControlled,
      children,
    };
  };

  try {
    return visit(graphElement(root), 0);
  } catch (error) {
    if (error instanceof DataSourceNameError) {
      throw new DataSourceLineageError('CDS dependency graph contains an invalid technical name');
    }
    throw error;
  }
}

/** The SQL view identifies the graph root; the DDLS source selects its graph resource. */
export interface TableReplacement {
  name: string;
  ddlSource: string;
}

/**
 * A pooled or cluster table has no replacement object (SAP forbids one) but stores its rows in a
 * physical table pool/cluster, which is checked as its lineage node.
 */
export interface PhysicalTableContainer {
  container: string;
}

/**
 * A bounded catalog result must prove one active transparent table with at most one replacement, or one
 * active pooled/cluster table without replacement metadata and with its physical container.
 */
export function parseTableReplacement(
  table: string,
  rows: Record<string, string>[],
): TableReplacement | PhysicalTableContainer | undefined {
  const row = rows[0];
  const fields = ['TABNAME', 'TABCLASS', 'VIEWREF', 'VIEWREF_ERR', 'SQLTAB', 'DDLNAME'];
  if (rows.length !== 1 || !row || fields.some((field) => typeof row[field] !== 'string')) {
    throw new DataSourceLineageError('replacement catalog returned missing or ambiguous metadata');
  }
  const tableClass = row.TABCLASS!.trim();
  if (row.TABNAME!.trim() !== table || !['TRANSP', 'POOL', 'CLUSTER'].includes(tableClass) || row.VIEWREF_ERR!.trim()) {
    throw new DataSourceLineageError(
      'replacement catalog did not confirm a valid active transparent, pooled or cluster table',
    );
  }
  const name = row.VIEWREF!.trim();
  const ddlSource = row.DDLNAME!.trim();
  if (tableClass !== 'TRANSP') {
    if (name || ddlSource) {
      throw new DataSourceLineageError(
        'replacement catalog reported replacement metadata for a pooled or cluster table',
      );
    }
    try {
      return { container: canonicalDataSourceName(row.SQLTAB!) };
    } catch {
      throw new DataSourceLineageError('replacement catalog did not supply the physical table pool or cluster');
    }
  }
  if (!name && !ddlSource) return undefined;
  try {
    return { name: canonicalDataSourceName(name), ddlSource: canonicalDataSourceName(ddlSource) };
  } catch {
    throw new DataSourceLineageError('replacement catalog did not supply exact SQL-view and DDLS identities');
  }
}

function safeLineageFailureReason(error: unknown): string {
  if (error instanceof DataSourceLineageError) return error.message;
  if (error instanceof AdtApiError) {
    return `SAP metadata request failed with HTTP ${error.statusCode} during lineage resolution`;
  }
  if (error instanceof AdtNetworkError) {
    return 'SAP metadata request failed because the backend was unreachable during lineage resolution';
  }
  return 'lineage metadata resolution failed without safe diagnostic details';
}

function unresolved(directSource: string, sourcePath: string[], reason: string): DataSourcePolicyError {
  return new DataSourcePolicyError('DATA_LINEAGE_UNRESOLVED', directSource, sourcePath, reason);
}

/** Evaluate direct sources and their active lineage before a data-preview request is sent. */
export async function enforceBlockedDataSources(
  directSources: string[],
  configuredBlockedSources: string[],
  resolver: DataSourcePolicyResolver,
): Promise<void> {
  if (configuredBlockedSources.length === 0) return;

  let blocked: Set<string>;
  let roots: string[];
  try {
    blocked = new Set(configuredBlockedSources.map((name) => canonicalDataSourceName(name)));
    roots = [...new Set(directSources.map((name) => canonicalDataSourceName(name)))];
  } catch (error) {
    throw unresolved('UNKNOWN', [], error instanceof Error ? error.message : String(error));
  }
  if (roots.length === 0) throw unresolved('UNKNOWN', [], 'no direct source was supplied');

  const replacementCache = new Map<string, TableReplacement | PhysicalTableContainer | undefined>();
  const activeResolution = new Set<string>();

  const checkBlocked = (directSource: string, path: string[], aliases: string[]): void => {
    const matched = aliases.find((alias) => blocked.has(alias));
    if (matched) {
      throw new DataSourcePolicyError(
        'DATA_SOURCE_BLOCKED',
        directSource,
        path,
        `exact source ${matched} matches SAP_BLOCKED_DATA_SOURCES`,
        { matchedSource: matched },
      );
    }
  };

  // Preflight every root before resolving any of them. A blocked source in the
  // second arm of a join/union must not be preceded by metadata traffic for the
  // first source: direct matches have a stronger zero-SAP-call contract.
  for (const root of roots) checkBlocked(root, [root], [root]);
  if (roots.length > MAX_DIRECT_SOURCES) {
    throw unresolved(roots[0]!, [roots[0]!], `request exceeds direct-source limit ${MAX_DIRECT_SOURCES}`);
  }

  const replacementFor = async (table: string): Promise<TableReplacement | PhysicalTableContainer | undefined> => {
    if (replacementCache.has(table)) return replacementCache.get(table);
    if (replacementCache.size >= MAX_REPLACEMENT_SOURCES) {
      throw new DataSourceLineageError(`replacement inspection exceeds source limit ${MAX_REPLACEMENT_SOURCES}`);
    }
    const replacement = await resolver.readTableReplacement(table);
    replacementCache.set(table, replacement);
    return replacement;
  };

  const replacementAt = async (
    directSource: string,
    table: string,
    path: string[],
  ): Promise<TableReplacement | undefined> => {
    try {
      for (const source of INTERNAL_DATA_OPERATIONS.replacement_lineage.sources) {
        checkBlocked(directSource, [...path, source], [source]);
      }
      const lineage = await replacementFor(table);
      if (lineage && 'container' in lineage) {
        // Blocking the pool/cluster blocks every logical table stored in it.
        checkBlocked(directSource, [...path, lineage.container], [lineage.container]);
        return undefined;
      }
      return lineage;
    } catch (error) {
      if (error instanceof DataSourcePolicyError) throw error;
      if (error instanceof AdtApiError && error.statusCode === 404) {
        throw new DataSourcePolicyError(
          'DATA_POLICY_UNAVAILABLE',
          directSource,
          path,
          'SAP did not provide the data-preview endpoint needed to read replacement catalog metadata',
        );
      }
      throw unresolved(directSource, path, safeLineageFailureReason(error));
    }
  };

  const evaluateReplacement = async (
    directSource: string,
    replacement: TableReplacement,
    path: string[],
  ): Promise<void> => {
    await evaluateRoot(directSource, replacement.name, [...path, replacement.name], { kind: 'cds', ...replacement });
  };

  const evaluateResolved = async (
    directSource: string,
    resolved: ResolvedDirectDataSource,
    path: string[],
  ): Promise<void> => {
    checkBlocked(directSource, path, [canonicalDataSourceName(resolved.name)]);
    if (resolved.kind === 'table') {
      const table = canonicalDataSourceName(resolved.name);
      const replacement = await replacementAt(directSource, table, path);
      if (replacement) await evaluateReplacement(directSource, replacement, path);
      return;
    }
    if (resolved.kind !== 'cds') {
      throw unresolved(
        directSource,
        path,
        `source kind ${resolved.kind} has no proven lineage in the experimental policy`,
      );
    }

    checkBlocked(directSource, path, [canonicalDataSourceName(resolved.ddlSource)]);
    const graph = await resolver.readCdsDependencyGraph(canonicalDataSourceName(resolved.ddlSource)).catch((error) => {
      if (error instanceof DataSourcePolicyError && error.code === 'DATA_SOURCE_BLOCKED') {
        // Early graph denial is relative to its graph root; retain the caller/replacement prefix.
        const prefix = error.sourcePath[0] === path.at(-1) ? path.slice(0, -1) : path;
        throw new DataSourcePolicyError(error.code, directSource, [...prefix, ...error.sourcePath], error.reason, {
          matchedSource: error.matchedSource,
        });
      }
      throw error;
    });
    const normalizedGraphAliases = graph.aliases.map((alias) => canonicalDataSourceName(alias));
    if (!normalizedGraphAliases.includes(canonicalDataSourceName(resolved.name))) {
      throw unresolved(
        directSource,
        path,
        `dependency graph root ${graph.name} does not identify requested CDS source ${resolved.name}`,
      );
    }
    const graphPath = graph.name === path.at(-1) ? path : [...path, graph.name];
    const validateGraph = (node: CdsDependencyNode, nodePath: string[], isRoot: boolean): void => {
      checkBlocked(
        directSource,
        nodePath,
        node.aliases.map((alias) => canonicalDataSourceName(alias)),
      );
      if (node.databaseExists === false) {
        throw unresolved(directSource, nodePath, `dependency ${node.name} is not active in the database`);
      }
      if (node.kind === 'TABLE' || node.kind === 'TABLE_ENTITY') {
        if (node.children.length > 0)
          throw unresolved(directSource, nodePath, `table node ${node.name} has unexpected children`);
        return;
      }
      if (node.kind === 'CDS_TABLE_FUNCTION') {
        // Live 758 confirms SAP emits TYPE=CDS_TABLE_FUNCTION and does NOT expand the AMDP USING
        // list, so the node's real data sources are simply absent from the graph. Refusing on the
        // declared kind is the primary boundary; it is never inferred from a later failed read.
        throw unresolved(
          directSource,
          nodePath,
          `CDS table function ${node.name} is not supported by the experimental policy: SAP does not expose its AMDP USING lineage in the dependency graph`,
        );
      }
      if (!(CDS_VIEW_KINDS as readonly string[]).includes(node.kind)) {
        throw unresolved(directSource, nodePath, `dependency kind ${node.kind} is unsupported`);
      }
      if (node.children.length === 0) {
        throw unresolved(
          directSource,
          nodePath,
          `${isRoot ? 'CDS root' : 'CDS dependency'} ${node.name} has no proven terminal source`,
        );
      }
      for (const child of node.children) validateGraph(child, [...nodePath, child.name], false);
    };
    // Check the complete graph before catalog reads so a blocked sibling wins
    // over unavailable metadata for an earlier table.
    validateGraph(graph, graphPath, true);

    const expandReplacements = async (node: CdsDependencyNode, nodePath: string[]): Promise<void> => {
      if (node.kind === 'TABLE') {
        const replacement = await replacementAt(directSource, node.name, nodePath);
        if (replacement) await evaluateReplacement(directSource, replacement, nodePath);
        return;
      }
      for (const child of node.children) await expandReplacements(child, [...nodePath, child.name]);
    };
    await expandReplacements(graph, graphPath);
  };

  const evaluateRoot = async (
    directSource: string,
    name: string,
    path: string[],
    replacement?: ResolvedDirectDataSource,
  ): Promise<void> => {
    checkBlocked(directSource, path, [name]);
    if (activeResolution.size >= MAX_RESOLUTION_ROOTS) {
      throw unresolved(directSource, path, `replacement lineage exceeds depth limit ${MAX_RESOLUTION_ROOTS}`);
    }
    const cycleKey = `${directSource}\u0000${name}`;
    if (activeResolution.has(cycleKey)) throw unresolved(directSource, path, `replacement cycle detected at ${name}`);
    activeResolution.add(cycleKey);
    try {
      const resolved = replacement ?? (await resolver.resolveDirectSource(name));
      await evaluateResolved(directSource, resolved, path);
    } finally {
      activeResolution.delete(cycleKey);
    }
  };

  for (const root of roots) {
    try {
      await evaluateRoot(root, root, [root]);
    } catch (error) {
      if (error instanceof DataSourcePolicyError) throw error;
      throw unresolved(root, [root], safeLineageFailureReason(error));
    }
  }
}
