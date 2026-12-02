# Native type-group coverage

- **Priority**: Medium for the native implementation reference.
- **Source**: [80935f8](https://github.com/fr0ster/mcp-abap-adt/commit/80935f8), authored 2026-11-29; [PR #411](https://github.com/fr0ster/mcp-abap-adt/pull/411), released in [v25.0.0](https://github.com/fr0ster/mcp-abap-adt/releases/tag/v25.0.0).
- **ARC-1 component**: [SAPRead/SAPWrite](../../../../docs_page/tools.md#sapread) and [relation routing](../../../../src/adt/relation-objects.ts).

fr0ster exposes `TYPE/DG` metadata, source and revisions. It offers create, update, activate and delete only on premises. Its changelog reports that ABAP Cloud returned an authorization refusal on create. The handler family relies on `adt-clients` for the native lifecycle. [Handlers](https://github.com/fr0ster/mcp-abap-adt/tree/v26.0.0/src/handlers/type_group) · [Changelog](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/CHANGELOG.md#2500---2026-11-30).

ARC-1 handles the type in dependency relationships and has captured the native XML metadata, but its source registry does not expose a type-group reader or writer. [ARC-1 native capture](../../../research/abap-types/types/type.md) · [ARC-1 tool registry](../../../../src/handlers/tools.ts).

**Adoption decision.** Prioritize a source read so a developer can follow a classic type or constant back to its declaration. Authoring would need a separate use case and live write qualification. [Assessment](../../10-adoption-priorities.md), [ARC-1 implementation and live results, #1382](https://github.com/arc-mcp/arc-1/pull/1382).
