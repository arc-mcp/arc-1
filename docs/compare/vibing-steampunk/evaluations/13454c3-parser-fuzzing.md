# Fuzz tests for SAP response decoders

- **Priority**: Medium
- **Sources**: [`13454c3`](https://github.com/oisee/vibing-steampunk/commit/13454c3)
- **ARC-1 component**: ADT XML, feed and response bounds

## Upstream behavior

v2.59.0 added Go fuzz targets and bounded allocations. The current workflow runs an advisory job covering ADT exception XML, the ABAP statement parser and the data-cluster parser.

## ARC-1 on main

ARC-1 has [bounded response reads](../../../../src/adt/bounded-response.ts) and [fixture-based XML tests](../../../../tests/unit/adt/xml-parser.test.ts). No recurring parser-fuzz job is present in the ARC-1 workflow inventory.

## Assessment and decision

GAP. Keep [SEC-26](../../../../docs_page/roadmap.md#sec-26). Treat adversarial input as test-only and verify ARC-1’s parser contracts and resource budgets.
