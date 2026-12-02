# lemaiwo/btp-sap-odata-to-mcp-server

> **Repository** [lemaiwo/btp-sap-odata-to-mcp-server](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server)
>
> **Snapshot** TypeScript · MIT · 145 stars on 2026-12-01 · 0 GitHub releases or tags
>
> **Version and activity** Package manifest 1.0.0, MCP handshake 2.0.0. Main last changed on 2026-05-22 at `9ae49cf`. August proposals and September deployment feedback remain outside main. [Package manifest](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/package.json), [MCP server](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/mcp-server.ts), [latest main commit](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/commit/9ae49cf)

## Architecture and tool inventory

The server discovers SAP Gateway OData services and exposes business-data tools. At startup it
queries the V2 and V4 catalogs, applies service filters and limits, reads `$metadata`, and builds
the tool and resource surfaces. `src/index.ts` serves session-based Streamable HTTP through Express.
`src/mcp-server.ts` selects the registry, and the SAP Cloud SDK resolves destinations and sends
OData requests. Main uses Node.js 18+, MCP SDK ^1.17.1, SAP Cloud SDK 4.x,
`@sap/xssec` ^3.6.1, Express 4, JSDOM 26 and Zod 3. [Discovery service](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/services/sap-discovery.ts), [server entry](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/index.ts), [package manifest](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/package.json)

| Hierarchical tool | Behavior |
|---|---|
| `discover-sap-data` | Search service and entity names, with category and result limits |
| `get-entity-metadata` | Fetch schema, property types, key definitions and advertised capabilities |
| `execute-sap-operation` | Read collections, read one entity, create, update or delete against the configured execution destination |

Hierarchical mode is the default. Flat mode registers collection reads, optional single-entity reads
and CRUD tools according to each entity's metadata. Both modes also expose metadata resources.
The May change lets hierarchical execution accept entity type or entity-set names and return a clear
error for types without an addressable set. `DISABLE_READ_ENTITY_TOOL` applies to flat-mode
single-entity registration. [Hierarchical registry](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/tools/hierarchical-tool-registry.ts), [flat registry](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/tools/sap-tool-registry.ts)

## May OData V4 and key handling

- Discovery now runs both catalogs and tries a V4 metadata URL with `srvd_a2x` if the `srvd` route fails. A successful fallback updates the service URL for subsequent operations. The V2 branch skips entries with an unparseable service URL. [Merge commit](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/commit/9ae49cf), [catalog and metadata handling](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/services/sap-discovery.ts)
- Entity types inherit missing keys and key properties from their base type. The key builder handles typed single and composite values. The parser changed its key selector, and an August report on issue #17 confirmed the named composite keys appeared in sample metadata. The issue remains open and namespace-prefixed XML is a separate open parser concern. [Key handling commit](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/commit/398a402), [issue #17](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/issues/17), [unmerged parser PR](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/30)

## Authentication, safety and deployment

- The Cloud Foundry MTA binds Destination, Connectivity and XSUAA. Discovery uses a technical SAP destination. Hierarchical execution can forward the caller's XSUAA JWT to a separate Principal Propagation destination. The deployment guide also permits Basic Authentication on the execution destination. Flat mode does not apply the hierarchical registry's per-user token wiring. [Deployment guide](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/docs/DEPLOYMENT.md), [destination service](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/services/destination-service.ts), [registry wiring](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/mcp-server.ts)
- The HTTP entry provides XSUAA authorization-code, discovery, client-registration and refresh routes. The middleware validates the XSUAA bearer token on MCP requests when bound. Role templates are declared. The inspected tool registries had no per-operation MCP scope checks. This scan did not verify end-to-end PKCE or OAuth compatibility. [HTTP routes](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/index.ts), [auth service](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/services/auth-service.ts), [role templates](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/xs-security.json)
- The HTTP entry uses Helmet and CORS and supplies a health route and session expiry. The SDK's DNS-rebinding guard is disabled on the served Express MCP route. Service include/exclude patterns constrain discovery, with no global write ceiling like ARC-1's. [HTTP entry](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/index.ts), [service filter configuration](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/services/service-discovery-config.ts), [ARC-1 authorization](../../docs_page/authorization.md)
- Streamable HTTP is the wired transport and carries session event streams. An exported function starts stdio for an embedding caller, but the `start:stdio` script runs a module that does not invoke it. The source has no separate legacy SSE listener. Main exposes `/health` through the HTTP entry. [Package scripts](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/package.json), [stdio export](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/mcp-server.ts), [HTTP entry](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/src/index.ts)

Main declares build, lint and typecheck scripts. Its source tree has no test suite, release workflow
or checked-in CI. The project's August parser-test and CI proposals remain unmerged.
[Current main tree](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/tree/9ae49cf), [package scripts](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/9ae49cf/package.json), [parser proposal](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/30), [CI proposal](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/31)

## Relevance to ARC-1

| Pattern | Classification against ARC-1 main | Evidence |
|---|---|---|
| Discover built-in V2/V4 OData catalogs and perform generic entity CRUD | **NOT-PLANNED** in ARC-1 core | ARC-1 exposes ADT developer workflows and a limited set of native OData functions for UI5/FLP. `SAPRead type=SRVB include=service_info` returns published service metadata, and `SAPDiagnose odata_perf` measures an existing host-relative service route. Extensions have a separately gated non-ADT surface. [Developer guide](../dev-guide.md), [service info handler](../../src/adt/service-info.ts), [extensions reference](../../docs_page/configuration-reference.md#extensions-feat-61) |
| Separate technical and per-user destinations | **ALREADY-HAVE** for ARC-1's BTP model | ARC-1 already supports a technical design-time destination, strict per-user ADT execution through Principal Propagation or user-token exchange, and a distinct default-off shared Basic multi-target mode. [Enterprise authentication](../../docs_page/enterprise-auth.md), [multi-target setup](../../docs_page/multi-target-setup.md) |
| Compact tool surface and scoped search | **ALREADY-HAVE** for ARC-1's ADT workflows | Standard intent tools and hyperfocused mode keep ARC-1's tool count bounded. `SAPTargets` has an aggregate-only target catalog. [Tool reference](../../docs_page/tools.md), [multi-target setup](../../docs_page/multi-target-setup.md) |
| OAuth client compatibility | **ALREADY-HAVE** for ARC-1's documented clients | ARC-1 documents Copilot Studio and native MCP OAuth clients through its XSUAA proxy. Upstream issue #13 concerns this bridge's own OAuth paths. [ARC-1 XSUAA setup](../../docs_page/xsuaa-setup.md), [enterprise authentication](../../docs_page/enterprise-auth.md), [upstream issue #13](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/issues/13) |

## Changelog and relevance tracker

| Date | Upstream evidence | ARC-1 classification |
|---|---|---|
| 2026-05-22 | [`9ae49cf`](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/commit/9ae49cf) merges [PR #20](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/20), extending existing V4 discovery with parallel V2/V4 catalog queries, metadata fallback and entity-set resolution. [Earlier V4 discovery](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/blob/f55ea5b732ffac7f1273b346b9b796797f5373e9/src/services/sap-discovery.ts) | **NOT-PLANNED** for generic OData catalog and entity access. ARC-1's smaller SRVB metadata contract is already implemented. [Service binding metadata](../dev-guide.md#service-binding-odata-info-sapread-typesrvb-includeservice_info) |
| 2026-05-12 | [`398a402`](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/commit/398a402) implements typed keys, inheritance and separate discovery/execute destinations | **ALREADY-HAVE** split BTP destinations in ARC-1. **NOT-PLANNED** for generic OData key construction. [BTP destination setup](../../docs_page/btp-destination-setup.md), [non-ADT scope](../dev-guide.md#odata-based-read-non-adt--flp-ops) |

## Issue and proposal status

| Date | Upstream evidence | ARC-1 classification |
|---|---|---|
| 2026-09-15 | Open [#33](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/issues/33) reports local Joule Desktop and BTP workarounds for discovery, server setup and SAP requests | **NOT-PLANNED** for generic OData execution in ARC-1 core. Reported patches are outside upstream main. [ARC-1 non-ADT surface](../dev-guide.md#odata-based-read-non-adt--flp-ops) |
| 2026-08-11 | Open PRs [#26](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/26), [#27](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/27), [#28](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/28), [#30](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/30) and [#31](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/31) propose OData result guidance, OAuth redirects, direct connectivity, namespace-aware parsing and CI. [#29](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/29) and [#32](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/32) propose lint and client documentation updates | **ALREADY-HAVE** bounded ADT data results, direct SAP connectivity, XSUAA client handling and CI. **NOT-PLANNED** for a generic OData CSDL parser. [Data response budget](../../src/adt/data-result-context.ts), [deployment](../../docs_page/deployment.md), [XSUAA setup](../../docs_page/xsuaa-setup.md), [test workflow](../../.github/workflows/test.yml) |
| 2026-08-10 | Open [PR #25](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/25) proposes restricting HTTP methods used for generic OData operations. An August comment on [#17](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/issues/17) verifies keys in specific V2 metadata samples after the May parser change | **ALREADY-HAVE** operation checks and separately scoped non-ADT extension requests. **NOT-PLANNED** for generic OData key/CRUD handling. [ARC-1 authorization](../../docs_page/authorization.md), [extension configuration](../../docs_page/configuration-reference.md#extensions-feat-61) |
| 2026-06-18 | Open [PR #23](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/pull/23) proposes using `@arc-mcp/xsuaa-auth` | **ALREADY-HAVE** in ARC-1. The bridge still has its own XSUAA route handling on main. [ARC-1 package](../../package.json), [ARC-1 XSUAA setup](../../docs_page/xsuaa-setup.md) |
| 2026-04-28 | [#21](https://github.com/lemaiwo/btp-sap-odata-to-mcp-server/issues/21) created and later closed with no description | No change to classify. |

The scan checked both in-range commits, both in-range new issues, the updated composite-key report
and public pull request records. GitHub has no tagged release notes in the window. Current-source
claims refer to main at `9ae49cf`. ARC-1 comparisons use `a7e35186f`.

_Last updated: 2026-12-01. Scan range: 2026-03-30 through 2026-12-01._
