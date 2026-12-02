# DassianInc/dassian-adt — competitive tracker

> **Current source** [Dassian `9da9e31b`, 2026-10-19](https://github.com/DassianInc/dassian-adt/commit/9da9e31b)
>
> **MCPB fork** [`e6f2b1e9`, 2026-03-31](https://github.com/albanleong/abap-mcpb/commit/e6f2b1e9)
>
> **Comparison baseline** ARC-1 main `a7e35186f`

| Metric | Value |
|---|---|
| Stars on 2026-12-01 | 22 Dassian, 0 MCPB fork |
| GitHub releases and tags | 0 in both repositories |
| Registered MCP tools | 62 Dassian, 25 MCPB fork |
| Dassian default-branch history | 96 reachable commits |
| Commit records | 33 total. 20 added since the previous cursor `6f9d20b`, 13 verified baseline entries |
| Commit dispositions | 26 evaluated, 7 skipped, 0 pending |
| Public issues | 3 evaluated and open |
| New evaluations | 1 BSP/UI5 read evaluation |

## Findings

- **Partial** BSP filestore reads overlap. Cross-file search and UI5 app-index lookup remain
  separate features. [BSP evaluation](evaluations/baa4488-bsp-ui5-read.md).
- **Partial** Dassian follows object-structure links. ARC-1's shared walker follows INCLUDE statements from the function pool.
  [Function-group evaluation](evaluations/fugr-bulk-fetch-pattern.md).
- **Partial** The in-app Entra gate is an optional browser step in Dassian's OAuth flow. ARC-1
  supports incoming enterprise identity and configured BTP target routing.
  [Current comparison](../07-dassian-adt.md), [multi-system evaluation](evaluations/multi-system-landscape-xml.md).
- **Already have** ARC-1 covers include-aware CRLF-preserving edits, pre-release inactive checks,
  unknown-column remediation, native TTYP creation, revision reads, native PrettyPrint, and
  quick-fix proposals and deltas. [Parity evidence](../08-dassian-adt-feature-gap.md).
- **Not planned** Core execution and the generated helper implementation used in parts of Dassian's
  DDIC and CTS workflows are outside ADR-0009. [Execution evaluation](evaluations/abap-run-execution.md).

## Supporting material

- [Commit tracker](commits.json), [issue tracker](issues.json)
- [2026-04-16 historical deep analysis](deep-analysis-2026-04-16.md)
- [Comparison and changelog](../07-dassian-adt.md), [current gap analysis](../08-dassian-adt-feature-gap.md)

_Last updated: 2026-12-01 (2026-04-14 to 2026-12-01 UTC, Dassian through `9da9e31b` and MCPB through `e6f2b1e9`)._
