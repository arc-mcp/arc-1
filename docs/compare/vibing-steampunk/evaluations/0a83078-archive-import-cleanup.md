# Archive import and version-checked cleanup

- **Priority**: Medium
- **Sources**: [`0a83078`](https://github.com/oisee/vibing-steampunk/commit/0a83078), [`1b917ee`](https://github.com/oisee/vibing-steampunk/commit/1b917ee), [`ae8f064`](https://github.com/oisee/vibing-steampunk/commit/ae8f064), [#355](https://github.com/oisee/vibing-steampunk/issues/355), [#396](https://github.com/oisee/vibing-steampunk/issues/396)
- **ARC-1 component**: SAPGit and repository deletion

## Upstream behavior

v2.59.0 adds offline ZIP import and job status, followed by dependency-ordered cleanup of only the objects imported. The workflow compares expected versions to live versions before deletion.

## ARC-1 on main

[SAPGit](../../../../src/handlers/git.ts) offers repository-oriented abapGit operations, including clone and pull, and separate gCTS operations. [The write precondition](../../../../src/adt/crud.ts) protects source updates and scoped edits. It does not guard delete-by-version.

## Assessment and decision

PARTIAL. Reuse [FEAT-75](../../../../docs_page/roadmap.md#feat-75) for dependency-aware deletion. Version evidence is useful input to its design. Do not copy the job/bridge implementation into core ([ADR-0009](../../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md)).
