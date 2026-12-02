# Source outlines and partial reads

- **Priority**: Medium for comparison.
- **Source**: [25f7d59](https://github.com/fr0ster/mcp-abap-adt/commit/25f7d59), authored 2026-11-29; [PR #409](https://github.com/fr0ster/mcp-abap-adt/pull/409) and [PR #410](https://github.com/fr0ster/mcp-abap-adt/pull/410), v25.0.0. Compact [abbab30](https://github.com/fr0ster/mcp-abap-adt/commit/abbab30), authored 2026-11-30, [PR #414](https://github.com/fr0ster/mcp-abap-adt/pull/414), v26.0.0.
- **ARC-1 component**: [SAPRead source selection](../../../../src/handlers/read.ts), [ABAP method extraction](../../../../src/context/method-surgery.ts).

The full server lists an outline and reads identified class/interface methods, program events and routines. Available shapes depend on the object kind and the SAP backend. The compact API gives these reads their own `HandlerGetPartial` tool in v26.0.0. The v25.0.0 server also lists include parents and makes supported `PROG/P` outlines and enhancement implementation reads available on ABAP Cloud. [Source handler](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/src/handlers/source/readonly/handleGetSourcePart.ts) · [Compact handler](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/compact-readonly-entries/src/handlers/handleHandlerGetPartial.ts).

ARC-1 already extracts and edits class methods, reads local class parts and performs bounded FORM/MODULE edits. Its program outline/event and source-selection surface differs. ARC-1's name-based edit safety specifically excludes event blocks without a reliable range. The existing [FEAT-105](../../../../docs_page/roadmap.md#feat-105) covers caller selection of a verified include parent for syntax checking, a separate need from a standalone parent listing.

**Decision**: PARTIAL. Keep the existing source-surgery contract. Consider native outline/read evidence if a workflow needs the additional nodes.
