# gCTS selected-object commit and preflight

**Priority** · Medium
**Source** · [`4aa9da9`, 2026-11-19](https://github.com/jfilak/sapcli/commit/4aa9da9),
[`bb222c7`, 2026-11-19](https://github.com/jfilak/sapcli/commit/bb222c7),
[`d55896c`, 2026-11-19](https://github.com/jfilak/sapcli/commit/d55896c)
and [`1f113ad`, 2026-11-19](https://github.com/jfilak/sapcli/commit/1f113ad)
**ARC-1 component** · [SAPGit](../../../../src/handlers/git.ts)

## Upstream change

sapcli can construct a gCTS commit from named objects supplied directly or in a file.
It normalizes and deduplicates entries and validates repository membership by default.
The dry run produces the planned list without committing it.

## ARC-1 assessment

**PARTIAL**. ARC-1 exposes gCTS reads and separate gated abapGit writes.
The backend API and confirmation model differ from staging objects through ARC-1's abapGit bridge.
[Backend adapters](../../../../src/adt/gcts.ts).

## Decision

Use the upstream preflight as reference for [FEAT-22](../../../../docs_page/roadmap.md#feat-22).
A customer-backed operation still needs package and transport authorization, native backend evidence,
and a verified remote postcondition.
