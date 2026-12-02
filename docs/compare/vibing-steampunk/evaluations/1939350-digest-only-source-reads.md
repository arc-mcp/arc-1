# Digest-only and conditional source reads

- **Priority**: Medium
- **Sources**: [`1939350`](https://github.com/oisee/vibing-steampunk/commit/1939350)
- **ARC-1 component**: SAPRead and the source cache

## Upstream behavior

v2.60.0 adds source metadata without the body and a digest conditional for clients that already have that source. Both bypass VSP’s response cache.

## ARC-1 on main

[`SAPRead(format="editable")`](../../../../src/handlers/editable-source.ts) reads fresh source and returns a hash with source. [`src/cache/caching-layer.ts`](../../../../src/cache/caching-layer.ts) checks SAP ETags for server-side cache reuse. [`src/adt/crud.ts`](../../../../src/adt/crud.ts) checks an optional expected hash under a write lock.

## Assessment and decision

PARTIAL. [FEAT-96](../../../../docs_page/roadmap.md#feat-96) already covers bounded class overviews and read budgets. Consider a fresh caller-visible digest only if the workflow needs to retain or re-read content across tool calls.
