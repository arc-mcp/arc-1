# marcellourbani/abap-adt-api — Commit & Issue Tracker

[abap-adt-api](https://github.com/marcellourbani/abap-adt-api) is a TypeScript ADT client and an implementation reference for ARC-1. The separately maintained [MCP wrapper](../02-mcp-abap-abap-adt-api.md) pins version 8.4.3 on its current main and exposes its own tool catalog.

_Last updated: 2026-12-01 (commits after v8.3.0 / `4a58dde` through v10.1.2 / `ea3174c`; new issues and state changes checked through 2026-12-01.)_

## Scope and counts

The library has 122 stars, 114 tags and zero GitHub Release objects. Its current [v10.1.2 manifest](https://github.com/marcellourbani/abap-adt-api/blob/ea3174c/package.json) uses Effect v4, `@effect/platform-node`, fast-xml-parser and html-entities. It supports the existing Promise client and an Effect-native surface, with Node 20.19.5+ on the Node 20 line or 22.15+. The source changelog documents the v10.0.0 migration. Other changes below use the tagged histories and commits. [GitHub tags](https://github.com/marcellourbani/abap-adt-api/tags), [changelog](https://github.com/marcellourbani/abap-adt-api/blob/ea3174c/CHANGELOG.md)

| Metric | Commits | Issues |
|---|---:|---:|
| Tracked | 109 | 30 |
| Added this scan | 62 | 11 |
| Open / closed | — | 11 / 19 |
| Evaluated | 58 | 30 |
| Pending evaluation | 0 | 0 |
| Skipped by status | 51 | 0 |
| Linked evaluation files | 15 | 8 |

The commit count uses the actual [tracker records](commits.json), including reviewed skips. Of the evaluated records, 11 commits and nine issues have skip priority. The previous tracker counters overstated the number of stored commit rows by six. The [issue tracker](issues.json) keeps its original historical scope and adds every issue newer than #44. Issue states reflect GitHub even where a later source fix covers the report. Issue #1 predates the tracker coverage.

## New library evidence

| Date | Source and what changed | ARC-1 classification |
|---|---|---|
| 2026-11-29 | v10.1.0–v10.1.2, [`09a34de`](https://github.com/marcellourbani/abap-adt-api/commit/09a34de), [`1cd846d`](https://github.com/marcellourbani/abap-adt-api/commit/1cd846d): discover keyword-documentation routes, search by query and retrieve topics. v10.1.1 strengthened public types and v10.1.2 cached discovery in route resolution. | **GAP**, [FEAT-21](../../../docs_page/roadmap.md#feat-21). The API returns raw bodies and does not settle the structured-result requirement. [Evaluation](evaluations/09a34de-keyword-documentation.md) |
| 2026-11-29 | [`86bf0ad`](https://github.com/marcellourbani/abap-adt-api/commit/86bf0ad), v10.1.0: merge of object relations capabilities, graph, pairwise references and set comparison ([`b3f06fe`](https://github.com/marcellourbani/abap-adt-api/commit/b3f06fe), 2026-11-21). | **PARTIAL**. ARC-1 has bounded native relation networks via experimental `SAPNavigate.relations`. Pairwise and set primitives are library references for cases outside the qualified ARC-1 action. [Evaluation](evaluations/b3f06fe-native-relations.md) |
| 2026-11-23 | Merged library PRs [#66](https://github.com/marcellourbani/abap-adt-api/pull/66), [#67](https://github.com/marcellourbani/abap-adt-api/pull/67) and [#69](https://github.com/marcellourbani/abap-adt-api/pull/69), first tagged in v10.1.0: project-nested CTS requests, ATC variant listing and activation message/inactive-object handling. The implementation commits date to Nov 18 and 21. | **ALREADY-HAVE**. See ARC-1 `src/adt/transport.ts` (`parseTransportList`), `src/adt/devtools.ts` (`listAtcVariants`, activation XML and outcome parsing). |
| 2026-11-23 | Merged library PRs [#70](https://github.com/marcellourbani/abap-adt-api/pull/70) and [#71](https://github.com/marcellourbani/abap-adt-api/pull/71), first tagged in v10.1.0: exact/URI-resolved DDIC repository access and a generic Atom feed entry reader. | **PARTIAL**. Compare ARC-1 scoped CDS and diagnostic feeds in `src/adt/cds-impact.ts`, `src/adt/diagnostics.ts` and `src/adt/revision-feed.ts`. Preserve the current resource-specific contracts. DDIC lookup options are a reference for [FEAT-79](../../../docs_page/roadmap.md#feat-79). |
| 2026-11-10 | v10.0.0, [`f9ea76f`](https://github.com/marcellourbani/abap-adt-api/commit/f9ea76f): ADT system information with declared system ID, client, user and language. [`9009391`](https://github.com/marcellourbani/abap-adt-api/commit/9009391) is the commit at the published tag. | **PARTIAL**. ARC-1 uses the same resource for the user field. SID and client are candidate wire fields for SEC-28. [Evaluation](evaluations/f9ea76f-system-information.md) |
| 2026-11-08 | [`32488c2`](https://github.com/marcellourbani/abap-adt-api/commit/32488c2): Effect v4 transport and Effect Schema replace axios, fp-ts and io-ts; typed errors and pluggable layers. The implementation began in [`783cb4c`](https://github.com/marcellourbani/abap-adt-api/commit/783cb4c) on Oct 19. | **NOT-PLANNED** as a dependency migration. ARC-1 already uses its own undici and Zod adapter (`package.json`, `src/adt/http.ts`). |
| 2026-10-19 | v9.2.0, [`04fbe7e`](https://github.com/marcellourbani/abap-adt-api/commit/04fbe7e): session timeout classification, stale-context cleanup and cookie handling for error responses. | **ALREADY-HAVE** cookie capture at the response-header boundary. External cookie renewal is a separate **PARTIAL** overlap. [Evaluation](evaluations/53968cd-external-cookie-sessions.md) |
| 2026-10-18 | v9.1.0, [`fe5a7f1`](https://github.com/marcellourbani/abap-adt-api/commit/fe5a7f1): reusable cookie loading and acquisition split from the library transport. | **PARTIAL**. ARC-1 reloads externally refreshed cookie files. It does not own acquisition through this transport extension contract. [Evaluation](evaluations/53968cd-external-cookie-sessions.md) |
| 2026-10-17 | v9.0.0, [`53968cd`](https://github.com/marcellourbani/abap-adt-api/commit/53968cd): external cookie sessions, explicit renewal policy and request/response middleware. [`3a5ae33`](https://github.com/marcellourbani/abap-adt-api/commit/3a5ae33) also hardened dump parsing and session errors. | **PARTIAL** for external credential acquisition. **ALREADY-HAVE** scoped session recovery and dump parsing through ARC-1 `src/adt/{http,diagnostics}.ts`. |
| 2026-10-10 | v8.5.0, library PRs [#51](https://github.com/marcellourbani/abap-adt-api/pull/51), [#53](https://github.com/marcellourbani/abap-adt-api/pull/53) and [#54](https://github.com/marcellourbani/abap-adt-api/pull/54): generic TTYP creation, trailing-minus preservation in numeric decoding, and debugger extensions. | **ALREADY-HAVE** TTYP persistence and sign preservation as strings (`src/adt/{ddic-xml,xml-parser}.ts`). Debugger features are **NOT-PLANNED** ([ADR-0009](../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md)). |
| 2026-08-04 | v8.4.2 and v8.4.3, [`54058df`](https://github.com/marcellourbani/abap-adt-api/commit/54058df), [`5665167`](https://github.com/marcellourbani/abap-adt-api/commit/5665167): debugger detach and public overload typing. | **NOT-PLANNED** in ARC-1 core under ADR-0009. |
| 2026-06-14 | v8.4.1, [`4eb6a36`](https://github.com/marcellourbani/abap-adt-api/commit/4eb6a36): explicit text/plain for SQL and DDIC data-preview POSTs. | **ALREADY-HAVE** on ARC-1 text-body paths (`src/adt/{client,table-query}.ts`). |
| 2026-04-27 | v8.4.0, [`a41db57`](https://github.com/marcellourbani/abap-adt-api/commit/a41db57), [`7b9ffbe`](https://github.com/marcellourbani/abap-adt-api/commit/7b9ffbe): single transport and inactive-object API updates. Also included the Apr 26 RAP generator work ([`169874a`](https://github.com/marcellourbani/abap-adt-api/commit/169874a)) after the v8.3.0 tracker baseline. | **ALREADY-HAVE** transport details, inactive-object reads and guarded UI/Web API service generation (`src/adt/{transport,client,service-generator}.ts`). |

## Historical items now covered

ARC-1 ships DDIC domain/data-element writes, source text-pool reads and edits, package moves, revision lists and reads, type hierarchy, abapGit management, PrettyPrint settings, binding publication, inactive-object reads, and quick-fix proposals and deltas. See the [tool reference](../../../docs_page/tools.md) and `src/adt/{ddic-xml,text-elements,refactoring,revision-feed,abapgit,devtools}.ts`. Quick-fix delta preparation and ATC exemption proposals have distinct contracts. Exemption submission remains outside the ARC-1 proposal read ([#990](https://github.com/arc-mcp/arc-1/issues/990)).

Rename and extract method remain under [FEAT-05](../../../docs_page/roadmap.md#feat-05). Contextual keyword documentation remains under [FEAT-21](../../../docs_page/roadmap.md#feat-21). The library's declaration of SID and client is an input to [SEC-28](../../../docs_page/roadmap.md#sec-28). None of these source comparisons establishes live support for a SAP release.
