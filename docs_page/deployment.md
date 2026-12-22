# Deployment

Running ARC-1 for more than one person — shared team server, BTP Cloud Foundry, or a hosted instance that multiple MCP clients hit.

For single-developer setups on your own laptop, use [local-development.md](local-development.md) instead.

---

## Decision tree

**Who authenticates to SAP?**

| Answer | SAP auth to pick | Per-user SAP audit? |
|---|---|---|
| Everyone shares a service account | Basic Auth | ❌ Shared identity |
| Destination Service resolves it (on-prem via Cloud Connector) | BTP Destination | Depends on destination type |
| Destination uses `PrincipalPropagation` + Cloud Connector | **Principal Propagation** | ✅ Per-user |
| BTP CF app connects to BTP ABAP Environment | Destination `OAuth2UserTokenExchange` | ✅ Per-user |
| BTP CF app connects to S/4HANA Public Cloud (developer extensibility) | Destination `SAMLAssertion` (same as BAS) | ✅ Per-user (PP only) |
| Local developer connects to BTP ABAP Environment | BTP service-key OAuth + browser login | ✅ One local user; not headless |

**Who authenticates to ARC-1 (the MCP endpoint)?**

| Answer | MCP auth to pick |
|---|---|
| Everyone shares one token | API Key |
| IdP-issued JWT (Entra ID, Okta, Keycloak, Cognito, …) | OIDC |
| Running on BTP CF with XSUAA | XSUAA OAuth |
| Mix of the above | All three — they chain, see [enterprise-auth.md](enterprise-auth.md#coexistence-matrix) |

**Where does ARC-1 run?**

| Answer | Path |
|---|---|
| Docker on any VM / container host | [Docker deployment](#docker-on-any-vm) |
| BTP Cloud Foundry, one on-prem SAP target | BTP Cloud Foundry deployment — [single-PP](btp-cloud-foundry-deployment.md#single-target-read-only-pp-profile) or [single-Basic](btp-cloud-foundry-deployment.md#single-target-read-only-shared-basic-profile) |
| BTP Cloud Foundry, many on-prem SAP system/clients | [Multi-System Setup](multi-target-setup.md) |
| BTP Cloud Foundry, BTP ABAP backend | [BTP CF + BTP ABAP](#btp-cloud-foundry-btp-abap-environment) |
| BTP Cloud Foundry, S/4HANA Public Cloud backend | [S/4HANA Public Cloud (PP via SAMLAssertion)](s4hana-public-cloud.md) |

---

## Docker on any VM

Run the published image on any host with Docker. Works for on-prem SAP reachable from the host, or BTP ABAP if the host can route to `*.abap.*.hana.ondemand.com`.

### Shared service account + API Key

```bash
export ARC1_LOCAL_KEY=$(openssl rand -hex 32)
docker run -d --name arc1 --memory=512m -p 8080:8080 \
  -e NODE_OPTIONS=--max-old-space-size=384 \
  -e SAP_URL=https://your-sap-host:44300 \
  -e SAP_USER=SVC_ARC1 -e SAP_PASSWORD=... \
  -e SAP_CLIENT=100 \
  -e ARC1_API_KEYS="$ARC1_LOCAL_KEY:admin" \
  -e SAP_ALLOW_WRITES=true -e SAP_ALLOW_TRANSPORT_WRITES=true \
  -e SAP_ALLOWED_PACKAGES='Z*,$TMP' \
  ghcr.io/arc-mcp/arc-1:latest
```

MCP clients pass `Authorization: Bearer <ARC1_LOCAL_KEY value>` when connecting to `http://host:8080/mcp`.

### Shared service account + per-user OIDC

Adds per-user identity on top of ARC-1 (Layer A) while still sharing one SAP user (Layer B):

```bash
docker run -d --name arc1 -p 8080:8080 \
  -e SAP_URL=https://your-sap-host:44300 \
  -e SAP_USER=SVC_ARC1 -e SAP_PASSWORD=... \
  -e SAP_OIDC_ISSUER=https://login.microsoftonline.com/{tenant}/v2.0 \
  -e SAP_OIDC_AUDIENCE={client-id-guid} \
  ghcr.io/arc-mcp/arc-1:latest
```

This example only turns on OIDC validation for the MCP endpoint. It does **not** widen the server's safety ceiling: ARC-1 still defaults to read-only, no SQL, no named table preview, no transport writes, and writes restricted to `$TMP` unless you set explicit `SAP_ALLOW_*` safety flags.

If this shared server should allow development work, add these flags to the same `docker run` command:

```bash
-e SAP_ALLOW_WRITES=true -e SAP_ALLOW_TRANSPORT_WRITES=true \
-e SAP_ALLOWED_PACKAGES='Z*,$TMP'
```

Per-user JWT scopes and API-key profiles sit **beneath** that server ceiling — they can only tighten, never widen. A user with the `write` scope still cannot mutate objects when `SAP_ALLOW_WRITES=false`. Full model: [authorization.md](authorization.md#capability-requirements). Every flag: [configuration-reference.md](configuration-reference.md).

ARC-1 audit logs show the real MCP user; SAP audit logs show the shared service account. Trade-off — good compromise when you can't use PP.
For shared credentials, ARC-1 checks authentication and CSRF bootstrap at startup. It tries core discovery first and falls back once to `/sap/bc/adt/discovery` when the core resource is missing or returns no usable token. HTTP 401/403 blocks SAP-backed calls to avoid repeated failed logins. After repairing the credentials, restart ARC-1 to clear the block. A 401 with `SAP_COOKIE_FILE` is an exception. Refresh the file and the next SAP call can reload it without a restart. After any 401, ARC-1 skips the startup feature probe, which would repeat the rejected password in every request. With principal propagation, ARC-1 checks the startup user's login only for that probe; it never blocks calls. Other bootstrap failures allow GET reads. A successful preflight only confirms access to discovery.

Five actions run locally without waiting for preflight. These are `SAPLint` actions `lint`, `lint_and_fix` and `list_rules`, plus `SAPManage` actions `cache_stats` and `features`. Before the initial probe completes, `features` may report that no features have been probed. Scope and deny rules still apply.

**Full references:**
- [docker.md](docker.md) — image tags, build, ports, troubleshooting
- [api-key-setup.md](api-key-setup.md) — one or more API-key entries with profiles
- [oauth-jwt-setup.md](oauth-jwt-setup.md) — OIDC with Entra ID / Okta / Keycloak
- [security-guide.md](security-guide.md) — production hardening checklist

---

## BTP Cloud Foundry with Principal Propagation

The recommended deployment path for per-user SAP identity with on-premise SAP. XSUAA identifies the
MCP user; Destination and Connectivity services plus Cloud Connector propagate that identity;
SAP certificate mapping and authorization decide the final access.

For one target with an accepted shared SAP identity, use the
[single-Basic profile](btp-cloud-foundry-deployment.md#single-target-read-only-shared-basic-profile).
XSUAA remains the MCP authentication layer in that topology too.

If you have not chosen between single-target, multi-target, BTP ABAP, or S/4HANA Public Cloud yet,
start with the [SAP BTP documentation map](btp-overview.md).

### You'll need

- BTP subaccount with a Cloud Foundry space
- Cloud Connector installed in your network, mapping your on-prem SAP
- BTP Destination Service with a destination of type `HTTP` + authentication `PrincipalPropagation`
- BTP XSUAA for MCP client auth
- Optional: BTP Audit Log Service

### Shape

```
MCP client (user JWT) → XSUAA validates → ARC-1 on CF
                                              │
                                              ▼
                                    Destination Service (PP)
                                              │
                                              ▼
                                     Cloud Connector
                                              │
                                              ▼
                                   On-prem SAP (real user)
```

### Config

Use the repository MTA and a customer-owned extension rather than a sequence of untracked
`cf set-env` commands:

```yaml
modules:
  - name: arc1-mcp-server
    properties:
      SAP_BTP_DESTINATION: "MY_SAP_STARTUP"
      SAP_BTP_PP_DESTINATION: "MY_SAP_PP"
      SAP_PP_ENABLED: "true"
      SAP_PP_STRICT: "true"
```

This first deployment remains read-only. Prove PP identity and safe reads before enabling data, SQL,
writes, transports, Git, or broader package patterns as separate approvals.

!!! warning "Principal propagation fails closed by default"
    With `SAP_PP_ENABLED=true`, JWT principal-propagation failures return an error instead of falling back to the shared service account. Separate strict PP and API-key instances are recommended, but one mixed instance is supported with explicit `SAP_PP_STRICT=false`; API-key calls then use the shared SAP identity. See [Principal Propagation Setup](principal-propagation-setup.md).

Startup summary:

```
INFO: auth: MCP=[xsuaa] SAP=pp (per-user)
```

**Full references:**
- [btp-cloud-foundry-deployment.md](btp-cloud-foundry-deployment.md) — canonical MTA deployment, topology decision, verification, and handoff
- [btp-administration.md](btp-administration.md) — roles, secrets, changes, scaling, upgrades, rollback, and customer acceptance
- [principal-propagation-setup.md](principal-propagation-setup.md) — Cloud Connector config, destination types, certificate chain
- [btp-destination-setup.md](btp-destination-setup.md) — destination property and authentication-mode reference
- [xsuaa-setup.md](xsuaa-setup.md) — `xs-security.json`, scopes, role collections

---

## BTP Cloud Foundry + BTP ABAP Environment

ARC-1 deployed on CF, backend is a BTP ABAP (Steampunk) system. No Cloud Connector needed — both sides are on BTP.

SAP auth is **OAuth2 via a BTP Destination with `OAuth2UserTokenExchange`**. The ABAP service key is used to create the destination's OAuth client settings, but it is not mounted into ARC-1 and ARC-1 does not run the local browser flow. Per request, XSUAA authenticates the MCP user, the Destination service exchanges that user token for an ABAP-context bearer token, and SAP sees the real ABAP user.

For a manual non-MTA deployment, first create the route-specific XSUAA file described in
[XSUAA setup](xsuaa-setup.md#step-1-create-xsuaa-service-instance).

```bash
cf create-service xsuaa application arc1-xsuaa -c xs-security.landscape.json
cf create-service destination lite arc1-destination
# Create destination ABAP_PP with Authentication=OAuth2UserTokenExchange
cf set-env arc1-mcp-server SAP_SYSTEM_TYPE btp
cf set-env arc1-mcp-server SAP_XSUAA_AUTH true
cf set-env arc1-mcp-server SAP_PP_ENABLED true
cf set-env arc1-mcp-server SAP_PP_STRICT true
cf set-env arc1-mcp-server SAP_BTP_DESTINATION ABAP_PP
```

**Full reference:** [btp-abap-environment.md](btp-abap-environment.md).

---

## Embedded in a Node.js host (experimental)

`arc-1/embed` runs ARC-1's tools inside another Node.js process, one host per SAP system. The host
application signs its users in and supplies each calling user's own SAP authentication (headers or
a client certificate); ARC-1 stores no credentials. Tools are read-only: writes, table data preview
and free SQL stay off.

```ts
import { createAdtToolHost, EMBED_API_VERSION } from 'arc-1/embed';

if (EMBED_API_VERSION !== 1) throw new Error('Unsupported arc-1 embedding API');
const host = await createAdtToolHost({
  id: 'erp-dev',
  url: 'https://erp-dev.example.com',
  client: '100',
  requestHeaders: async ({ user }) => ({ Authorization: `Bearer ${await sapTokenFor(user)}` }),
});
const tools = await host.listTools();
const result = await host.callTool('SAPRead', { type: 'CLAS', name: 'ZCL_DEMO' }, { user: 'alice' });
await host.close();
```

Every call names its user: the host's stable unique user id, not a display name. ARC-1 keeps one
SAP login (session cookie and CSRF token) per user and host in memory, reuses it for up to ten
minutes, and logs it off when a later call finds it expired and on `close()`; `requestHeaders` still
runs before every SAP request. While a login lives, SAP accepts its session cookie without checking
the headers again, so a changed user-to-SAP mapping takes effect within ten minutes or on `close()`.
Where SAP does not end the session on logoff (seen with header sign-in through a Web Dispatcher on
SAP_BASIS 756), a replaced login's session stays until SAP's idle timeout, so a continuously active
user can hold a few sessions at once: up to four with a 30-minute timeout.
To cut a user off at once, make `requestHeaders` throw or return no headers for that user: the call
fails before any SAP request and the user's login is logged off. A header value containing CR, LF or
NUL fails the call the same way; the error names the header, never its value. Read access includes
ABAP Unit and ATC runs, as in every ARC-1 deployment ([authorization](authorization.md)).

For a system that signs users in with an X.509 client certificate (mapped by `CERTRULE`), return the
caller's certificate and private key in PEM instead of, or together with, `requestHeaders`; a host
must supply at least one of the two. ARC-1 never creates certificates. It reads the certificate once
per login and presents it on every TLS connection of that login only, so a withdrawn or renewed
certificate takes effect within ten minutes, at the certificate's expiry, or on `close()`. The
login's connections close when it ends. SAP's server certificate is still verified unless the host
sets `insecure`, so the process must trust its CA
([`NODE_EXTRA_CA_CERTS`](configuration-reference.md#self-signed-certificate-or-access-by-ip-address-without-sap_insecure)).

```ts
const host = await createAdtToolHost({
  id: 'erp-dev',
  url: 'https://erp-dev.example.com:44300',
  client: '100',
  clientCertificate: async ({ user }) => issueShortLivedCertificate(user), // { cert, key }
});
```

Audit events go to the process logger on stderr. Like `arc-1/public`, the API is `@experimental` and
may change in any release; check `EMBED_API_VERSION` and refuse a mismatch.

## Hardening checklist

For any deployment visible to a network, before you open the gate:

!!! danger "The safety ceiling is your prompt-injection backstop"
    ARC-1 feeds SAP-resident content (source, comments, error text) to the LLM, which then issues the next tool calls under the user's identity — a poisoned ABAP comment is an attack. `SAP_ALLOW_WRITES=false` and a tight `SAP_ALLOWED_PACKAGES` are the controls that hold *regardless of what the model decides*; enabling writes or `*` is a deliberate risk decision, not a convenience.

- [ ] TLS terminated by a reverse proxy or platform (never HTTP on a public port)
- [ ] `ARC1_API_KEYS` or OIDC / XSUAA configured — never run HTTP mode without Layer A auth
- [ ] `SAP_ALLOW_WRITES=false` unless you've deliberately enabled writes
- [ ] `SAP_ALLOWED_PACKAGES` set to a specific allowlist, not `*`
- [ ] `SAP_ALLOW_DATA_PREVIEW=false` and `SAP_ALLOW_FREE_SQL=false` unless you need them
- [ ] `SAP_ALLOW_TRANSPORT_WRITES=false` unless you need CTS management
- [ ] `SAP_ALLOW_GIT_WRITES=false` unless you need gated abapGit mutations/SAP-side Git egress. gCTS
      reads remain available when detected, but gCTS mutations are quarantined regardless of this flag.
- [ ] PP/API-key topology is explicit: recommended strict/separate instances, or supported mixed mode with `SAP_PP_STRICT=false`
- [ ] `ARC1_RATE_LIMIT` set (e.g. `60`) for multi-user instances — the per-user MCP quota is **off by default**, so one runaway agent loop can saturate the shared SAP request semaphore
- [ ] `SAP_INSECURE=false` (the default) — the bundled `manifest.yml` / `mta.yaml` ship `"false"`; keep it that way on CA-signed landscapes
- [ ] If using cookies: `SAP_PP_ENABLED=true` and cookies both set? → refuses unless `SAP_PP_ALLOW_SHARED_COOKIES=true` escape hatch is explicit
- [ ] Audit log sink configured (file or BTP Audit Log Service) — payload bodies and result previews are centrally redacted, but logs still contain identities, paths, statuses, sizes, and timing metadata; restrict permissions and rotation
- [ ] `ARC1_CACHE=memory`/`none` or an encrypted volume on IP-sensitive landscapes — the SQLite cache stores SAP source in cleartext at `.arc1-cache.db`
- [ ] Image pinned to an exact version (for example `:1.13.1`), not `:latest` <!-- x-release-please-version -->
- [ ] Update procedure rehearsed → [updating.md](updating.md)

Full production hardening guide: [security-guide.md](security-guide.md).

---

## Coexistence rules

ARC-1 fails fast at startup on unsafe combinations. See the [Coexistence Matrix](enterprise-auth.md#coexistence-matrix) for the full table. The ones that most often bite:

| Combo | Result |
|---|---|
| `SAP_PP_ENABLED=true` + `SAP_COOKIE_FILE` / `SAP_COOKIE_STRING` | ❌ startup error (unless `SAP_PP_ALLOW_SHARED_COOKIES=true`) |
| `SAP_BTP_SERVICE_KEY` + cookies | ❌ startup error |
| `SAP_BTP_SERVICE_KEY` + `SAP_PP_ENABLED=true` | ❌ startup error |
| `SAP_DISABLE_SAML=true` + BTP | ⚠️ warning, continues (will break BTP ABAP / S/4 Public Cloud) |

---

## Next

- **All flags** → [configuration-reference.md](configuration-reference.md)
- **Auth internals** → [enterprise-auth.md](enterprise-auth.md)
- **Update an existing deployment** → [updating.md](updating.md)
- **Best practices for multi-system landscapes** → [deployment-best-practices.md](deployment-best-practices.md)
