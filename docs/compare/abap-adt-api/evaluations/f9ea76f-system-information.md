# ADT system information

**Priority**: Medium
**Source**: [`f9ea76f`, 2026-11-10, v10.0.0](https://github.com/marcellourbani/abap-adt-api/commit/f9ea76f)
**ARC-1 component**: `src/adt/system-information.ts`, [SEC-25](../../../../docs_page/roadmap.md#sec-25)

## What the library added

`ADTClient.getSystemInformation()` requests the version-1 JSON representation of `GET /sap/bc/adt/core/http/systeminformation`. The library declares `systemID`, `client`, `userName`, `userFullName` and `language`, and casts the decoded JSON to that interface.

## ARC-1 current state

ARC-1 calls that endpoint with the same media type to read `userName`, with a bounded response and a fallback for older systems. The documented native verification for that call is BTP only. Destination `sap-sysid` and `sap-client` are configuration inputs. SEC-25 concerns comparing an expected tuple with an authorized observation for the reached system.

## Assessment and decision

**PARTIAL**. The declarations supply candidate wire fields for SEC-25. An unchecked JSON cast cannot prove that the backend returned all fields, that they have the declared types, or how the response behaves across releases. Retain the roadmap item's live qualification requirement. A forced mismatch must fail before subsequent SAP work if this feature is implemented.
