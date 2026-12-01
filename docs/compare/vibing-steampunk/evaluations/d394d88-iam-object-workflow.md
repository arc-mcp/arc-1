# Business catalogs and IAM app assignment

- **Priority**: Medium
- **Sources**: [`d394d88`](https://github.com/oisee/vibing-steampunk/commit/d394d88)
- **ARC-1 component**: SAPRead/SAPWrite object coverage

## Upstream behavior

v2.58.0 adds native ADT creation for business catalogs and IAM apps and a catalog-to-app assignment workflow.

## ARC-1 on main

The [ARC-1 tool registry](../../../../src/handlers/tool-registry.ts) does not register SIA1, SIA6 or SIA7. [ARC-1 API packages](../../../../docs_page/tools.md#api-package-writes-sod1-sod2) address a separate set of repository objects.

## Assessment and decision

GAP. Keep as object coverage evidence. Establish a demand case, target-specific endpoint discovery, package authorization and lifecycle evidence before adding a roadmap item.
