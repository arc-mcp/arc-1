# ATC stored results and ABAP Unit run lifecycle

- **Priority**: Medium for comparison.
- **Source**: [898541d](https://github.com/fr0ster/mcp-abap-adt/commit/898541d), authored 2026-11-03; [PR #345](https://github.com/fr0ster/mcp-abap-adt/pull/345), v23.1.0. Unit carriers from [98cc129](https://github.com/fr0ster/mcp-abap-adt/commit/98cc129), authored 2026-09-30; [PR #255](https://github.com/fr0ster/mcp-abap-adt/pull/255), v15.0.0. [Issue #286](https://github.com/fr0ster/mcp-abap-adt/issues/286), opened 2026-10-06, identified SAP_BASIS 7.58 native runner endpoint availability.
- **ARC-1 component**: [SAPDiagnose](../../../../src/handlers/diagnose.ts), [diagnostics reference](../../../../docs_page/tools.md#sapdiagnose).

fr0ster exposes start/status/result and target-specific ABAP Unit tools, a caller-selected sync runner and ATC result reads by Display ID. The current tool family tracks transport and system support. [ATC result handler](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/src/handlers/atc/high/handleGetATCResult.ts) · [Tool catalog](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/docs/user-guide/AVAILABLE_TOOLS.md).

ARC-1 supports harmless runs with structured completion, JUnit output or statement/branch/procedure coverage and release-aware corroboration. ATC has bounded runs, findings and explicit incomplete coverage. A general stored-result lookup by Display ID would be separate from this request/response contract.

**Decision**: PARTIAL. Preserve release qualification and bounded run semantics. Consider stored-result access if a workflow must consume independent native ATC runs.
