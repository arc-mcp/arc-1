# mario-andreschak/mcp-abap-adt

> **Repository** [mario-andreschak/mcp-abap-adt](https://github.com/mario-andreschak/mcp-abap-adt)
>
> **Snapshot** TypeScript · MIT · 210 stars on 2026-12-01 · 0 GitHub releases or tags
>
> **Version and activity** The [published 1.2.0 manifest](https://registry.npmjs.org/mcp-abap-adt/1.2.0) depends on MCP SDK `^1.29.0`. The September TLS and MCP SDK changes are on main, which last changed on 2026-10-25 at `11346da`. In November the maintainer said no further enhancements were planned at the time. [Package metadata](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/package.json), [MCP Registry descriptor](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/server.json), [maintainer reply](https://github.com/mario-andreschak/mcp-abap-adt/issues/20)

## Architecture and tool inventory

Sixteen read-only tools use a shared Axios ADT client. `src/index.ts` registers the tools and advertises input schemas. `src/config.ts`, `src/lib/network.ts` and `src/lib/utils.ts` handle configuration, TLS, CSRF, SAP session cookies and response formatting. There is no dependency on `abap-adt-api`. Main requires Node.js 22+ and pins `@modelcontextprotocol/server` 2.0.0, Axios 1.18.1, dotenv 16.6.1 and xml-js 1.6.11. [Tool registration](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/src/index.ts), [package manifest](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/package.json)

| Tool | ADT resource family | Behavior |
|---|---|---|
| `GetProgram` | `programs/programs` | Main source |
| `GetClass` | `oo/classes` | Main source |
| `GetFunction` | `functions/groups/.../fmodules` | Function module source, with group required |
| `GetFunctionGroup` | `functions/groups` | Main source |
| `GetInterface` | `oo/interfaces` | Main source |
| `GetInclude` | `programs/includes` | Main source |
| `GetTable` | `ddic/tables`, then `ddic/structures` | Fallback on HTTP 404 for older systems |
| `GetStructure` | `ddic/structures` | Structure source |
| `GetTypeInfo` | `ddic/domains`, then `ddic/dataelements` | Domain-first lookup |
| `GetPackage` | `repository/nodestructure` | Package contents via POST |
| `GetTableContents` | `datapreview/freestyle` | Table-name-constrained ADT preview, replacing the custom Z service |
| `GetTransaction` | `repository/informationsystem/objectproperties/values` | Transaction details |
| `SearchObject` | `repository/informationsystem/search` | Quick search with a result limit |
| `GetCDSView` | `ddic/ddl/sources` | DDLS source |
| `GetBehaviorDefinition` | `bo/behaviordefinitions` | BDEF source and a release/availability hint on 404 |
| `GetServiceDefinition` | `ddic/srvd/sources` | SRVD source and a release/availability hint on 404 |

All sixteen accept `startLine` and `maxLines`. The client bounds formatted pages at 40,000 UTF-8 bytes and reports the next line where applicable. SAP row/result limits still apply to the ADT request. Paging operates on the fetched text and does not provide a stable backend cursor. [Handlers](https://github.com/mario-andreschak/mcp-abap-adt/tree/11346da/src/handlers), [paging implementation](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/src/lib/utils.ts)

## Authentication, safety and deployment

- SAP authentication uses a configured Basic user. The client stores cookies from CSRF responses for session reuse. It has no configurable cookie-login provider or expected SAP SID/client/user check. [Configuration](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/src/config.ts), [request client](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/src/lib/utils.ts)
- The September revision enables SAP certificate and hostname verification by default, supports a custom CA bundle and requires an origin-only SAP URL. Outbound ADT redirects are refused. Its 30-second request timeout, 60-second tool deadline and 16 MiB response cap complement the text-page budget. [TLS and request handling](https://github.com/mario-andreschak/mcp-abap-adt/commit/d6b32ed), [network constants](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/src/lib/network.ts), [configuration guide](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/README.md#sap-tls-and-network-settings)
- Stdio is the built-in transport. The July native HTTP and health endpoints were reverted, and the October README describes HTTP through the external FLUJO process. The project documents npm and MCP Registry distribution and includes a non-root Docker recipe for local builds. [HTTP rollback](https://github.com/mario-andreschak/mcp-abap-adt/commit/4953f6a), [October README](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/README.md), [Dockerfile](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/Dockerfile)
- Public CI runs checks on Node 22 and 24, including Jest paging and schema tests, HTTPS and MCP protocol fixtures, a packed npm install, a production-dependency audit and a Docker stdio smoke test. Twelve opt-in SAP integration cases remain. CI exercises local HTTPS and stdio behavior. SAP endpoint availability still depends on the target system and its authorizations. [CI workflow](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/.github/workflows/ci.yml), [live test suite](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/src/index.test.ts)

## Comparison with ARC-1

| Capability | Classification against ARC-1 main | Evidence |
|---|---|---|
| Domain-first DDIC lookup | **PARTIAL** | ARC-1 has explicit `DOMA` and `DTEL` reads and can look up an object's type through `tadir_lookup`. The wrapper combines two reads, with domain chosen first. [Read handler](../../src/handlers/read.ts), [lookup](../../src/handlers/search.ts) |
| Table and structure routing on older releases | **ALREADY-HAVE** for reads | ARC-1 supports both `TABL/DT` and `TABL/DS` and has release-aware read fallback. The write path checks the actual subtype. [ADT table client](../../src/adt/client.ts), [developer guide](../dev-guide.md) |
| Transaction details | **ALREADY-HAVE** | `SAPRead type=TRAN` provides metadata via the native transaction route and supports a separate definition read where qualified. The previous transaction TODO is closed. [Read handler](../../src/handlers/read.ts), [ADT client](../../src/adt/client.ts) |
| Standard table preview and RAP source reads | **ALREADY-HAVE** | `SAPRead` supports DDLS, BDEF, SRVD and table preview with explicit data authorization and output bounds. [Read handler](../../src/handlers/read.ts), [ADT preview client](../../src/adt/client.ts), [authorization](../../docs_page/authorization.md) |
| Shared text pagination for every response | **PARTIAL** | ARC-1 has source line ranges, read-size policies and bounded data results. The wrapper's line cursor also applies to rendered search, metadata and preview responses. It provides no evidence for the stable backend pagination in [FEAT-32](../../docs_page/roadmap.md#feat-32). [Read handler](../../src/handlers/read.ts), [data budget](../../src/adt/data-result-context.ts) |
| SAP TLS and trusted private CA | **ALREADY-HAVE** | ARC-1 verifies by default and documents trusted private CA setup. The wrapper's custom CA file is not a certificate fingerprint pin. [ARC-1 configuration reference](../../docs_page/configuration-reference.md), [SEC-24](../../docs_page/roadmap.md#sec-24) |
| MCP SDK 2 stdio integration | **PARTIAL** | The wrapper migrates to the new package and checks both client generations. ARC-1's ADR records the triggers for reconsidering its existing SDK/transport line. [ADR-0006](../adr/0006-mcp-legacy-era-until-triggers.md) |

ARC-1's larger surface includes SAP writes and activation, transport and Git integration, code analysis, diagnostics and ETag-backed source caching. Its HTTP service adds scoped authorization, BTP connectivity, auditing and policy gates. [Tool reference](../../docs_page/tools.md), [enterprise authentication](../../docs_page/enterprise-auth.md), [security model](../security-model.md)

## Changelog and relevance tracker

Dates identify the cited commit, merge or issue. Main gained the August pagination work on 2026-09-02 and the September TLS/SDK work on 2026-09-16.

| Date | Upstream evidence | ARC-1 classification |
|---|---|---|
| 2026-10-25 | [`11346da`](https://github.com/mario-andreschak/mcp-abap-adt/commit/11346da) and [`5aaf020`](https://github.com/mario-andreschak/mcp-abap-adt/commit/5aaf020) clarify the README, including the sixteen read-only tools and external HTTP hosting | **ALREADY-HAVE** native HTTP in ARC-1. No upstream transport change. [ARC-1 deployment](../../docs_page/deployment.md) |
| 2026-09-16 | [`05bb510`](https://github.com/mario-andreschak/mcp-abap-adt/commit/05bb510) merges [PR #18](https://github.com/mario-andreschak/mcp-abap-adt/pull/18) | **PARTIAL**. The project now uses MCP SDK 2 on main. ARC-1 revisits the choice under [ADR-0006](../adr/0006-mcp-legacy-era-until-triggers.md). |
| 2026-09-06 | [`d6b32ed`](https://github.com/mario-andreschak/mcp-abap-adt/commit/d6b32ed) implements verified TLS, custom CA configuration, strict origin handling, request limits, cancellation and credential-free CI | **ALREADY-HAVE** verified TLS, CA trust and request bounds. **PARTIAL** for implementation details such as failure reporting and fixed limits. [ARC-1 HTTP client](../../src/adt/http.ts), [configuration reference](../../docs_page/configuration-reference.md) |
| 2026-09-02 | [`a83d406`](https://github.com/mario-andreschak/mcp-abap-adt/commit/a83d406) integrates paging into main | **PARTIAL**. ARC-1 bounds data/response size and supports code line ranges. The shared rendered-text cursor differs. [Read handler](../../src/handlers/read.ts) |
| 2026-08-31 | [`c7238a5`](https://github.com/mario-andreschak/mcp-abap-adt/commit/c7238a5) hardens UTF-8 page sizing and validation, adds fixtures, and preserves structured package output | **PARTIAL**. ARC-1 supports bounded source and data reads and structured package listings. [Package listing guide](../dev-guide.md#package-listing-sapread-typedevc), [response bounds](../../src/adt/bounded-response.ts) |
| 2026-08-19 | [`dfbc182`](https://github.com/mario-andreschak/mcp-abap-adt/commit/dfbc182) authored generic text paging in [PR #16](https://github.com/mario-andreschak/mcp-abap-adt/pull/16) | **PARTIAL**. The separate ARC-1 data-preview continuation question stays in [FEAT-32](../../docs_page/roadmap.md#feat-32). |
| 2026-07-29 | [`46c1196`](https://github.com/mario-andreschak/mcp-abap-adt/commit/46c1196) integrates the July source reads and packaging changes into main | **ALREADY-HAVE** for ARC-1's corresponding reads and distribution. [Tool reference](../../docs_page/tools.md), [deployment](../../docs_page/deployment.md) |
| 2026-07-07 | [`9162258`](https://github.com/mario-andreschak/mcp-abap-adt/commit/9162258) adds BDEF/SRVD and GetTable HTTP 404 fallback, closing [#14](https://github.com/mario-andreschak/mcp-abap-adt/issues/14) and [#15](https://github.com/mario-andreschak/mcp-abap-adt/issues/15). [`246369b`](https://github.com/mario-andreschak/mcp-abap-adt/commit/246369b) and [`56b934b`](https://github.com/mario-andreschak/mcp-abap-adt/commit/56b934b) record package and MCP Registry version 1.2.0 | **ALREADY-HAVE** RAP reads, table/structure routing and packaging. [ADT client](../../src/adt/client.ts), [ARC-1 deployment](../../docs_page/deployment.md) |
| 2026-07-06 | [`4953f6a`](https://github.com/mario-andreschak/mcp-abap-adt/commit/4953f6a) reverts native HTTP and health. [`264f166`](https://github.com/mario-andreschak/mcp-abap-adt/commit/264f166) records the npm and MCP Registry 1.1.0 publication | **ALREADY-HAVE**. ARC-1 ships stdio and native HTTP. [Deployment](../../docs_page/deployment.md) |
| 2026-07-02 | [`8eb9fac`](https://github.com/mario-andreschak/mcp-abap-adt/commit/8eb9fac) replaces the Z table preview, adds CDS reads and standardizes client parameters. [`32806c9`](https://github.com/mario-andreschak/mcp-abap-adt/commit/32806c9) adds the later-reverted HTTP path | **ALREADY-HAVE** standard ADT preview, CDS and client handling. [ADT client](../../src/adt/client.ts), [HTTP transport](../../src/server/http.ts) |

## Issue and proposal status

| Date | Upstream evidence | ARC-1 classification |
|---|---|---|
| 2026-11-04 | [#20](https://github.com/mario-andreschak/mcp-abap-adt/issues/20) requests OS credential-store support. Closed 2026-11-06 without a built-in adapter | **PARTIAL**. ARC-1 documents injecting credentials through a secret store and provides BTP/PP alternatives. [Configuration reference](../../docs_page/configuration-reference.md), [enterprise authentication](../../docs_page/enterprise-auth.md) |
| 2026-09-30 | [PR #19](https://github.com/mario-andreschak/mcp-abap-adt/pull/19) proposed SICF management and closed without merging | **NOT-PLANNED** as a core administrative write surface. ARC-1 documents SICF activation by the SAP administrator and identifies inactive ICF services in diagnostics. [Authorization guide](../../docs_page/authorization.md), [ADT error classifier](../../src/adt/errors.ts) |
| 2026-08-27 | [#17](https://github.com/mario-andreschak/mcp-abap-adt/issues/17) requests classic screen edits and remains open. September documentation records the missing verified ADT write contract | **NOT-PLANNED** without a supported interface. ARC-1's current function-group expansion handles source includes. [Developer guide](../dev-guide.md#fugr-expanded-read-expand_includes), [upstream research note](https://github.com/mario-andreschak/mcp-abap-adt/blob/11346da/docs/screen-support.md) |
| 2026-06-21 | The maintainer closes [#5](https://github.com/mario-andreschak/mcp-abap-adt/issues/5) without a command-line environment selector and closes [#3](https://github.com/mario-andreschak/mcp-abap-adt/issues/3) citing the namespace-encoding fix [`9f01c9d`](https://github.com/mario-andreschak/mcp-abap-adt/commit/9f01c9d) from 2025-09-09 | **ALREADY-HAVE** CLI/environment precedence and encoded object paths. [Configuration](../../src/server/config.ts), [ADT client](../../src/adt/client.ts) |

The scan checked all 30 commits in the window, four issues created during the window, two older
issues closed during it and public pull request records. GitHub has no tagged release notes in the
window. Package and MCP Registry version updates come from the commits and current manifests.
Current-source claims refer to main at `11346da`. ARC-1 comparisons use `a7e35186f`.

_Last updated: 2026-12-01. Scan range: 2026-03-30 through 2026-12-01._
