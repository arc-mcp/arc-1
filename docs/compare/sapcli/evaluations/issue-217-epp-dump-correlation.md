# sapcli issue #217 · EPP correlation in short dumps

**Priority** · Medium
**Source** · [Issue #217, 2026-10-05](https://github.com/jfilak/sapcli/issues/217),
[`f895ac6`, 2026-10-01](https://github.com/jfilak/sapcli/commit/f895ac6)
**ARC-1 component** · [Dump detail](../../../../src/adt/diagnostics.ts)

## Upstream proposal

The issue proposes reading EPP root context and connection IDs from a dump's unformatted text
representation to correlate it with trace records. The current CLI reads formatted dump text.
The proposal and release compatibility are unverified on a live system by this scan.

## ARC-1 assessment

**PARTIAL**. ARC-1 already combines XML and formatted dump text and returns bounded metadata
and sections. The current result has no dedicated fields for these proposed EPP identifiers.
[ARC-1 tools](../../../../docs_page/tools.md#sapdiagnose).

## Decision

Treat it as supporting research for [FEAT-09](../../../../docs_page/roadmap.md#feat-09). First
verify identifier availability and authorization on a representative system, and prove that
it can correlate to a completed trace owned by the caller.
