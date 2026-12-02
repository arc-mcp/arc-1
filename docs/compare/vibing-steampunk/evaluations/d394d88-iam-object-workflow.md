# Business catalogs and IAM app assignment

- **Priority**: Medium
- **Sources**: [`d394d88`](https://github.com/oisee/vibing-steampunk/commit/d394d88)
- **ARC-1 component**: SAPRead/SAPWrite object coverage

## Upstream behavior

v2.58.0 adds native ADT creation for business catalogs and IAM apps and a catalog-to-app assignment workflow.

## ARC-1 on main

At the December 1 baseline, SAPRead already returned active SIA6 IAM app definitions on systems advertising the SIA6 discovery category. [#1339](https://github.com/arc-mcp/arc-1/pull/1339) introduced the read and [#1365](https://github.com/arc-mcp/arc-1/pull/1365) clarified discovery-limit errors. [ARC-1 API packages](../../../../docs_page/tools.md#api-package-writes-sod1-sod2) address a separate set of repository objects.

## Assessment and decision

**PARTIAL.** SIA1 business catalog support, SIA6 app creation and SIA7 catalog assignment were gaps on December 1. The maintainer requested a separate investigation into those operations on December 2. Target-specific discovery, package authorization and lifecycle behavior still need qualification.
