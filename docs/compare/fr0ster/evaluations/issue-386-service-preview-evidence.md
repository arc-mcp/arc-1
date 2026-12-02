# Service binding preview evidence

- **Priority**: Medium for comparison.
- **Source**: [23e822a](https://github.com/fr0ster/mcp-abap-adt/commit/23e822a), authored 2026-09-28; [PR #248](https://github.com/fr0ster/mcp-abap-adt/pull/248), v14.1.0. Open reports [#386](https://github.com/fr0ster/mcp-abap-adt/issues/386), [#387](https://github.com/fr0ster/mcp-abap-adt/issues/387) and [#388](https://github.com/fr0ster/mcp-abap-adt/issues/388), opened 2026-11-26.
- **ARC-1 component**: [Service status and OData metadata](../../../../src/adt/service-info.ts), [publication lifecycle](../../../../src/adt/devtools.ts).

fr0ster exposes a preview URL for an OData binding. The two unpublished-binding reports describe invalid URL content on the measured backend. The third report distinguishes activation from publication and cites a customizing-client refusal.

ARC-1's `SAPRead(type="SRVB", include="service_info")` returns no URL or entity-set evidence for an unpublished service. Its variant-aware publication is a separate operation. Applicable release, client and service shape determine what can be confirmed. [ARC-1 SRVB contract](../../../research/abap-types/types/srvb.md).

**Decision**: PARTIAL. Retain the publication-state check. Revisit dedicated preview URL support only with a measured published and unpublished contract for the target release.
