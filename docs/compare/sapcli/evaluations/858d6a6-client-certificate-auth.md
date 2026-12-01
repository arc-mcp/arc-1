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

Revisit direct client certificates when a deployment requires them and can exercise SAP user mapping, key rotation and expiry. The roadmap tracks direct client identity in [SEC-27](../../../../docs_page/roadmap.md#sec-27) and server certificate fingerprint pinning in [SEC-24](../../../../docs_page/roadmap.md#sec-24).
