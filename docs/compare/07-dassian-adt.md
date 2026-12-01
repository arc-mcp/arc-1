# DassianInc/dassian-adt

> **Repositories** [DassianInc/dassian-adt](https://github.com/DassianInc/dassian-adt) and [albanleong/abap-mcpb](https://github.com/albanleong/abap-mcpb)
>
> **Snapshot** Dassian `9da9e31b` (2026-10-19), 22 stars, 6 forks. The MCPB fork is unchanged at `e6f2b1e9` (2026-03-31), with 0 stars. Both repos have 0 GitHub releases and 0 tags as of 2026-12-01.

## Architecture and distribution

Dassian wraps Marcello Urbani's `abap-adt-api` in a TypeScript MCP server. `src/index.ts` registers 13
handler families, serves stdio or Streamable HTTP, and builds an ADT client and handler set per
configured SAP system. Handlers use the library and direct SAP calls where needed. Microsoft Azure
App Service is the documented team deployment. It uses platform Node 22 LTS. The separate public
Dockerfile uses Node 18 Alpine in both stages. A Node 22 Dockerfile and matching engine requirement
remain proposed in #20. The package manifest is 2.0.0. Its lockfile resolves MCP SDK 1.32.1,
`abap-adt-api` 7.1.3, dotenv 16.6.1 and TypeScript 5.9.3 from the declared ranges. Tests use Jest
29.7.0 and ts-jest 29.4.6 in the lockfile.
[Entry point][entry], [package][package], [lockfile][lock], [Azure guide][azure], [Dockerfile][docker],
[open PR #20](https://github.com/DassianInc/dassian-adt/pull/20).

The source repo contains a [committed MCPB file](https://github.com/DassianInc/dassian-adt/blob/2281920c/dassian-adt.mcpb)
from 2026-03-28 and a current manifest. The artifact predates the 62-tool registry. The separate
MCPB fork has one commit with a prebuilt bundle, 25 tools and a basic-credential desktop manifest
for macOS and Windows. Its package version is 2.0.0 and its bundle manifest is 1.0.0. Its compiled
source includes an ATC variant-handling change and process-level error logging. Later Dassian
OAuth, multi-system, BSP and source-edit changes are absent from that snapshot.
[Bundle tree](https://github.com/albanleong/abap-mcpb/tree/e6f2b1e9),
[bundle manifest](https://github.com/albanleong/abap-mcpb/blob/e6f2b1e9/manifest.json),
[compiled entry point](https://github.com/albanleong/abap-mcpb/blob/e6f2b1e9/server/index.js),
[compiled ATC handler](https://github.com/albanleong/abap-mcpb/blob/e6f2b1e9/server/handlers/QualityHandlers.js).

## Tool inventory

The registered handlers declare 62 distinct tool names on Dassian main. The HTML reference and
README describe earlier snapshots. The registry count also matches the contributor's stdio
discovery in [issue #12](https://github.com/DassianInc/dassian-adt/issues/12). Prompts are listed
through a separate MCP method. [Registration and tools/list][entry], [handler sources][handlers].

| Handler | Count | Surface |
|---|---:|---|
| Source | 8 | Source read/write, method edit, class-local include read/write, PrettyPrint, revisions and function-group bulk read |
| Object | 6 | Create, delete, activate, activate batch, search and metadata |
| Transport | 12 | Create, assign, release, list, reference info, contents, delete, set owner, add user, log, search and copy bundling |
| Quality | 6 | Syntax, ATC, variants, where-used, definition and fix proposals |
| Trace | 8 | Trace list, configuration, hit list, statements, DB statistics and deletion |
| System | 6 | Login, SAP connectivity check, dumps, inactive objects, annotation definitions and raw ADT HTTP |
| Run | 3 | Execute ABAP, unlock helper and fetch a page of a prior execution result |
| BSP | 3 | File list/read, text search across an app and UI5 app-index lookup |
| Data, DDIC, test, RAP and Git | 2 each | Query/table, metadata/references, test-include create/ABAP Unit, service-binding detail/publish and repo list/pull |

The Git tools use the **abapGit bridge**. Their descriptions say gCTS, but the pinned library
routes `gitRepos` and `gitPullRepo` to `/sap/bc/adt/abapgit/repos`. ARC-1 supports the abapGit
bridge and gCTS reads through [SAPGit](../../docs_page/tools.md#sapgit).
[Dassian handlers][git-handler], [library implementation][git-lib].

## Authentication and controls

| Layer | Dassian main |
|---|---|
| SAP credentials | Shared or per-user SAP Basic credentials. The outbound service-account path accepts an XSUAA service key, a token endpoint, or Entra client credentials |
| MCP HTTP login | Built-in browser login and OAuth authorization-code flow with PKCE and in-memory state. OAuth mode binds an MCP session to a SAP login |
| Entra browser gate | Optional sign-in and signed session cookie for the browser authorization page. The MCP token routes and tool calls do not use Entra bearer JWT validation |
| System selection | Configured systems or SAP UI Landscape XML with per-call `sap_system_id`. The configuration selects a target. There is no post-login SID/client/user pin |
| Transport | Native stdio and Streamable HTTP. Azure terminates external TLS. A GET event stream on the same HTTP route is part of Streamable HTTP |
| Safety | The ordinary tool list includes writes and raw HTTP. Elicitation, input checks and selected endpoint restrictions apply. Server-wide package, transport and free-SQL ceilings are absent |
| Diagnostics | Public HTTP `/health` includes app and resolved dependency versions, systems and session count. MCP `healthcheck` attempts a SAP login. Tool failures can be logged separately, including raw SAP response diagnostics |

[Current HTTP and system registration][entry], [SAP credential loading][auth], [Entra guide][entra],
[system handler][system], [error logging][logger].

ARC-1 has config-based safety ceilings, scoped MCP authorization, multiple audit sinks, bounded
results, source caching and BTP Destination Service integration. ARC-1 and Dassian both ship
MCPB packaging, PrettyPrint, revisions and method edits. The [gap analysis](08-dassian-adt-feature-gap.md)
covers the differences in auth, safety and tool behavior.
[ARC-1 authorization](../../docs_page/authorization.md),
[ARC-1 deployment](../../docs_page/deployment.md), [ARC-1 tools](../../docs_page/tools.md).

## Testing and supply chain

Main has four Jest unit-test files, six SAP integration-test files and one write-path E2E file.
The 254 unit tests reported in issue #19 were reported on the contributor's Docker-change branch.
No upstream test was run for this comparison. October's #14 lockfile sweep used `npm audit fix` to
resolve Dependabot alerts. The public main trees in both repositories contain no Dependabot version
configuration, CI workflows, SBOM, secret-scanner job or fuzz job. GitHub platform secret-scanning
settings are not visible through the repository API. [Test sources][tests], [PR #14](https://github.com/DassianInc/dassian-adt/pull/14),
[issue #19](https://github.com/DassianInc/dassian-adt/issues/19), [main tree][tree],
[MCPB tree](https://github.com/albanleong/abap-mcpb/tree/e6f2b1e9).

## Changelog & Relevance Tracker

| UTC date | Upstream source | Change | ARC-1 classification |
|---|---|---|---|
| 2026-12-01 | [PR #22](https://github.com/DassianInc/dassian-adt/pull/22), open | Proposes literal replacement text for single-match method edits | **ALREADY-HAVE**. ARC-1 inserts replacement text by slicing and concatenation. [Method surgery](../../src/context/method-surgery.ts), [content splice](../../src/context/content-splice.ts) |
| 2026-11-05 | [PR #21](https://github.com/DassianInc/dassian-adt/pull/21), open | Proposes a stdio launcher that loads the local gitignored `.env` | **ALREADY-HAVE**. ARC-1 documents local launch and config sources. [Configuration precedence](../../docs_page/configuration-precedence.md) |
| 2026-10-29 | [Issue #19](https://github.com/DassianInc/dassian-adt/issues/19), [PR #20](https://github.com/DassianInc/dassian-adt/pull/20), open | Reports old Docker base and proposes Node 22, `npm ci` and Docker dependency updates. Production is documented as Azure Node 22 | **ALREADY-HAVE**. ARC-1 uses Node 22, image scans and Docker Dependabot updates. [Dockerfile](../../Dockerfile), [security guide](../../docs_page/security-guide.md) |
| 2026-10-19 | [`9da9e31`](https://github.com/DassianInc/dassian-adt/commit/9da9e31), [`8271b5e`](https://github.com/DassianInc/dassian-adt/commit/8271b5e) | Azure deployment docs introduced Easy Auth, then replaced it with documented in-app Entra sign-in | **PARTIAL**. ARC-1's incoming OIDC validation and XSUAA proxy cover similar identity goals through different trust boundaries. [Enterprise authentication](../../docs_page/enterprise-auth.md) |
| 2026-10-19 | [`e7f2ff9`](https://github.com/DassianInc/dassian-adt/commit/e7f2ff9) | Added feature-flagged browser Entra gate in front of OAuth authorization | **PARTIAL**. ARC-1 has enterprise HTTP authentication. A browser gate in front of SAP password entry is specific to Dassian's flow. [HTTP authentication](../../src/server/http.ts) |
| 2026-10-19 | [`8b55463`](https://github.com/DassianInc/dassian-adt/commit/8b55463) | Validates authorization redirect URI inputs before using them | **ALREADY-HAVE**. ARC-1's XSUAA proxy has redirect-policy regression tests. [Redirect tests](../../tests/unit/server/oauth-redirect-policy.test.ts) |
| 2026-10-19 | [`1c1ef66`](https://github.com/DassianInc/dassian-adt/commit/1c1ef66) | Reports app and runtime package versions on public `/health` | **PARTIAL**. ARC-1 exposes process liveness and multi-target registry status. [HTTP health](../../src/server/http.ts), [OPS-02](../../docs_page/roadmap.md#ops-02) |
| 2026-10-19 | [`e1f6a48`](https://github.com/DassianInc/dassian-adt/commit/e1f6a48) | Remediated dependency alerts using compatible lockfile updates | **ALREADY-HAVE**. ARC-1 runs dependency checks and publishes a release SBOM. [Supply-chain controls](../../docs_page/security-guide.md) |
| 2026-09-04 | [`2a75da5`](https://github.com/DassianInc/dassian-adt/commit/2a75da5), [issue #12](https://github.com/DassianInc/dassian-adt/issues/12), open | Documented lack of checks for generated ABAP helpers and proposed Copilot CLI setup docs | **NOT-PLANNED** for generated ABAP helpers under [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md). **ALREADY-HAVE** stdio client configuration. [Installation](../../docs_page/deployment.md) |
| 2026-09-03 | [PR #11](https://github.com/DassianInc/dassian-adt/pull/11), open | Proposes fixing incomplete DOMA/DTEL create/delete outcomes in the helper path | **ALREADY-HAVE** native DOMA/DTEL lifecycle at the product level. The helper implementation is outside core scope. [Create](../../src/handlers/write/create.ts), [delete](../../src/handlers/write/update-delete.ts), [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| 2026-09-02 | [`60d8f6f`](https://github.com/DassianInc/dassian-adt/commit/60d8f6f), merged as [`15222d3`](https://github.com/DassianInc/dassian-adt/commit/15222d3) | Fixes CRLF matching and avoids waiting on elicitation for clients without the capability | **ALREADY-HAVE** line-ending-preserving method splices. **PARTIAL** for interaction. ARC-1 uses no core tool elicitation. [Method surgery](../../src/context/method-surgery.ts), [plugin elicitation](../dev-guide.md#plugin-elicitation-ctxelicit--xsuaa--oidc--dcr-store) |
| 2026-07-03 | [`66395e6`](https://github.com/DassianInc/dassian-adt/commit/66395e6) | Classifies an inner SAP session error from the library wrapper, records native error diagnostics, and finds methods in class-local includes | **ALREADY-HAVE** SAP error classification and include-aware edits. ARC-1's audit path redacts SAP responses. [Error handling](../../src/adt/errors.ts), [include routing](../../src/handlers/write/class-surgery.ts), [log analysis](../../docs_page/log-analysis.md) |

See the [trackers](dassian-adt/overview.md) for all 20 new entries since the April cursor and the
[gap analysis](08-dassian-adt-feature-gap.md) for the April–June feature changes and current dispositions.

_Last updated: 2026-12-01 (2026-06-24 to 2026-12-01 UTC, Dassian through `9da9e31b` and MCPB through `e6f2b1e9`)._

[entry]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/index.ts
[auth]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/lib/auth.ts
[package]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/package.json
[lock]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/package-lock.json
[azure]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/docs/AZURE_DEPLOYMENT.md
[entra]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/docs/ENTRA_GATEWAY.md
[docker]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/Dockerfile
[tree]: https://github.com/DassianInc/dassian-adt/tree/9da9e31b
[handlers]: https://github.com/DassianInc/dassian-adt/tree/9da9e31b/src/handlers
[tests]: https://github.com/DassianInc/dassian-adt/tree/9da9e31b/src/__tests__
[git-handler]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/GitHandlers.ts
[git-lib]: https://github.com/marcellourbani/abap-adt-api/blob/v7.1.3/src/api/abapgit.ts
[system]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/SystemHandlers.ts
[logger]: https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/lib/logger.ts
