# fr0ster/mcp-abap-adt commit and issue tracker

_Last updated: 2026-12-01. The comparison covers 2026-06-24 through v26.0.0. The trackers catch up from the April commit and issue cursors._

[Comparison](../05-fr0ster-mcp-abap-adt.md) · [Upstream releases](https://github.com/fr0ster/mcp-abap-adt/releases) · [Upstream changelog](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/CHANGELOG.md)

## Scan scope

- GitHub reported 202 published releases, including 63 since 2026-06-24. The documentation uses UTC publication dates. The source changelog fills gaps where a release note is empty or a changelog entry lacks a GitHub Release.
- The default branch advanced from tracker cursor `3a3fa65` to `9666fd2` (v26.0.0). Its ancestry adds 4,676 unique commits, including 248 multi-parent merges. The tracker assigns commits to the first GitHub release containing the commit and uses the commit's author date. The server/listing count includes older history that was outside tracked groups.
- The commit index triages all new metadata and applies detailed source comparisons to externally visible changes. The primary evidence is release notes, PR changes and the tagged implementation. Small commits within a PR share its evaluation where the behavior is the same. A skipped internal or maintenance commit has no independent ARC-1 implication established by the available source.
- The issue tracker adds 73 issues by number from the GitHub listing, including reports before the June documentation date. The historical issue index retains eight pull requests and one report (#9) that no longer appears in the listing. The tracked total therefore differs from the 127 current GitHub issues. Issue states follow GitHub, including reports still open after a related release.

## Stats

| Metric | Commits | Issues |
|---|---:|---:|
| Total on GitHub | 5,551 | 127 |
| Tracker entries | 4,806 | 136 |
| New tracker entries | 4,676 | 73 |
| Evaluated | 1,289 | 136 |
| Skipped commits / out-of-scope issues | 3,517 | 35 |
| Open tracked issues | — | 7 |
| Pending triage | 0 | 0 |

## Focused evaluations

| Upstream source | ARC-1 relevance | Evaluation |
|---|---|---|
| v25.0.0 `4ce2af4` | GAP, FEAT-21 | [ABAP keyword documentation](evaluations/4ce2af4-keyword-documentation.md) |
| v25.0.0 `80935f8` | PARTIAL after [#1382](https://github.com/arc-mcp/arc-1/pull/1382) merged source reads on December 2. Revisions and writes remain deferred | [Native `TYPE/DG`](evaluations/80935f8-type-group-native-adt.md) |
| v25.0.0 `25f7d59`, v26.0.0 `abbab30` | PARTIAL | [Source outlines and partial reads](evaluations/25f7d59-source-parts-and-outlines.md) |
| v24.2.0 `fa1a694` | PARTIAL | [abapGit package loop](evaluations/fa1a694-abapgit-package-loop.md) |
| v23.1.0 `898541d`, v15.0.0 `98cc129` | PARTIAL | [ATC and Unit result lifecycle](evaluations/898541d-atc-and-unit-result-lifecycles.md) |
| v20.0.0 `d0ed171`, v24.1.1 and #394 | PARTIAL, OPS-06 | [Session recovery and held state](evaluations/d0ed171-session-recovery-and-held-state.md) |
| v18.1.0 `642537a` | PARTIAL | [Transport object/task maintenance](evaluations/642537a-transport-object-maintenance.md) |
| v14.1.0 `23e822a`, open #386–388 | PARTIAL | [Service binding preview evidence](evaluations/issue-386-service-preview-evidence.md) |
| #77, #30 | ALREADY-HAVE | [Function signatures](evaluations/issue-77-fm-update-parameter-loss.md) and [object history and transport contents](evaluations/issue-30-object-history-transport-contents.md) |

No new implementation priority was established for ARC-1. Native TLS and Host/Origin checks retain [FEAT-07](../../../docs_page/roadmap.md#feat-07) and [SEC-14](../../../docs_page/roadmap.md#sec-14). Runtime execution, direct RFC and debuggers stay outside core under [ADR-0009](../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md).

Use the [competitor tracker procedure](../../../.claude/commands/update-competitor-tracker.md) for subsequent updates.
