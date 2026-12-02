# CTS organization and import evidence

- **Priority**: Medium
- **Sources**: [`e45e142`](https://github.com/oisee/vibing-steampunk/commit/e45e142), [`2f2a7e0`](https://github.com/oisee/vibing-steampunk/commit/2f2a7e0), [`9789f00`](https://github.com/oisee/vibing-steampunk/commit/9789f00), [`84f841e`](https://github.com/oisee/vibing-steampunk/commit/84f841e), [`1a3a053`](https://github.com/oisee/vibing-steampunk/commit/1a3a053), [`a3a0068`](https://github.com/oisee/vibing-steampunk/commit/a3a0068), [`f39c1cb`](https://github.com/oisee/vibing-steampunk/commit/f39c1cb), [#393](https://github.com/oisee/vibing-steampunk/issues/393), [#408](https://github.com/oisee/vibing-steampunk/issues/408)
- **ARC-1 component**: SAPTransport and ADT write transport context

## Upstream behavior

VSP v2.57.0 and v2.59.x add transport choice, request filtering, entry mutations, CTS project association, transports of copies, import queue upload, and status from historical transport logs. Some paths use the ZADT_VSP function bridge. Issues #393 and #408 report a 7.50 response shape and missing transport propagation on a FUNC write, respectively.

## ARC-1 on main

[`SAPTransport`](../../../../src/handlers/transport.ts) supports creation, exact transport candidates, removal of an object key, release reconciliation and source-based transport review. CTS release state and downstream import state are distinct. [The ADT transport client](../../../../src/adt/transport.ts) contains release-specific organizer parsing.

## Assessment and decision

PARTIAL. Qualify 7.50 get-by-request handling and FUNC transport selection before changing outgoing requests. A concrete operator workflow and a native ADT contract would be needed for new Basis-facing operations. [ADR-0009](../../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) excludes the bridge from core.
