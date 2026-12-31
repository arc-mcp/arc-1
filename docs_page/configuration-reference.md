# Configuration Reference

Every environment variable and CLI flag that ARC-1 reads, grouped by what it configures and what it actually does at runtime.

This page is the flat reference. For the mental model (three-layer authorization, scope semantics), start with [Authorization & Roles](authorization.md). For *where values come from* across `npx` / local / Docker / BTP, see [Configuration Precedence](configuration-precedence.md).

The full grouped template with inline commentary is [`.env.example`](https://github.com/arc-mcp/arc-1/blob/main/.env.example).

---

## Sections

1. [How values are resolved](#how-values-are-resolved) — precedence summary
2. [SAP connection](#sap-connection) — URL, client, language, TLS, system type, ABAP release
3. [Authentication](#authentication) — Layer B (ARC-1 → SAP) and Layer A (MCP Client → ARC-1)
4. [Authorization and safety](#authorization-and-safety) — what tool calls are allowed
5. [Server runtime](#server-runtime) — transport, bind address, CORS, concurrency
6. [Caching](#caching) — request-driven source and dependency cache
7. [Logging and observability](#logging-and-observability) — log file, level, format, HTTP debug
8. [ABAP feature toggles](#abap-feature-toggles) — abapGit, gCTS, RAP, UI5, HANA, FLP
9. [Code-quality gates](#code-quality-gates) — pre-write lint/check, abaplint config, tool/schema mode
10. [Extensions](#extensions-feat-61) — `ARC1_PLUGINS`, plugin code-execution opt-in

---

## How values are resolved

```
CLI flag   >   process.env   >   .env file (in CWD)   >   built-in default
```

`process.env` covers shell exports, `docker run -e`, `cf set-env`, and the `env` block in mcp.json (because that block becomes the environment of the subprocess the MCP client spawns). `.env` is loaded via dotenv and **only fills in keys that aren't already set** — it never overrides existing env values.

For the full per-deployment-mode breakdown (npx vs local vs Docker vs BTP, and the gotcha where mcp.json `env` does nothing for `url`-based remote connections), see [Configuration Precedence](configuration-precedence.md).

**Boolean values.** Most boolean flags accept either `"true"` or `"1"`. One exception: `ARC1_LOG_HTTP_DEBUG` accepts only `"true"` ([known inconsistency](#logging-and-observability)).

**Comma-separated lists.** `SAP_ALLOWED_PACKAGES`, `SAP_ALLOWED_TRANSPORTS`, `SAP_DENY_ACTIONS`, `SAP_BLOCKED_DATA_SOURCES`, `ARC1_ALLOWED_ORIGINS`, and `ARC1_ALLOWED_CLIENT_IPS` are split on `,` and `.trim()`-ed. Quote shell-sensitive entries (`*`, `$TMP`, glob characters): `-e SAP_ALLOWED_PACKAGES='Z*,$TMP'`. In `.env` files no extra quoting is needed.

---

## SAP connection

The bare minimum needed to reach a SAP system. None of these affect what tool calls are allowed — that's the [Authorization and safety](#authorization-and-safety) section.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--url` | `SAP_URL` | — (required) | Base URL ARC-1 uses for every ADT call. Include the scheme and port (e.g. `https://host:44300`). Required unless you use a BTP Destination or service key, which supply the URL. |
| `--client` | `SAP_CLIENT` | `100` | Logon client number. Sent as `sap-client` in every ADT request and as the `client` field during authentication. Wrong value → "Logon not possible (incorrect client)". |
| `--language` | `SAP_LANGUAGE` | `EN` | SAP logon language. Affects message texts, DDIC short descriptions, and any other language-dependent server response. |
| `--insecure` | `SAP_INSECURE` | `false` | When `true`, skips TLS certificate verification on the SAP HTTP client. **Dev only** — masks man-in-the-middle attacks and corp-CA misconfiguration in production. |
| `--gzip-datapreview-body` | `SAP_GZIP_DATAPREVIEW_BODY` | `false` | Compatibility fallback for a reverse proxy/WAF that falsely blocks legitimate SQL-shaped request bodies. When explicitly enabled, gzip-encodes only non-empty POST bodies on the exact ADT collection paths `/sap/bc/adt/datapreview/freestyle` and `/sap/bc/adt/datapreview/ddic`, and sends `Content-Encoding: gzip`. Request decompression is verified on SAP_BASIS 758 and 816; the available 750 test system advertises but does not bind data preview, so validate with one query after enabling on another release. ARC-1 never enables or retries with gzip automatically. This does not enable data preview/free SQL or bypass ARC-1 scopes/SAP authorization, but it can make these bodies opaque to a WAF that scans raw bytes; prefer an approved, narrowly scoped gateway rule exclusion and enable this only with the security owner's approval. In multi-target mode this is one global server policy and therefore applies to every destination. |
| `--system-type` | `SAP_SYSTEM_TYPE` | `auto` | Forces ARC-1's release/feature gating to behave as if the target is `btp` (Steampunk/Public Cloud) or `onprem`. `auto` (default) lets ARC-1 detect via probes. Override when auto-detection is wrong (e.g. mirrored systems). |
| `--user-agent` | `SAP_USER_AGENT` | `arc-1/<version>` | Outbound SAP HTTP User-Agent, including CSRF bootstrap and stateful/proxy requests. Optional deployment identifier; printable ASCII, at most 256 characters, surrounding spaces trimmed. Unset/empty uses the default. No caller identity is added. Applies to every destination in multi-target mode. |
| `--abap-release` | `SAP_ABAP_RELEASE` | — | Manual `SAP_BASIS` release override for local tooling that needs a release number (e.g. abaplint's syntax-feature gating, release-aware error hints and the dump-list window note). Examples: `758` for S/4HANA 2023, `816` for ABAP Platform 2025 (SAP renumbered 75x→8xx). ARC-1's runtime probe still wins when available — this is the fallback. Multi-target dump lists ignore this global override and resolve SAP_BASIS for the selected target. |

For SAP ICM request logs, the Basis team can include `%{user-agent}i` in an existing
[HTTP logging format](https://help.sap.com/saphelp_em92/helpdata/en/48/442541e0804bb8e10000000a42189b/content.htm).
For example, set `SAP_USER_AGENT=arc-1/team-dev` in local environment configuration,
or `SAP_USER_AGENT: "arc-1/team-dev"` in CF `.mtaext` properties, and restart/redeploy.
This identifies ARC-1 traffic; it is sender-supplied, spoofable metadata, never an authorization
signal. Do not include credentials or personal data. This option applies to ARC-1's SAP HTTP transport,
not OAuth token requests made by authentication libraries. Proxy header forwarding is unit-tested;
end-to-end Cloud Connector forwarding and SAP ICM log capture remain unverified.

### TLS / proxy notes

For a directly configured `SAP_URL`, the CLI and MCP server read `HTTP_PROXY`, `HTTPS_PROXY`, and
`NO_PROXY` from the process environment. Lowercase forms take precedence. With only `HTTP_PROXY` set,
it also routes HTTPS requests. `NO_PROXY` accepts comma- or space-separated hosts with optional ports,
and `*` bypasses the proxy for all hosts. Each proxy value must be an absolute `http://` or `https://`
URL. ARC-1 does not start with a value it cannot parse. ARC-1 applies the same routing rules to each
followed redirect. [Undici environment proxy rules](https://github.com/nodejs/undici/blob/main/docs/docs/api/EnvHttpProxyAgent.md)

For an HTTPS SAP URL, the proxy opens a CONNECT tunnel and ARC-1 verifies the SAP certificate inside
it. `SAP_INSECURE=true` skips SAP certificate verification. An HTTPS proxy uses its own TLS connection
and keeps Node's normal verification. Set `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` at process launch to trust
a private CA. With a plain HTTP SAP URL, the proxy can read SAP credentials, session cookies, ABAP
source, and extension business payloads. Use HTTPS for SAP where available. [Docker certificate mounts](docker.md#self-signed-or-internal-ca-certificates)

Built-in ADT operations, code extensions using `ctx.http`, and manifest requests share the directly
configured SAP client's proxy routing. This covers OData and other SAP ICF paths permitted by the
extension policy. HTTP clients created by an extension use their own routing.

These variables do not apply to connections through the Destination Service or Cloud Connector, or to
OAuth metadata and token requests. ADT requests that authenticate per user (principal propagation,
including the local SAML bearer issuer) or with a BTP service key also connect without them.
Inbound MCP and OAuth URLs are configured through the server's reverse-proxy settings.

If a proxy rejects HTTPS CONNECT, the network error includes the proxy's HTTP status when Undici
exposes it. HTTP 407 means the proxy requires authentication. Put the proxy credentials in the proxy
URL, percent-encoded, as in `http://user:password@proxy.example:8080`. ARC-1 sends them as Basic
authentication to the proxy only.

#### Self-signed certificate or access by IP address without `SAP_INSECURE`

1. Trust the certificate, or the CA that issued it: set `NODE_EXTRA_CA_CERTS` to its PEM file and
   restart ARC-1.
2. Use a host name that is in the certificate in `SAP_URL`. If it does not resolve, add a hosts entry
   (Docker: `--add-host <name>:<ip>`).

Chain, name and expiry stay checked. If the connection still fails, the error names the reason:

| Error contains | Meaning |
|---|---|
| `DEPTH_ZERO_SELF_SIGNED_CERT` | The self-signed certificate is not trusted: check step 1. |
| `UNABLE_TO_VERIFY_LEAF_SIGNATURE` / `SELF_SIGNED_CERT_IN_CHAIN` | The issuing CA or an intermediate certificate is not trusted: add it to the PEM file. |
| `ERR_TLS_CERT_ALTNAME_INVALID` | The host or IP in `SAP_URL` is not in the certificate: check step 2. |

With `ARC1_MINIMAL_ERRORS=true` (the default in HTTP mode) the client sees only the code.

!!! danger "Avoid `SAP_INSECURE=true` outside isolated development"
    `SAP_INSECURE=true` disables all SAP TLS verification — it accepts *any* certificate (masking man-in-the-middle), not just self-signed ones, and ARC-1 logs nothing when it is on. The bundled `manifest.yml` / `mta.yaml` keep it `"false"`; use `NODE_EXTRA_CA_CERTS` for an internal CA instead of disabling verification.

!!! warning "Treat data-preview gzip as a reviewed WAF exception"
    A bare 403 does not prove a WAF block; a rejected CSRF/session pair can produce the same generic status. Confirm the matched gateway rule in its audit log, and prefer a rule exclusion narrowed to the exact authenticated ADT route, method, variable, and rule. `SAP_GZIP_DATAPREVIEW_BODY=true` is the fallback when that infrastructure cannot be changed promptly: it deliberately changes the wire representation and can prevent a raw-byte body scanner from seeing the SQL/filter text. It does not alter ARC-1's `SAP_ALLOW_DATA_PREVIEW`, `SAP_ALLOW_FREE_SQL`, user-scope, or SAP-authorization checks. Startup logs expose the resolved gzip state and warn if both data-preview gates make it unreachable.

---

## Authentication

ARC-1 has two independent authentication boundaries:

- **Layer B** — how ARC-1 itself authenticates to SAP (cookies, basic auth, OAuth, principal propagation…).
- **Layer A** — how MCP clients authenticate to ARC-1 (none for stdio, API key / OIDC / XSUAA for HTTP).

The full coexistence matrix is in [enterprise-auth.md](enterprise-auth.md#coexistence-matrix). Below is what each env var does.

The credential-bearing flags remain for compatibility, but do not pass passwords, cookie strings,
API keys, tokens, or inline service-key JSON in argv: shell history, process listings, and CI logs may
retain them. Use the environment variables or protected file forms shown below, populated by your
secret store.

### Layer B — ARC-1 → SAP

Pick one primary method. Combining methods that conflict (e.g. basic + cookies + PP) fails fast at startup unless an escape-hatch flag is set.

#### B1. Basic auth

| Flag | Env var | Effect |
|---|---|---|
| `--user` | `SAP_USER` | Username sent in `Authorization: Basic` on shared-client ADT requests. With `SAP_PP_ENABLED=true`, API-key / non-JWT requests may still use this technical user unless `SAP_PP_STRICT=true` was set explicitly. A failed JWT PP request never falls back to this identity. |
| `--password` | `SAP_PASSWORD` | Password for the above. Redacted from ARC-1 logs; prefer the environment variable because command-line argv is outside that redaction boundary. |

Single-target HTTP mode reuses SAP login cookies across calls. Changing the SAP password alone
does not ensure the next call re-authenticates; follow
[shared-login credential rotation](security-guide.md#shared-sap-login-lifetime-and-credential-rotation).

#### B2. Cookie auth (dev-only SSO bridge)

| Flag | Env var | Effect |
|---|---|---|
| `--cookie-file` | `SAP_COOKIE_FILE` | Netscape-format cookies, re-read during 401 recovery and before CSRF bootstrap; changed cookies replace the old session, empty/unreadable files preserve the last known cookies, and a locked stateful operation keeps its session until it finishes — refresh the file and retry the call without restarting. |
| `--cookie-string` | `SAP_COOKIE_STRING` | Inline cookies (`k=v; k2=v2`) read once at startup. **Cannot hot-reload** — restart with a new value or switch to `SAP_COOKIE_FILE`. |

Cookie auth is not for production. See [local-development.md → SSO cookie extractor](local-development.md#sso-only-on-prem-cookie-extractor). On startup, the auth preflight is non-blocking when `SAP_COOKIE_FILE` is set, so the server starts even if cookies are about to be re-extracted out-of-band. Per-user PP clients never inherit cookie state — `cookieFile`/`cookieString` are stripped from per-user configs.

#### B3. BTP ABAP Environment (direct OAuth)

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--btp-service-key-file` | `SAP_BTP_SERVICE_KEY_FILE` | — | Path to a BTP ABAP service key JSON. ARC-1 reads `url` and `uaa` from it and performs an OAuth 2.0 Authorization Code flow on first use (browser opens). This is for local/interactive service-key OAuth, not a headless CF production path. |
| `--btp-service-key` | `SAP_BTP_SERVICE_KEY` | — | Same as above but inline JSON. Avoid for deployed/shared servers; for BTP CF + BTP ABAP, create a BTP Destination with `OAuth2UserTokenExchange` instead. |
| `--btp-oauth-callback-port` | `SAP_BTP_OAUTH_CALLBACK_PORT` | `0` (auto) | Local TCP port the OAuth callback listener binds to. `0` picks any free port. Pin it when you need a fixed redirect URI registered in BTP. |

Full reference: [btp-abap-environment.md](btp-abap-environment.md).

#### B4. BTP Destination Service

| Env var | Effect |
|---|---|
| `SAP_BTP_DESTINATION` | Name of the BTP Destination ARC-1 reads to obtain SAP URL + auth details. For BasicAuth destinations this creates the shared technical client. For BTP ABAP `OAuth2UserTokenExchange` destinations, this can also be the per-user destination used when `SAP_PP_ENABLED=true`. Bypasses `SAP_URL` / `SAP_USER` / `SAP_PASSWORD` — those are ignored when a destination is set. |
| `SAP_BTP_PP_DESTINATION` | Optional separate per-user destination name. Use this for on-premise `PrincipalPropagation` when shared startup traffic and per-user traffic must route via different destinations. If unset, ARC-1 falls back to `SAP_BTP_DESTINATION`. Applies only to the single-target `/mcp` route. |
| `ARC1_MULTI_TARGET_ENDPOINTS` | Experimental, default `false`. When `true`, discovers subaccount destinations marked `arc1.enabled=true` and exposes pinned `/<SID>/<CLIENT>/mcp` plus mutation-free `/multi/mcp`. [Scoped pinned PP writes](multi-target-writes.md) require the existing global write switch, destination restrictions and exact write grants. The aggregate-only `SAPTargets` tool gives readers a compact identity-labeled catalog when more than one target is active (or more than one granted active target with target filtering) and gives admins secret-projected exception/status diagnostics at zero, one, many, or registry failure; there is no standalone HTTP catalog. Requires BTP CF XSUAA/Destination/Connectivity bindings, HTTP transport, `ARC1_CACHE=none`, standard tool mode, and UI/plugins/cookies off. PrincipalPropagation targets force strict per-user PP. It never assigns a discovered target to `/mcp`. See [Multi-System Setup](multi-target-setup.md). |
| `ARC1_MULTI_TARGET_ALLOW_BASIC_AUTH` | Experimental, default `false`. Separate deployment ceiling permitting marked multi-target destinations with `Authentication=BasicAuthentication`. Such targets use one shared SAP technical identity for every scoped XSUAA caller, never serve as PP fallback, and require exactly one CF app instance in v1. Destination `User`/`Password` is resolved per request, omitted from all retained/output state, and may rotate without restart; other destination changes remain restart-bound. Prefer Principal Propagation whenever per-user SAP identity is required. |
| `ARC1_MULTI_TARGET_AUTHORIZATION` / `--multi-target-authorization` | **Optional; check [when to use it](multi-target-authorization.md#when-to-use-it) and [version availability](multi-target-authorization.md#availability-and-readiness).** `standard` (default/unset) means **standard access**. `xsuaa-attribute` means **target-filtered access** using verified-user `arc1_targets`; not automatic SAP-account discovery. These are the only two accepted values. Whitespace is trimmed; empty/unknown values fail. Filtering requires multi-only mode, rejects independent single-target settings, and never falls back for missing/invalid grants. Admin diagnostics do not grant execution. Enforced catalogs are unpaged (`query` only), bounded to 256 total ARC-related candidates / 512 KiB full result. Use the protected CF `.mtaext`, not `.env`. Disabling filtering broadens access: obtain security approval, set explicit `ARC1_MULTI_TARGET_AUTHORIZATION: standard` (deleting a line may retain the deployed value), and verify effective environment/logged mode. See [setup](multi-target-authorization.md) and [lifecycle/rollback](multi-target-administration.md#target-authorization-lifecycle). |

Full reference: [btp-destination-setup.md](btp-destination-setup.md) · [multi-target-setup.md](multi-target-setup.md).

#### B5. Principal Propagation

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--pp-enabled` | `SAP_PP_ENABLED` | `false` | Enables ARC-1's per-user destination path. For on-premise SAP this resolves a `PrincipalPropagation` destination through Connectivity Service and Cloud Connector. For BTP ABAP Environment this resolves an `OAuth2UserTokenExchange` destination and uses the returned ABAP bearer token. Without it, every SAP call uses the shared technical client. |
| `--pp-strict` | `SAP_PP_STRICT` | `true` when PP is enabled | JWT PP failures always return an error and never change to the shared identity. Set `true` explicitly to reject non-JWT calls; the derived default alone does not enforce that rejection. Explicit `true` gives the recommended strict topology and rejects API-key / non-JWT tool calls. Explicit `false` enables supported mixed operation, in which API keys use the shared client; it never enables JWT fallback. Separate instances are recommended, not required. |
| `--pp-allow-shared-cookies` | `SAP_PP_ALLOW_SHARED_COOKIES` | `false` | Escape hatch. Without it, setting `SAP_COOKIE_FILE`/`SAP_COOKIE_STRING` together with `SAP_PP_ENABLED=true` fails at startup (cookies belong to one user, PP wants per-user). With `true`, cookies stay on the shared client only and PP traffic runs cookie-free. |

Experimental local SAML bearer issuer for single-target OIDC callers (S/4HANA 2020+):

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--pp-saml-idp-key-file` | `SAP_PP_SAML_IDP_KEY_FILE` | unset | PEM RSA signing key; opt-in switch. Keep outside the repository and mount read-only. |
| `--pp-saml-idp-cert-file` | `SAP_PP_SAML_IDP_CERT_FILE` | unset | Matching, currently valid RSA X.509 certificate trusted in SAP SAML2. Startup signs and verifies a sample assertion. |
| `--pp-saml-issuer` | `SAP_PP_SAML_ISSUER` | unset | Issuer/entity ID registered as a SAML Bearer Assertion Provider. |
| `--pp-saml-audience` | `SAP_PP_SAML_AUDIENCE` | unset | SAP SAML2 local provider name. |
| `--pp-saml-recipient` | `SAP_PP_SAML_RECIPIENT` | `SAP_URL` | Bearer assertion recipient. |
| `--pp-saml-nameid-claim` | `SAP_PP_SAML_NAMEID_CLAIM` | **required, no default** | OIDC JWT claim mapped to SAP NameID. It must be administrator-controlled. `email` also requires boolean `email_verified=true`; malformed, control-bearing or over-256-character values fail closed. |
| `--pp-saml-nameid-format` | `SAP_PP_SAML_NAMEID_FORMAT` | `email` | `email` or `unspecified`; use the latter for a SAP logon ID claim. |
| `--pp-saml-authn-context` | `SAP_PP_SAML_AUTHN_CONTEXT` | `PreviousSession` URI | SAML `AuthnContextClassRef`. |
| `--pp-saml-ttl-seconds` | `SAP_PP_SAML_TTL_SECONDS` | `300` | Assertion lifetime in seconds, clamped to 30–3600. |

See [Local SSO](local-sso-experimental.md) for trust setup, key rotation and session limits.

Full reference: [principal-propagation-setup.md](principal-propagation-setup.md).

#### Layer B extras

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--disable-saml` | `SAP_DISABLE_SAML` | `false` | Emits `X-SAP-SAML2: disabled` header + `?saml2=disabled` query on every ADT request (SAP Note 3456236). Stops on-prem systems from redirecting to SAML IdP when Basic Auth is intended. **Breaks BTP ABAP Environment and S/4 Public Cloud — only enable for on-prem with SAML enforcement.** |

### Layer A — MCP Client → ARC-1

These only apply to HTTP transport. Stdio has no authentication boundary — the client *is* the spawner.

Methods chain: any combination of API Key + OIDC + XSUAA is valid and active simultaneously.

#### A1. No auth

Set nothing. Stdio only. Anyone who can pipe stdin to the process is "authenticated" by being the spawner.

#### A2. API Key(s)

| Flag | Env var | Effect |
|---|---|---|
| `--api-keys` | `ARC1_API_KEYS` | Comma-separated `key:profile` pairs. Each profile maps to a scope set (read/write/data/sql/transports/git/admin) **and** a partial SafetyConfig intersected with the server ceiling. Valid profiles: `viewer`, `viewer-data`, `viewer-sql`, `developer`, `developer-data`, `developer-sql`, `admin`. Caller sends `Authorization: Bearer <key>` (or `X-API-Key: <key>`); ARC-1 looks the key up and applies that profile's scopes for the request. |
| `--allow-http-no-auth` | `ARC1_ALLOW_HTTP_NO_AUTH` | Unsafe local/dev escape hatch. HTTP transport refuses to start without API key, OIDC, or XSUAA auth unless this is explicitly `true`. It never overrides `SAP_XSUAA_AUTH=true`: a missing XSUAA binding still refuses startup. Never use on a network-reachable instance. |

Full reference: [api-key-setup.md](api-key-setup.md). The single-key `ARC1_API_KEY` env var was removed in v0.7 — see [updating.md](updating.md#v07-authorization-refactor-breaking-change).

#### A3. OIDC / JWT

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--oidc-issuer` | `SAP_OIDC_ISSUER` | — | OIDC issuer URL (e.g. Entra ID, Auth0). ARC-1 fetches JWKS from `{issuer}/.well-known/openid-configuration` and validates incoming JWTs against it. |
| `--oidc-audience` | `SAP_OIDC_AUDIENCE` | — | Expected `aud` claim. Tokens whose `aud` doesn't match are rejected. |
| `--oidc-clock-tolerance` | `SAP_OIDC_CLOCK_TOLERANCE` | `0` | Seconds of clock skew tolerated when checking `exp`/`nbf`/`iat`. Set 30–60 if your auth server and ARC-1 host clocks drift. |
| `--oidc-discovery` | `SAP_OIDC_DISCOVERY` | `true` | Serve [RFC 9728](https://datatracker.ietf.org/doc/html/rfc9728) protected-resource metadata at `/.well-known/oauth-protected-resource[/mcp]` and point the `401` `WWW-Authenticate` challenge at it, so MCP clients discover your IdP automatically. **Set `false` for Microsoft Entra ID** if authorization then fails with `AADSTS9010010` / `AADSTS901002`: once metadata exists, MCP clients send the RFC 8707 `resource` parameter, which Entra v2.0 does not accept. Ignored in XSUAA mode (that mode publishes its own metadata) and in API-key-only mode (no authorization server to advertise). |
| `--oidc-scopes` | `SAP_OIDC_SCOPES` | — | Scopes advertised as `scopes_supported` in the protected-resource metadata, comma or space separated (Entra: `api://<client-id>/access_as_user`). Clients request these at your IdP; omitted from the document when unset. These are **IdP scope names**, unrelated to ARC-1's `read`/`write`/… scopes. Requires `SAP_OIDC_ISSUER`. |

Full reference: [oauth-jwt-setup.md](oauth-jwt-setup.md).

#### A4. XSUAA OAuth (BTP)

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--xsuaa-auth` | `SAP_XSUAA_AUTH` | `false` | When `true`, ARC-1 reads XSUAA credentials from `VCAP_SERVICES`, validates incoming JWTs against XSUAA's keys, and exposes OAuth metadata (RFC 8414), Protected Resource Metadata (RFC 9728), and Dynamic Client Registration endpoints. Required for BTP CF deployments. HTTP startup fails if the XSUAA binding is missing or unreadable — even when API keys or OIDC are also configured. |
| `--user-package-authorization` | `ARC1_USER_PACKAGE_AUTHORIZATION` | `standard` | `standard` or `xsuaa-attribute`; empty or other values fail startup. `xsuaa-attribute` narrows every mutation to the packages in the verified XSUAA user attribute `arc1_packages`, checked in addition to `SAP_ALLOWED_PACKAGES`. A missing or malformed attribute refuses every mutation. Requires `SAP_XSUAA_AUTH=true`; rejected with `ARC1_MULTI_TARGET_ENDPOINTS=true`. API keys are unaffected; OIDC users cannot write in this mode. The startup line `effective safety:` shows `userPackages=<mode>`. See [Per-user package allowlist](authorization.md#per-user-package-allowlist). |
| `--oauth-dcr-enabled` | `ARC1_OAUTH_DCR_ENABLED` | `true` | Allow new OAuth client registrations. Set `false` to remove `/register` and its discovery metadata; existing and manual clients still require browser approval. |
| `--oauth-dcr-redirect-uri-patterns` | `ARC1_OAUTH_DCR_REDIRECT_URI_PATTERNS` | unset (any HTTPS, loopback HTTP and known native schemes) | Comma- or whitespace-separated redirect-URI globs (`*` within a segment, `**` across; path/query case-sensitive). An explicitly empty value rejects every DCR redirect; remove the setting to restore defaults. Approval remains mandatory. This policy does not revoke access/refresh tokens; configure it identically on every instance. When set, `/register` rejects every other return address with `400 invalid_client_metadata`, and existing `client_id`s lose return addresses that no longer match, without a key rotation. Example for VS Code: `https://vscode.dev/redirect,https://insiders.vscode.dev/redirect,http://127.0.0.1/**,http://127.0.0.1:*/**,http://localhost:*/callback`. For BAS, add exact workspace callback URLs owned by the intended client; shared SAP platform wildcards admit other tenants. Any non-matching URI rejects the whole registration, so include every URI a client registers. The manual XSUAA client policy is separate. |
| `--oauth-dcr-ttl-seconds` | `ARC1_OAUTH_DCR_TTL_SECONDS` | `0` (never expire) | Lifetime of a dynamically-registered OAuth `client_id` (Anthropic-style stateless DCR). Default `0` = never expire: there is no per-client revocation at any TTL, so a finite value only produces periodic `invalid_client` re-auth outages (some clients — Eclipse Copilot, Copilot CLI — don't self-heal). Set a positive value to opt into expiry; positive values are clamped to `[60 s, 90 d]`. Only consulted when XSUAA auth is on. |
| `--dcr-signing-secret` | `ARC1_DCR_SIGNING_SECRET` | unset (falls back to XSUAA `clientsecret`) | Dedicated secret for HMAC-signing DCR `client_id`s. Set this (typically via `cf set-env`) to keep cached `client_id`s valid across `cf deploy` operations that recreate the XSUAA binding. Re-setting the value invalidates every outstanding registration (explicit revocation). Recommended: `openssl rand -base64 48` (≥32 bytes). ARC-1 emits a soft `[warn]` at startup if the trimmed value is shorter than 16 bytes, if it's empty/whitespace-only (falls back to legacy mode instead of crashing), or if set without `--xsuaa-auth=true` (orphan secret, unused). |

Full reference: [xsuaa-setup.md](xsuaa-setup.md).

---

## Authorization and safety

ARC-1 starts **fully restrictive**. Every capability below is a positive opt-in. Per-user scopes (from JWT or API-key profile) can only restrict further — they never expand beyond what these flags allow. This is the server ceiling.

!!! warning "Data preview and free SQL need explicit governance"
    `SAP_ALLOW_DATA_PREVIEW` and `SAP_ALLOW_FREE_SQL` are technical gates, not API-policy permission.
    SAP's FAQ Q33 places business-data reads and backend SQL outside ADT's intended development-tooling
    scope. Keep these flags off unless the specific use has a documented allowance or SAP authorization
    under the applicable agreements. See [authorization.md](authorization.md#sap-api-policy-data-preview-and-free-sql-are-gated-for-a-reason)
    and [SAP API Policy & Architecture Alignment](sap-api-policy-and-architecture.md).

### Capability flags

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--allow-writes` | `SAP_ALLOW_WRITES` | `false` | Master switch for every mutation: `SAPWrite` (create/update/delete), `SAPActivate`, package CRUD, FLP mutations. When `false`, every mutating tool call is rejected at the safety layer regardless of caller scopes. Also required (in addition to the specific flag below) for transport and git writes. Multi-target pinned PP writes reuse this switch with the additional [target gates](multi-target-writes.md). |
| `--allow-data-preview` | `SAP_ALLOW_DATA_PREVIEW` | `false` | Enables `SAPRead` table previews (`TABLE_CONTENTS`, `TABLE_QUERY`) and `SAPQuery` actions `long_text` / `application_log`. Ordinary object/source reads do not need this flag. |
| `--allow-free-sql` | `SAP_ALLOW_FREE_SQL` | `false` | Enables the freestyle SQL action of `SAPQuery`. Saved SAPscript texts use the separate data-preview flag. |
| `--blocked-data-sources` | `SAP_BLOCKED_DATA_SOURCES` | empty (off) | **Experimental.** Exact comma-separated table/CDS identities denied on `SAPQuery`, `TABLE_QUERY` and `TABLE_CONTENTS`, directly and transitively. Unset, empty and ASCII-whitespace-only mean off; once non-empty, **every comma-separated field is mandatory** (`,` `,,,` `,USR02` `USR02,` `USR02,,PA0002` all fail startup). Entries are validated as raw ASCII before case folding, uppercased, deduplicated preserving first-occurrence order, limited to 128 characters, and never silently stripped. A non-empty list activates strict SQL parsing plus live CDS/replacement lineage checks before every data request; direct or transitive matches are denied and unresolved/unsupported lineage fails closed. Allowed-table proof needs fixed metadata reads of `DD02L` and `DDLDEPENDENCY` under the caller identity; missing or ambiguous metadata fails closed. A missing data-preview endpoint returns `DATA_POLICY_UNAVAILABLE`. See [Authorization & Roles](authorization.md#experimental-data-source-blocklist). |
| `--allow-transport-writes` | `SAP_ALLOW_TRANSPORT_WRITES` | `false` | Enables `SAPTransport.create` / `release` / `release_recursive` / `delete` / `remove_object` / `reassign`. **Requires `SAP_ALLOW_WRITES=true`** — without it, transport mutations fail even with this flag on, because users without `write` scope are treated as no-mutation users. Transport *reads* (`list` / `get` / `diff` / `check` / `history` / `layers` / `targets`) remain available. |
| `--allow-git-writes` | `SAP_ALLOW_GIT_WRITES` | `false` | With `SAP_ALLOW_WRITES=true`, permits gated abapGit mutations and the egress-capable `external_info` action; caller scope still applies, and package-affecting repository actions enforce the real server-side package allowlist. Some accepted abapGit mutations intentionally return error/incomplete when no authoritative postcondition exists—inspect state before retrying. gCTS reads remain available, but every gCTS mutation is quarantined before HTTP mutation until the staged/preflight/deploy/confirm/rollback contract is implemented. |
| `--allowed-packages` | `SAP_ALLOWED_PACKAGES` | `$TMP` | Allowlist for **writes only**. Comma-separated. Four pattern kinds: <ul><li>**Exact** — `ZFOO` matches only `ZFOO`.</li><li>**Prefix wildcard** — `Z*` / `Y*` / `/COMPANY/*` match by literal string prefix.</li><li>**DEVCLASS subtree** — `ZFOO/**` matches `ZFOO` *and* every transitive sub-package per `TDEVC.PARENTCL`. ARC-1 resolves it on write by walking the package's super-package chain upward (`GET /sap/bc/adt/packages/{name}`, one request per level), so the cost depends on the package depth, not on the size of the allowed subtree. The caller needs read access to the checked package and every ancestor up to the top-level package. A 403 at any level denies the write. When the package itself is not found there, ARC-1 reads the rule's root once: if the root is found, the package is unknown and denied at once; if not (a release before 7.52 without that resource), ARC-1 falls back to expanding the subtree top-down via `POST /sap/bc/adt/repository/nodestructure`. Results are cached in-memory for 10 minutes, and ARC-1 invalidates the cache on `SAPManage.create_package` / `delete_package` / `change_package`. Resolution failure (network, 5xx, permissions) is fail-closed — the write is denied with the original error surfaced. Namespaces work: `/COMPANY/THING/**`.</li><li>**`*`** — unrestricted (matches anything).</li></ul>Writes to a package outside this list fail at the safety layer. **Reads are never package-gated.** |
| `--allowed-transports` | `SAP_ALLOWED_TRANSPORTS` | `[]` | Advanced: CTS ID allowlist for managing transports and for the request a change is [recorded in](authorization.md#capability-requirements). Empty (default) = legacy unrestricted/no per-transport filter; `*` is explicit unrestricted. Exact/prefix entries can constrain single-ID mutations, but deliberately block `release_recursive`: SAP may attach/fold a concurrent child into the live subtree, so only empty or explicit `*` can authorize that action. Use either only when every current/concurrent child is intended to be released. |
| `--deny-actions` | `SAP_DENY_ACTIONS` | `[]` | Denies `Tool`, `Tool.action`, `Tool.glob*`, or an exact loaded plugin tool name (`Custom_<name>`). For example, set `SAP_DENY_ACTIONS=SAPWrite.delete,Custom_LaunchReport` when the plugin provides that tool. Accepts a CSV string or a JSON-array file path starting with `/`, `./`, `../`, `~/`, or a Windows drive letter (`C:\arc1\deny.json` / `C:/arc1/deny.json`). Denied tools and actions are hidden from tool listings and blocked at call time. See [Advanced deny actions](authorization.md#advanced-deny-actions). |
| `--check-before-write` | `SAP_CHECK_BEFORE_WRITE` | `false` | When `true`, ARC-1 runs an ADT server-side `checkruns` syntax check before save. Syntax findings are appended as non-blocking feedback; check-request failures are ignored. Neither stops the save. A call that passes `checkBeforeWrite=true` instead gets the outcome in every successful response (and in a `batch_create` error result), including when the check did not run or could not be confirmed (see [`SAPWrite` `checkBeforeWrite`](tools.md#sapwrite)). Adds one round-trip to each write that runs the check (`update`, `edit_method`, `edit_unit`, `add_unit` and `edit_content`); other actions and paths, such as `create` or a CLAS `include` update, make no extra call. Activation remains the definitive check — this is an early-feedback option. |

### Recipes

| Goal | Set these flags |
|---|---|
| Read/search only (default) | nothing |
| Read + table preview | `SAP_ALLOW_DATA_PREVIEW=true` |
| Read + table preview + freestyle SQL | `SAP_ALLOW_DATA_PREVIEW=true SAP_ALLOW_FREE_SQL=true` |
| Approved data/SQL plus experimental source brake | `SAP_ALLOW_DATA_PREVIEW=true SAP_ALLOW_FREE_SQL=true SAP_BLOCKED_DATA_SOURCES=USR02,PA0002` |
| Writes to `$TMP`/`Z*` | `SAP_ALLOW_WRITES=true SAP_ALLOWED_PACKAGES='$TMP,Z*'` |
| Writes confined to one team's DEVCLASS subtree | `SAP_ALLOW_WRITES=true SAP_ALLOWED_PACKAGES='$TMP,ZFOO/**'` (uses `TDEVC.PARENTCL` — names of children don't need to share a prefix) |
| Writes + CTS transports | `SAP_ALLOW_WRITES=true SAP_ALLOW_TRANSPORT_WRITES=true` |
| Writes + Git mutations | `SAP_ALLOW_WRITES=true SAP_ALLOW_GIT_WRITES=true` |
| Full local dev (everything) | All `SAP_ALLOW_*=true`, `SAP_ALLOWED_PACKAGES='*'` |
| Block specific mutations even with writes on | `SAP_DENY_ACTIONS=SAPWrite.delete,SAPManage.flp_*` |

Shell-quote package patterns with `*` or `$TMP`: `-e SAP_ALLOWED_PACKAGES='*'` or `-e SAP_ALLOWED_PACKAGES='Z*,$TMP'`. In `.env` files no extra quoting needed.

!!! warning "Experimental blocklist boundary"
    `SAP_BLOCKED_DATA_SOURCES` is a deny emergency brake, not an isolation allowlist: every source not listed remains eligible. It only ever narrows an already-enabled capability — the `SAP_ALLOW_DATA_PREVIEW` / `SAP_ALLOW_FREE_SQL` gate runs *before* it, so it can never enable data access. When active, ARC-1 accepts only SQL its pinned ABAP parser can prove is one complete static `SELECT`/`WITH`; it refuses ABAP comments, host/dynamic sources, privileged/client/connection clauses, association paths, `SELECT SINGLE`, caller `INTO` targets, malformed syntax, classic DDIC views, CDS table functions, and filtered `TABLE_CONTENTS`. Joins, unions, subqueries, CTEs, parameterized CDS roots and hierarchy sources are supported. Use structured `TABLE_QUERY` for filtered reads. **Blocklist mode performs additional SAP metadata requests and is slower by design**; there is no cross-request cache, so every request revalidates live lineage and the metadata check is not transactionally atomic with the later data POST. Directly blocked sources are denied with zero SAP calls. Under principal propagation, a caller lacking metadata authorization can get `DATA_LINEAGE_UNRESOLVED` for a query SAP itself would allow. Blocking a table ARC-1 uses internally disables the feature that reads it (see the impact matrix in [Authorization & Roles](authorization.md#experimental-data-source-blocklist)). Generic extension `ctx.http.get()` calls are outside this boundary. The setting is global in multi-target mode. Empty/unset preserves existing behavior with zero new metadata calls. Keep SAP roles and CDS DCL as the primary controls, and apply SAP Note 3772411 independently.

API-key profile note: `developer`, `developer-data`, and `developer-sql` profiles are intentionally capped to `$TMP` regardless of `SAP_ALLOWED_PACKAGES`. For Z-package writes via API keys use a tightly scoped `admin` key with a narrow server-side `SAP_ALLOWED_PACKAGES`, or use OIDC/XSUAA for per-user scopes.

### Internal classification (for ARC-1 developers)

ARC-1 classifies each action internally using an `OperationType` enum: Read, Search, Query, FreeSQL, Create, Update, Delete, Activate, Workflow, Test, Lock, Intelligence, Transport. This drives the safety check at `checkOperation()`. The enum is **internal** — admins configure via the `SAP_ALLOW_*` flags and `SAP_DENY_ACTIONS`, not directly.

The `(tool, action) → (scope, opType)` mapping lives at [src/authz/policy.ts](https://github.com/arc-mcp/arc-1/blob/main/src/authz/policy.ts). `npm run validate:policy` asserts every action in `src/handlers/schemas.ts` has a matching policy entry.

| Op type | Admin-facing flag | Example actions |
|---|---|---|
| Read | (always allowed) | `SAPRead` (except TABLE_CONTENTS/TABLE_QUERY), `SAPSearch`, many others |
| Search / Intelligence / Test / Lock | (always allowed) | `SAPSearch`, `SAPNavigate`, `SAPLint`, `SAPContext`, unit tests, internal CRUD lock |
| Query | `SAP_ALLOW_DATA_PREVIEW` | `SAPRead(type=TABLE_CONTENTS/TABLE_QUERY)`, `SAPQuery(action=long_text/application_log)` |
| FreeSQL | `SAP_ALLOW_FREE_SQL` | `SAPQuery(action=sql)`; omitted action also means SQL |
| Create / Update / Delete / Activate / Workflow | `SAP_ALLOW_WRITES` | `SAPWrite`, `SAPActivate`, FLP mutations |
| Transport | `SAP_ALLOW_WRITES` + `SAP_ALLOW_TRANSPORT_WRITES` | `SAPTransport.create`/`release`/`release_recursive`/`delete`/`remove_object`/`reassign` |

---

## Server runtime

How ARC-1 itself listens for MCP traffic.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--transport` | `SAP_TRANSPORT` | `stdio` | `stdio` (subprocess over stdin/stdout) or `http-streamable` (long-lived HTTP server). The Docker image overrides this to `http-streamable` by default. |
| `--server-name` | `ARC1_SERVER_NAME` | `arc-1` | Server name advertised in the MCP `initialize` handshake. Give each direct-connect instance a unique name when running several ARC-1 instances so clients can derive a target-specific tool prefix without numeric collision suffixes. |
| `--system-label` | `ARC1_SYSTEM_LABEL` | empty | Optional single-target display label such as `ERP production`. ARC-1 normalizes it to one line (160 characters maximum) and prefixes MCP instructions and every tool description, including plugins and the hyperfocused `SAP` tool. Keep it short and omit hosts, ports, usernames and secrets. The label is operator-supplied and cannot verify the backend or enforce permissions. Pinned and aggregate routes ignore it. |
| `--http-addr` | `ARC1_HTTP_ADDR` / `SAP_HTTP_ADDR` | `0.0.0.0:8080` | Bind address for HTTP streamable. Use `127.0.0.1:3000` to restrict to localhost. `SAP_HTTP_ADDR` is the legacy fallback name. |
| `--max-http-request-bytes` | `ARC1_MAX_HTTP_REQUEST_BYTES` | `102400` (100 KiB) | Maximum uncompressed MCP JSON body, including Copilot's `/authorize` alias; integer 1–16777216 (16 MiB). Oversized bodies return JSON 413. Other JSON/form endpoints retain 100 KiB. See [HTTP request bodies](#http-request-bodies) for admission and memory limits. |
| `--port` | `ARC1_PORT` | `8080` | Simpler alternative when only the port needs to change. Wins over `ARC1_HTTP_ADDR`'s port if both are set. Valid range `1–65535`. |
| `--ui[=MODE]` | `ARC1_UI` | `off` | Experimental read-only browser console. `off` disables it. `local` starts a loopback sidecar UI at `ARC1_UI_ADDR` for stdio/Claude-style local use. `web` mounts `/ui` and `/ui/api/*` on the HTTP server and requires an admin API key, OIDC, or XSUAA auth. `true` maps to `local` for stdio and `web` for HTTP. |
| `--ui-addr` / `--ui-port` | `ARC1_UI_ADDR` / `ARC1_UI_PORT` | `127.0.0.1:8711` | Bind address for `ARC1_UI=local`. Local mode must stay on loopback; use `ARC1_UI=web` with `SAP_TRANSPORT=http-streamable` for Docker or CF exposure. |
| `--ui-open` | `ARC1_UI_OPEN` | `false` | Opens the local sidecar UI in the system browser after startup. Intended for developer machines only. |
| `--allowed-origins` | `ARC1_ALLOWED_ORIGINS` | (empty) | Comma-separated CORS allowlist for **browser-based** MCP clients. Exact match only (no wildcards — the response sets `Access-Control-Allow-Credentials: true`). Preflight allows the MCP protocol headers (`mcp-session-id`, `mcp-protocol-version`, `last-event-id`). Empty disables CORS entirely. Native clients (Claude Desktop / Cursor / VS Code Copilot / Copilot Studio) don't need this. See [security-guide.md §11](security-guide.md#11-network-security). |
| `--allowed-client-ips` | `ARC1_ALLOWED_CLIENT_IPS` | (empty) | **SAP BTP Cloud Foundry only.** Comma-separated IPv4/IPv6 addresses and CIDR ranges that may reach ARC-1; every other caller gets `403`, except on `/health`. Empty turns it off; an invalid entry, or a list outside Cloud Foundry, fails startup. An extra layer in front of authentication, not a replacement for it. Setup, rules and limits: [Client IP allowlist](security-guide.md#client-ip-allowlist-sap-btp-cloud-foundry-opt-in). |
| — | `ARC1_PUBLIC_URL` | (auto from `VCAP_APPLICATION`, else bind host:port) | Public URL ARC-1 advertises in OAuth metadata (issuer, `authorize`/`token`/`register`/`revoke` URLs, protected-resource metadata, `WWW-Authenticate` headers). Set this when ARC-1 is reached through a reverse proxy on a different hostname or under a base-path prefix — without it, MCP clients receive metadata pointing at the underlying host and bypass the proxy. Path prefix supported (e.g. `https://gateway.example.com/arc1`); the well-known endpoints are also served at that prefix. Trailing slash stripped. With XSUAA, also register the [exact public callbacks](xsuaa-setup.md#custom-public-url). |
| `--max-concurrent` | `ARC1_MAX_CONCURRENT` | `10` | Maximum concurrent in-flight SAP HTTP requests, **server-wide across all users** (not per-client). One shared `Semaphore` gates every `AdtClient`, including per-user PP clients. Honors `Retry-After` on `429`/`503` (clamped to 60 s, single retry). Size against `rdisp/wp_no_dia`. See [Rate Limiting Guide](rate-limiting.md). |
| `--max-datapreview-response-bytes` | `ARC1_MAX_DATAPREVIEW_RESPONSE_BYTES` | `2097152` (2 MiB) | Cumulative successful data-preview response allowance for one complete tool call, including automatic query chunks and internal table reads. Counts decompressed transfer bytes before UTF-8/string conversion. A result that crosses it fails with `DATA_RESPONSE_TOO_LARGE`; retry with lower `maxRows`, fewer columns, or a restrictive non-overlapping key-range `WHERE`. `maxRows` is separately clamped to 10,000, but wide rows can reach this byte limit much earlier. |
| `--max-concurrent-data-results` | `ARC1_MAX_CONCURRENT_DATA_RESULTS` | `2` | Process-wide data-result calls admitted concurrently across single-target, PP, pinned, and aggregate routes. The FIFO lease is held through SAP fetch, XML parsing, tool-result serialization, and terminal audit, while ordinary source/metadata reads do not use it. If increasing the byte allowance, benchmark bounded peak RSS and normally lower this value proportionally. |

Both data-result values must be positive base-10 safe integers. An explicitly empty, malformed,
fractional, signed, zero, negative, exponent-form, or unsafe value fails startup; `0` is not a
disable switch. Their product is logged as the raw-body admission envelope (4 MiB by default), but
that product is not a heap guarantee because XML parsing and JSON serialization amplify memory.
For BTP Cloud Foundry, use the
[data-preview RAM sizing model and parameter table](btp-administration.md#data-preview-ram-sizing)
before increasing either value.

The UI is experimental, off by default, and inspection-only in v1: sanitized config, safety/auth state, feature-probe status, cache counts/source metadata, and recent sanitized audit events. It does not expose writes, config mutation, cache mutation, feature probes, or cached ABAP source bodies. In HTTP mode, ARC-1 refuses `ARC1_UI=web` unless an admin API key, OIDC, or XSUAA auth is configured, and every `/ui/*` route requires an `admin`-scoped bearer token. When `ARC1_UI=off`, no `/ui` static or API routes are mounted. On BTP CF, use `mta-ui-approuter.mtaext` for browser login via SAP AppRouter.

ARC-1 also sets standard browser security headers (HSTS, CSP, X-Frame-Options, COOP, etc.) on every HTTP response via [helmet](https://helmetjs.github.io/). These are always-on; there's no flag to disable them. Full list and rationale in [Security Guide §11](security-guide.md#11-network-security).

### HTTP request bodies

MCP POST requests require an `application/json` body parsed within ARC-1's configured
limits. Requests without a parsed body return JSON **415**. Send a non-empty JSON
message and a standard `Content-Type` header.

JSON and form request bodies must be **uncompressed**, including authenticated MCP and
public OAuth requests. Unsupported `Content-Encoding` returns JSON **415** with
`Accept-Encoding: identity`; send plain JSON or form fields instead. This does not
change response compression or outbound `SAP_GZIP_DATAPREVIEW_BODY`.

Before parsing, a JSON request reserves its `Content-Length`, capped at the configured
limit. Unknown lengths reserve the full limit. Only reservations above 100 KiB count
toward a shared 32 MiB budget; excess requests receive **503** with `Retry-After`.
Small declared bodies remain available. Admission runs first, so a chunked or large encoded
request can receive 503 while capacity is full, before its encoding is rejected.

Reservations end on response completion or disconnect. A disconnected tool may
retain its input until dispatch completes, so this is an admission limit, not a
live-memory bound. Slow unauthenticated uploads can hold large-body capacity: set
proxy body/read timeouts and measure memory before raising the limit.

### Rate limiting

Three rate-limit knobs cover the OAuth HTTP edge, MCP HTTP edge, and per-user MCP quota.
`ARC1_MAX_CONCURRENT` above is the separate SAP-bound concurrency control. See the
[Rate Limiting Guide](rate-limiting.md) for the threat model, sizing math, shared multi-target profile,
and audit-event reference.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--auth-rate-limit` | `ARC1_AUTH_RATE_LIMIT` | `20` | **Layer 1 OAuth.** Per-IP cap on `/register`, `/authorize`, `/token`, `/revoke`, and callback requests per minute. When `ARC1_MCP_HTTP_RATE_LIMIT` is unset, the MCP cap remains derived as `max(value × 30, 600)`. Set `0` to disable OAuth limiting (use only behind a rate-limiting reverse proxy). |
| — | `ARC1_MCP_HTTP_RATE_LIMIT` | unset (derived) | **Layer 1 MCP.** One process-wide per-IP cap shared by single-target, pinned, aggregate, and Copilot JSON-RPC `/authorize` traffic. Unset preserves `max(ARC1_AUTH_RATE_LIMIT × 30, 600)`; `0` explicitly disables this MCP-edge limiter; a positive integer replaces the derivation. |
| `--rate-limit` | `ARC1_RATE_LIMIT` | `0` (disabled) | **Layer 2.** Per-user cap on MCP tool calls in requests per minute. Default is **off** — Layer 2 ships disabled and operators with multi-user deployments opt in by setting a positive value (typical: `60` = 1 req/sec sustained per user). User key walks `userName → email → sub → preferred_username → clientId → '__anon__'` (`resolveRateLimitUserKey()`). Stdio mode (no user identity) is exempt. On hit: MCP tool error `{error:'rate_limited',retryAfter,message}` + `mcp_rate_limited` audit event — **not** HTTP 429 (preserves the agent loop's retry semantics). |

---

## Caching

ARC-1 normally revalidates cached source with ETags; an activation can briefly make its promoted draft available without a GET, but never while `SAP_PP_ENABLED=true` (including mixed PP/API-key instances). See [cache security](caching.md#security).

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--cache` | `ARC1_CACHE` | `auto` | `auto` uses the in-process memory cache for every transport. `memory` = in-process only, lost on restart. `sqlite` = persistent across restarts, shared across processes that point at the same file, and explicit opt-in because it stores source bodies at rest. `none` = disable caching entirely (every read hits SAP). |
| `--cache-file` | `ARC1_CACHE_FILE` | `.arc1-cache.db` | SQLite file path when `ARC1_CACHE=sqlite`. Created on first use. |

!!! warning "`ARC1_CACHE=sqlite` stores SAP source in cleartext at rest"
    The default `ARC1_CACHE=auto` mode does not create a SQLite cache file. If you explicitly set `ARC1_CACHE=sqlite`, the cache holds full ABAP source unencrypted at `.arc1-cache.db`. ARC-1 creates and repairs the cache DB and file audit sink (`ARC1_LOG_FILE`) with owner-only file permissions (`0600`), but this is not encryption. For IP-sensitive landscapes keep `ARC1_CACHE=auto`/`memory` or `none`, or place persistent files on an encrypted volume with restricted access.

---

## Logging and observability

All ARC-1 logging goes to **stderr** to keep stdout clean for MCP JSON-RPC. Never use `console.log` from inside the codebase.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--log-file` | `ARC1_LOG_FILE` | — | Path to an additional audit-event file sink. Receives all audit levels, independent of stderr verbosity. |
| `--log-level` | `ARC1_LOG_LEVEL` | `info` | One of `debug` / `info` / `warn` / `error`. Filters logger output on stderr, including audit events. Does not filter the file sink, UI audit buffer or BTP Audit Log categories. `SAP_VERBOSE=true` / `--verbose` forces `debug`. |
| `--log-format` | `ARC1_LOG_FORMAT` | `text` | `text` (human-readable) or `json` (one JSON object per line — for shipping to ELK / Loki / CF log aggregator). |
| `--minimal-errors` | `ARC1_MINIMAL_ERRORS` | `false` for stdio, `true` for HTTP | When `true`, client-facing tool errors hide SAP diagnostic details such as lock owners, transport IDs, T100 variables, and authorization object names. HTTP deployments default to minimal errors because they are commonly shared or remotely reachable; stdio keeps detailed local diagnostics. Server-side audit logs retain request correlation and status data; use SAP-native logs or a trusted admin retry for full diagnostics. Set `ARC1_MINIMAL_ERRORS=false` only for trusted debugging sessions. |
| `--verbose` | `SAP_VERBOSE` | `false` | Forces debug stderr output even when another log level is configured. When false, `--log-level` / `ARC1_LOG_LEVEL` applies (default `info`). Does not change file or BTP Audit Log sink selection. |
| — | `ARC1_LOG_HTTP_DEBUG` | `false` | When `"true"`, captures HTTP request/response body fields and headers on `http_request` audit events. Sensitive headers (`Authorization`, `Cookie`, CSRF tokens) are redacted immediately; payload bodies are length-capped and centrally redacted before sink writes. **Do not enable in production** — it still increases log volume and records payload-size/timing metadata. **Boolean parsing inconsistency:** unlike other booleans, this one accepts only the literal string `"true"` — `"1"` does **not** work. |

---

## ABAP feature toggles

Each toggle controls a SAP-dependent feature. All default to `auto`: single-target deployments
probe at startup, while discovered multi-targets probe on demand during SAP tool calls. `off`
skips the feature's probe and disables it; `on` skips the probe and assumes the feature is available.

Feature-dependent handlers use the resolved availability, but not every unavailable action is
removed from tool listings. Feature toggles do not replace the instance's action policy or Cloud
Connector resource mappings.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--feature-abapgit` | `SAP_FEATURE_ABAPGIT` | `auto` | abapGit ADT bridge (`/sap/bc/adt/abapgit/*`). Required for `SAPGit` actions that talk to abapGit. |
| `--feature-gcts` | `SAP_FEATURE_GCTS` | `auto` | gCTS Git backend (`/sap/bc/cts_abapvcs/*`). Required for `SAPGit` actions that talk to gCTS. |
| `--feature-rap` | `SAP_FEATURE_RAP` | `auto` | RAP behavior definitions, services, drafts. Required for `SAPWrite` of BDEF/SRVD/SRVB and the RAP-specific code-intel and preflight tools. |
| `--feature-ui5` | `SAP_FEATURE_UI5` | `auto` | UI5 application development tools (general). |
| `--feature-ui5repo` | `SAP_FEATURE_UI5REPO` | `auto` | UI5 ABAP Repository OData service used by `SAPRead` type `BSP_DEPLOY` to read deployed app metadata. |
| `--feature-flp` | `SAP_FEATURE_FLP` | `auto` | FLP `PAGE_BUILDER_CUST` OData service used by `SAPManage` FLP catalog/group/tile reads and mutations. |
| `--feature-transport` | `SAP_FEATURE_TRANSPORT` | `auto` | CTS transport endpoints. Required for `SAPTransport` (even reads). |
| `--feature-hana` | `SAP_FEATURE_HANA` | `auto` | Report HANA availability in system features. |

Legacy `--feature-amdp` and `SAP_FEATURE_AMDP` are accepted and ignored with a warning. AMDP classes still use the ordinary class tools.

`auto` probes one endpoint per feature. HTTP 502/503/504 leaves availability unknown; it is not
cached as proof that a feature exists. Responses 2xx and legacy unlisted errors (including 400/405/429/500) count as presence;
401/403/404 count as unavailable. On single-target `/mcp`, inspect the cached result using
`SAPManage` with `action: "features"`. After a startup outage, ARC-1 [repeats the probe](architecture.md)
in the background; `action: "probe"` refreshes the result at once. Discovered targets apply additional
[authentication controls](multi-target-administration.md#basic-shared-identity-controls);
`SAPManage` is not part of their tool surface.

HANA detection also checks installed HANA/S/4HANA/BW/4HANA components. NHI (Native HANA
Integration) collections in ADT discovery are **not** proof of HANA: non-HANA systems also
advertise them. When neither the HANA probe nor components confirms it, `hana.available` is
`false` and the message says "not confirmed"; this does not identify the actual database.
For a known HANA system whose metadata cannot confirm it, set `SAP_FEATURE_HANA=on` explicitly.
Use `off` to disable the report on a known non-HANA system. This flag does not enable SQL or data access.

For restrictive BTP Cloud Connector mappings, `gcts`, `flp`, and `ui5repo` probe paths outside
`/sap/bc/adt`. The three tracked profiles under `examples/btp/` set those features to `off`; see the
[Cloud Connector path reference](btp-destination-setup.md#cloud-connector-url-path-reference) before
changing them to `auto` or `on`.

---

## Code-quality gates

Optional pre-write validation layers and tool/schema selection.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--lint-before-write` | `SAP_LINT_BEFORE_WRITE` | `true` | Runs `@abaplint/core` against the source body before every `SAPWrite`. Syntax errors block the write, and so does source that is too large or too complex to check; warnings are appended to the response (non-blocking). When `false`, lint is skipped — the write goes straight to the activation/save round-trip. Some object types (e.g. `FUNC` source with structured signatures) are exempt from lint regardless of this flag. |
| `--abaplint-config` | `SAP_ABAPLINT_CONFIG` | — (uses built-in preset) | Path to a custom `abaplint.jsonc`. When unset, ARC-1 builds a preset config based on the detected system type (cloud-strict for BTP, relaxed for on-prem). For `SAPLint`, custom rules override the system preset (and can be overridden by per-call rules); for pre-write validation, it applies `syntax` settings and rule overrides only to the built-in pre-write rule subset without enabling rules outside that subset. |
| `--check-before-write` | `SAP_CHECK_BEFORE_WRITE` | `false` | See [Authorization and safety](#authorization-and-safety) — adds a server-side ADT syntax check round-trip before save. Different layer from `lint-before-write` (this hits SAP, lint runs locally). |
| `--tool-mode` | `ARC1_TOOL_MODE` | `standard` | `standard` exposes the 12 intent-based tools (schema payload guarded by CI budgets). `hyperfocused` exposes a single universal `sap` tool (~200 tokens) that dispatches everything internally. Use `hyperfocused` for severely token-constrained LLM clients (e.g. GPT-4o-mini, Copilot Studio). |
| `--schema-nullable-optionals` | `ARC1_SCHEMA_NULLABLE_OPTIONALS` | `auto` | Controls whether optional `SAPWrite` JSON Schema fields are emitted as nullable unions (`type: ["string","null"]`). `auto` currently resolves to `off` and logs MCP client info for future allow-listing. `off` keeps the portable plain schema required by clients that reject unions (GitHub Copilot IDEs, Gemini CLI, Cursor/Foundry-style converters). `on` is an explicit compatibility escape hatch for OpenAI/Azure strict-mode function schemas that need nullable optionals to avoid fabricated enum values ([#360](https://github.com/arc-mcp/arc-1/issues/360)). Use `on` only after testing the target client accepts nullable unions; it can break clients affected by [#520](https://github.com/arc-mcp/arc-1/issues/520). |

Parser findings can also reflect unsupported abaplint grammar. For an existing object, check the full
proposed source with `SAPRead(type="SYNTAX", objectType, name, source)` before changing SAP-accepted code.
For a confirmed parser gap, standard writes can use `lintBeforeWrite=false` for one call; pinned writes
require an administrator's lint-policy review. To make just `parser_error` advisory, an administrator
can put `{"rules":{"parser_error":{"severity":"Warning"}}}` in the JSON file `SAP_ABAPLINT_CONFIG` points
to. That file must be present in the deployed app. This is instance-wide and does not relax structural
parser errors. `SAP_CHECK_BEFORE_WRITE` remains non-blocking feedback.

---

## IDE navigation

[VS Code navigation](ide-integration.md#vs-code-with-sap-adt) uses the local SAP
ADT MCP resolver and requires no ARC-1 link settings or destination-map headers. The options below
are only for Eclipse presentation; they never select the SAP connection or grant authorization.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--ide-links` | `ARC1_IDE_LINKS` | `off` | `eclipse` enables up to eight links in a separate text block. HTTP also requires `Arc1-Ide-Client: eclipse` on each request. Source/JSON remains unchanged; no extra SAP calls. |
| `--ide-system-id` | `ARC1_IDE_SYSTEM_ID` | — | Real three-character SAP SID (uppercase, starting with a letter), required for single-target Eclipse links on stdio/HTTP. Multi-target uses the selected destination's `sap-sysid` and rejects a global value. The SID does not guarantee an exact local-project match. |

---

## Extensions (FEAT-61)

Load your own `Custom_*` tools (the [extension framework](extensions.md)). Plugins are **trusted
in-process code** — see the security note on that page before enabling.

| Flag | Env var | Default | Effect |
|---|---|---|---|
| `--plugins` | `ARC1_PLUGINS` | — (none) | CSV of **absolute LOCAL paths** to extension plugins, loaded at startup. Each entry is a `.js` code plugin (point at the built module, e.g. `/abs/dist/index.js`) or a bare `*.tool.json` manifest. **Not** npm package names; **no `$HOME`/shell expansion** (use a concrete absolute path). Empty entries are trimmed/ignored. Loading is **fail-fast** — a malformed plugin, a name collision, or a non-absolute path refuses server start; on POSIX, non-owner/world-writable files are also refused. Windows deployments rely on Windows ACLs for plugin-path protection. v1 plugin reads are open (GET/HEAD); non-ADT (OData/ICF) writes and named class/report execution are separate default-off opt-ins (`SAP_ALLOW_PLUGIN_RAW_WRITES` / `SAP_ALLOW_PLUGIN_EXECUTE`); ADT object writes stay v2. |
| `--plugin-tool-scopes` | `ARC1_PLUGIN_TOOL_SCOPES` | — (none) | Extra XSUAA scope a user needs for one plugin tool, e.g. `Custom_AppLogRead=tool_support;Custom_SalesRead=tool_sales`. It comes on top of the scope the tool declares; `admin` does not imply it. Requires `SAP_XSUAA_AUTH=true`. An invalid entry, a built-in scope name or a tool that is not loaded refuses startup. See [Give a tool to one group](extensions.md#give-a-tool-to-one-group). |
| `--allow-plugin-execute` | `SAP_ALLOW_PLUGIN_EXECUTE` | `false` | Opt-in: let plugin tools **execute ABAP classes or reports** (`ctx.run.classRun` / `ctx.run.programRun`). Refused unless this is `true` **and** `SAP_ALLOW_WRITES=true` **and** the tool declares `write` scope. A dedicated switch so enabling built-in writes never silently grants plugins code execution. Only `true`/`1` enable it; `false`/empty stay off. |
| `--allow-plugin-raw-writes` | `SAP_ALLOW_PLUGIN_RAW_WRITES` | `false` | Opt-in: let plugin tools **write** (`ctx.http.post`/`put`/`delete`) to **non-ADT** paths (OData `/sap/opu/odata/…`, custom ICF `/sap/bc/http/…`). Refused unless this is `true` **and** `SAP_ALLOW_WRITES=true` **and** the tool declares `write` scope. Writes to `/sap/bc/adt/…` object endpoints are **always** refused (no `SAP_ALLOWED_PACKAGES` enforcement on a raw write — those are the v2 `ctx.write` vocabulary). `SAP_ALLOWED_PACKAGES` does not constrain OData/ICF calls. Only `true`/`1` enable it. |

---

## Removed in v0.7 (will fail at startup)

ARC-1 detects these legacy identifiers and exits with a migration message. Replace before upgrading:

| Removed | Replacement |
|---|---|
| `SAP_READ_ONLY` | `SAP_ALLOW_WRITES` (inverted — set to `true` to enable writes) |
| `SAP_BLOCK_DATA` | `SAP_ALLOW_DATA_PREVIEW` (inverted) |
| `SAP_BLOCK_FREE_SQL` | `SAP_ALLOW_FREE_SQL` (inverted) |
| `SAP_ENABLE_TRANSPORTS` | `SAP_ALLOW_TRANSPORT_WRITES` + `SAP_ALLOW_WRITES=true` |
| `SAP_ENABLE_GIT` | `SAP_ALLOW_GIT_WRITES` + `SAP_ALLOW_WRITES=true` |
| `SAP_ALLOWED_OPS` / `SAP_DISALLOWED_OPS` | `SAP_DENY_ACTIONS` |
| `ARC1_PROFILE` | Individual `SAP_ALLOW_*` flags (see [recipes](#recipes)) |
| `ARC1_API_KEY` (single) | `ARC1_API_KEYS="key:profile"` |

Full migration guide: [updating.md](updating.md#v07-authorization-refactor-breaking-change).

---

## See also

- [Configuration Precedence](configuration-precedence.md) — CLI vs env vs `.env`, and what changes across npx / local / Docker / BTP.
- [Authorization & Roles](authorization.md) — three-layer model, scope semantics, capability requirements.
- [Enterprise Auth](enterprise-auth.md) — Layer A / Layer B coexistence matrix.
- [`.env.example`](https://github.com/arc-mcp/arc-1/blob/main/.env.example) — grouped template with inline commentary.
- Effective config at startup: ARC-1 logs `auth: MCP=[…] SAP=[…]` and a safety summary line on every boot. When in doubt, read that first.
