# Discovery-driven ABAP keyword documentation

**Priority**: Medium
**Source**: [`09a34de`, v10.1.0](https://github.com/marcellourbani/abap-adt-api/commit/09a34de), [`a2a7a6a`, v10.1.1](https://github.com/marcellourbani/abap-adt-api/commit/a2a7a6a), [`1cd846d`, v10.1.2](https://github.com/marcellourbani/abap-adt-api/commit/1cd846d), all dated 2026-11-29
**ARC-1 component**: [FEAT-21](../../../../docs_page/roadmap.md#feat-21)

## What the library added

The library resolves a discovery-advertised keyword-documentation route, searches by term and opens a topic. It passes requested language and version and includes a legacy documentation route. v10.1.1 exports the route/version types and v10.1.2 resolves the route using cached ADT discovery. Search and topic methods return response bodies as strings. The methods complement the earlier [contextual F1 API](7d5c653-abap-documentation.md).

## ARC-1 current state

ARC-1's [native probe](../../../research/2026-12-01-abap-f1-documentation.md) received browser HTML on 7.50, 7.58 and 8.16. An HTTP 200 result alone did not distinguish useful help from a miss. Native keyword matches exceeded 64 KiB on 7.58 and 8.16.

## Assessment and decision

**GAP**. The discovery and route behavior is a reference for FEAT-21. Keep the existing trigger of measured response bounds and a clear no-result signal on two releases. The library's raw HTML handling leaves the structured response and contextual identifier qualification open.
