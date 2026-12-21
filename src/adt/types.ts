/**
 * ADT XML response types.
 *
 * SAP ADT returns XML for most responses. These types represent
 * the parsed structures we care about. Not exhaustive — we add
 * types as we port each operation.
 */

/** Search result from /sap/bc/adt/repository/informationsystem/search */
export interface AdtSearchResult {
  objectType: string;
  objectName: string;
  description: string;
  packageName: string;
  uri: string;
  /**
   * Optional provenance marker for results merged across lookup sources.
   * `'adt'` = match came from the ADT repository quick-search (workbench-resolvable);
   * `'db'`  = match came from a direct SQL `SELECT … FROM tadir` lookup (sees ghosts).
   * Only set when callers explicitly request divergence reporting (e.g.
   * `SAPSearch(searchType='tadir_lookup', source='both')`).
   */
  _origin?: 'adt' | 'db';
  /** TADIR row with DELFLAG='X' (db source): deleted, the deletion waits for the transport release. */
  deleted?: true;
}

/** Exact object-directory lookup grouped by requested object name */
export interface AdtObjectLookupResult {
  name: string;
  found: boolean;
  matches: AdtSearchResult[];
}

/** Object structure node */
export interface AdtObjectNode {
  type: string;
  name: string;
  uri: string;
  children?: AdtObjectNode[];
}

/** Feature probe result */
export interface FeatureStatus {
  id: string;
  available: boolean;
  mode: string;
  message?: string;
  probedAt?: string;
}

/** SAP system type: BTP ABAP Environment or on-premise */
export type SystemType = 'btp' | 'onprem';

/** ADT discovery map: listed endpoint path -> advertised MIME types ([] means presence only, not permission). */
export type DiscoveryMap = Map<string, string[]>;

export interface TextSearchStatus {
  available: boolean;
  reason?: string;
  /** Conclusive backend absence/disablement, never a user authorization or transient failure. */
  unsupported?: true;
}

/** Resolved features after probing */
export interface ResolvedFeatures {
  hana: FeatureStatus;
  abapGit: FeatureStatus;
  gcts: FeatureStatus;
  rap: FeatureStatus;
  ui5: FeatureStatus;
  transport: FeatureStatus;
  ui5repo: FeatureStatus;
  flp: FeatureStatus;
  /** Detected SAP_BASIS release (e.g. "750", "757"). Populated during probe. */
  abapRelease?: string;
  /** A gateway failure blocked release detection; keep a fresh full probe retryable. Never cached. */
  releaseProbePending?: boolean;
  /** Detected system type: 'btp' (SAP_CLOUD component present) or 'onprem'. */
  systemType?: SystemType;
  /** Whether the probe detected the type or applied an explicit configuration override. */
  systemTypeSource?: 'probe' | 'config';
  /** Text search (source_code) probe result — available, or reason it's unavailable */
  textSearch?: TextSearchStatus;
  /** Authorization probe results — search and transport access */
  authProbe?: AuthProbeResult;
  /** ADT discovery MIME map used by HTTP content negotiation */
  discoveryMap?: DiscoveryMap;
}

// ─── gCTS / abapGit Types ───────────────────────────────────────────

export interface GctsScope {
  scope: string;
  level: string;
}

export interface GctsUserInfo {
  user: {
    user: string;
    scope?: {
      system?: GctsScope[];
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
}

export interface GctsSystemStatus {
  id?: string;
  name?: string;
  status?: string;
  text?: string;
  [key: string]: unknown;
}

export interface GctsSystemInfo {
  result: {
    sid?: string;
    name?: string;
    sapsid?: string;
    workstate?: string;
    config?: unknown;
    status?: GctsSystemStatus[];
    client?: string;
    servername?: string;
    version?: string;
    availableVsid?: string[];
    [key: string]: unknown;
  };
}

export interface GctsConfig {
  /** Repository-specific configuration fields returned by /repository/{rid}/config. */
  key?: string;
  value?: string;
  /** Global /config metadata fields (live-verified on gCTS 2.7.1 / SAP_BASIS 758). */
  ckey?: string;
  ctype?: string;
  datatype?: string;
  defaultValue?: string;
  description?: string;
  category?: string;
  [key: string]: unknown;
}

export interface GctsRepo {
  rid: string;
  name?: string;
  url?: string;
  branch?: string;
  package?: string;
  role?: string;
  type?: string;
  vSID?: string;
  [key: string]: unknown;
}

export interface GctsBranch {
  name?: string;
  branch?: string;
  isSymbolic?: boolean;
  isPeeled?: boolean;
  type?: string;
  [key: string]: unknown;
}

export interface GctsCommit {
  /** Live gCTS commit identifier (`commits[].id`). */
  id?: string;
  /** Backward-compatible alias populated from `id`. */
  commit?: string;
  author?: string;
  /** Live gCTS author mail field (`commits[].authorMail`). */
  authorMail?: string;
  /** Backward-compatible alias populated from `authorMail`. */
  email?: string;
  date?: string;
  message?: string;
  description?: string;
  [key: string]: unknown;
}

export interface GctsObject {
  type?: string;
  name?: string;
  package?: string;
  path?: string;
  [key: string]: unknown;
}

export interface AbapGitLink {
  rel: string;
  href: string;
  type?: string;
  title?: string;
}

export interface AbapGitRepo {
  key: string;
  package: string;
  url: string;
  branchName: string;
  selectedBranch?: string;
  deserializedBy?: string;
  writeProtected?: boolean;
  createdBy?: string;
  createdAt?: string;
  dotAbapGit?: string;
  links: AbapGitLink[];
}

export interface AbapGitBranch {
  name: string;
  isHead?: boolean;
  sha1?: string;
}

export interface AbapGitUser {
  name?: string;
  email?: string;
}

export interface AbapGitExternalInfo {
  accessMode?: string;
  defaultBranch?: string;
  selectedBranch?: string;
  branches: AbapGitBranch[];
  user?: AbapGitUser;
}

/** One deserialized object from a clone/pull response (`abapObjects:abapObject`). */
export interface AbapGitObject {
  type?: string;
  name?: string;
  package?: string;
  status?: string;
  msgType?: string;
  msgText?: string;
  [key: string]: unknown;
}

/** One file of a staged object (`abapgitstaging:abapgitfile`). */
export interface AbapGitStagingFile {
  name: string;
  path?: string;
  localState?: string;
  remoteState?: string;
}

/** One object in a staging response (`abapgitstaging:abapgitobject`). */
export interface AbapGitStagingObject {
  name?: string;
  type?: string;
  uri?: string;
  wbkey?: string;
  files: AbapGitStagingFile[];
}

/** Commit metadata; the stage response pre-fills author/committer from abapGit's stored git user. */
export interface AbapGitComment {
  comment?: string;
  author?: AbapGitUser;
  committer?: AbapGitUser;
}

export interface AbapGitStaging {
  repoKey?: string;
  branchName?: string;
  /** Locally changed objects — the push candidates (`unstaged_objects`). */
  objects: AbapGitStagingObject[];
  /** Objects abapGit ignores (`ignored_objects`); reported, never pushed. */
  ignored?: AbapGitStagingObject[];
  comment?: AbapGitComment;
}

/** Authorization probe result from startup probing */
export interface AuthProbeResult {
  searchAccess: boolean;
  searchReason?: string;
  transportAccess: boolean;
  transportReason?: string;
}

/** System info from /sap/bc/adt/core/discovery */
export interface SystemInfo {
  systemId: string;
  release: string;
  type: string;
}

/** Unit test result */
export interface UnitTestResult {
  program: string;
  testClass: string;
  testMethod: string;
  status: 'passed' | 'failed' | 'skipped';
  message?: string;
  duration?: number;
}

/** One coverage dimension (statement / branch / procedure) from the ABAP coverage measurement. */
export interface CoverageMetric {
  executed: number;
  total: number;
  /** executed/total × 100, rounded to 2 decimals (0 when total is 0). */
  percent: number;
}

/** One method's coverage (CLAS/OM node) from the measurement drill-down. */
export interface MethodCoverage {
  method: string;
  statement?: CoverageMetric;
  branch?: CoverageMetric;
  procedure?: CoverageMetric;
}

/** Object-level ABAP Unit coverage aggregate. Any dimension may be absent if the system omits it. */
export interface CoverageSummary {
  statement?: CoverageMetric;
  branch?: CoverageMetric;
  procedure?: CoverageMetric;
  /** Methods below 100% statement coverage, worst-first (the actionable "test next" subset the
   *  object aggregate hides). Present only when the measurement carries per-method nodes. */
  methodsBelowFull?: MethodCoverage[];
}

/**
 * One SAP-suggested ABAP Unit test case for a CDS entity (CDS Test Double Framework).
 * From `GET /sap/bc/adt/aunit/dbtestdoubles/cds/testcases?ddlsourceName=<CDS>` (SAP_BASIS 8.16+).
 */
export interface CdsTestCase {
  /** Human-readable title (e.g. "Calculate ALTERNATIVECURRENCYKEY field"). */
  title: string;
  /** Suggested ABAP test-method name (e.g. "calculate_altcurrkey", "test_cds_view"). */
  testMethod: string;
  /** What the test covers, in prose. */
  description: string;
  /** Test-case classification: NONE (whole view), CALCULATION, CAST, … (server-defined). */
  semanticType: string;
  /** The calculated/CAST field the case targets, when applicable. */
  calculatedField?: string;
  /** The condition scenario the case targets (CASE/WHERE semantics), when applicable. */
  conditionScenario?: string;
}

/** Result of getCdsTestCases — the CDS entity plus its suggested test cases. */
export interface CdsTestCasesResult {
  cds: string;
  testCaseCount: number;
  testCases: CdsTestCase[];
}

/**
 * Metadata of a "server-driven object" (AFF generic object) — the ABAP Platform 2025
 * (SAP_BASIS 8.16+) contract shared by DESD, EVTB, DTSC, COTA, … Parsed from the
 * `<blue:blueSource>/<dtdc:dtdcSource>` document (GET …/{name}, Accept application/vnd.sap.adt.blues.v1+xml).
 */
export interface ServerDrivenObjectMetadata {
  name: string;
  /** adtcore:type, e.g. "DESD/TYP", "EVTB/EVB". */
  type: string;
  description?: string;
  package?: string;
  masterLanguage?: string;
  abapLanguageVersion?: string;
  responsible?: string;
  version?: string;
  changedBy?: string;
  changedAt?: string;
  createdBy?: string;
  createdAt?: string;
}

/** Result of getServerDrivenObject — metadata plus the source (AFF JSON, parsed when JSON; else DDL text). */
export interface ServerDrivenObjectResult extends ServerDrivenObjectMetadata {
  source: unknown;
}

/** Source unit affected by a quick fix proposal/application. */
export interface FixAffectedObject {
  /** ADT source URI for this affected unit. May include #start/#end range fragments. */
  uri: string;
  /** Optional ADT object type metadata from the proposal payload. */
  type?: string;
  /** Optional ADT object name metadata from the proposal payload. */
  name?: string;
  /** Optional human-readable description from the proposal payload. */
  description?: string;
  /** Current source content for this affected unit. Needed when applying multi-object quick fixes. */
  content?: string;
}

/** Quick fix proposal from /sap/bc/adt/quickfixes/evaluation */
export interface FixProposal {
  /** Proposal endpoint URI (used for apply step) */
  uri: string;
  /** ADT object type of the proposal */
  type: string;
  /** Human-readable proposal name/title */
  name: string;
  /** Human-readable description (may contain HTML entities) */
  description: string;
  /** Opaque SAP quickfix state blob, pass through unchanged. May be an empty string or omitted by SAP. */
  userContent: string;
  /** Additional source units that ADT needs to evaluate/apply this proposal. */
  affectedObjects?: FixAffectedObject[];
}

/** Text delta returned when applying a quick fix proposal */
export interface FixDelta {
  /** Source URI affected by this replacement */
  uri: string;
  range: {
    start: { line: number; column: number };
    end: { line: number; column: number };
  };
  /** Replacement text */
  content: string;
}

/** Syntax check result */
export interface SyntaxCheckResult {
  hasErrors: boolean;
  messages: SyntaxMessage[];
  /** False when SAP refused to check (`chkrun:status="notProcessed"`, e.g. the object does not exist
   *  yet) — an empty `messages` then means "nothing was checked", NOT "clean". */
  checked: boolean;
  /** SAP's `chkrun:statusText`, e.g. "Resource CLASS ZCL_X does not exist." */
  statusText?: string;
}

export interface SyntaxMessage {
  severity: 'error' | 'warning' | 'info';
  text: string;
  line: number;
  column: number;
  uri?: string;
  code?: string;
  t100?: { id: string; number: string };
}

/** Transport request */
export interface TransportRequest {
  id: string;
  description: string;
  owner: string;
  status: string;
  type: string;
  /** Transport target/consolidation system. Empty when the request has no route (→ "Local Change Requests"). */
  target?: string;
  /** Human-readable target description (e.g. "Local Change Requests" when target is empty). */
  targetDesc?: string;
  tasks: TransportTask[];
  /** Direct request attributes in organizer order. CTS positions retain leading zeros. */
  attributes?: { attribute: string; value: string; position?: string }[];
  /**
   * Objects recorded directly on the REQUEST rather than under a task — the shape a transport
   * of copies uses. Kept separate from `tasks` so existing task-oriented callers
   * (`deleteTransport`'s `removeLockedObjects`) are unaffected.
   */
  requestObjects?: TransportObject[];
}

/** A valid transport target (Transportziel / TR_TARGET) — a value for SAPTransport.create's `target`. */
export interface TransportTarget {
  /** Target name — the value passed as `target` (a system, system.client, or group). */
  name: string;
  /** Human-readable target description. */
  description: string;
  /** Transport of Copies value help only: a TMS target group or a single system. */
  kind?: 'group' | 'system';
}

/** A transport layer available on the system — a valid value for SAPTransport.create's `transportLayer`. */
export interface TransportLayer {
  /** Layer name — the value passed as `transportLayer`. Empty string = the local/no-transport layer. */
  name: string;
  /** Human-readable layer description. */
  description: string;
  /** Consolidation target (system) this layer routes to, when the value help exposes one. */
  target?: string;
}

export interface TransportObject {
  pgmid: string;
  type: string;
  name: string;
  wbtype: string;
  description: string;
  locked: boolean;
  position: string;
}

export interface TransportTask {
  id: string;
  description: string;
  owner: string;
  status: string;
  objects: TransportObject[];
}

/** One message inside a release check report (an ATC finding, lock conflict, …). */
export interface TransportReleaseMessage {
  /** Mapped severity for display/logic. */
  severity: 'error' | 'warning' | 'info';
  /** Raw `chkrun:type` severity code (E/W/I/S/…). */
  type: string;
  /** `chkrun:shortText`. */
  text: string;
  /** `chkrun:uri` — may carry a `#start=LINE,COL` source position. */
  uri?: string;
}

/**
 * A `chkrun:checkReport` from the `newreleasejobs` response (`tm:releasereports`). One per
 * request/task processed by the release. A blocked release returns HTTP 200 with `released:false`
 * (`status` e.g. `abortrelapifail`) — so this is the only reliable signal that a release actually failed.
 */
export interface TransportReleaseReport {
  /** `chkrun:reporter`, e.g. `transportrelease`. */
  reporter: string;
  /** `chkrun:status` — `released` on success, otherwise an abort code (e.g. `abortrelapifail`). */
  status: string;
  /** `chkrun:statusText` — human-readable outcome. */
  statusText: string;
  /** `chkrun:triggeringUri` — the request/task this report is about. */
  triggeringUri?: string;
  /** `true` iff `status === 'released'`. */
  released: boolean;
  /** Findings (empty on a clean release). */
  messages: TransportReleaseMessage[];
}

/** Current CTS lock/assignment status for an ABAP object (legacy action name: history). */
export interface ObjectTransportHistory {
  object: { type: string; name: string; uri: string };
  /** Transport currently holding a lock on this object (if any). */
  lockedTransport?: string;
  /** Package/lock lookup failed or SAP returned ambiguous holders; absence of a lock is unverified. */
  lockStatusUnknown?: true;
  /** Current parent request holding the object lock; contains at most one entry. */
  relatedTransports: Array<{ id: string; description: string; owner: string; status: string }>;
  /** Requests the object could be assigned to; these do not imply object membership or history. */
  candidateTransports: Array<{ id: string; description: string; owner: string }>;
  /** Total candidate count before output bounding. */
  candidateTotal?: number;
  /** True when candidateTransports is a bounded prefix of candidateTotal. */
  candidateTruncated?: boolean;
  /** Human-readable summary used by SAPTransport response. */
  summary: string;
}

/** Source code search result */
export interface SourceSearchResult {
  objectType: string;
  objectName: string;
  uri: string;
  matches: Array<{
    line: number;
    snippet: string;
  }>;
}

/** Table structure */
export interface TableField {
  name: string;
  type: string;
  length: number;
  description: string;
  isKey: boolean;
}

// ─── Runtime Diagnostics Types ──────────────────────────────────────

/** One authorization check recorded by the long-term STUSERTRACE trace. */
export interface AuthTraceEntry {
  user: string;
  application: string;
  authObject: string;
  rc: number;
  result: string;
  /** Checked authorization field values, decoded through TOBJ when metadata is available. */
  fields: Record<string, string>;
  /** ABAP program and line in `PROGRAM:LINE` form, or empty when the trace omitted it. */
  codeLocation: string;
  /** UTC ISO-8601 timestamp derived from FIRSTCALL, or empty when it cannot be parsed. */
  firstSeen: string;
}

/** Activation status and out-of-band setup guidance for STUSERTRACE. */
export interface AuthorizationTraceState {
  /** ADT does not expose the current kernel/profile value, so ARC-1 cannot report active/inactive reliably. */
  status: 'unknown';
  parameter: 'auth/auth_user_trace';
  warnings: string[];
  verify: string;
  /** Included when no rows match, where setup guidance is immediately actionable. */
  activation?: {
    values: {
      N: string;
      F: string;
      Y: string;
    };
    temporary: string;
    filteredSetup: string;
    persistent: string;
    authorizations: string;
  };
}

/** Result returned by SAPDiagnose action=authorization_trace. */
export interface AuthorizationTraceResult {
  trace: string;
  traceState: AuthorizationTraceState;
  filters: {
    user: string | null;
    authObject: string | null;
    onlyFailures: boolean;
  };
  count: number;
  entries: AuthTraceEntry[];
  note?: string;
}

/** Source version metadata captured by object_state diagnostics */
export interface ObjectStateSourceVersion {
  /** Whether this source version was available at the ADT endpoint */
  available: boolean;
  /** HTTP status code returned by ADT, if known */
  statusCode?: number;
  /** Source ETag, when ADT returns one */
  etag?: string;
  /** UTF-8 byte length of the source body */
  byteLength?: number;
  /** SHA-256 hash of the source body for compact active/inactive comparison */
  sha256?: string;
}

/** One checked source section, usually main source or a class include */
export interface ObjectStateSection {
  section: string;
  uri: string;
  active: ObjectStateSourceVersion;
  inactive: ObjectStateSourceVersion;
  divergent: boolean;
}

/** Active/inactive source state for one repository object */
export interface ObjectStateResult {
  type: string;
  name: string;
  checkedAt: string;
  hasInactiveDivergence: boolean;
  sections: ObjectStateSection[];
}

/** Short dump entry from /sap/bc/adt/runtime/dumps listing */
export interface DumpEntry {
  /** Encoded dump ID (URL path segment) */
  id: string;
  /** ISO 8601 timestamp when the dump occurred */
  timestamp: string;
  /** SAP user who triggered the dump */
  user: string;
  /** Runtime error type (e.g., STRING_OFFSET_TOO_LARGE) */
  error: string;
  /** Terminated ABAP program name */
  program: string;
}

/** Chapter within a dump detail */
export interface DumpChapter {
  name: string;
  title: string;
  category: string;
  /** 1-based start line in formatted dump text */
  line: number;
  /** Chapter order from ADT metadata */
  chapterOrder: number;
  /** Category order from ADT metadata */
  categoryOrder: number;
}

/** Full dump detail from /sap/bc/adt/runtime/dump/{id} */
export interface DumpDetail {
  /** Encoded dump ID */
  id: string;
  /** Runtime error type */
  error: string;
  /** Exception class (e.g., CX_SY_RANGE_OUT_OF_BOUNDS) */
  exception: string;
  /** Terminated ABAP program */
  program: string;
  /** SAP user */
  user: string;
  /** ISO 8601 timestamp */
  timestamp: string;
  /** Dump chapters (table of contents) */
  chapters: DumpChapter[];
  /** Full formatted plain text dump content */
  formattedText: string;
  /** Chapter-sliced dump text keyed by stable section IDs (chapter names) */
  sections: Record<string, string>;
  /** ADT URI to the termination source location */
  terminationUri?: string;
  /** Set when the detail was rebuilt from the dump feed's summary (no ADT dump-detail resource, SAP_BASIS 7.50) */
  origin?: 'feed-summary';
  /** What a rebuilt detail leaves out */
  note?: string;
}

/** ABAP profiler trace entry from /sap/bc/adt/runtime/traces/abaptraces */
export interface TraceEntry {
  /** Trace ID (URL path segment) */
  id: string;
  /** Trace title / description */
  title: string;
  /** ISO 8601 timestamp */
  timestamp: string;
  /** Trace state text (e.g., Finished, Size violation) */
  state?: string;
  /** Object name being traced */
  objectName?: string;
  /** Total runtime in microseconds */
  runtime?: number;
  /** Aggregated traces have no statements analysis; undefined when SAP does not say */
  isAggregated?: boolean;
}

/** Hot spot entry from trace hitlist analysis */
export interface TraceHitlistEntry {
  /** SAP's event text, e.g. "Call M.  ZCL_X->RUN" or "DB: Open  TADIR" */
  description: string;
  /** Main program of the caller */
  callingProgram: string;
  /** Main program of the callee (empty for DB and kernel events) */
  calledProgram: string;
  /** Number of times called */
  hitCount: number;
  /** Gross execution time (microseconds) */
  grossTime: number;
  /** Net execution time (microseconds) */
  netTime: number;
}

/** Call tree entry from trace statements analysis */
export interface TraceStatement {
  /** Nesting level in the call tree */
  callLevel: number;
  /** Whether this is a procedural unit (method/form/function) */
  isProceduralUnit: boolean;
  /** Gross execution time (microseconds) */
  grossTime: number;
  /** Event and target, e.g. "Call M. ZCL_X->RUN" */
  description: string;
}

/** Database access entry from trace analysis */
export interface TraceDbAccess {
  /** Table name accessed */
  tableName: string;
  /** SQL statement type (e.g., SELECT, INSERT) */
  statement: string;
  /** Access type (OpenSQL, NativeSQL) */
  type: string;
  /** Total number of accesses */
  totalCount: number;
  /** Number of buffered accesses */
  bufferedCount: number;
  /** Total access time (microseconds) */
  accessTime: number;
  /** Main program that issued the access (empty for kernel summary rows) */
  callingProgram: string;
}

// ─── ABAP trace requests (arm a profiler trace, then read it back) ───

/** Process type a trace request targets (which kind of work process to capture). */
export type TracedProcessType = 'any' | 'http' | 'dialog' | 'batch' | 'rfc';

/** Object type a trace request matches within the process. */
export type TracedObjectType = 'any' | 'url' | 'transaction' | 'report' | 'functionModule';

/** An armed trace request parsed from the `abaptraces/requests` feed. */
export interface TraceRequest {
  /** Request id (full ADT path; may contain URL-encoded commas) — pass to trace_cancel. */
  id: string;
  /** Request description / title. */
  title: string;
  /** SAP user whose matching execution will be traced. */
  user?: string;
  /** Client of the traced work. */
  client?: string;
  /** Expiry (ISO 8601). */
  expires?: string;
  /** Process-type URI the request targets. */
  processType?: string;
  /** Object-type URI the request matches. */
  objectType?: string;
  /** Maximum executions to capture. */
  maxExecutions?: number;
  /** Executions captured so far. */
  completedExecutions?: number;
  /** Application-server host. */
  host?: string;
}

/** Options for arming a trace request (`createTraceRequest`). */
export interface TraceRequestCreateOptions {
  /** SAP user whose next matching execution is traced (defaults to the connected user). */
  traceUser?: string;
  /** Process type to capture (default `http` — the OData/Gateway case). */
  processType?: TracedProcessType;
  /** Object type to match (default = first valid for the process type). */
  objectType?: TracedObjectType;
  /** Maximum executions to capture (default 1). */
  maxExecutions?: number;
  /** Hours until the request expires (default 24). */
  expiresHours?: number;
  /** Capture SQL/DB accesses (default true — needed for `dbAccesses` analysis). */
  sqlTrace?: boolean;
  /** Aggregate the trace (default true). */
  aggregate?: boolean;
  /** Request description. */
  description?: string;
}

/** SM02 system message entry */
export interface SystemMessageEntry {
  id: string;
  title: string;
  text: string;
  severity: string;
  validFrom: string;
  validTo: string;
  createdBy: string;
  timestamp: string;
  detailUrl?: string;
}

/** Gateway error entry from /sap/bc/adt/gw/errorlog feed */
export interface GatewayErrorEntry {
  /** Gateway error type (for example "Frontend Error") */
  type: string;
  /** Short text from feed title */
  shortText: string;
  /** Transaction/error ID */
  transactionId: string;
  /** Timestamp */
  dateTime: string;
  /** SAP user */
  username: string;
  /** ADT detail URL for this error entry */
  detailUrl: string;
  package?: string;
  applicationComponent?: string;
  client?: string;
  requestKind?: string;
}

export interface GatewayServiceInfo {
  namespace: string;
  serviceName: string;
  serviceVersion: string;
  groupId: string;
  serviceRepository: string;
  destination: string;
}

export interface GatewayExceptionInfo {
  type: string;
  text: string;
  raiseLocation: string;
}

export interface GatewaySourceLine {
  number: number;
  content: string;
  isError: boolean;
}

export interface GatewayCallStackEntry {
  number: number;
  event: string;
  program: string;
  name: string;
  line: number;
}

/** Detailed gateway error payload */
export interface GatewayErrorDetail {
  type: string;
  shortText: string;
  transactionId: string;
  package: string;
  applicationComponent: string;
  dateTime: string;
  username: string;
  client: string;
  requestKind: string;
  serviceInfo: GatewayServiceInfo;
  errorContext: {
    errorInfo: string;
    resolution: Record<string, string>;
    exceptions: GatewayExceptionInfo[];
  };
  sourceCode: {
    lines: GatewaySourceLine[];
    errorLine: number;
  };
  callStack: GatewayCallStackEntry[];
}

// ─── Message Class Types ────────────────────────────────────────────

/** Single T100 message entry within a message class. */
export interface MessageClassMessage {
  number: string;
  shortText: string;
  /** SAP `mc:selfexplainatory` attribute; omitted when absent on GET. */
  selfExplanatory?: boolean;
  /** SAP `mc:documented` attribute; omitted when absent on GET. */
  documented?: boolean;
}

/** Message class metadata from /sap/bc/adt/messageclass/{name} */
export interface MessageClassInfo {
  masterLanguage?: string;
  name: string;
  description: string;
  messages: MessageClassMessage[];
  package: string;
}

// ─── DDIC Types ─────────────────────────────────────────────────────

/** Domain metadata from /sap/bc/adt/ddic/domains/{name} */
export interface DomainInfo {
  name: string;
  description: string;
  dataType: string;
  length: string;
  decimals: string;
  outputLength: string;
  conversionExit: string;
  signExists: boolean;
  lowercase: boolean;
  valueTable: string;
  fixedValues: Array<{ low: string; high: string; description: string }>;
  package: string;
}

/** Data element metadata from /sap/bc/adt/ddic/dataelements/{name} */
export interface DataElementInfo {
  name: string;
  description: string;
  typeKind: string;
  typeName: string;
  dataType: string;
  length: string;
  decimals: string;
  shortLabel: string;
  shortLength: string;
  mediumLabel: string;
  mediumLength: string;
  longLabel: string;
  longLength: string;
  headingLabel: string;
  headingLength: string;
  searchHelp: string;
  searchHelpParameter: string;
  setGetParameter: string;
  defaultComponentName: string;
  /** Negative ADT flag: true means SAP GUI input history is disabled. */
  deactivateInputHistory: boolean;
  changeDocument: boolean;
  leftToRightDirection: boolean;
  deactivateBIDIFiltering: boolean;
  package: string;
}

// ─── Class Metadata Types ───────────────────────────────────────────

/**
 * Reference from a behavior pool class to its root CDS entity (BDEF anchor).
 *
 * Present in `<class:abapClass>` XML as a `<class:rootEntityRef>` child element
 * when the class is a RAP behavior pool (`category === 'behaviorPool'`). The
 * `name` is the BDEF/DDLS root name (e.g. `ZR_DM_PROJECT`); the `type` is the
 * ADT object-type code (typically `STOB/DO`); `uri` is the absolute ADT path
 * to the root entity source.
 *
 * This is the primary auto-discovery anchor for `generate_behavior_implementation`
 * — see `src/adt/rap-generate.ts`.
 */
export interface ClassRootEntityRef {
  name: string;
  type: string;
  uri: string;
}

/** Class metadata from /sap/bc/adt/oo/classes/{name} (object endpoint, no /source/main) */
export interface ClassMetadata {
  name: string;
  description: string;
  language: string;
  abapLanguageVersion?: string;
  category: string;
  fixPointArithmetic: boolean;
  package: string;
  /**
   * Root entity reference for behavior pool classes (when category === 'behaviorPool').
   * Used to auto-discover the bound BDEF for one-shot RAP behavior implementation generation.
   */
  rootEntityRef?: ClassRootEntityRef;
}

/** Structured class response with metadata + decomposed includes (AFF-style) */
export interface StructuredClassResponse {
  metadata: ClassMetadata;
  main: string;
  testclasses: string | null;
  definitions: string | null;
  implementations: string | null;
  macros: string | null;
}

// ─── BSP / UI5 Filestore Types ─────────────────────────────────────

/** BSP application info from /sap/bc/adt/filestore/ui5-bsp/objects listing */
export interface BspAppInfo {
  name: string;
  description: string;
}

/** File or folder node within a BSP application */
export interface BspFileNode {
  name: string;
  path: string;
  type: 'file' | 'folder';
  etag?: string;
}

/** BSP deploy info from ABAP Repository OData Service */
export interface BspDeployInfo {
  name: string;
  package: string;
  description: string;
  info: string;
}

/** FLP catalog from PAGE_BUILDER_CUST OData (entity: Catalog) */
export interface FlpCatalog {
  id: string;
  domainId: string;
  title: string;
  type: string;
  scope: string;
  chipCount: string;
}

/** FLP group (page) from PAGE_BUILDER_CUST OData (entity: Page) */
export interface FlpGroup {
  id: string;
  title: string;
  catalogId: string;
  layout: string;
}

/** FLP tile/target mapping instance from PAGE_BUILDER_CUST OData (entity: PageChipInstance) */
export interface FlpTileInstance {
  instanceId: string;
  chipId: string;
  pageId: string;
  title: string;
  configuration: Record<string, unknown> | null;
}

/** Transaction code metadata */
export interface TransactionInfo {
  code: string;
  description: string;
  program: string;
  package: string;
}

// ─── Class Hierarchy Types ────────────────────────────────────────

/** Class hierarchy from SEOMETAREL (reltype 1=interface, 2=inheritance) */
export interface ClassHierarchy {
  className: string;
  superclass: string | null;
  interfaces: string[];
  subclasses: string[];
}

// ─── API Release State Types ──────────────────────────────────────

/** Single release contract (C0–C4) with state and successor info */
export interface ApiReleaseContract {
  contract: string;
  state: string;
  stateDescription: string;
  useInKeyUserApps: boolean;
  useInSAPCloudPlatform: boolean;
  successors: Array<{ uri: string; type: string; name: string }>;
}

/** API release state from /sap/bc/adt/apireleases/{encoded-object-uri} */
export interface ApiReleaseStateInfo {
  objectUri: string;
  objectType: string;
  objectName: string;
  contracts: ApiReleaseContract[];
  isAnyContractReleased: boolean;
  isAnyAssignmentPossible: boolean;
}

/** A function group's contents, from either objectstructure shape (7.52+ or the pre-7.52 fallback). */
export interface FunctionGroupStructure {
  name: string;
  functions: string[];
  includes: string[];
}

/**
 * Processing attributes reported by the fmodule metadata resource. Values are reported
 * verbatim — SAP emits kinds the create-input enum does not accept (e.g. collectiveRun on
 * existing modules), so this is deliberately not typed to that union.
 * Input validation lives in src/handlers/function-processing.ts.
 */
export interface FunctionModuleProperties {
  processingType?: string;
  updateTaskKind?: string;
  releaseState?: string;
}

/** An object pending activation from /sap/bc/adt/activation/inactive */
export interface InactiveObject {
  name: string;
  type: string;
  uri: string;
  description?: string;
  user?: string;
  deleted?: boolean;
  transport?: string;
  parentTransport?: string;
}

// ─── Authorization & Switch Framework Types ────────────────────────

/** Authorization field metadata from /sap/bc/adt/aps/iam/auth/{name} */
export interface AuthorizationFieldInfo {
  name: string;
  description: string;
  roleName: string;
  checkTable: string;
  domainName: string;
  outputLength: string;
  conversionExit: string;
  exitFunctionModule: string;
  package: string;
  orgLevelInfo: string[];
  masterLanguage: string;
}

/** Feature toggle states from /sap/bc/adt/sfw/featuretoggles/{name}/states */
export interface FeatureToggleInfo {
  name: string;
  clientState: string;
  userState: string;
  states: Array<{
    client: string;
    state: 'on' | 'off' | 'unknown';
    description?: string;
  }>;
  userStates: Array<{
    client: string;
    user: string;
    state: 'on' | 'off' | 'unknown';
  }>;
}

/** Enhancement metadata; hook implementations also include locations and ABAP source. */
export interface EnhancementImplementationInfo {
  source?: string;
  /** Set when `source` came from the enhancement include's revision feed instead of an ADT ENHO route. */
  enhancementInclude?: {
    name: string;
    revision: { id: string; author: string; timestamp: string; transport?: string; versionTitle?: string };
  };
  /** Human-readable limitation of a fallback read, e.g. which metadata could not be obtained. */
  note?: string;
  enhancedObject?: { name: string; type: string; uri: string };
  hookImplementations?: Array<{
    id: string;
    spotName: string;
    programName: string;
    method: string;
    overwrite: boolean;
    fullName: string;
    description: string;
    uri: string;
  }>;
  name: string;
  description: string;
  package: string;
  technology: string;
  switchSupported?: boolean;
  badiImplementations: Array<{
    name: string;
    shortText: string;
    implementingClass: string;
    badiDefinition: string;
    enhancementSpot: string;
    active: boolean;
    default: boolean;
    /** Filter condition of a filter-dependent BAdI implementation, e.g. `COUNTRY = 'BE'` (SAPWrite accepts it back). */
    filter?: string;
  }>;
}

// ─── Source Revision / Version History Types ─────────────────────

/** A single revision entry from the ADT `{sourceUrl}/versions` Atom feed. */
export interface RevisionInfo {
  id: string;
  author: string;
  timestamp: string;
  versionTitle?: string;
  transport?: string;
  uri: string;
}

/** Parsed result of a revisions feed read — object metadata plus one entry per revision. */
export interface RevisionListResult {
  object: {
    name: string;
    type: string;
  };
  revisions: RevisionInfo[];
  historyComplete?: boolean;
}

// ─── Class Structure Types (objectstructure endpoint, issue #303) ─────────

/**
 * Line range from the ADT `objectstructure` atom-link `#start=L,C;end=L,C` fragment.
 *
 * `sr`/`er` are 1-indexed rows. `sc`/`ec` are 0-indexed columns. The `er` row is
 * INCLUSIVE (the end token lives on that line). The `ec` column is the column
 * AFTER the end token (i.e. half-open: [sc, ec) — `ec` matches a typical
 * editor's "go to end of selection" position).
 *
 * Wire example: `<atom:link href="…#start=12,0;end=22,8">` →
 * `{ sr: 12, sc: 0, er: 22, ec: 8 }` — the block spans lines 12-22 inclusive,
 * with the final ENDCLASS token ending at column 8 of line 22.
 */
export interface LineRange {
  sr: number;
  sc: number;
  er: number;
  ec: number;
}

/**
 * One method's structural metadata, parsed from `<abapsource:objectStructureElement>`
 * elements in the `objectstructure` response.
 *
 * Cross-release: on S/4HANA 2023 (kernel 7.58+) one `CLAS/OM` element carries both
 * `definition` and `implementation` ranges. On NW 7.50, the entry is SPLIT — one
 * `CLAS/OO` element carries `definition` (+ identifiers), one `CLAS/OM` element
 * carries `implementation` (+ identifiers). `parseClassStructure` merges by name
 * so callers see a single `MethodStructure` per method on either release.
 *
 * `implementation` is `undefined` for ABSTRACT methods (no METHOD body exists).
 */
export interface MethodStructure {
  name: string;
  /** SAP marks methods that retain an inherited signature and visibility. */
  redefinition?: boolean;
  visibility: 'public' | 'protected' | 'private';
  level: 'instance' | 'static';
  abstract: boolean;
  constructor: boolean;
  /** Full METHODS clause range in `/source/main` (the declaration line(s) in DEFINITION). */
  definition: LineRange;
  /** Full METHOD…ENDMETHOD range in `/source/main` (body in IMPLEMENTATION). Absent for ABSTRACT. */
  implementation?: LineRange;
  /** Position of the method name token within the DEFINITION (useful for code-intel features). */
  definitionIdentifier?: LineRange;
  /** Position of the method name token within the IMPLEMENTATION header (`METHOD <name>.`). */
  implementationIdentifier?: LineRange;
}

/** Attribute / constant / type declaration in the class DEFINITION. Carries only a definition range. */
export interface AttributeStructure {
  name: string;
  visibility: 'public' | 'protected' | 'private';
  level: 'instance' | 'static';
  constant: boolean;
  readOnly: boolean;
  definition: LineRange;
}

/**
 * Parsed `/sap/bc/adt/oo/classes/{name}/objectstructure` response — the line-range map
 * arc-1 uses for surgical edits to a global class without re-sending the full source.
 *
 * `classDefinitionBlock` covers `CLASS … DEFINITION … ENDCLASS.` in `/source/main`.
 * `classImplementationBlock` covers `CLASS … IMPLEMENTATION … ENDCLASS.` — absent
 * only for purely-abstract classes with no IMPLEMENTATION half (unusual).
 *
 * `methods` and `attributes` are extracted from the nested elements; ignored types
 * (`CLAS/OE` events, `CLAS/OT` types, `CLAS/OF` friends, `CLAS/OK` constants/literals,
 * `CLAS/OCX` text-elements) are dropped — class-section surgery in this release only
 * targets methods and attributes. Attribute-level surgery is a follow-up.
 */
export interface ClassStructure {
  className: string;
  classDefinitionBlock: LineRange;
  classImplementationBlock?: LineRange;
  methods: MethodStructure[];
  attributes: AttributeStructure[];
}
