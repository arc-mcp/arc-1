# Evaluation: Multi-system selection via SAP UI Landscape XML

**Priority** Existing architecture comparison

**Source** [`a5bcbfc`, 2026-04-12](https://github.com/DassianInc/dassian-adt/commit/a5bcbfc)

**ARC-1 component** [Multi-target setup](../../../../docs_page/multi-target-setup.md)

## What they did

Dassian can load multiple systems from JSON or SAP UI Landscape XML, builds a separate ADT client
and handler set for each, and injects `sap_system_id` into the tool schema when several systems
are available. The [current selection path](https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/index.ts)
uses a configured default when no explicit target is supplied.

## ARC-1 current state

ARC-1 defaults to a single target. Its opt-in BTP configuration supports discovered pinned and
aggregate routes with scoped access. Shared Basic and aggregate remain mutation-free. Approved
strict-PP pinned routes can opt into a verified subset of write and activation actions.
[ADR-0007](../../../adr/0007-shared-basic-identity-for-read-only-multi-target.md),
[ADR-0011](../../../adr/0011-broader-pinned-pp-mutations.md).

## Assessment and decision

**PARTIAL.** Both offer one-instance access to multiple SAP systems under different account and
target contracts. The SAP UI Landscape file workflow does not establish a need to change
ARC-1's verified BTP destination and authorization architecture.
