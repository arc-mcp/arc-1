# Evaluation: function-group source in one read

**Priority** Existing FEAT-92 research

**Source** [Dassian SourceHandlers at `9da9e31b`](https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/SourceHandlers.ts)

**ARC-1 component** [FUGR expansion](../../../../src/adt/client.ts)

## What they did

Dassian reads the function group's ADT object structure, discovers source links for includes and
function modules, and fetches them in parallel.

## ARC-1 current state

ARC-1 already supports `SAPRead(type="FUGR", expand_includes=true)` and expands nested include
sources with depth and total-block limits. It uses its own traversal and result structure.
[ARC-1 FUGR tool guide](../../../../docs_page/tools.md#function-group-source-search).

## Assessment and decision

**PARTIAL.** Both reduce round trips. The difference in discovery and output is relevant to the
existing [FEAT-92](../../../../docs_page/roadmap.md#feat-92) common-walker work. Keep the existing
ownership and bounds contract. No separate bulk tool is proposed.
