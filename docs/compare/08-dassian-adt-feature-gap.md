# Dassian ADT vs ARC-1: Feature Gap Analysis

This analysis refreshes the 2026-04-14 comparison against ARC-1 main at `a7e35186f`. The
[Dassian overview](07-dassian-adt.md) records current distribution, the 62-tool registry and the
frozen 25-tool MCPB variant. The [commit tracker](dassian-adt/commits.json) carries the detailed
April–December inventory.

## Capabilities ARC-1 already covers

| Upstream capability | Current ARC-1 evidence |
|---|---|
| Method-level source replacement and class-local include handling | **ALREADY-HAVE**. `SAPWrite edit_method` resolves the method and include, preserves CRLF and splices supplied text as literal text. ARC-1 also exposes hash preconditions. [Method surgery](../../src/context/method-surgery.ts), [class routing](../../src/handlers/write/class-surgery.ts), [content splice](../../src/context/content-splice.ts) |
| SAP-domain errors and session recovery | **ALREADY-HAVE**. ARC-1 classifies locks, package/authorization failures, inactive dependencies and other SAP errors. CSRF/session handling and the stateful mutation lifecycle live in the ADT client. [Error model](../../src/adt/errors.ts), [HTTP transport](../../src/adt/http.ts), [locked mutation](../../src/adt/crud.ts) |
| Find definition, where-used, repository metadata and type auto-mapping | **ALREADY-HAVE** through SAPNavigate, SAPRead and object normalization. [Navigation](../../src/handlers/navigate.ts), [read](../../src/handlers/read.ts), [types](../../src/handlers/object-types.ts) |
| Fix proposals and PrettyPrint | **ALREADY-HAVE**. SAPDiagnose returns a quick-fix proposal and its text deltas. SAPWrite persists reviewed edits. SAPLint exposes native PrettyPrint. [Developer tooling](../../src/adt/devtools.ts), [SAPDiagnose](../../src/handlers/diagnose.ts), [SAPLint](../../src/handlers/lint.ts) |
| ATC variants, syntax checks, ABAP Unit and batch activation | **ALREADY-HAVE**. ARC-1 resolves the ATC variant at worklist creation and uses release-specific result completion checks. ABAP Unit coverage and explicit batch activation are available. [ATC](../../src/adt/atc.ts), [quality tools](../../src/handlers/diagnose.ts), [activation](../../src/handlers/activate.ts) |
| Revision history, native reads for DDLX/DCLS/ENHO/ENHS/SHLP and TTYP | **ALREADY-HAVE** at the object level. Native coverage is release- and type-dependent. The table-type update limits remain scoped in FEAT-78. [Tool registry](../../src/handlers/tool-registry.ts), [revisions](../../src/handlers/read.ts), [FEAT-78](../../docs_page/roadmap.md#feat-78) |
| Class test includes, RAP binding details and publish/unpublish | **ALREADY-HAVE**. Writing a class test include creates it when needed. Service bindings can be read and published or unpublished through the native interface. [ADT mutation](../../src/adt/crud.ts), [tool guide](../../docs_page/tools.md) |
| Transport contents, owner reassignment, inactive list and release precheck | **ALREADY-HAVE**. ARC-1 reads request contents, changes request owners and blocks release when verified inactive objects remain. Dassian additionally exposes explicit object assignment and can opt into activation before release. [Transport handler](../../src/handlers/transport.ts), [transport guide](../dev-guide.md#transport-history--create--tr_target) |
| Unknown-column error feedback | **ALREADY-HAVE**. ARC-1 enriches verified SAP unknown-column errors in SAPQuery and table reads. [Query error enrichment](../../src/handlers/query-errors.ts), [read handler](../../src/handlers/read.ts) |
| Git repositories and MCPB | **ALREADY-HAVE** for abapGit list and pull, and built release bundles. Dassian's Git handlers call the abapGit bridge behind their gCTS descriptions. [Dassian source][git-handler], [library route][git-lib], [ARC-1 Git](../../src/handlers/git.ts), [ARC-1 MCPB build](../../.github/workflows/release.yml) |

## Remaining differences

| Capability | Classification | Consequence |
|---|---|---|
| Function groups in one call | **PARTIAL** | Dassian uses discovered object-structure links to return includes and function modules. ARC-1 starts at the function pool and follows INCLUDE statements with the shared bounded walker. A partial expansion can omit function-module bodies. [Dassian source][source], [ARC-1 function-group reads](../../docs_page/tools.md#function-group-source-search) |
| DDIC association/extension metadata and annotation definitions | **PARTIAL** | Dassian exposes dedicated library routes with explicit options. ARC-1 exposes object-level metadata, source and bounded relationships. Reuse FEAT-79 when a concrete DDIC-dependency workflow needs richer metadata. [Dassian DDIC][ddic], [Dassian system tools][system], [ARC-1 dependencies](../../src/context/deps.ts), [FEAT-79](../../docs_page/roadmap.md#feat-79) |
| BSP/UI5 search and index | **PARTIAL** | Both read BSP files. Dassian adds cross-file substring search and a UI5 app-index lookup. ARC-1 exposes BSP browse/read and app-deployment metadata. Cross-file text search is tracked in [FEAT-106](../../docs_page/roadmap.md#feat-106). [Dassian BSP][bsp], [ARC-1 read](../../src/handlers/read.ts), [ARC-1 ADT BSP contract](adt/apis/12-ui5-bsp-filestore.md) |
| Per-user HTTP auth and multi-system routing | **PARTIAL** | Dassian can broker a per-user SAP password and select configured systems from JSON or SAP UI Landscape XML. ARC-1 maps a verified identity through supported destination/PP routes. Pinned writes also require an explicit destination grant. [Dassian auth][auth], [ADR-0007](../adr/0007-shared-basic-identity-for-read-only-multi-target.md), [ADR-0011](../adr/0011-broader-pinned-pp-mutations.md) |
| Interactive core tool UX | **PARTIAL** | ARC-1 supports extension elicitation via `ctx.elicit`. FEAT-66 covers the core confirmation design when its SDK and client prerequisites are met. [Plugin elicitation](../dev-guide.md#plugin-elicitation-ctxelicit--xsuaa--oidc--dcr-store), [FEAT-66](../../docs_page/roadmap.md#feat-66) |
| Process health and SAP readiness | **PARTIAL** | Dassian exposes runtime versions on its process endpoint and a separate SAP logon tool. ARC-1 keeps `/health` as liveness and tracks a bounded deep probe. [Dassian process health][entry], [Dassian SAP health][system], [ARC-1 HTTP](../../src/server/http.ts), [OPS-02](../../docs_page/roadmap.md#ops-02) |
| Transport of Copies and automatic transport changes | **PARTIAL** | ARC-1 creates Workbench (K) and, when advertised by the organizer provider, Customizing (W) requests. It lists ToCs. Dassian also creates and bundles ToCs using generated SAP helper code. That implementation is **NOT-PLANNED** under ADR-0009. [Dassian CTS][transport], [ARC-1 transport](../../src/adt/transport.ts), [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| Execution, direct RFC, debugger and arbitrary core ADT requests | **NOT-PLANNED** | Dassian's runner and helper-backed mutations use backend code execution. ARC-1 keeps this outside core. Extensions use separately authorized, constrained interfaces. [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md), [safe HTTP client](../../src/server/safe-http-client.ts), [FEAT-76 and FEAT-77](../../docs_page/roadmap.md#feat-76) |

ARC-1 also exposes release-qualified DDIC and CDS metadata, a server-wide write and data policy,
per-user scopes and audit sinks. These supply the context for comparisons of the same high-level
operation across the two products. [ARC-1 authorization](../../docs_page/authorization.md),
[tool reference](../../docs_page/tools.md).

## April–June changes revisited

The [July–December tracker](07-dassian-adt.md#changelog--relevance-tracker) covers the second half
of the scan window. Entries below close the stale April conclusions and record the early deltas.

| UTC date | Upstream source | Change | Classification |
|---|---|---|---|
| 2026-06-22 | [`afc1b66`](https://github.com/DassianInc/dassian-adt/commit/afc1b66) | Added unknown-column remediation for query and table reads | **ALREADY-HAVE**. [ARC-1 PR #502](https://github.com/arc-mcp/arc-1/pull/502), [query error enrichment](../../src/handlers/query-errors.ts) |
| 2026-06-22 | [`baa4488`](https://github.com/DassianInc/dassian-adt/commit/baa4488) | Registered three BSP and UI5 read/search tools | **PARTIAL**. [BSP evaluation](dassian-adt/evaluations/baa4488-bsp-ui5-read.md) |
| 2026-06-22 | [`df255e1`](https://github.com/DassianInc/dassian-adt/commit/df255e1) | Added class-local include read, namespace-aware URLs and an Azure deployment helper | **ALREADY-HAVE** include reads and managed deployment paths. [ARC-1 client](../../src/adt/client.ts), [deployment guide](../../docs_page/deployment.md) |
| 2026-06-15 | [`ef70b9e`](https://github.com/DassianInc/dassian-adt/commit/ef70b9e) | Refined namespace URLs, lock handling, syntax checks and transport operation errors | **ALREADY-HAVE** operation-level error handling and namespace-aware ADT write lifecycle. [ADT errors](../../src/adt/errors.ts), [locked mutation](../../src/adt/crud.ts) |
| 2026-05-15 | [`4cfd841`](https://github.com/DassianInc/dassian-adt/commit/4cfd841) | Added inactive-object precheck before transport release and a package lookup during creation | **ALREADY-HAVE** release guard. ARC-1 resolves package information under its own safety model. [ARC-1 PR #501](https://github.com/arc-mcp/arc-1/pull/501), [transport](../../src/handlers/transport.ts), [write guards](../../src/handlers/write-helpers.ts) |
| 2026-05-14 | [`3080b28`](https://github.com/DassianInc/dassian-adt/commit/3080b28) | Added ToC creation and bundling | **PARTIAL** product overlap. The helper-based mutation is **NOT-PLANNED**. [ARC-1 CTS](../../src/adt/transport.ts), [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| 2026-05-12 | [`5f691ff`](https://github.com/DassianInc/dassian-adt/commit/5f691ff) | Added TTYP creation and task classification on release | **ALREADY-HAVE** native TTYP reads/creates. The native definition-preservation gap is tracked separately. [ARC-1 PR #504](https://github.com/arc-mcp/arc-1/pull/504), [FEAT-78](../../docs_page/roadmap.md#feat-78) |
| 2026-05-11 | [`9911be0`](https://github.com/DassianInc/dassian-adt/commit/9911be0) | Implemented helper-based package creation | **ALREADY-HAVE** native package creation. Helper execution is outside core scope. [ARC-1 SAPManage](../../src/handlers/manage.ts), [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| 2026-05-02 | [`5632a0f`](https://github.com/DassianInc/dassian-adt/commit/5632a0f) | Added execution output paging, transport log/search, DDIC helper changes and removed the Pages workflow | **PARTIAL** for CTS evidence and bounded output. Execution paging is **NOT-PLANNED**. [Review workflows](../../docs_page/review-workflows.md), [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| 2026-04-25 | [Issue #3](https://github.com/DassianInc/dassian-adt/issues/3), open | Asked for a response to SAP API Policy v.4.2026 | No upstream maintainer position was verified. [ARC-1 policy analysis](../../docs_page/sap-api-policy-and-architecture.md) |
| 2026-04-14 | [`6f9d20b`](https://github.com/DassianInc/dassian-adt/commit/6f9d20b), [`a8b7c20`](https://github.com/DassianInc/dassian-adt/commit/a8b7c20) | Added MCP OAuth with per-user SAP login and Azure-compatible HTTP port configuration | **PARTIAL** for auth architecture. **ALREADY-HAVE** configurable ports. [ARC-1 authentication](../../docs_page/enterprise-auth.md), [configuration](../../src/server/config.ts) |

The observed gaps fit existing roadmap entries or are comparisons of deployment choices. No
additional roadmap item is proposed. Backend availability and the results of open changes were
not tested live.

_Last updated: 2026-12-01 (2026-04-14 to 2026-12-01 UTC, Dassian through `9da9e31b` and MCPB through `e6f2b1e9`)._

[entry]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/index.ts
[auth]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/lib/auth.ts
[bsp]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/BspHandlers.ts
[ddic]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/DdicHandlers.ts
[git-handler]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/GitHandlers.ts
[git-lib]: https://github.com/marcellourbani/abap-adt-api/blob/v7.1.3/src/api/abapgit.ts
[source]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/SourceHandlers.ts
[system]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/SystemHandlers.ts
[transport]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/TransportHandlers.ts
