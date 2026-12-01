# Direct HTTP client certificate authentication

**Priority** · Medium
**Source** · [`858d6a6`, 2026-07-17](https://github.com/jfilak/sapcli/commit/858d6a6)
**ARC-1 component** · [Direct SAP HTTP client](../../../../src/adt/http.ts)

## Upstream change

sapcli accepts a client certificate and optional private key for HTTPS to SAP. Its authentication
resolver keeps CLI, environment and configuration precedence and requires certificate and key
from the same source. The HTTP session initializer is shared by ADT, gCTS, and OData.

## ARC-1 assessment

**GAP** for direct SAP mTLS. ARC-1 supports verifying SAP server certificates with configured
trust roots and managed principal propagation through BTP and Cloud Connector.
[Enterprise auth](../../../../docs_page/enterprise-auth.md).

## Decision

Track the upstream implementation as evidence. A native ARC-1 option needs a concrete
direct-connect customer case and a certificate lifecycle contract. [SEC-24](../../../../docs_page/roadmap.md#sec-24)
covers server certificate fingerprint pinning, a separate trust control.
