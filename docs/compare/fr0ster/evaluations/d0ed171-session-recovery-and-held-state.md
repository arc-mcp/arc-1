# Session recovery and explicit HTTP-held state

- **Priority**: Medium for comparison.
- **Source**: [d0ed171](https://github.com/fr0ster/mcp-abap-adt/commit/d0ed171), authored 2026-10-22; [PR #309](https://github.com/fr0ster/mcp-abap-adt/pull/309), v20.0.0. Dead-session recovery [PR #370](https://github.com/fr0ster/mcp-abap-adt/pull/370), v24.1.1. Reconnect [issue #394](https://github.com/fr0ster/mcp-abap-adt/issues/394), opened 2026-11-26, remains open at scan time.
- **ARC-1 component**: [ADT transport](../../../../src/adt/http.ts) and [per-user transport](../../../../src/server/per-user-transport.ts).

The HTTP server can intentionally retain an SAP connection across tool calls. The stdio server offers leftover-session handling. v24.1.1 adds separate recovery behavior when SAP rejects a session. The upstream issue records a further reconnect scenario involving a network interruption. [Upstream HTTP contract](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/http/README.md#held-state-and-the-long-session).

ARC-1 reuses qualified transports tied to a per-user credential, invalidates stale session/cookie state and uses a synchronous lock/mutate/unlock block. Its pinned write route avoids resending ambiguous mutations. [OPS-06](../../../../docs_page/roadmap.md#ops-06) retains the multi-target and bearer/SAML reuse cases.

**Decision**: PARTIAL. Keep locks within one authorized call. Use new live evidence about the affected route to revisit credential-bound reuse under OPS-06.
