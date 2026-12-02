# CTS object move and task compression

- **Priority**: Medium for comparison.
- **Source**: [642537a](https://github.com/fr0ster/mcp-abap-adt/commit/642537a), authored 2026-10-12; [PR #294](https://github.com/fr0ster/mcp-abap-adt/pull/294), released in [v18.1.0](https://github.com/fr0ster/mcp-abap-adt/releases/tag/v18.1.0).
- **ARC-1 component**: [SAPTransport](../../../../src/handlers/transport.ts) and [CTS ADT client](../../../../src/adt/transport.ts).

fr0ster adds dedicated `SortAndCompressTransportTask` and `MoveTransportObjects` tools. Its generated inventory lists request/task inputs and a distinct object-entry operation. Earlier [issue #221](https://github.com/fr0ster/mcp-abap-adt/issues/221), opened 2026-09-21, covered task creation and removal of selected entries. ARC-1 supports removal. Adding a task to an open request is separate. [Current tool inventory](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/docs/user-guide/AVAILABLE_TOOLS.md#high-level-group).

ARC-1 creates new transport requests, reads CTS contents, removes selected entries and reviews verified historical source. Standalone task creation, generalized object move and task compression are absent. [FEAT-90](../../../../docs_page/roadmap.md#feat-90) addresses a different need, expanding historical review beyond source.

**Decision**: PARTIAL. Defer the extra mutations without an operator use case and verified entry, request and authorization contracts.
