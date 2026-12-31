# Security Best Practices Guide

A consolidated security reference for ARC-1 operators. This guide covers hardening, authentication, authorization, and incident response. It references detailed setup guides where appropriate rather than duplicating their content.

Reviewing ARC-1 for your organization? Start with the **[Security Review](security.md)**.

---

## 1. Security Architecture Overview

ARC-1 enforces authorization at three stacked gates. All relevant gates must allow an operation for it to succeed.

| Layer | What it checks | Controlled by |
|-------|---------------|---------------|
| **Server ceiling** | Positive opt-in flags such as `SAP_ALLOW_WRITES`, `SAP_ALLOW_FREE_SQL`, `SAP_DENY_ACTIONS` | ARC-1 administrator |
| **User permission** | Scopes from XSUAA/OIDC JWTs or API-key profiles | BTP/IdP/ARC-1 administrator |
| **SAP authorization** | SAP authorization objects (`S_DEVELOP`, `S_ADT_RES`, package auth, etc.) | SAP Basis / role admin |

Checks are additive: server ceiling AND user scope/profile AND SAP authorization must all pass. If any layer blocks, the operation fails. The server safety config acts as a hard ceiling - user scopes can only restrict further, never expand beyond server config.

For the full model, scope definitions, API-key profiles, and BTP role mapping, see [Authorization & Roles](authorization.md).

---

## 2. Authentication Methods and When to Use Each

| Scenario | Transport | MCP Client Auth | Recommended Guide |
|----------|-----------|----------------|-------------------|
| Local development (single user) | stdio | None | [Local Development](local-development.md) |
| Shared server (single access level) | HTTP | One `ARC1_API_KEYS` entry | [API Key Setup](api-key-setup.md) |
| Team server (role-based access) | HTTP | Multiple API keys with profiles | [API Key Setup](api-key-setup.md) |
| Enterprise (per-user identity) | HTTP | OIDC / JWT | [OAuth / JWT Setup](oauth-jwt-setup.md) |
| Enterprise + SAP audit trail | HTTP | OIDC / JWT + Principal Propagation | [OAuth / JWT](oauth-jwt-setup.md) + [PP Setup](principal-propagation-setup.md) |
| BTP Cloud Foundry | HTTP | XSUAA OAuth | [XSUAA Setup](xsuaa-setup.md) |

When XSUAA is enabled, the verifier can chain XSUAA, OIDC, and configured API keys. Separate strict
PP and API-key instances are the recommended topology. A single mixed instance is also supported:
set `SAP_PP_STRICT=false` explicitly, so JWT calls use PP and API-key calls use the shared SAP identity.

For the full decision guide and common combinations, see [Authentication Overview](enterprise-auth.md).

---

## 3. OIDC/JWT Configuration Checklist

When using an external identity provider (Entra ID, Okta, Keycloak, etc.), configure these environment variables or CLI flags:

| Variable / Flag | Required | Description |
|----------------|----------|-------------|
| `SAP_OIDC_ISSUER` / `--oidc-issuer` | **Yes** | OIDC issuer URL. Must match the `iss` claim in tokens. |
| `SAP_OIDC_AUDIENCE` / `--oidc-audience` | **Yes** | Expected `aud` claim value. For Entra ID v2.0, this is the raw client ID GUID. For v1.0, it is `api://{client-id}`. |
| `SAP_OIDC_CLOCK_TOLERANCE` / `--oidc-clock-tolerance` | No | Clock skew tolerance in seconds for `exp`/`nbf` validation. Default: 0. Useful when server and IdP clocks drift. |

Verification checklist:

- [ ] `SAP_OIDC_ISSUER` matches the `iss` claim in your tokens exactly (trailing slashes matter).
- [ ] `SAP_OIDC_AUDIENCE` matches the `aud` claim in your tokens (inspect locally; do not paste production bearer tokens into public token decoders).
- [ ] The OIDC provider includes ARC-1 scopes (`read`, `write`, `data`, `sql`, `transports`, `git`, `admin`) in the `scope` or `scp` claim. Tokens without scope claims default to read-only access.
- [ ] OIDC discovery at `{issuer}/.well-known/openid-configuration` and its advertised `jwks_uri` are reachable from ARC-1.
- [ ] The issuer and JWKS TLS certificates are trusted by Node.js. `--insecure` affects SAP connections, not OIDC; add an internal CA with `NODE_EXTRA_CA_CERTS` when needed.

ARC-1 validates tokens per the OAuth 2.0 Protected Resource model (RFC 9700): signature verification via JWKS, issuer match, audience match, and expiration check.

---

## 4. API Key Security

### Key Generation

Always use cryptographically random keys with sufficient entropy:

```bash
openssl rand -base64 32
```

### Per-Key Profiles

Use `--api-keys` to assign each key a profile with specific scopes and safety restrictions. The old single `--api-key` mode was removed because it made the access level ambiguous.

```bash
arc1 --api-keys "$VIEWER_KEY:viewer,$DEV_KEY:developer,$SQL_KEY:developer-sql"
```

### Key Rotation

- Rotate keys on a regular schedule (quarterly recommended) and immediately upon suspected compromise.
- Multi-key mode allows rolling rotation: add the new key, distribute it, then remove the old key.
- Audit logs include the profile name (e.g., `api-key:viewer`) to identify which key was used, aiding in compromise investigation.
- API key rotation requires updating all clients that use the affected key.

### Limitations

API keys identify roles, not individuals. They do not support per-user SAP audit trails. For user-level identity, use OIDC or XSUAA.

For full setup instructions, see [API Key Setup](api-key-setup.md).

---

## 5. Safety Configuration Best Practices

All safety flags are **positive opt-ins** (default: `false` / restrictive). Enable only what you need.

### SAP API Policy and data-access gates

SAP's API Policy FAQ Q33 places business-data reads and backend SQL outside ADT's intended
development-tooling scope. The API Policy also conditions agent-driven API sequences and large-scale
extraction on documented, endorsed pathways. **[SAP API Policy & Architecture Alignment](sap-api-policy-and-architecture.md)**
explains the recommended custom-MCP architecture and the remaining ADT-channel and control gaps.

Two ARC-1 capabilities can expose business data or execute ad-hoc SQL and require explicit env vars before they are reachable:

| Capability | Env var | Default | Policy note |
| ---------- | ------- | ------- | ----------- |
| Table previews, [saved SAPscript texts](tools.md#stored-sapscript-long-texts) and [SLG1 messages](tools.md#saved-application-logs-actionapplication_log) | `SAP_ALLOW_DATA_PREVIEW=true` | `false` (off) | Reads application data; authenticated callers also need `data` scope. |
| Freestyle ABAP SQL (`SAPQuery(action=sql)`) | `SAP_ALLOW_FREE_SQL=true` | `false` (off) | Executes ad-hoc ABAP SQL; authenticated callers also need `sql` scope. |
| Exact table/CDS blocklist (experimental) | `SAP_BLOCKED_DATA_SOURCES=USR02,PA0002` | empty (off) | Defense-in-depth denial with live CDS/replacement lineage; unresolved requests fail closed. Not an allowlist or SAP authorization replacement. |

**For data access whose specific use is documented or authorized by SAP:** this narrower technical
profile removes caller-authored SQL, the largest parser and SQL-Console surface. It does not establish
API-policy permission:

```bash
SAP_ALLOW_DATA_PREVIEW=true
SAP_ALLOW_FREE_SQL=false
SAP_BLOCKED_DATA_SOURCES=USR02,PA0002
```

Blocklist + free SQL is a technically supported *advanced* profile, subject to the same SAP allowance;
it is less restrictive and subjects callers to the strict static-SQL subset.
Either way, apply **SAP Note 3772411** independently — this feature is default-off and remediates
nothing, and `SAP_ALLOW_WRITES=false` does not neutralize a database-side mutation reached through a
vulnerable SQL Console host expression.

**Recommendation, including dev/test:** keep both flags off unless the specific use has a documented
allowance or SAP authorization under the applicable agreements. An internal approval or technical
opt-in is insufficient. Conservative data gates reduce exposure; they do not establish permission
for the remaining ADT development operations. Review those against FAQ Q33 as well.

### Recommended production defaults

| Setting                            | Recommended | Rationale                                                                                      |
|------------------------------------|-------------|------------------------------------------------------------------------------------------------|
| `SAP_ALLOW_WRITES`                 | `false` unless writes are needed | Blocks every mutation — object writes, activation, transport writes, git writes. |
| `SAP_ALLOW_FREE_SQL`               | `false` on sensitive systems | Blocks `SAPQuery(action=sql)`. |
| `SAP_ALLOW_DATA_PREVIEW`           | `false` unless application data is needed | Blocks table previews and `SAPQuery` actions `long_text` / `application_log`. |
| `SAP_BLOCKED_DATA_SOURCES`         | Exact sensitive sources when data access is approved; keep data access disabled if the target lacks the required catalog metadata | Experimental, default-off emergency brake, slower by design (extra SAP metadata calls, no cache). Requires catalog access to `DD02L` and `DDLDEPENDENCY` under the caller identity; blocking either prevents table-lineage proof. Missing data-preview support returns `DATA_POLICY_UNAVAILABLE`. Fails closed on unsupported lineage but leaves every unlisted source eligible. Not an allowlist, not a DCL replacement, and not a remediation for SAP Note 3772411. |
| `SAP_ALLOWED_PACKAGES`             | `$TMP` or `Z*,Y*,$TMP` | Restricts writes to custom-code packages. Prefix wildcards (`Z*`), exact matches, and DEVCLASS subtree rules (`ZFOO/**` — `ZFOO` plus every transitive sub-package) are all supported; subtree resolution is fail-closed on SAP errors. Reads are never package-gated. |
| `SAP_ALLOW_TRANSPORT_WRITES`       | `false` unless CTS needed | Opt-in for transport mutations (`SAPTransport.create`/`release`/`delete`).                           |
| `SAP_ALLOW_GIT_WRITES`             | `false` unless Git needed | Opt-in for gated abapGit mutations and SAP-side Git egress. It does not enable gCTS mutations, which remain quarantined before HTTP; accepted abapGit mutations without an authoritative postcondition return incomplete. |
| `SAP_DENY_ACTIONS`                 | Use for fine-grained blocks | E.g. `SAPWrite.delete,SAPManage.flp_*` — overrides scope + flag checks.                              |
| `SAP_PP_STRICT`                    | Explicit `true` for production PP | Keeps the PP instance JWT-only. JWT PP failures always fail closed; explicit `true` also rejects API-key / non-JWT requests. |

### API-key profiles (non-BTP multi-user)

For HTTP-streamable deployments without XSUAA/OIDC, use `ARC1_API_KEYS` with per-key profile names. Each profile maps to a scope set AND a partial SafetyConfig intersected with the server ceiling.

| Profile           | Scopes                                                  | Default `allowedPackages` |
|-------------------|---------------------------------------------------------|---------------------------|
| `viewer`          | `[read]`                                                | —                         |
| `viewer-data`     | `[read, data]`                                          | —                         |
| `viewer-sql`      | `[read, data, sql]`                                     | —                         |
| `developer`       | `[read, write, transports, git]`                        | `$TMP`                    |
| `developer-data`  | `[read, write, data, transports, git]`                  | `$TMP`                    |
| `developer-sql`   | `[read, write, data, sql, transports, git]`             | `$TMP`                    |
| `admin`           | all 7 scopes (implies everything)                       | (unrestricted)            |

A user's effective safety is always the intersection of (1) the server ceiling, (2) their profile's partial safety, and (3) their JWT scopes. Per-user config can only tighten, never widen.

Important: API-key `developer*` profiles are sandboxed to `$TMP` by design. If a key must write to transportable packages, use a tightly scoped `admin` key with a narrow server-side `SAP_ALLOWED_PACKAGES`, or use OIDC/XSUAA for per-user authorization.

Full authorization model: [authorization.md](authorization.md).

---

## 6. Scope Implications

ARC-1 scopes have transitive grants that operators should understand:

| Scope assigned | Scopes effectively granted | Reason |
|---------------|---------------------------|--------|
| `write` | `write` + `read` | A developer who can write can also read |
| `sql` | `sql` + `data` | A user who can run freestyle SQL can also preview tables |
| `admin` | all 7 scopes | Emergency/operator profile, still limited by server flags |
| `read` | `read` only | No transitive grants |
| `data` | `data` only | No transitive grants |
| `transports` | `transports` only | Specialized CTS scope; mutations also need `write` |
| `git` | `git` only | Specialized Git scope; mutations also need `write` |

This means:

- Assigning `write` without `read` is unnecessary -- `write` already includes `read`.
- Assigning `sql` without `data` is unnecessary -- `sql` already includes `data`.
- Assigning `data` does NOT grant `read` (source code access) -- these are independent dimensions.
- Assigning only `transports` or only `git` is not enough for mutations -- grant `write` as well.

The scope model separates several dimensions: **objects** (source code: `read`/`write`), **data** (table contents: `data`/`sql`), and **shared infrastructure** (CTS and Git: `transports`/`git`). A developer may need full source code access without being able to query production data, and vice versa.

---

## 7. Reverse Proxy Requirements

When deploying ARC-1 behind a reverse proxy (nginx, HAProxy, Traefik, etc.) outside of Cloud Foundry:

| Requirement | Details |
|-------------|---------|
| **TLS termination** | Terminate TLS at the proxy. ARC-1's HTTP listener does not handle TLS natively. |
| **Header sanitization** | Strip or overwrite `X-Forwarded-For`, `X-Forwarded-Proto`, and `X-Forwarded-Host` from incoming requests to prevent spoofing. Only the proxy should set these. |
| **Proxy headers** | Forward `Host`, `X-Real-IP`, and `X-Forwarded-For` to ARC-1 for accurate logging. |
| **Health check** | Expose `/health` without authentication for load balancer probes. |
| **Timeouts** | Set proxy read/write timeouts above the longest ABAP Unit or ATC budget in use: 300 seconds by default, 600 for the CI actions, or `timeoutSeconds`. |
| **Request size** | MCP JSON bodies default to **100 KiB**. Administrators can set `ARC1_MAX_HTTP_REQUEST_BYTES` up to 16 MiB; raising only the proxy limit has no effect. Oversized requests return 413. Compressed JSON/form bodies return 415; disable request compression in clients and gateways. Align proxy limits and timeouts, and review the [request admission and memory guidance](configuration-reference.md#http-request-bodies) before raising the limit. |

Example nginx configuration is provided in the [API Key Setup](api-key-setup.md#behind-a-reverse-proxy-nginx) guide.

---

## 8. BTP-Specific Security

### XSUAA Role Collections

Scopes are assigned to BTP users via role templates and role collections in the BTP Cockpit. The seven scopes (`read`, `write`, `data`, `sql`, `transports`, `git`, `admin`) map to role templates (`MCPViewer`, `MCPDeveloper`, `MCPDataViewer`, `MCPSqlUser`, `MCPAdmin`) that are combined into role collections for assignment.

### Principal Propagation

When `SAP_PP_ENABLED=true`, each MCP user's JWT identity flows through to SAP via BTP Destination Service. For on-premise systems this routes through Connectivity Service + Cloud Connector principal propagation; for BTP ABAP Environment it uses a cloud-to-cloud destination such as `OAuth2UserTokenExchange`. SAP sees the real user identity for authorization checks and audit logging. JWT PP failures always fail closed. Separate strict PP and API-key instances are recommended. With explicit `SAP_PP_STRICT=false`, one supported instance can accept both: JWT calls use PP and API-key calls use the shared technical SAP identity.

Experimental multi-target v1 enforces strict Principal Propagation for PP destinations. It also has a
separate, default-off `BasicAuthentication` exception for mutation-free on-premise targets. That
exception requires `ARC1_MULTI_TARGET_ALLOW_BASIC_AUTH=true`, an XSUAA-authenticated caller, one
non-rolling CF process, a least-privileged technical SAP user, and a principal-type-None Cloud
Connector mapping with internal HTTPS. SAP then sees only the shared technical user, so human
attribution comes from ARC-1 audit records rather than SAP. It is never PP fallback and must not be
used when per-user SAP authorization or horizontal scaling is required. See
[ADR-0007](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0007-shared-basic-identity-for-read-only-multi-target.md)
and [Multi-System Setup](multi-target-setup.md).

For [scoped pinned PP writes](multi-target-writes.md), every call also requires the global write
ceiling, destination opt-in and restrictions, verified raw write scope, read access grant and exact
write-target grant. Aggregate and Basic connections stay mutation-free. `MCPTargetDeveloper`
contains application-wide functional scopes: enable target-filtered mode before assigning it.
Package restrictions do not constrain what authored ABAP does when activated or run by ABAP Unit;
keep `SAPDiagnose.unittest` denied unless that execution is intended.

### Shared SAP login lifetime and credential rotation

Single-target HTTP deployments reuse the shared identity's SAP login cookies and CSRF token
across tool calls (#871). Each call still gets fresh object/package caches and its own scope
restrictions. JWT principal-propagation clients and multi-target clients do not receive this
shared transport.

Single-target Cloud Connector principal propagation reuses each user's **own** login when
`SAP-Connectivity-Authentication` carries a JWT with a known expiry. A different credential or
route gets a separate login. Reuse ends at ten minutes or credential expiry, whichever comes first;
the pool retains at most 500 entries. Other PP authentication modes and multi-target routes stay
request-local. In stderr/file audit logs, successful `auth_pp_created` events report `transportReuse`
as `pooled-new`, `pooled-reused`, or `request-local` without exposing credentials. This tracks the
transport, not SAP logins: a reused transport can still need to log on again after SAP ends its session.

This reduces repeated logins. SAP's unused-session limit is consistent with the symptoms in
[#1085](https://github.com/arc-mcp/arc-1/issues/1085), but that deployment's cause still needs SAP-side
confirmation. On a cold login, other calls wait for its first response. A session reset can interrupt
another call's CSRF bootstrap; write contexts remain separate.

**Transport renewal:** once a transport is ten minutes old, a new HTTP request gets a replacement.
Requests already created retain the old one, so lock/save/unlock and late responses stay together.
The age is measured with a monotonic clock. Renewal can add authentication/CSRF requests and latency;
the amount depends on the workload. `ARC1_MAX_CONCURRENT` limits simultaneous SAP requests, not
logons per minute. Stdio's existing transport lifetime is unchanged.

**A password change is not session revocation.** A replacement discards runtime cookies and
re-reads `SAP_COOKIE_FILE`, but can reload the same still-valid ticket. `SAP_COOKIE_STRING` and
startup-resolved destination credentials do not hot-reload. SAP can accept configured session
cookies or SSO tickets without checking the accompanying Basic password; existing requests may
also outlive ten minutes. Renewal is therefore not a fixed credential-revocation deadline.
See SAP's [HTTP security session documentation](https://help.sap.com/saphelp_gbt10/helpdata/en/c9/71e72f422b455993c47b132c408ef5/content.htm).

For planned technical-user credential rotation, update ARC-1's configured credentials or shared
destination and restart **every instance** so subsequent calls use the new configuration. A still-valid
session can hide outdated credentials until renewal; repeated rejected logons can then lock the
technical account under SAP's configured policy. A normal request may retry authentication once,
whereas a rejected CSRF bootstrap may stop at its first attempt.

For urgent revocation, first stop access through ARC-1 and have the SAP administrator terminate
the affected HTTP security sessions (SM05) and address outstanding SSO tickets under the system's
incident procedure. Restarting ARC-1 discards its in-memory cookies; it does not revoke tickets
copied elsewhere. Replace configured cookie files/strings too if using the development SSO bridge.
ARC-1's existing 401 recovery is not a revocation mechanism and does not guarantee automatic
recovery of a write. For principal propagation, lock the user in SAP and terminate their HTTP
security sessions (SM05). Unmapping alone may leave an issued SSO ticket usable; ending sessions
alone lets a still-authorized user log on again.
Revoke BTP access too; already-issued tokens and admitted calls may remain valid.

SAP recommends `login/create_sso2_ticket=3` to issue assertion tickets without logon tickets, but
legacy SSO consumers may require `2`. Have the SAP owner assess that landscape-wide setting
separately; changing issuance does not revoke existing tickets. See
[SAP's ticket configuration guidance](https://help.sap.com/saphelp_scm700_ehp02/helpdata/en/4e/0a0e6dbce42287e10000000a15822b/content.htm).

SAP sees the shared technical user across calls. Use ARC-1's per-call audit records for MCP-user
attribution, or use principal propagation when SAP must authorize and audit each human separately.

### Destination Service

BTP Destination Service centralizes SAP connection details and credentials. ARC-1 resolves the destination at runtime. Use `SAP_BTP_DESTINATION` for shared-user destinations or the BTP ABAP `OAuth2UserTokenExchange` per-user destination. Use `SAP_BTP_PP_DESTINATION` when an on-premise shared startup destination and PrincipalPropagation destination must be separate.

If Cloud Connector uses path-level allowlists, include non-ADT OData routes needed by ARC-1 features, especially:
- `/sap/opu/odata/UI2/PAGE_BUILDER_CUST` for FLP launchpad management (`SAPManage` FLP actions)
- `/sap/opu/odata/UI5/ABAP_REPOSITORY_SRV` for UI5 ABAP Repository metadata reads

For detailed setup instructions:

- [XSUAA Setup](xsuaa-setup.md) -- role templates, role collections, xs-security.json
- [Principal Propagation Setup](principal-propagation-setup.md) -- Cloud Connector, CERTRULE, per-user destinations
- [BTP Destination Setup](btp-destination-setup.md) -- Destination Service configuration
- [Authorization & Roles: BTP XSUAA role templates](authorization.md#btp-xsuaa-role-templates) -- role-to-scope mapping

---

## 8a. Layered rate limiting

ARC-1 ships three independent rate-limiting layers, each addressing a distinct threat:

- **Layer 1 — HTTP edge** (per-IP, `express-rate-limit`). OAuth endpoints use `ARC1_AUTH_RATE_LIMIT` (default `20/min/IP`). All MCP route styles share the MCP HTTP value: unset derives `max(OAuth × 30, 600)`, while `ARC1_MCP_HTTP_RATE_LIMIT` can replace it or explicitly disable it with `0`. Middleware runs before bearer auth and returns HTTP `429` with `Retry-After` + RFC 9331 headers.
- **Layer 2 — Per-user MCP quota** (per-user token bucket, `rate-limiter-flexible`). Applied at the top of `handleToolCall`. Prevents one developer's runaway LLM from monopolizing the shared semaphore. Returns an MCP tool error with structured `retryAfter` (not HTTP 429) so the agent loop backs off correctly. Single env var: `ARC1_RATE_LIMIT` — **off by default**, multi-user deployments opt in (typical: `60/min/user`).
- **Layer 3 — SAP-bound shared semaphore** (server-wide FIFO queue). One `Semaphore` for the whole process, shared across all `AdtClient` instances including per-user PP clients. Caps concurrent SAP HTTP requests at `ARC1_MAX_CONCURRENT` (default `10`) — true server-wide, not per-user. Honors `Retry-After` on `429`/`503` from SAP / BTP gateways (single retry, clamped to 60 s). Excess requests wait in queue; no rejection.

All three layers are per-instance and in-memory. Multi-instance attackers cost `N × limit` for Layers 1 + 2 — acceptable trade-off for the stateless-deployment property.

For the full operator picture (threat model, sizing math against `rdisp/wp_no_dia`, troubleshooting decision tree, opt-out per layer), see the [Rate Limiting Guide](rate-limiting.md). Design rationale: [ADR-0004](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0004-layered-rate-limiting.md).

## 9. Audit Logging

ARC-1 emits structured audit events through three sink types. Stderr prints events at or above
the resolved log level (`ARC1_LOG_LEVEL`, default `info`; `SAP_VERBOSE=true` forces `debug`).
The configured file sink receives all audit levels, and the BTP Audit Log sink forwards the
security/data categories described below independently of that level. If stderr is your only
audit destination, keep `info` to retain tool-call events.

| Sink | Activation | Output |
|------|-----------|--------|
| **Stderr** | Always active | JSON lines to stderr |
| **File** | Set `--log-file` / `ARC1_LOG_FILE` | JSON lines appended to a file |
| **BTP Audit Log** | Auto-detected from a complete X.509 `auditlog` premium binding | Categorized security and data events sent to BTP Audit Log Service v2 API |

Audit Log requires X.509 on both the service instance and binding. Incomplete bindings log an
`ERROR` and are skipped; delivery failures log a `WARN` at most once a minute without failing the
tool call. See [setup](btp-cloud-foundry-deployment.md#optional-btp-audit-log-sink) and
[certificate rotation](btp-administration.md#audit-log-certificate-rotation).

### What Gets Logged

| Event | Description |
|-------|-------------|
| `tool_call_start` | Tool name and centrally redacted arguments. Source and content arguments (`source`, `content`, `oldContent`, `newContent`, `proposalUserContent`, `fixedValues`, `messages`, `shortTexts`, `parameters`, at any depth incl. `batch_create` objects) are replaced by `[REDACTED content <n> chars]`, never logged and never hashed (a digest would let a log reader confirm a guessed short value). SQL text and filters are still logged, truncated. |
| `tool_call_end` | Tool, duration, success/error status, error class, and result size/preview after central redaction. |
| `http_request` | SAP HTTP method, ADT path, status, and duration. Optional debug bodies/headers are centrally redacted; authentication response bodies are never logged. |
| `data_response_limited` | A successful or retry response crossed the configured data-preview byte ceiling. Includes tool, limit/observed bytes, endpoint family, queue wait, request ID, and selected target/identity when applicable; never SQL or response bodies. |
| `http_csrf_fetch` | Debug-level CSRF probe response: method, endpoint, HTTP status, duration, session mode and context-cookie presence. `success` means this response supplied a usable token; a failed probe may recover through a fallback. Presence includes reset markers; it does not establish a valid context. No token/cookie values or bodies. |
| `auth_scope_denied` | Tool, required scope, and caller's available scopes when authorization rejects a call. |
| `mcp_route_denied` | A multi-target MCP route refused an authenticated caller with `403` before tool dispatch: `route` (`pinned-mcp`/`aggregate-mcp`), `reason` (`missing_scope` or `user_token_required`), user/client ID when known and request ID. Never the target, path, token or body. |
| `auth_pp_created` | Success or failure while creating a per-user Principal Propagation ADT client. |
| `auth_shared_created` | Successful shared technical-user authentication after the Basic canary. Includes tool and `identity: "shared"`. |
| `target_resolution_failed` | Multi-target ID/registry resolution failed. Includes tool and safe `errorCode`. |
| `pp_exchange_failed` | Per-user destination/token exchange failed before the SAP call. Includes tool and safe `errorCode`. |
| `shared_auth_failed` | Shared Basic credential preparation or canary failed. Includes tool and safe `errorCode`. |
| `cloud_connector_access_denied` | Cloud Connector did not expose or allow the selected target. Includes tool and safe `errorCode`. |
| `sap_service_unavailable` | A required SAP/ICF service is inactive or unavailable. Includes tool and safe `errorCode`. |
| `sap_authentication_failed` | SAP rejected the selected per-user or shared identity. Includes tool and safe `errorCode`. |
| `sap_authorization_failed` | SAP authenticated the identity but denied the operation. Includes tool and safe `errorCode`. |
| `target_policy_denied` | Instance/target policy denied a selected-target operation. Includes tool and safe `errorCode`. |
| `data_source_policy_decision` | Experimental data-source policy allowed or denied a query. Includes decision ID, direct sources, policy fingerprint, and metadata-work counters (including graph nodes parsed before a denial); denials include a reason and `executed=false`. An allow records authorization before the data POST, so it makes no execution claim; use the subsequent `http_request` event to check submission and outcome. |
| `safety_blocked` | Safety ceiling blocked an operation; includes the operation and safe reason. |
| `server_start` | Server version, transport, write ceiling, configured target URL indicator, and process ID where available. |
| `activation_preaudit_completed` | Two-phase SAP activation preaudit result, reference count, and phase durations. |
| `oauth_client_registered` | XSUAA only: a new DCR `client_id` was minted (`/register`). Includes id length, redirect-URI count and parsed redirect hosts. |
| `oauth_client_registration_rejected` | XSUAA only: DCR registration was refused. Includes client name, parsed callback host when available, and a reason; no submitted path, query or credentials. |
| `oauth_client_lookup_failed` | XSUAA only: a `client_id` failed to resolve. `reason` ∈ {`unknown_prefix`, `malformed`, `bad_signature`, `invalid_payload`, `expired`}. Useful for spotting forgery / probing. |
| `oauth_redirect_uri_registered` | XSUAA only: a redirect URI matched the manual-client policy at `/authorize` and was added to ARC-1's in-memory client metadata. The XSUAA service configuration is unchanged. |
| `oauth_redirect_uri_rejected` | XSUAA only: an unapproved redirect URI was rejected at `/authorize`; useful for detecting interception attempts or bad client configuration. |
| `cors_rejected` | A browser request was blocked because its `Origin` header is not in `ARC1_ALLOWED_ORIGINS`. Includes origin, method, path. Useful for spotting misconfigured browser clients or probing. |
| `client_ip_rejected` | The [client IP allowlist](#client-ip-allowlist-sap-btp-cloud-foundry-opt-in) refused a request with `403`. Includes the `reason` ([meanings](#when-a-request-is-refused)), the address the platform reported (`clientIp`), method and path. Not sent to the BTP Audit Log, because callers without credentials can trigger it at will. |
| `auth_rate_limited` | **Layer 1** rate-limit denial on OAuth or `/mcp` endpoint (per-IP). Includes endpoint, IP, `limitPerMinute`. See [Rate Limiting Guide](rate-limiting.md). |
| `mcp_rate_limited` | **Layer 2** rate-limit denial on per-user MCP tool quota. Includes user, tool, `limitPerMinute`, `retryAfterMs`. The MCP client receives a tool error with `retryAfter` (not HTTP 429). |

Every entry has `timestamp`, `level`, and `event`. Events within one MCP tool call share a
`requestId`; authenticated calls add `user` and `clientId` when available. Selected multi-target
calls also add `destination`, public `target`, and `identity` (`per-user` or `shared`). Destination
credentials, bearer tokens, cookies, authorization headers, and other secret values are centrally
redacted before any sink write.

OAuth lifecycle events are available through stderr (subject to the log level) and the configured file sink. The BTP Audit Log sink currently does not forward these events.

### Retention

- **File sink**: Retention is the operator's responsibility. Implement log rotation (e.g., logrotate) for long-running deployments.
- **BTP Audit Log**: Retention is managed by the BTP Audit Log Service per the service plan.
- **Stderr**: Transient unless captured by a container runtime or log aggregator.

---

## 10. Secrets Management

The following files and values must never be committed to version control:

| Secret | Storage Recommendation |
|--------|----------------------|
| `.env` files | Listed in `.gitignore`. Use environment variables or mounted files in production. |
| SAP passwords (`SAP_PASSWORD`) | Inject via environment variable, secrets manager, or `cf set-env`. |
| API keys (`ARC1_API_KEYS`) | Store in a secrets manager (Vault, AWS Secrets Manager, Azure Key Vault). |
| BTP service keys (`SAP_BTP_SERVICE_KEY`) | Use only for local BTP ABAP service-key OAuth or for creating BTP destinations. Prefer mounted files over inline JSON when local automation needs it. |
| Cookie files (`cookies.txt`) | Listed in `.gitignore`. The extractor deletes its temporary browser profile. The exported file stays on disk (mode `0600` on POSIX). Restrict access and delete it when finished. |
| XSUAA/Destination service credentials (`VCAP_SERVICES`) | Inject through BTP service bindings or a secrets manager; never commit copied service credentials. |

In containerized deployments, prefer mounted secrets (Kubernetes Secrets, CF user-provided services) over environment variables, as environment variables may appear in process listings or crash dumps.

---

## 11. Network Security

### OAuth Callback Server

The OAuth callback server (used for BTP ABAP browser login) binds exclusively to `127.0.0.1`. It is not reachable from the network. This prevents network-adjacent attackers from intercepting the OAuth authorization code.

### HTTP Streamable Transport

When ARC-1 runs with `--transport http-streamable`, the default bind address is `0.0.0.0:8080`. In production:

- Always place ARC-1 behind a TLS-terminating reverse proxy or load balancer.
- Restrict network access using firewall rules, security groups, or VPN.
- ARC-1 refuses to start HTTP transport without `--api-keys`, `--oidc-issuer`, or `--xsuaa-auth`
  unless `ARC1_ALLOW_HTTP_NO_AUTH=true` / `--allow-http-no-auth true` is set explicitly for local/dev use.
- With `--xsuaa-auth`, ARC-1 also refuses to start when the XSUAA binding cannot be loaded — it never
  falls back to an unauthenticated `/mcp`.

### HTTP Security Headers (helmet)

When `--transport http-streamable` is active, every HTTP response (including `/health`, `/mcp`, OAuth endpoints) carries a curated set of browser security headers via [helmet](https://helmetjs.github.io/). These are always-on; there's no flag to disable them. Native MCP clients ignore these — they exist to harden the server when a browser ever reaches it.

| Header | Default value | Purpose |
|---|---|---|
| `Strict-Transport-Security` | `max-age=15552000; includeSubDomains` | Force HTTPS for the host and its subdomains (180 days). |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' https: 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; upgrade-insecure-requests; …` | Helmet's standard CSP. When CORS is enabled, only `style-src` is widened to allow inline styles for browser UIs; every other directive is preserved via `useDefaults: true`. |
| `Cross-Origin-Opener-Policy` | (not set) | **Disabled.** Microsoft Copilot Studio uses popup-based OAuth and relies on `window.open()` / `postMessage` to receive the redirect result. Any non-default COOP on `/authorize` (including `same-origin-allow-popups`) puts the popup in a separate browsing context group, severs the parent's window reference, and surfaces as "consent pop-up window has been closed unexpectedly". Helmet's stock `same-origin` has the same effect. ARC-1 renders no JS UI that would benefit from cross-origin isolation, so dropping COOP costs nothing. |
| `Cross-Origin-Resource-Policy` | `same-origin` (default) / `cross-origin` (when CORS is enabled) | Auto-relaxed when `ARC1_ALLOWED_ORIGINS` is set so browser clients can read responses cross-origin. |
| `X-Content-Type-Options` | `nosniff` | Prevents MIME-type confusion attacks. |
| `X-Frame-Options` | `SAMEORIGIN` | Clickjacking guard for older browsers without CSP support. |
| `Referrer-Policy` | `no-referrer` | Strips Referer on outbound navigations. |
| `Origin-Agent-Cluster` | `?1` | Asks browsers to isolate this origin's agent cluster. |
| `X-DNS-Prefetch-Control`, `X-Download-Options`, `X-Permitted-Cross-Domain-Policies`, `X-XSS-Protection` | (helmet defaults) | Legacy / browser-quirk hardening. |

To verify the headers on a running deployment:

```bash
curl -sI https://<your-app-url>/health | \
  grep -iE 'strict-transport|content-security|cross-origin|x-content-type|x-frame|referrer'
```

### Read-only UI surface

`ARC1_UI` is experimental and off by default. When enabled, ARC-1 serves static UI assets at `/ui` and read-only JSON endpoints under `/ui/api/*`. The endpoints expose sanitized config, safety/auth state, feature status, cache counts/source metadata, and recent sanitized audit events. They do not expose mutation controls, cached ABAP source bodies, request/response bodies, OAuth client IDs, or secrets.

In HTTP mode, ARC-1 refuses `ARC1_UI=web` unless an admin API key, OIDC, or XSUAA auth is configured, and the whole `/ui/*` subtree is mounted behind bearer auth with the `admin` scope. When `ARC1_UI=off`, no UI routes are mounted. On BTP CF, browser users should enter through the optional `arc1-ui-router` AppRouter (`mta-ui-approuter.mtaext`), which performs interactive XSUAA login and forwards the user JWT to ARC-1. In stdio mode, `ARC1_UI=local` binds only to loopback (`127.0.0.1`/`localhost`) and rejects non-loopback addresses.

### CORS for browser-based MCP clients (opt-in)

CORS is **off by default**. The four MCP clients shipped with the project — Claude Desktop, Cursor, VS Code Copilot, Copilot Studio — use native HTTP, not the browser fetch API, and never trigger CORS. Only enable CORS when a browser UI (custom playground, embedded client, internal dashboard) calls `/mcp` directly:

```bash
cf set-env arc1-mcp-server ARC1_ALLOWED_ORIGINS "https://your-ui.example.com,https://other.example.com"
cf restage arc1-mcp-server
```

Configuration rules:

- **Comma-separated, exact match.** Wildcard patterns (`*`, `https://*.example.com`) do not expand: they are treated as literal strings and do not match normal browser origins.
- **Pairs with `credentials: true`.** ARC-1 sends `Access-Control-Allow-Origin: <reflected origin>` (never `*`) and `Access-Control-Allow-Credentials: true`. The wildcard form is incompatible with credentialed requests by browser policy.
- **Allowed methods:** `GET`, `POST`, `DELETE`, `OPTIONS`. Allowed request headers: `Content-Type`, `Authorization`, `mcp-session-id`, `mcp-protocol-version`, `last-event-id`. Exposed response headers: `mcp-session-id`. The 2026-07-28 modern-era headers (`Mcp-Method`/`Mcp-Name`/`Mcp-Param-*`) are deliberately absent — see [ADR-0006](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0006-mcp-legacy-era-until-triggers.md).
- **Disallowed origins are silently dropped** by the browser, but ARC-1 emits a `cors_rejected` audit event server-side so misconfigured browser clients are observable. See [§9 Audit Logging](#what-gets-logged).
- **Browser-based DCR clients** (rare) hitting `POST /register` or `POST /authorize` from a foreign origin must be in the allowlist for the same reason native browser fetches are. See [Stateless DCR](xsuaa-setup.md#stateless-dcr) for the OAuth flow.

To verify CORS on a running deployment:

```bash
# Allowed origin → 204 + Allow-Origin reflected
curl -sI -X OPTIONS \
  -H "Origin: https://your-ui.example.com" \
  -H "Access-Control-Request-Method: POST" \
  https://<your-app-url>/mcp | \
  grep -i 'access-control\|vary'

# Disallowed origin → no CORS headers (and a cors_rejected audit event)
curl -sI -X OPTIONS \
  -H "Origin: https://evil.example.com" \
  -H "Access-Control-Request-Method: POST" \
  https://<your-app-url>/mcp | \
  grep -i 'access-control'   # expect: empty
```

### Client IP allowlist (SAP BTP Cloud Foundry, opt-in)

`ARC1_ALLOWED_CLIENT_IPS` lets only the network addresses you list reach ARC-1 on SAP BTP Cloud
Foundry. Every other caller gets `403` on every path except `/health`, before ARC-1 looks at any
credentials. It is off by default.

The allowlist is an extra layer, not a replacement for authentication. An allowed caller still has
to sign in, and scopes and the safety ceiling still apply.

- **Use it** for local clients (Claude Desktop, Claude Code, VS Code, Cursor, Eclipse) that reach
  ARC-1 from an office network or VPN with known public addresses.
- **Do not use it** for clients hosted by a vendor (Microsoft Copilot Studio, claude.ai connectors
  and similar). They call from the vendor's cloud, so a list of your own addresses locks them out.
- **Outside SAP BTP Cloud Foundry** (Docker, Kubernetes, a VM), ARC-1 refuses to start with a list,
  because a client there could set the address itself. Filter at your reverse proxy or firewall.

#### Turn it on

1. Add your addresses to the properties of the `arc1-mcp-server` module in `mta-overrides.mtaext`:

    ```yaml
    ARC1_ALLOWED_CLIENT_IPS: "198.51.100.0/24,2001:db8:1234::/48"
    ```

2. Build and deploy the MTA with the extension, as for any other
   [configuration change](btp-administration.md#change-and-restart-matrix).
3. Send this request without credentials from an allowed network and from another one, for example
   a phone hotspot:

    ```bash
    curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<your-app-url>/mcp
    # allowed network: 401 (passed the allowlist, now needs credentials)
    # other network:   403
    ```

To turn the allowlist off, set the value to `""` and deploy again.

#### Find the address to allow

ARC-1 sees the public address your traffic leaves your network from, not the address of a laptop.
Your network team knows it. If you cannot ask, let ARC-1 report it:

1. Set the placeholder `ARC1_ALLOWED_CLIENT_IPS: "192.0.2.1"`, which matches no real client. Nobody
   can reach ARC-1 while it is active.
2. Send one request from the client's network.
3. Read `clientIp` from the refusal in the log, then replace the placeholder with it:

    ```bash
    cf logs arc1-mcp-server --recent | grep client_ip_rejected
    # ... [client_ip_rejected] {"reason":"not_allowed","clientIp":"203.0.113.9","method":"POST","path":"/mcp"}
    ```

#### When a request is refused

The caller gets `403` with the body `{"error":"Forbidden"}`. The log gets one
[`client_ip_rejected`](#what-gets-logged) event with a `reason`:

| `reason` | Meaning | What to do |
|---|---|---|
| `not_allowed` | The address in `clientIp` is not in the list. | Add it if this caller should have access. |
| `missing_header` | The request did not come through the platform's public router. | Expected for calls from other apps over an internal route. See [Limits](#limits-of-the-allowlist). |
| `invalid_header` | The platform did not report exactly one address. | Not expected on SAP BTP Cloud Foundry. Check what sits between the client and ARC-1. |

#### Rules for the list

- Separate entries with commas. An entry is one IPv4 or IPv6 address, or a CIDR range such as
  `198.51.100.0/24`.
- List IPv4 and IPv6 separately: `0.0.0.0/0` covers no IPv6 address and `::/0` covers no IPv4
  address. The exception: an IPv4 client that the platform reports in IPv6 notation
  (`::ffff:10.1.2.3`) matches both kinds of entry.
- A range covers its whole network: `10.0.0.5/8` means `10.0.0.0/8`.
- A mistake stops the app from starting, and the message names the entry: a stray comma, a
  hostname, a port or an impossible range.

#### Limits of the allowlist

- **`/health` stays open to everyone**, because Cloud Foundry's health check needs it. It returns
  status and version, no SAP data.
- **It protects the public route only.** A caller that reaches ARC-1 directly, through an internal
  route (`apps.internal`) or a container-to-container network policy, can set the address itself.
  Do not open ARC-1 that way to apps you do not trust.
- **A proxy in front becomes the client.** Behind a corporate reverse proxy, SAP API Management or
  an AppRouter (including the optional `arc1-ui-router` for `/ui`), ARC-1 sees the proxy's address,
  not the user's. A proxy that runs on SAP BTP typically calls from an egress address that SAP lists
  [per region](https://help.sap.com/docs/BTP/65de2977205c403bbc107264b8eccf4b/f344a57233d34199b2123b9620d0bb41.html),
  not per app, so allowing it admits other apps in that region too. Check `clientIp` before you add
  it.
- **It relies on one platform header.** ARC-1 takes the address only from `x-cf-true-client-ip`,
  which SAP BTP Cloud Foundry sets
  ([SAP blog](https://community.sap.com/t5/technology-blog-posts-by-sap/ip-based-allow-listing-for-applications/ba-p/14140136)),
  never from `X-Forwarded-For`, which any client can set. SAP does not document that the platform
  overwrites a value the client sent. A live check on one landscape showed that it does
  ([R24 in the security model](https://github.com/arc-mcp/arc-1/blob/main/docs/security-model.md#r24--client-ip-allowlist-rests-on-the-platform-header)).

### SAP Connection

- Use HTTPS for the SAP connection (`SAP_URL=https://...`) whenever possible.
- Avoid `--insecure` / `SAP_INSECURE=true` in production. If SAP uses an internal CA, configure it at the OS/Node.js level (`NODE_EXTRA_CA_CERTS` environment variable).
- For a self-signed leaf, verify its fingerprint with Basis and set `NODE_EXTRA_CA_CERTS` before starting ARC-1. Use a certified DNS name or an IP address listed in an IP subject alternative name. A hosts entry or Docker's `--add-host` can map the certified DNS name to the SAP address. See the [configuration reference](configuration-reference.md#self-signed-certificate-or-access-by-ip-address-without-sap_insecure).
- BTP on-premise deployments route through Cloud Connector; BTP ABAP Environment deployments use HTTPS directly to the ABAP Environment endpoint through the Destination service.

---

## 12. Incident Response

### API Key Compromise

1. **Rotate immediately**: Remove the compromised key from `ARC1_API_KEYS` and restart ARC-1.
2. **Review audit logs**: Search for events with the compromised key's profile to assess the blast radius. Look for `tool_call_start` and `tool_call_end` events.
3. **Generate a new key**: `openssl rand -base64 32`. Distribute to legitimate users.
4. **Check for damage**: If the key had write access, review recent transport requests and object modifications in the SAP system (SM21, STMS).

### BTP Service Key Compromise

1. **Regenerate in BTP Cockpit**: Delete the compromised service key and create a new one.
2. **Update dependent config**: If the key is used locally, replace the service-key file and restart. If it was used to create an `OAuth2UserTokenExchange` destination, update that destination's client ID/secret.
3. **Review BTP audit logs**: Check for unauthorized access via the compromised credentials.

### JWT / OIDC Token Compromise

1. **Revoke at the IdP**: Disable the compromised user account or rotate the signing keys at the identity provider.
2. **Short-lived tokens limit exposure**: JWT tokens typically expire in minutes to hours. Verify your IdP's token lifetime configuration.
3. **Check ARC-1 audit logs**: Correlate the user's identity across `tool_call_start` events.
4. **If PP was active**: The attacker may have acted as the user in SAP. Check SAP security audit log (SM20) for the user's actions.

### Cloud Connector PP Trust Compromise

This is the most critical on-premise PP compromise scenario -- a compromised Cloud Connector principal-propagation trust chain can assert SAP users.

1. **Revoke the CA immediately**: Remove the CA certificate from SAP STRUST.
2. **Generate a new CA**: Create a new key pair and import the new certificate into STRUST.
3. **Update Cloud Connector**: Rotate the Cloud Connector PP certificates and verify subject-pattern rules.
4. **Audit all SAP activity**: Review SM20 for all users during the compromise window.

---

## 13. Dependency & Supply-Chain Security

What you can verify depends on what you deploy, so use the evidence for that artifact. A clean scan
means the scanner found nothing it knows about at that time. It does not prove that no vulnerability
or malicious package exists.

### What each artifact comes with

| Artifact | What you can check | What it does not cover |
|---|---|---|
| BTP release MTAR | [Verify the GitHub asset digest and inspect the nested payload](btp-cloud-foundry-deployment.md#download-the-release-mtar) | Customer settings and dependencies installed during CF staging |
| BTP build from source | Your commit and lockfiles, using the [commands below](#btp-builds-from-source) | The running app: Cloud Foundry installs the dependencies again during staging |
| npm package | [npm provenance](https://docs.npmjs.com/generating-provenance-statements) and `arc-1-<version>-sbom.cdx.json` on the GitHub Release (best effort) | Your install: the package has no lockfile, so `npm install arc-1@<version>` can resolve other transitive versions than the SBOM lists |
| Docker image | The image digest, which you can scan yourself | Signed provenance: BuildKit's attestation is unsigned and `gh attestation verify` finds nothing. There is no image SBOM |
| Single-file executables | `SHA256SUMS.txt` on the GitHub Release | Publisher identity: the binaries are not code-signed, and there is no SBOM |
| MCPB bundle | The release asset, smoke-tested at build | No signature or bundle SBOM. The build removes `better-sqlite3`, so the npm SBOM does not match it exactly |
| Extensions | Your own code and dependencies | They run inside the ARC-1 process and are in no ARC-1 inventory. See [Extensions](extensions.md) |

For a repeatable install, keep your own lockfile and use `npm ci`, or pin the Docker image by digest.

### BTP builds from source

`mta.yaml` runs `npm ci` and `npm run build`, but leaves `node_modules` out of the MTAR. The Node.js
buildpack then installs the dependencies again during staging. So there are two stages to record:
your build and the staging.

Run these commands from a clean checkout of the commit you approved. They read the lockfiles and
install nothing. `npm audit` sends package names and versions to your configured npm registry. It
exits non-zero on a `high` or `critical` finding, and when the audit itself fails.

```bash
git status --short   # must print nothing
git rev-parse HEAD
npm sbom --package-lock-only --omit=dev --sbom-format=cyclonedx --sbom-type=application > arc-1.cdx.json
npm audit --package-lock-only --audit-level=high

# Only if you deploy the optional AppRouter, which has its own lockfile:
npm sbom --package-lock-only --omit=dev --sbom-format=cyclonedx --sbom-type=application --prefix btp/approuter > approuter.cdx.json
npm audit --package-lock-only --audit-level=high --prefix btp/approuter
```

Keep these with your build record:

- The commit and any local patches
- The SBOMs and audit results
- Node, npm and MBT versions used for the build
- The exact MTAR filename and SHA-256 from the [archive inspection](btp-cloud-foundry-deployment.md#verify-and-inspect)
- Stack, buildpack, Node and npm versions from the staging log

Remove `--omit=dev` if you also want build tools in the SBOM. These commands describe the lockfiles,
not the staged app: if you need the installed tree or OS packages, collect them with your platform
tools. Do not put `cf env` output, service keys or other
credentials in the record.

### What runs in CI

| Control | Where | What it does |
|---|---|---|
| Dependabot — root npm + BTP AppRouter npm + GitHub Actions + Docker | `.github/dependabot.yml` | weekly version updates; security updates open separately when an advisory is published, with no guaranteed turnaround |
| `npm audit` checks via `audit-ci` | `.github/workflows/test.yml` (root + `btp/approuter`) | fails the job on `high` / `critical` |
| npm install hooks disabled | `.github/workflows/test.yml` + `release.yml` (`NPM_CONFIG_IGNORE_SCRIPTS`) | dependency lifecycle scripts never run in PR CI or on the publish runner; explicit build/test commands still do |
| GitHub Dependency Review (PR diff) | `.github/workflows/dependency-review.yml` | `Dependency security` fails on newly introduced `high` / `critical` advisories in any dependency scope; `Dependency licenses` fails on denied licenses |
| CodeQL SAST (JavaScript/TypeScript, Actions, Python) | GitHub Default Setup | findings on the Security tab and the PR |
| Trivy container scan — dev push | `.github/workflows/docker.yml` | non-gating; SARIF uploaded to Security tab |
| Trivy container scan — scheduled | `.github/workflows/security-scan.yml` | fails the scheduled run on `HIGH` / `CRITICAL` for amd64 + arm64; SARIF uploaded. It builds a fresh image, so it says nothing about an image you already deployed |
| Trivy container scan — release | `.github/workflows/release.yml` | scan and SARIF upload are non-gating; neither can strand the Docker artifact |
| [External PR review](https://github.com/arc-mcp/arc-1/blob/main/docs/external-pr-review.md) | `.github/workflows/external-pr-review.yml` | inventories fork changes without checkout. Requests Copilot by default only for eligible heads with matching guidance and checks the reviewed commit |
| Explicit `GITHUB_TOKEN` permissions | all workflows, per workflow or per job | write scopes limited to release, publication, upload and gated review requests |
| Third-party action SHA pinning | `googleapis/release-please-action`, `docker/*`, `aquasecurity/trivy-action` | mitigates the `tj-actions/changed-files` 2025 supply-chain compromise class; most GitHub-owned actions stay on version tags |
| npm provenance | `.github/workflows/release.yml` (`npm publish --provenance`) | every release tarball is Sigstore-attested |
| npm production SBOM | `.github/workflows/release.yml` (`npm sbom --package-lock-only --omit=dev`) | best-effort, non-gating CycloneDX JSON release asset |
| `SECURITY.md` policy | repo root | private vulnerability reporting + best-effort response targets |

!!! warning "These checks report problems. They do not block merges."

    The `main` ruleset requires a pull request and blocks force pushes and branch deletion, but it
    requires no status check or code-scanning result (checked 2026-11-01). A red check is visible
    on the PR, and GitHub still allows the merge. Recheck with
    `gh api repos/arc-mcp/arc-1/rules/branches/main`. See [SEC-20](roadmap.md#sec-20).

Docker BuildKit does not automatically invalidate a cached `RUN apk upgrade` when Alpine's
package repository changes. ARC-1 therefore names the final Dockerfile stage `runtime` and every
CI image build uses `no-cache-filters: runtime` plus `pull: true`. The comparatively expensive
native-module builder stage stays cached, while the runtime package upgrade is re-executed and can
pick up newly published OS security fixes. This does not repair an image you already deployed: move
to the new digest.

### Dependency audit policy

The lockfile now resolves `node-forge` to **1.4.3**, which includes the
[upstream RSA verification and PEM Buffer fixes](https://github.com/digitalbazaar/forge/blob/v1.4.3/CHANGELOG.md).
The temporary `GHSA-86w9-cpqp-85rv` risk exception has been removed from `audit-ci.json`.
High/critical advisories, including a reintroduction of that advisory, and audit failures fail the CI job.

The temporary `picomatch` exception has also been removed:
[`GHSA-fc5q-39xc-vjpf`](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) was withdrawn on
18 November 2026 because it was not a security issue. There are no advisory exceptions in
`audit-ci.json`; high/critical findings and audit failures remain blocking.

Run `npm run audit:ci` and `npm run audit:ci:approuter` to reproduce the PR
checks. Both audit production and development dependencies with the existing optional dependency
omission. The separate, version-specific BSD license selection in Dependency Review is not a
vulnerability exception. Dependabot, GitHub Dependency Review, and container scans remain enabled.

### GitHub-native security features (verified enabled)

These toggles live on the repo’s Settings → Code security page. REST-exposed scanning/update settings were rechecked **2026-11-01**; UI-only grouped-update and malware-alert settings below retain the **2026-05-08** observation and need an administrator to reconfirm.

| Feature | API verification | Status |
|---|---|---|
| Dependabot alerts | `gh api repos/arc-mcp/arc-1/vulnerability-alerts -i \| head -1` → `HTTP/2.0 204` | ✅ enabled |
| Dependabot security updates | `gh api repos/arc-mcp/arc-1 --jq '.security_and_analysis.dependabot_security_updates.status'` → `"enabled"` | ✅ enabled |
| Dependabot version updates | reads `.github/dependabot.yml` (in repo root) — toggled on at the same time as security updates; verify activity in [Insights → Dependency graph → Dependabot](https://github.com/arc-mcp/arc-1/network/updates) | ✅ enabled |
| Dependabot grouped security updates | toggled on in Settings → Code security; no public REST field — verify by inspecting any auto-opened security PR (groups multiple advisories per ecosystem into one PR) | ✅ enabled |
| Dependabot malware alerts | toggled on in Settings → Code security; no public REST field — verify only via the Security tab when an alert fires | ✅ enabled |
| Secret scanning | `gh api repos/arc-mcp/arc-1 --jq '.security_and_analysis.secret_scanning.status'` → `"enabled"` | ✅ enabled |
| Push protection | `gh api repos/arc-mcp/arc-1 --jq '.security_and_analysis.secret_scanning_push_protection.status'` → `"enabled"` | ✅ enabled |
| Private vulnerability reporting | `gh api repos/arc-mcp/arc-1/private-vulnerability-reporting --jq .enabled` → `true` | ✅ enabled |

Optional toggles **not** enabled (deliberate — listed here so the absence is documented, not silent):

- `secret_scanning_non_provider_patterns` — custom regex patterns. Off by default; only worth turning on if we need to scan for project-specific secret formats (we don't).
- `secret_scanning_validity_checks` — asks the upstream provider whether a leaked token is still valid. Off because the noise/value tradeoff doesn't justify it for a project our size; revisit if the validity API stabilizes and a customer asks.

User-account-level recommendation (cannot be enforced via repo settings): the project maintainer should also enable push protection at [user level](https://github.com/settings/security_analysis), which catches secrets pushed to *any* repo the maintainer commits to (including private forks of `arc-1`).

### Verifying the chain as an operator

```bash
# Run these in a new, empty directory, on a machine without SAP credentials.

# 1. npm package — verify registry signatures and provenance of the installed tree.
# --ignore-scripts skips the native better-sqlite3 build: this is for inspection, not for running.
npm init -y
npm install --ignore-scripts --save-exact arc-1@<version>
npm audit signatures
# Expected: every package has a verified registry signature; some also have verified attestations.

# 2. npm package — download and inspect the production dependency SBOM
VERSION=<version>
gh release download "v${VERSION}" \
  --repo arc-mcp/arc-1 \
  --pattern "arc-1-${VERSION}-sbom.cdx.json"
jq -e --arg version "$VERSION" '
  .bomFormat == "CycloneDX" and
  .metadata.component.name == "arc-1" and
  .metadata.component.version == $version and
  .metadata.component.type == "application"
' "arc-1-${VERSION}-sbom.cdx.json"
# Expected: true

# 3. Installed npm dependency graph — review current advisories
npm audit --audit-level=high
# Nonzero exit means advisories at or above the threshold need review.

# 4. Docker image — scan the digest you deploy with the same scanner CI uses
trivy image ghcr.io/arc-mcp/arc-1@sha256:<digest> \
  --platform linux/amd64 \
  --severity HIGH,CRITICAL \
  --exit-code 1
# Nonzero exit means HIGH/CRITICAL findings need review.

# 5. View the full advisory history for the project
open https://github.com/arc-mcp/arc-1/security/advisories
```

The release SBOM covers only the production npm graph from the root `package-lock.json`. Its
publication is deliberately **non-gating**. A generation, validation, or GitHub upload error
remains visible in the `publish-npm-sbom` job, but `continue-on-error: true` prevents it from failing
or blocking the npm, Docker, MCPB, or MCP Registry release. Maintainers can regenerate and attach a
missing asset later.

### Reporting a vulnerability

See [`SECURITY.md`](https://github.com/arc-mcp/arc-1/blob/main/SECURITY.md). Preferred channel is GitHub [Private Vulnerability Reporting](https://github.com/arc-mcp/arc-1/security/advisories/new); fallback is email. Do **not** open a public issue or post on the SAP Community before the maintainers acknowledge the report — that bypasses coordinated disclosure and can put deployed instances at risk.

### Open items

Mandatory checks, Socket policy and SBOMs for other artifacts are parked on the roadmap as
[SEC-20](roadmap.md#sec-20), [SEC-21](roadmap.md#sec-21) and [SEC-22](roadmap.md#sec-22).
