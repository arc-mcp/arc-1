# Check candidate class parts together

**Priority** · Medium
**Source** · [`7e9940f`, 2026-11-22](https://github.com/jfilak/sapcli/commit/7e9940f) and [`8c5b345`, 2026-11-22](https://github.com/jfilak/sapcli/commit/8c5b345)
**ARC-1 component** · [Syntax batches](../../../../src/adt/syntax-batch.ts)

## Upstream change

sapcli submits multiple candidate source artifacts for one class in a single native
`abapCheckRun`. Its check-in can check pending main source and local/test includes together.
The upstream commit reports verifying the main source and three includes on a live system.

## ARC-1 assessment

**PARTIAL**. ARC-1 has bounded native syntax batches for stored objects and individual
candidate-source checks. A stored-object batch does not check the interactions between
several unsaved parts of one class. [Syntax handler](../../../../src/handlers/syntax.ts).

## Decision

Keep as evidence under [FEAT-69](../../../../docs_page/roadmap.md#feat-69). Resume if a workflow
needs simultaneous class-part edits and the target release can verify complete diagnostics.
