# Generate an explicit source history revision

- **Priority**: Medium
- **Sources**: [#236](https://github.com/oisee/vibing-steampunk/issues/236)
- **ARC-1 component**: SAPRead source revision history

## Upstream behavior

Issue #236 asks for deliberate create-version operations at object and include scope and describes an upstream version-selection problem.

## ARC-1 on main

[ARC-1 SAPRead](../../../../src/handlers/read.ts) already lists revisions and reads a chosen historical version. Available reads depend on object type and SAP release.

## Assessment and decision

PARTIAL. No evidence yet of a qualified native mutation contract for creating a revision. Keep current read behavior and revisit only with a documented native entry point and demand.
