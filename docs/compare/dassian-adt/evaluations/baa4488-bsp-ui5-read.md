# Evaluation: BSP and UI5 reads

**Priority** Medium

**Source** [`baa4488b`, 2026-06-22](https://github.com/DassianInc/dassian-adt/commit/baa4488b)

**ARC-1 component** [SAPRead BSP and BSP_DEPLOY](../../../../src/handlers/read.ts)

## What they did

Dassian registered three previously unwired capabilities. One browses or reads a BSP app's
filestore. Another checks app files for a substring and returns matching files. The third queries
UI5 app-index metadata. The current [handler](https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/BspHandlers.ts)
shows the observed boundaries.

## ARC-1 current state

SAPRead `BSP` lists and browses the filestore and returns individual files. `BSP_DEPLOY` reports
deployment information when its feature probe allows it. These are native ADT operations.
[ARC-1 BSP contract](../../adt/apis/12-ui5-bsp-filestore.md),
[feature gates and handlers](../../../../src/handlers/read.ts).

## Assessment and decision

**PARTIAL.** Filestore read coverage overlaps. App-wide text search and app-index lookup are
separate workflows. An evidenced user need and a bounded, release-qualified ADT path would support
an independent proposal. This scan does not add a roadmap item or a broader SQL fallback.
