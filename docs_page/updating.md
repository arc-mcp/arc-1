# Updating ARC-1

## Shared abaplint configuration

If you set `SAP_ABAPLINT_CONFIG` or `--abaplint-config`, check which rules your team
relies on before saving. `SAPWrite` now applies the file's syntax settings and
overrides for its built-in pre-write rules only. Extra rules such as `line_length`
and `unused_variables` no longer block a write, even at error severity.

Run [`SAPLint`](tools.md#saplint) with `action="lint"` for the full configured rule set.
If any extra rules are mandatory, enforce them in your development workflow or CI.
Deployments without a shared config file need no changes.

## XSUAA auth 1.2.1 — refresh-token migration

When upgrading ARC-1 from a build with `@arc-mcp/xsuaa-auth` below **1.2.1** to one
with **1.2.1 or later**, plan one fresh MCP sign-in per user. The library now binds
refresh tokens to the issuing client and rejects previously issued raw refresh tokens.
Existing access tokens remain valid until they expire or are revoked upstream.

Upgrade every instance before resuming OAuth traffic. Mixed versions cannot share the
new refresh-token format, and old instances still accept raw refresh tokens. Preserve
your existing `ARC1_DCR_SIGNING_SECRET`; this migration does not require rotating it or
changing the MCP server URL or client registration. After the upgrade, verify a fresh
sign-in and token refresh. Deployments without the XSUAA OAuth proxy are unaffected.

See the [xsuaa-auth 1.2.1 upgrade notes](https://github.com/arc-mcp/xsuaa-auth/releases/tag/v1.2.1).

## v1.12.0 — proxy variables, data-source blocklist and result limits

- **Forward proxy.** A directly configured `SAP_URL` now follows `HTTP_PROXY`, `HTTPS_PROXY` and
  `NO_PROXY`, which Docker and CI runners often set. A proxy value without `http://` or
  `https://` stops startup. To reach SAP directly, add its host to `NO_PROXY` or unset the
  variables. See the [proxy notes](configuration-reference.md#tls-proxy-notes).
- **Data-source blocklist.** With `SAP_BLOCKED_DATA_SOURCES` set, CDS views with access
  control, extensions, table functions or unreviewed function calls are refused as
  `DATA_LINEAGE_UNRESOLVED`, including views 1.11.0 served such as `I_Country`. Test the views
  your users query before upgrading. Nothing changes without a blocklist. See
  [the blocklist](authorization.md#experimental-data-source-blocklist).
- **SQL request limits.** Free SQL above 100,000 characters or with an `IN` list above 1,024
  values returns `SQL_REQUEST_LIMIT_EXCEEDED` before SAP is called, with or without a
  blocklist. Split large `IN` lists across calls.
- **Bounded results.** Trace `statements` return the first 100 rows and the total; pass
  `maxResults` (up to 5000) for more. Function-group include expansion stops at 40,000 source
  characters; read a known function module or include directly.
- **Tool list.** Refresh your MCP client's tool list after upgrading.

## v1.11.0 — renamed result field and audit content

- **`SAPQuery` result field.** The optional `totalRows` of a free-SQL result is now
  `sapReportedTotalRows`. It is SAP's diagnostic count, not the size of the result. Use
  `rowsReturned` for the number of rows and the new `rowLimitReached` to see whether `maxRows`
  cut the result. Update every consumer that reads `totalRows`.
- **Audit events.** Arguments that carry content (`source`, `content`, `oldContent`,
  `newContent`, `proposalUserContent`, `fixedValues`, `messages`, `shortTexts`, `parameters`)
  are written to every audit sink as `[REDACTED content <n> chars]`. Tool, action, type, name,
  package, transport, user and request ID are unchanged. Adjust log queries or alerts that
  matched argument excerpts.
- **AMDP feature setting.** `SAP_FEATURE_AMDP` and `--feature-amdp` are accepted and ignored
  with one warning. Remove them from your configuration.
- **XSUAA OAuth proxy.** See the refresh-token migration above.

## v1.10.0 — HTTP request validation

MCP POST requests must contain JSON with `Content-Type: application/json`.
Requests without a parsed body now return **415**, including bodyless POSTs.

JSON and form bodies must now be uncompressed, including authenticated MCP and OAuth
requests. Compressed bodies previously accepted by the HTTP framework now return
**415**. Disable request compression in custom clients or gateways before upgrading.
MCP methods, tool schemas and OAuth fields do not depend on request compression, so this
input-validation hardening ships in a minor release.
Response compression and outbound SAP data-preview compression are separate.

## v1.5.0 — upgrade checks

Start with the [1.5.0 upgrade checklist](release-notes.md#150-upgrade-checklist).
No new server setting is required; refresh your MCP client's tool list after upgrading.

### v1.5.0 — XML text and cached summaries

ARC-1 now decodes SAP XML entities once. If your extension decodes values already parsed by ARC-1,
remove that extra decoding; raw XML handled by your own code is unaffected. Text previously saved
in SAP as a literal `&amp;` is not repaired automatically—update it once with the intended text.

With `ARC1_CACHE=sqlite`, an existing SRVB summary may retain encoded text until its ETag changes.
For an immediate refresh, stop every ARC-1 process sharing the cache, remove the cache file, then
restart. Use `ARC1_CACHE_FILE`, or `.arc1-cache.db` in the process working directory by default.
This clears the local cache, not SAP source; it is unnecessary if you do not see stale summaries.

<a id="xsuaa-callback-hardening"></a>

## v1.4.0 — XSUAA callback hardening

Standard MCP clients keep their URL and registration. Perform a full MTA deployment so XSUAA
and the app both receive the restricted policies. Before upgrading, use the
[XSUAA upgrade table](xsuaa-setup.md#upgrading-an-existing-deployment) for your setup.
If you use the optional browser UI with its old default route,
[pin that route first](xsuaa-setup.md#keep-an-existing-ui-url) to keep its address unchanged.
Custom gateways and manual XSUAA services need their exact public callbacks registered;
clients relying on an arbitrary CF/BAS callback with the shared client ID should switch to DCR.

## v1.1.0 — CLI/CI hardening compatibility changes

The CLI/CI hardening changes shipped in `1.1.0`. Its direct CI commands and unavailable Git mutation
paths were not established stable, usable contracts, so these changes ship as a minor release.
Pipelines that already trialed them should still review these compatibility changes:

| Area | Change | Migration |
|---|---|---|
| SAPGit | The unimplemented `commit` action is no longer advertised or accepted. All gCTS mutation names remain quarantined before HTTP. Accepted-but-unverifiable abapGit mutations return error/incomplete instead of optimistic success. | Use `push` for abapGit commits. Inspect repository/remote state before retrying any incomplete mutation. Do not depend on gCTS writes until the staged import/deploy design ships. |
| SAPGit `description` | The gCTS-only `description` parameter was removed with the unavailable `commit` action; strict input validation now rejects it. | Drop `description` from SAPGit callers. Use the staging comment supported by the abapGit `push` flow when applicable. |
| Recursive CTS release | `release_recursive` requires `SAP_ALLOWED_TRANSPORTS` to be the legacy unrestricted empty value or explicit `*`; exact/prefix lists cannot safely authorize a subtree that may gain a concurrent task. Success now waits for terminal CTS evidence; released tasks may be folded out of SAP's organizer tree and are confirmed by their accepted release or the terminal parent. | Use single `release` with exact transport grants, or explicitly authorize every current/concurrent child with `*` for recursive release. Set `timeoutSeconds` when the five-minute default is unsuitable. |
| Git egress | `SAPGit.external_info` now requires `git` scope plus `SAP_ALLOW_WRITES=true` and `SAP_ALLOW_GIT_WRITES=true`; Git URLs must be HTTPS and credential-free. | Move credentials out of URLs and enable the egress/write gates only on the instance intended to contact remote Git hosts. |
| Revision and diagnostic links | Caller-provided ADT links are restricted to canonical endpoint-specific paths. | Pass the exact revision/gateway/AUnit URI returned by ARC-1 or SAP; arbitrary `/sap/bc/adt/**` paths, traversal, and ambiguous encodings are rejected. |
| Dedicated CI checks | Non-evaluable AUnit/ATC/diff/lint evidence exits `3`; tool/SAP failures exit `1`; usage/config validation exits `2`. | Preserve the process exit code alongside JSON, JUnit, or Checkstyle reports and handle exit `3` as incomplete rather than success. |
| Dedicated lint preset | `arc1 lint` now uses ARC-1's CLI-safe abaplint preset instead of inheriting a repository-specific default config. Existing files may change from red to green when they only violated rules outside that preset. | Pass `SAP_ABAPLINT_CONFIG` when the CI job must enforce a repository-specific rule set. |
| CLI parsing | Unknown commands/options, missing values, and extra positional arguments are now usage errors instead of falling through to the default server command. | Fix misspelled commands and pass every boolean flag with an explicit value, such as `--allow-writes=true`. |

The generic `arc1 call` command keeps MCP `ToolResult` semantics. The stricter domain exit codes apply
to the dedicated `unittest`, `atc`, `diff`, and `lint` commands.

## v1.0 — upgrading from 0.9.x

From `1.0` ARC-1 follows [semantic versioning](https://semver.org/): a breaking change to the MCP tool
surface, configuration, or the auth contract requires a major bump. Experimental default-off features are
excluded until they are promoted — today that is only
[multi-target mode](multi-target-setup.md).

Four things to check. Per-change context for the whole release is in the
[Release Notes](release-notes.md#100-semver-commitment-experimental-multi-target-bounded-tool-results-2026-07-31).

| What changed | Who is affected | Action |
|---|---|---|
| **Retired settings abort startup** | anyone who configured cache warmup or the unreleased multi-destination prototype | Remove `ARC1_CACHE_WARMUP`, `ARC1_CACHE_WARMUP_PACKAGES`, `--cache-warmup`, `--cache-warmup-packages` and `SAP_BTP_DESTINATIONS` — details in [Cache warmup removal](#v10-cache-warmup-removal) and [multi-target migration](#v10-experimental-destination-discovered-multi-target-migration) below. Setting them to `false` is not enough; the value is not read, the presence is |
| **Unknown tool parameters are rejected** | MCP clients and agent frameworks that send extra keys | A parameter outside a tool's schema now returns a validation error instead of being silently stripped. If a custom client injects its own keys into tool arguments, stop doing that before upgrading — previously the call succeeded while quietly ignoring them |
| **`SAPTransport(action="list")` returns headers only** | anything that reads the object list out of `list` | Pass `summary=false` to restore the previous full response |
| **The XSUAA descriptor gained a jwt-bearer grant** | BTP Cloud Foundry, and only if you want app-to-app propagation | a full MTA redeploy (manual services: apply the route-specific `xs-security.landscape.json`). Existing bindings inherit it without rebinding, and every existing login path keeps working untouched |

Nothing else in 1.0 needs an action: the tool surface grew (procedural unit surgery, FUNC processing types,
new server-driven types, `atc_variants`), and the rest is fixes.

## v1.0 — Experimental destination-discovered multi-target migration

The unreleased PR #543 prototype setting `SAP_BTP_DESTINATIONS` is intentionally rejected. Replace
it with `ARC1_MULTI_TARGET_ENDPOINTS=true`, mark each eligible BTP subaccount destination with
`arc1.enabled=true`, and provide the standard `sap-sysid` and `sap-client` destination properties.
Routes are now `/<SYSTEM-OR-ALIAS>/<CLIENT>/mcp` and `/multi/mcp`; destination-name routes and a
discovered default `/mcp` alias do not exist. The optional `arc1.target_alias` distinguishes
independent systems that reuse a real SID/client. Per-destination data/SQL policy lives in `arc1.*`
destination properties, not `SAP_*_<DEST>` environment variables. See
[Multi-System Setup](multi-target-setup.md), then
[Multi-Target Administration](multi-target-administration.md) for diagnostics and operations.

The base `mta.yaml` is now target-free: all single-target settings and the experimental multi-target
block are commented examples. Existing deployments remain compatible because ARC-1 still reads the
same explicit environment variables or MTA extension values. Before updating a deployment that
previously relied on active values from the repository template, copy those values into your own
deployment-specific `.mtaext` or CF environment.

## v1.0 — Cache warmup removal

ARC-1 no longer performs a startup TADIR scan or keeps repository-wide node/edge indexes. The normal request-driven memory/SQLite cache remains, and `SAPContext(action="usages")` now queries SAP's live where-used index with the current caller's identity.

Before upgrading, remove `ARC1_CACHE_WARMUP`, `ARC1_CACHE_WARMUP_PACKAGES`, `--cache-warmup`, and `--cache-warmup-packages`. ARC-1 deliberately refuses to start when any retired setting is present, including `ARC1_CACHE_WARMUP=false`, so stale deployment configuration is visible instead of silently ignored.

Existing SQLite files need no manual migration. On first open, ARC-1 drops the retired `nodes` and `edges` tables while preserving sources, dependency graphs, released API metadata, and function-group mappings.

## v0.9.26 — JWT Principal Propagation Always Fails Closed

ARC-1 no longer changes a JWT-authenticated request to the shared SAP technical identity when
principal propagation fails. This closes an identity and audit-boundary gap in BTP Cloud Foundry
deployments.

### Who needs to act

- Deployments with `SAP_PP_ENABLED=true` that set `SAP_PP_STRICT=false` to fall back after a JWT
  destination, token-exchange, or user-mapping error must fix that PP configuration before updating.
- Custom deployments with PP enabled but no Destination Service runtime configuration will now return
  an MCP tool error for JWT requests instead of silently using the shared client.
- API-key / non-JWT requests still use the shared client unless `SAP_PP_STRICT=true` is set explicitly.
- The shipped BTP `mta.yaml` shows `SAP_PP_STRICT=true` in the commented strict-PP example. Existing
  combined deployments can preserve supported mixed operation by setting `SAP_PP_STRICT=false`
  explicitly; separating API-key automation into a non-PP instance remains the recommendation, not
  a requirement.

The application still starts and `/health` remains successful when a runtime-only PP mapping is broken.
Before rolling the version into production, make one JWT-authenticated SAP read in staging and verify
that SAP records the expected human user. Do not use `SAP_PP_STRICT=false` as a JWT fallback switch;
it now controls only whether mixed API-key / non-JWT access remains available.

The recommended production topology is one SAP identity model per ARC-1 instance: strict PP with
JWT/XSUAA for human users, and a separate non-PP instance with a least-privileged technical identity
for API-key automation. Mixed mode remains fully supported when operators intentionally choose one
instance for both identity models.

## v0.7 — Authorization Refactor (breaking change)

ARC-1 v0.7 rewrites the authorization layer around a **single source of truth** (`ACTION_POLICY`) with **positive opt-in** safety flags and **per-user scopes** that work for BTP, OIDC, and API-key auth modes consistently. **This is breaking — old env vars will error at startup**, pointing you here.

### Why the rewrite

- The old model mixed negations (`readOnly`, `blockData`, `blockFreeSQL`) with opt-ins (`enableGit`, `enableTransports`). Admins repeatedly misconfigured one or the other.
- Op-code env vars (`SAP_ALLOWED_OPS`, `SAP_DISALLOWED_OPS`) overlapped with boolean flags — admin could accidentally block reads by typo.
- Six scope-vs-safety classification bugs caused `SAPLint.set_formatter_settings` to skip write authorization, `SAPTransport.check` to require write, and `SAPManage.flp_list_*` to require write despite being reads.
- `readOnly=true` did NOT block transport or git mutations (silent security gap).
- `admin` scope alone gave **most-restrictive** safety (counter-intuitive).

### What changed

#### Env vars — old → new mapping

| Old (removed)             | New                                                            | Notes                                                    |
| ------------------------- | -------------------------------------------------------------- | -------------------------------------------------------- |
| `SAP_READ_ONLY`           | `SAP_ALLOW_WRITES` (inverted)                                  | `SAP_READ_ONLY=true` → `SAP_ALLOW_WRITES=false`           |
| `SAP_BLOCK_DATA`          | `SAP_ALLOW_DATA_PREVIEW` (inverted)                            | Same                                                     |
| `SAP_BLOCK_FREE_SQL`      | `SAP_ALLOW_FREE_SQL` (inverted)                                | Same                                                     |
| `SAP_ENABLE_TRANSPORTS`   | `SAP_ALLOW_TRANSPORT_WRITES`                                   | Transport **reads** now always available                  |
| `SAP_ENABLE_GIT`          | `SAP_ALLOW_GIT_WRITES`                                         | Git **reads** now always available                        |
| `SAP_ALLOWED_OPS`         | `SAP_DENY_ACTIONS` (tool-qualified; see [authz doc](authorization.md#advanced-deny-actions)) | Op-code model removed            |
| `SAP_DISALLOWED_OPS`      | `SAP_DENY_ACTIONS`                                             | Same                                                     |
| `ARC1_PROFILE`            | Individual `SAP_ALLOW_*` flags (see recipes in [authz doc](authorization.md#recipes)) | Server-side profile concept removed |
| `ARC1_API_KEY` (single)   | `ARC1_API_KEYS="key:profile"` (multi-key only)                 | Profile names: `viewer` / `developer` / `admin` / etc.    |

#### CLI flag aliases — old → new

Same mapping as env vars, hyphenated: `--read-only` → `--allow-writes` (inverted); `--block-data` → `--allow-data-preview` (inverted); `--profile` → removed (use explicit flags); `--api-key` → `--api-keys="key:profile"`; `--allowed-ops` / `--disallowed-ops` → `--deny-actions`.

#### Scope model

Added two new scopes: `transports`, `git`. `admin` now **implies all other scopes** at extraction time (was: most-restrictive).

#### xs-security.json (BTP)

`MCPDeveloper` role template now bundles `[read, write, transports, git]`. Redeploy the MTA,
or update a manually owned service with its route-specific file:

```bash
cf update-service arc1-xsuaa -c xs-security.landscape.json
```

Users assigned to `ARC-1 Developer` role collection automatically gain transport scope and the gated
abapGit mutation/egress scope when the matching server flags are enabled. gCTS mutations remain
quarantined before HTTP, and unverifiable accepted abapGit actions return error/incomplete. If you
want "developer without CTS/Git", create your own role template referencing just `[read, write]`.

### Migration steps

#### Local / Docker

1. Open your `.env`.
2. For each old env var, replace per the table above. Remember: `SAP_READ_ONLY`/`SAP_BLOCK_*` flags flip polarity (`true` → `false` and vice versa).
3. If you used `ARC1_PROFILE`, pick the matching recipe from the new [.env.example](https://github.com/arc-mcp/arc-1/blob/main/.env.example).
4. If you used single `ARC1_API_KEY`, switch to `ARC1_API_KEYS="your-key:admin"` (or choose a restricted profile).
5. If you used `SAP_ALLOWED_OPS` / `SAP_DISALLOWED_OPS`, see the [deny actions doc](authorization.md#advanced-deny-actions) for the `SAP_DENY_ACTIONS` equivalent.
6. Start the server. It will either start successfully (with a new `effective safety: ...` log line) or error with a migration hint for any legacy var you missed.

#### BTP Cloud Foundry

1. Update `xs-security.json` in your repo (already done in the ARC-1 v0.7 release).
2. For an MTA-owned service, continue with the full MTA deployment below. For a manually owned service, update with its route-specific `xs-security.landscape.json`; a service update alone does not create role collections from `mta.yaml`.
3. Follow the [BTP update procedure](#updating-on-btp) with your reviewed landscape extension. The base MTAR has no SAP target. Preserve existing destination names and identity settings.
4. In BTP Cockpit, verify the current checkout's [expected role collections](btp-administration.md#role-and-user-administration) exist and contain current roles. Existing assignments survive, but `cf update-service` alone does not create collections from `mta.yaml`. Assign newly added collections only deliberately; leave All Targets unassigned unless approved.
5. Test with a developer user: `SAPTransport(action=check)` should succeed with a read-scoped user now; `SAPTransport(action=create)` should succeed for users in `ARC-1 Developer`.

### Debugging the new model

- `arc1 config show` prints the resolved effective safety with per-field source attribution. Run this if a flag isn't behaving as expected.
- Startup logs include `effective safety: writes=YES data=NO ...` one-liner plus `WARN: config contradiction: ...` lines for useless combos (like `allowTransportWrites=true` with `allowWrites=false`).
- Every denied action includes the specific layer in the error: "Insufficient scope" = Layer 2; "allowWrites=false" = Layer 1; "denied by server policy" = `SAP_DENY_ACTIONS`.

See the full [Authorization & Roles](authorization.md) doc for the complete model.

---

## Before you update

1. **Check what changed** — start with the annotated [Release Notes](release-notes.md): every release with its impact and the action it needs (usually none). The raw [CHANGELOG.md](https://github.com/arc-mcp/arc-1/blob/main/CHANGELOG.md) and the [Releases page](https://github.com/arc-mcp/arc-1/releases) list every merged PR.
2. **Pin to a version** — in production, use exact version tags (for example `:1.13.2`), never `:latest`. Prevents surprise upgrades. <!-- x-release-please-version -->
3. **Test first** — update a dev/staging instance before production. Verify MCP clients still connect and tools work as expected.
4. **Read the startup auth line after upgrade** — a drift-free instance will log the same `auth: MCP=[...] SAP=[...]` summary before and after. If it's different, the upgrade changed something you didn't expect.

---

## npx / npm

Use `@latest` to follow npm’s current latest tag. An unqualified `npx arc-1` can use an existing local installation. To pin:

<!-- x-release-please-start-version -->
```bash
# Latest
npx arc-1@latest

# Pinned
npx arc-1@1.13.2

# Global install
npm install -g arc-1@1.13.2
```
<!-- x-release-please-end -->

Verify:

```bash
arc1 --version  # global installation; for npx, use the same exact version specifier you launch
```

If you pin in MCP client config, update the `args`:

<!-- x-release-please-start-version -->
```json
{ "command": "npx", "args": ["-y", "arc-1@1.13.2"] }
```
<!-- x-release-please-end -->

---

## Docker (standalone)

<!-- x-release-please-start-version -->
```bash
# 1. Pull the new image
docker pull ghcr.io/arc-mcp/arc-1:1.13.2

# 2. Stop & remove the running container
docker stop arc1 && docker rm arc1

# 3. Start with the new image (same env vars / config)
docker run -d --name arc1 -p 8080:8080 \
  --env-file .env \
  ghcr.io/arc-mcp/arc-1:1.13.2

# 4. Verify
docker logs arc1 | head -20
curl -s http://localhost:8080/health  # process health; also verify a safe SAP read from your client
```
<!-- x-release-please-end -->

**Downtime:** brief interruption between stop and start. For single-target or PP deployments, two containers behind a reverse proxy (nginx / Traefik) can reduce downtime; switch traffic after health and safe-read checks. Shared-Basic multi-target mode requires exactly one instance and cannot use this approach.

**Rollback:** start the previous reviewed image with compatible configuration; replace the placeholder below. Keep HTTP authentication in `.env`.

```bash
docker stop arc1 && docker rm arc1
docker run -d --name arc1 -p 8080:8080 --env-file .env "ghcr.io/arc-mcp/arc-1:<previous-reviewed-version>"
```

---

<a id="updating-on-btp"></a>

## BTP Cloud Foundry

Use the reviewed MTA and customer `.mtaext` described in
[BTP Cloud Foundry Deployment](btp-cloud-foundry-deployment.md). Before deploying, classify the SAP
identity mode; it determines whether process overlap is safe.

| Mode | Update strategy |
|---|---|
| Single target | Rolling may be used when release notes and stateful-operation tests allow it |
| Multi-target, PP only | Rolling may be used when old/new versions are compatible |
| Multi-target with any shared Basic destination | **Non-rolling stop/deploy/start; exactly one process** |
| Mixed multi-target PP + Basic | Basic restriction governs the entire application |

Before retrying a deploy that failed or was interrupted, check `cf mta-ops`. A previous active or
`ERROR` operation can make a non-interactive deploy appear to hang while it waits for confirmation.
Abort only the operation ID for this MTA, then retry the reviewed deployment:

```bash
cf mta-ops --mta <mta-id>
cf deploy -i <operation-id> -a abort
```

Do not use `-f` to bypass this check: first inspect the operation and confirm that aborting it is
safe for the target space. On Windows a stalled `cf.exe` can leave its `multiapps.exe`
child running. Stop only the identified stalled invocation and its child before retrying;
ending a local process does not itself abort the server-side operation.
The default version rule, `SAME_HIGHER`, already permits a same-version redeploy.
An approved rollback to an older version needs `--version-rule ALL`; check
`cf deploy --help` for your installed plugin.

### Prepare the update before stopping an app

1. Check the [callback upgrade table](xsuaa-setup.md#upgrading-an-existing-deployment)
   and the CF target. Keep the previous archive, digest, extension and DCR secret for rollback.
2. [Check out the approved tag or revision in a new directory](btp-cloud-foundry-deployment.md#get-the-reviewed-project-files).
   Copy your **existing** protected `mta-overrides.mtaext` into its root. Skip the profile templates.
   If no extension exists, use the matching [step 4 profile](btp-cloud-foundry-deployment.md#4-create-the-landscape-extension)
   or `mta-overrides.mtaext.example` to reconstruct the deployed settings. Have the deployment
   owner verify the route, identity mode, destinations and access limits before continuing.
3. [Validate the extension and prepare one MTAR](btp-cloud-foundry-deployment.md#5-validate-build-and-inspect-the-mtar).
   Do not run its step 6. Keep `$MTAR` set in that shell and deploy with your procedure below.
   For an existing UI AppRouter, prepare the UI build in step 5. Recheck the digest in that
   checkout and substitute [`npm run btp:deploy-ui-ext`](xsuaa-setup.md#upgrading-an-existing-deployment)
   for the base `cf deploy` command below.

### Single-target or PP-only multi-target

```bash
cf deploy "$MTAR" -e mta-overrides.mtaext
cf app arc1-mcp-server
cf logs arc1-mcp-server --recent
```

An organization's release pipeline may use rolling/blue-green deployment for these modes after
compatibility testing. Verify every process sees the same multi-target registry revision and include
all processes in the SAP concurrency calculation.

### Multi-target shared Basic

The lockout/credential-generation guard is process-local. Rolling or blue-green replacement can
temporarily run old and new processes together and is therefore not allowed, even when the desired
instance count is one. Use a maintenance window.

**Before stopping the app**, confirm the org and space with `cf target`. From the reviewed
project root, rerun `mbt validate -e mta-overrides.mtaext` and
[check the SHA-256 of `$MTAR`](btp-cloud-foundry-deployment.md#verify-and-inspect) against the
recorded digest. Keep the app running if an input is missing, a check fails or the digest differs.

Run each command in order. Stop on any error.

```bash
cf stop arc1-mcp-server
cf deploy "$MTAR" -e mta-overrides.mtaext
cf scale arc1-mcp-server -i 1
cf start arc1-mcp-server
cf app arc1-mcp-server
```

The normal MTA deploy may already start the app. The final check must show exactly one desired and
running process before clients reconnect. Do not pass a rolling strategy and do not use a blue-green
MTA deployment for this mode.

### Verification and rollback

For every mode:

1. confirm process health and the exact deployed version in startup logs;
2. inspect all expected XSUAA role collections/roles after a security-descriptor change;
3. after role changes, use new application sign-in and verify effective access, not token refresh alone
   ([role-change procedure](multi-target-administration.md#role-changes-and-revocation));
4. for multi-target, inspect Admin `SAPTargets` and registry revision; and
5. perform a safe read with a read-only pilot user—ordinary Viewer for standard access, an
   exact-target collection for filtered access—and test denial of an ungranted active target in
   filtered mode. Confirm the SAP user from SAP-side evidence; `SAPRead SYSTEM` alone is not proof
   ([Verify the backend identity](principal-propagation-setup.md#verify-the-backend-identity)).

Verify the previous MTAR against its recorded SHA-256. Use its matching `.mtaext` and DCR signing
secret. Follow the same strategy as the update and explicitly permit the older archive.

```bash
cf deploy <previous-reviewed.mtar> -e <previous-reviewed.mtaext> --version-rule ALL
```

Shared Basic rollback is also stop/deploy/start and must finish at one process. See [BTP Administration](btp-administration.md#deployment-and-scaling-by-identity-mode).

### Keeping MCP clients signed in across updates

Updating the image is invisible to connected MCP clients **as long as the OAuth DCR signing key doesn't change** — they keep their cached `client_id` and reconnect on their own. How you deploy decides that:

- **The signing key remains stable:** cached stateless DCR `client_id`s remain valid across restart,
  push, restage, cell replacement, and scale-out.
- **The signer falls back to XSUAA `clientsecret`:** an MTA redeploy/rebind that rotates that secret
  also invalidates DCR clients.
- **A dedicated `ARC1_DCR_SIGNING_SECRET` is configured:** XSUAA binding rotation no longer revokes
  DCR clients. Rotate the dedicated key only for intentional global revocation.

**To make even MTA redeploys seamless, set a stable DCR signing key once** (via `cf set-env`, which survives deploys):

```bash
cf set-env arc1-mcp-server ARC1_DCR_SIGNING_SECRET "$(openssl rand -base64 48)"
cf set-env arc1-mcp-server ARC1_OAUTH_DCR_TTL_SECONDS 0
cf restage arc1-mcp-server
```

After this the signing key no longer tracks the rotating `clientsecret`, so no deploy invalidates client registrations. See [Stable DCR signing key](xsuaa-setup.md#stable-dcr-signing-key-recommended).

Do not put the key in the MTAR or customer extension, and do not paste unredacted `cf env` output in
support material. Restart behavior and cache effects remain mode-specific; multi-target requires
`ARC1_CACHE=none`.

---

## git clone (development)

```bash
git pull origin main
npm ci
npm run build
npm start    # or: npm run dev
```

---

## Monitoring after an update

Every release should behave identically for an unchanged config. Verify:

1. **Startup logs** — errors, deprecation warnings, and the `auth:` summary line
2. **Tool listing** — expected tools visible to the MCP client
3. **Basic operation** — one `SAPRead` or `SAPSearch` succeeds
4. **Auth flow** — if using OIDC / XSUAA, verify a token-authenticated request
5. **Package scope** — write to an allowed package, confirm write to a disallowed package is rejected

---

## Release cadence

Automated via [release-please](https://github.com/googleapis/release-please):

- `feat:` commits → minor bump
- `fix:` commits → patch bump
- `feat!:` / `BREAKING CHANGE:` → major bump
- `chore:` / `docs:` / `ci:` → no release

Published simultaneously to **npm** (`arc-1`) and **GHCR** (`ghcr.io/arc-mcp/arc-1`).
