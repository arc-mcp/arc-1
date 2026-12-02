# oisee/vibing-steampunk — Commit & Issue Tracker

Tracking changes to [ARC-1’s Go upstream](https://github.com/oisee/vibing-steampunk) for the [comparison](../01-vibing-steampunk.md).

_Last updated: 2026-12-01. Narrative scan from 2026-04-27. Commit tracker resumed after `1989ce1` (2026-04-15)._

## Coverage

| Metric | Value |
|--------|-------|
| Latest GitHub release | [v2.62.1](https://github.com/oisee/vibing-steampunk/releases/tag/v2.62.1), 2026-11-16 |
| Published releases and stars | 80 releases; 544 stars |
| In-window releases | 25, v2.40.0 through v2.62.1 |
| Default-branch commits | 1167 total; 737 recorded since the start of this tracker |
| Recorded commit dispositions | 366 evaluated; 371 skipped |
| Since the tracker checkpoint | 636 history entries, 355 GitHub per-commit detail records |
| Issues | 142 tracked; 69 open; 73 closed |
| Issue changes | 75 added; 16 previously tracked states changed |
| Evaluation notes | 50 |

Release groups use Git tag ancestry. Per-commit dates are Git author dates. Issues use GitHub creation dates. Commit triage uses public commit messages and per-commit file lists, checking patches for conclusions about changed behavior. Merge, build-only and other housekeeping entries are kept for tracker continuity.

## Current evaluations

| Area | Classification | Evidence and ARC-1 follow-up |
|------|----------------|-----------------------------|
| Expected backend identity | **GAP** | [v2.60.0 identity pin and legacy SID caveat](evaluations/8434b58-expected-target-identity.md). [SEC-28](../../../docs_page/roadmap.md#sec-28) |
| SAP parser fuzzing | **GAP** | [v2.59.0 advisory fuzz targets](evaluations/13454c3-parser-fuzzing.md). [SEC-29](../../../docs_page/roadmap.md#sec-29) |
| Digest-only source reads | **PARTIAL** | [Read-side conditional checks](evaluations/1939350-digest-only-source-reads.md) complement ARC-1’s locked write hash and server-side cache. [FEAT-96](../../../docs_page/roadmap.md#feat-96) covers bounded reads |
| Transport organizer, queue and import evidence | **PARTIAL** | [CTS organizer comparison](evaluations/e45e142-cts-organizer-workflows.md). Existing native ARC-1 paths and specific SAP releases require separate qualification |
| Archive import and guarded cleanup | **PARTIAL** | [ZIP import comparison](evaluations/0a83078-archive-import-cleanup.md). [FEAT-75](../../../docs_page/roadmap.md#feat-75) covers dependent deletion |
| Source plug-in authoring | **PARTIAL** | [Enhancement safety and creation](evaluations/038b439-enhancement-authoring.md). [FEAT-03](../../../docs_page/roadmap.md#feat-03) retains non-BAdI authoring |
| Dump-to-log discovery and typed clusters | **PARTIAL** | [Log/cluster evaluation](evaluations/64d1734-log-discovery-and-data-clusters.md). [FEAT-88](../../../docs_page/roadmap.md#feat-88) and [FEAT-89](../../../docs_page/roadmap.md#feat-89) |
| Caller-aware dependency contracts | **PARTIAL** | [Callers, source contracts and load graph](evaluations/ee5a239-caller-aware-context.md). [FEAT-79](../../../docs_page/roadmap.md#feat-79) is related |
| Syntax-only snippets | **GAP** | [Stand-alone snippet check](evaluations/38876f2-standalone-snippet-syntax.md). Existing ARC-1 targets are repository objects or candidate edits |
| IAM catalogs, apps and assignments | **PARTIAL** | ARC-1 reads active SIA6 apps. The separate [follow-up](evaluations/d394d88-iam-object-workflow.md) covers SIA1 catalogs, SIA6 creation and SIA7 assignments. |
| Explicit version creation | **PARTIAL** | [Issue #236](evaluations/issue-236-version-creation.md). ARC-1 version reads are available; an explicit create operation needs native evidence |

The [VSP API-policy issue](evaluations/issue-124-sap-api-policy-v42026.md) remains open upstream. Its previous assessment records the unresolved SAP policy question. Execution, RFC, debuggers and custom ABAP helper installs remain outside ARC-1 core under [ADR-0009](../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md).

The commit tracker and issue tracker sit next to this page. See [the update command](../../../.claude/commands/update-competitor-tracker.md) for the tracker workflow.
