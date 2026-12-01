# External cookie sessions and session recovery

**Priority**: Medium
**Source**: [`53968cd`, 2026-10-17, v9.0.0](https://github.com/marcellourbani/abap-adt-api/commit/53968cd), [`fe5a7f1`, 2026-10-18, v9.1.0](https://github.com/marcellourbani/abap-adt-api/commit/fe5a7f1), [`04fbe7e`, 2026-10-19, v9.2.0](https://github.com/marcellourbani/abap-adt-api/commit/04fbe7e), [#49](https://github.com/marcellourbani/abap-adt-api/issues/49), [#50](https://github.com/marcellourbani/abap-adt-api/issues/50)
**ARC-1 component**: `src/adt/http.ts`, `src/adt/crud.ts`, [SEC-23](../../../../docs_page/roadmap.md#sec-23)

## What the library added

An external provider can load and renew cookies, supply a retry policy, and invalidate stale context IDs. The default external policy allows one stateless read replay, with explicit policy needed for writes or stateful calls. v9.1.0 adds coalesced acquisition and isolated cookie probes. v9.2.0 recognizes session timeouts in status text and ingests cookies from error responses. The open issues concerned coupling a CSRF reset to login state in older releases and ignoring cookies on failed HTTP responses.

## ARC-1 current state

ARC-1 reloads externally refreshed cookie files at recovery or before CSRF bootstrap when outside a live stateful context. It ingests response cookies at the HTTP headers boundary and manages lock/write/unlock inside one tool call. BTP principal propagation has its own identity requirements and session handling. ARC-1's experimental local SAML bearer qualification remains SEC-23.

## Assessment and decision

**PARTIAL**. The coalesced external provider is useful reference material for operator-managed sessions. Preserve ARC-1's existing cookie and principal-propagation boundaries. Cookie capture on error is already present and this scan adds no session-provider roadmap item.
