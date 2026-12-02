# Evaluation: function-group source in one read

**Disposition** Shared include traversal shipped in [ARC-1 #1348](https://github.com/arc-mcp/arc-1/pull/1348).

**Source** [Dassian SourceHandlers at `9da9e31b`](https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/SourceHandlers.ts)

**ARC-1 component** [FUGR expansion](../../../../src/adt/client.ts)

## What they did

Dassian reads the function group's ADT object structure, discovers source links for includes and
function modules, and fetches them in parallel.

## ARC-1 current state

ARC-1 already supports `SAPRead(type="FUGR", expand_includes=true)` on premises. The shared program walker starts at the function pool, prioritizes customer includes and reports omissions. Expanded text has a 40,000-character limit and source reads have a 20-second deadline.
[ARC-1 FUGR tool guide](../../../../docs_page/tools.md#function-group-source-search).

## Assessment and decision

**PARTIAL.** Both provide source in one tool call. Dassian fetches the links advertised in the object structure. ARC-1 follows INCLUDE statements within its ownership and size limits. A developer can request a known function module directly when the expansion is partial.
