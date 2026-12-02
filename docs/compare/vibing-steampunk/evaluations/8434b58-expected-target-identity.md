# Expected SAP target identity

- **Priority**: Medium
- **Sources**: [`8434b58`](https://github.com/oisee/vibing-steampunk/commit/8434b58), [#382](https://github.com/oisee/vibing-steampunk/issues/382)
- **ARC-1 component**: ADT system information and multi-target configuration

## Upstream behavior

v2.60.0 adds a post-logon identity check. A legacy issue reports SID confusion when a system copy has a logical-system name from a different SID.

## ARC-1 on main

The ADT [system-information reader](../../../../src/adt/system-information.ts) exposes the SAP logon user. [Multi-target runtime](../../../../src/server/multi-target-runtime.ts) compares destination bindings with configured descriptors. SID/client comparison against a backend response remains open.

## Assessment and decision

GAP. Keep [SEC-28](../../../../docs_page/roadmap.md#sec-28). Qualify the backend-reported identifiers on each supported release. Treat the logical-system name as customizing, as issue #382 illustrates.
