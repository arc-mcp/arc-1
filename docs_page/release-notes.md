# Release Notes

Use this page to check release impact and required actions. For the complete PR list, see
[CHANGELOG.md](https://github.com/arc-mcp/arc-1/blob/main/CHANGELOG.md).

See [Updating](updating.md) for migrations, [Configuration](configuration-reference.md) for settings,
and [Tools Reference](tools.md) for the MCP surface.

## How to read this

- **Change** — the user-visible change, linked to the relevant PR.
- **Impact** — what changes for operators or tool users.
- **Action** — what to do; `none` means no action is required.

ARC-1 follows [semantic versioning](https://semver.org/) from `1.0`. Default-off experimental features,
currently [multi-target mode](multi-target-setup.md), may still change in a minor release.

`1.0.0` onward and every `0.9` release are listed individually. `0.1`–`0.8` are summarized, with the
important `0.7.0` authorization migration retained below.

<!-- Prefer a main-bound PR; use the release branch only for final preparation after its inputs land.
     release-please rebuilds that branch from main with `force: true`, so a commit added there is
     lost the next time a feat:/fix: merges. See .claude/commands/release-notes.md. -->

## 1.13.2 — security fix, safer method edits and faster principal propagation (2026-12-23)

Upgrade for the security fix. No new configuration is required.

| Change | Impact | Action |
|---|---|---|
| Security fix ([#1499](https://github.com/arc-mcp/arc-1/pull/1499), GHSA-hrhw-6v33-2268) | With read access, a single `SAPLint`, `SAPContext` or `grep` call could block or crash the server for every user. The work of one call is now limited. | Upgrade. |
| Lint and `grep` limits ([#1499](https://github.com/arc-mcp/arc-1/pull/1499)) | Per-call [`rules`](tools.md#saplint) refuse lists with entries and text with digits, `(`, `*`, `+`, `?` or `{`. `SAPWrite` refuses source that is too large or too complex to check, and `grep` refuses very complex patterns. | Set such rule options in `SAP_ABAPLINT_CONFIG`. If refused source is correct, write it with `lintBeforeWrite=false`. |
| Method edits ([#1501](https://github.com/arc-mcp/arc-1/pull/1501)) | In local classes, AMDP methods and unfinished code, `edit_method` could change the wrong method or delete the next one without an error. It now refuses when it cannot identify every method. | After a refusal, qualify the name (`lcl_a~run`) or repair the source with `action="update"`. |
| Principal propagation ([#1493](https://github.com/arc-mcp/arc-1/pull/1493)) | On-premise calls are about 0.2 to 0.3 seconds faster, because ARC-1 no longer asks XSUAA to check the user's token before each call. The Cloud Connector validates it. If automatic shadow users are switched off, the token of a deleted BTP user now works until it expires. | To block a user immediately, also [lock the SAP user and end their sessions](security-guide.md#shared-sap-login-lifetime-and-credential-rotation). |
| Sign-in from another local port ([#1494](https://github.com/arc-mcp/arc-1/pull/1494)) | With XSUAA sign-in, clients that register with one local port and sign in from another, such as VS Code, no longer get "Unregistered redirect_uri". | `none` |
| Function groups on 7.50 ([#1496](https://github.com/arc-mcp/arc-1/issues/1496), [#1500](https://github.com/arc-mcp/arc-1/pull/1500)) | `SAPRead(type="FUGR")` no longer sends the request that could cause an SAP short dump in groups with local classes. | If SAP or the Cloud Connector allows only single ADT paths, add `/sap/bc/adt/repository/nodestructure`. |
| SAPscript forms ([#1497](https://github.com/arc-mcp/arc-1/issues/1497), [#1498](https://github.com/arc-mcp/arc-1/pull/1498)) | `SAPQuery(action="long_text")` reads SE71 forms saved on 7.50, which failed with `CORRUPT_CLUSTER`. | Use object `FORM`. See [long texts](tools.md#stored-sapscript-long-texts-actionlong_text). |
| BTP AppRouter ([#1502](https://github.com/arc-mcp/arc-1/pull/1502)) | The optional AppRouter module pins a patched `axios` (GHSA-6746-99mh-37fc). | Reinstall the AppRouter module if you deploy it. |

## 1.13.1 — safer startup logins and more reliable lookups (2026-12-22)

No new configuration is required. This patch stops repeated failed logins at startup and fixes several lookups.

| Change | Impact | Action |
|---|---|---|
| Rejected startup password ([#1490](https://github.com/arc-mcp/arc-1/pull/1490)) | ARC-1 no longer repeats a rejected password in every startup probe request, which could lock the SAP user. This affected principal propagation with a startup user and a password next to `SAP_COOKIE_FILE`. A direct CLI call now ends at the rejected login, and `SAPManage(action="probe")` reports it. | If the log shows a 401 at startup, correct the startup password and restart. |
| SAP outage at startup ([#1482](https://github.com/arc-mcp/arc-1/issues/1482), [#1483](https://github.com/arc-mcp/arc-1/pull/1483), [#1487](https://github.com/arc-mcp/arc-1/pull/1487)) | A single-target server now [repeats an incomplete startup probe](architecture.md) in the background, so lint no longer stays on the v702 rules after a short outage. Until a probe completes, `features` returns `probeComplete: false` with a hint. | With a BTP service key, run `SAPManage(action="probe")`; ARC-1 does not repeat that login. |
| Definitions ([#1484](https://github.com/arc-mcp/arc-1/issues/1484), [#1488](https://github.com/arc-mcp/arc-1/pull/1488)) | `SAPNavigate(action="definition")` returns the `type` and `name` of the target. For symbols of a classic type group, such as `abap_true`, it also shows the declaration. | `none` |
| Fiori launchpad catalogs ([#1471](https://github.com/arc-mcp/arc-1/pull/1471), [#1472](https://github.com/arc-mcp/arc-1/pull/1472)) | `flp_delete_catalog` accepts bare IDs and reports an error when no visible catalog matches. `SAPManage` rejects `transport` for actions that ignored it, including all FLP writes. | Remove `transport` from FLP calls. Catalog IDs are case-sensitive. |
| BOR objects ([#1470](https://github.com/arc-mcp/arc-1/pull/1470)) | `SAPRead(type="SOBJ")` also works with table preview; freestyle SQL is no longer required. | To keep it blocked, add `SAPRead.SOBJ` to `SAP_DENY_ACTIONS`. |
| Function modules ([#1473](https://github.com/arc-mcp/arc-1/pull/1473)) | Calls without `group` find a function module among the first 100 search results instead of 10. | Pass `group` if a module is still not found. |
| Table queries ([#1474](https://github.com/arc-mcp/arc-1/pull/1474)) | The error for an unknown `TABLE_QUERY` operator lists the allowed ones. | Use `<>` for inequality; SAP rejects `!=`. |

## 1.13.0 — function module edits, message translations and transport attributes (2026-12-17)

Refresh your MCP tool list after upgrading. Check the version with `SAPManage(action="features")`.

### Editing and generation

| Change | Impact | Action |
|---|---|---|
| Function modules ([#1432](https://github.com/arc-mcp/arc-1/pull/1432)) | On-premise `edit_content` supports exact `FUNC` body edits. | Pass the `sourceHash` from `format="editable"`. Change signatures with `update`. |
| Adobe forms ([#1408](https://github.com/arc-mcp/arc-1/issues/1408), [#1429](https://github.com/arc-mcp/arc-1/pull/1429)) | `SFPF` supports form source, layout and schema on SAP_BASIS 816. | Mark the leading CDS entity with `#OUTPUT_FORM_DATA_PROVIDER`. Upload XDP with `include="layout"`, then activate. |
| Business configuration ([#1400](https://github.com/arc-mcp/arc-1/pull/1400), [#1466](https://github.com/arc-mcp/arc-1/pull/1466)) | [Maintenance app generation](tools.md#sapwrite) works on 816, is blocked on 758 and remains untested on BTP. | Preview with `action="generate", generator="smbc", dryRun=true`. Inspect package and transport after failures. |
| Write checks ([#1422](https://github.com/arc-mcp/arc-1/pull/1422), [#1447](https://github.com/arc-mcp/arc-1/pull/1447)) | `checkBeforeWrite=true` reports non-blocking syntax check outcomes. Saves ignore `SAP_ABAPLINT_CONFIG` rules outside the pre-write subset. | Check style with `SAPLint`. Activate to confirm syntax. |
| ABAP edits ([#1435](https://github.com/arc-mcp/arc-1/pull/1435), [#1452](https://github.com/arc-mcp/arc-1/pull/1452), [#1463](https://github.com/arc-mcp/arc-1/pull/1463), [#1464](https://github.com/arc-mcp/arc-1/pull/1464)) | Edits accept trailing comments on `ENDMETHOD`, `ENDFORM` and `ENDMODULE`. On 750, cached 404s no longer block class test include edits. | On 758, start each global `METHOD` on its own line. |
| Message classes ([#1434](https://github.com/arc-mcp/arc-1/pull/1434), [#1458](https://github.com/arc-mcp/arc-1/pull/1458), [#1467](https://github.com/arc-mcp/arc-1/pull/1467)) | Single-target on-premise `MSAG` creation and text updates accept `language`. Edits preserve documentation flags across translations. | Send one language per call, up to 73 characters per message. |
| App descriptors ([#1450](https://github.com/arc-mcp/arc-1/pull/1450)) | On 816, UIAD creation rechecks UI5 usage when needed. | Inspect metadata and transports before retrying `create`. |

### Clients and operations

| Change | Impact | Action |
|---|---|---|
| System identity ([#1459](https://github.com/arc-mcp/arc-1/pull/1459), [#1461](https://github.com/arc-mcp/arc-1/pull/1461), [#1465](https://github.com/arc-mcp/arc-1/pull/1465)) | `features` and `probe` return `serverVersion`. Single-target tools display `ARC1_SYSTEM_LABEL` when configured. | `none` |
| Package listings ([#1426](https://github.com/arc-mcp/arc-1/pull/1426)) | Failed folders no longer hide loaded ones. | Check `failedTypes` for gaps. |
| Transport attributes ([#1460](https://github.com/arc-mcp/arc-1/pull/1460), [#1468](https://github.com/arc-mcp/arc-1/pull/1468)) | `SAPTransport get` shows request attributes. `add_attribute` and `modify_attribute` require transport writes and one on-premise target running SAP_BASIS 756+. | Refresh the six-digit `position` with `get` before modifying. SAP may reorder entries. |
| Node.js hosts ([#1317](https://github.com/arc-mcp/arc-1/pull/1317), [#1409](https://github.com/arc-mcp/arc-1/pull/1409), [#1410](https://github.com/arc-mcp/arc-1/pull/1410)) | Importing `arc-1` no longer starts a server. Experimental [embedding](deployment.md#embedded-in-a-nodejs-host-experimental) accepts per-user headers or certificates for read-only access. | Start stdio with `npx arc-1`. |
| Authentication and destinations ([#1448](https://github.com/arc-mcp/arc-1/pull/1448), [#1457](https://github.com/arc-mcp/arc-1/pull/1457)) | Local lint, `features` and `cache_stats` remain available after startup authentication fails. Pinned writes accept explicit namespace prefixes. | Review [namespace grants](multi-target-writes.md#list-syntax). |
| Cloud Foundry ([#1428](https://github.com/arc-mcp/arc-1/pull/1428)) | Releases can include a base `.mtar`. | Verify its SHA-256 digest and supply your protected deployment extension. |

## 1.12.0 — per-user package grants, write previews and more object types (2026-12-08)

Check the upgrade actions if the server process has `HTTP_PROXY` or `HTTPS_PROXY` set or uses
`SAP_BLOCKED_DATA_SOURCES`. Refresh your MCP client's tool list.

### Upgrade actions

| Change | Impact | Action |
|---|---|---|
| Forward proxy ([#1355](https://github.com/arc-mcp/arc-1/pull/1355)) | A directly configured `SAP_URL` now follows `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`, which Docker and CI runners often set. A value without `http://` or `https://` stops startup. | To reach SAP directly, add its host to `NO_PROXY` or unset the variables. See [proxy notes](configuration-reference.md#tls-proxy-notes). |
| Data-source blocklist ([#1380](https://github.com/arc-mcp/arc-1/pull/1380), [#1397](https://github.com/arc-mcp/arc-1/pull/1397), [#1362](https://github.com/arc-mcp/arc-1/pull/1362)) | With `SAP_BLOCKED_DATA_SOURCES` set, CDS views with access control, extensions, table functions or unreviewed function calls are refused as `DATA_LINEAGE_UNRESOLVED`, including views 1.11.0 served such as `I_Country`. Views with set operations such as `UNION` are now followed. Nothing changes without a blocklist. | Test the views your users query before upgrading. See [the blocklist](authorization.md#experimental-data-source-blocklist). |
| SQL request limits ([#1380](https://github.com/arc-mcp/arc-1/pull/1380)) | Free SQL above 100,000 characters or with an `IN` list above 1,024 values returns `SQL_REQUEST_LIMIT_EXCEEDED` before SAP is called, with or without a blocklist. | Split large `IN` lists across calls. |
| Bounded results ([#1418](https://github.com/arc-mcp/arc-1/pull/1418), [#1348](https://github.com/arc-mcp/arc-1/pull/1348), [#1381](https://github.com/arc-mcp/arc-1/pull/1381)) | Trace `statements` return the first 100 rows and the total. Function-group include expansion stops at 40,000 source characters. `SAPContext deps` fills `maxDeps` with explicit function, class and interface references first, so the selection can differ. | Pass `maxResults` (up to 5000) for more statements. Read a known function module or include directly. |

### New

| Change | Impact | Action |
|---|---|---|
| Per-user package grants ([#1383](https://github.com/arc-mcp/arc-1/pull/1383)) | On a single-target XSUAA deployment, `ARC1_USER_PACKAGE_AUTHORIZATION=xsuaa-attribute` narrows every write to the packages in the user's `arc1_packages` attribute, in addition to `SAP_ALLOWED_PACKAGES`. Without a valid attribute a user cannot write, also with `admin` scope. Off by default. | Update the XSUAA instance with the new `xs-security.json`, create roles from `MCPPackageDeveloper`, then set the mode; the role alone narrows nothing. See [per-user package allowlist](authorization.md#per-user-package-allowlist). |
| Write preview ([#1384](https://github.com/arc-mcp/arc-1/pull/1384), [#1417](https://github.com/arc-mcp/arc-1/pull/1417)) | `SAPWrite` source updates and class or method edits accept `dryRun=true` and return the diff, check results and two hashes without locking or writing. The real call with both hashes writes exactly the previewed change or refuses. Not on SAP_BASIS 7.50 or in `batch_create`. | A preview is gated like a read: it ignores the package allowlist and `SAP_ALLOW_WRITES=false`. See [preview a source change](tools.md#preview-a-source-change). |
| More object types to read ([#1331](https://github.com/arc-mcp/arc-1/pull/1331), [#1382](https://github.com/arc-mcp/arc-1/pull/1382), [#1323](https://github.com/arc-mcp/arc-1/pull/1323), [#1322](https://github.com/arc-mcp/arc-1/pull/1322), [#1333](https://github.com/arc-mcp/arc-1/pull/1333), [#1338](https://github.com/arc-mcp/arc-1/pull/1338), [#1340](https://github.com/arc-mcp/arc-1/pull/1340), [#1356](https://github.com/arc-mcp/arc-1/pull/1356), [#1357](https://github.com/arc-mcp/arc-1/pull/1357)) | `SAPRead` reads XSLT and Simple Transformations (`XSLT`), type groups (`TYPE`), BAdI enhancement spots (`ENHS`), service consumption models (`SRVC`), CDS entity indexes (`DTIX/DF`), predefined field enablings (`PCFN`) and native transaction definitions (`TRAN` with `include="transaction_definition"`). `TTYP` reads include primary and secondary keys. API packages (`SOD1`, `SOD2`) are readable on BTP ABAP Environment. | Each type needs a system that offers it. See [Tools Reference](tools.md). |
| Launchpad templates ([#1334](https://github.com/arc-mcp/arc-1/pull/1334), [#1335](https://github.com/arc-mcp/arc-1/pull/1335)) | Read, create, update and delete launchpad page templates (`UIPG`) and space templates (`UIST`) where SAP offers them. A save leaves a draft. | Activate each template on its own with `SAPActivate`. |
| IAM objects ([#1387](https://github.com/arc-mcp/arc-1/pull/1387), [#1388](https://github.com/arc-mcp/arc-1/pull/1388), [#1339](https://github.com/arc-mcp/arc-1/pull/1339), [#1392](https://github.com/arc-mcp/arc-1/pull/1392), [#1393](https://github.com/arc-mcp/arc-1/pull/1393), [#1395](https://github.com/arc-mcp/arc-1/pull/1395)) | `SAPRead` returns business catalogs (`SIA1`), IAM apps (`SIA6`) and catalog-to-app assignments (`SIA7`) where SAP offers them. On BTP ABAP Environment with SAP_BASIS 921 SP03, `SAPWrite create` creates a catalog, an empty external app and their assignment in a local `ZLOCAL` package. | See [local IAM creation](tools.md#local-iam-business-catalog-and-app-creation). |
| ATC exemption proposals ([#1341](https://github.com/arc-mcp/arc-1/pull/1341)) | `SAPDiagnose action="atc_exemption_proposal"` returns SAP's proposal for one finding of a completed structured ATC run on SAP_BASIS 758 or 816. It does not request or approve an exemption. | Run `atc` with `resultFormat="structured"` in the same server process first. |
| Table settings ([#1336](https://github.com/arc-mcp/arc-1/pull/1336), [#1330](https://github.com/arc-mcp/arc-1/issues/1330)) | `SAPWrite update` on `TABL/DTT` can set the load unit `P` (Page Preferred) on an activated column-store table. | Activate `TABL/DTT` afterwards. |

### Fixes

| Change | Impact | Action |
|---|---|---|
| Installation and startup ([#1406](https://github.com/arc-mcp/arc-1/pull/1406), [#1337](https://github.com/arc-mcp/arc-1/pull/1337), [#1419](https://github.com/arc-mcp/arc-1/pull/1419), [#1407](https://github.com/arc-mcp/arc-1/pull/1407)) | Installs without build tools succeed: `better-sqlite3` is optional and the SQLite cache falls back to `node:sqlite`. The CLI runs through a symlinked path. A failed server start writes to stderr, not stdout. The false "Failed to end local SAML security session" warning is gone. | none |
| Profiler traces ([#1308](https://github.com/arc-mcp/arc-1/pull/1308), [#1299](https://github.com/arc-mcp/arc-1/issues/1299), [#1354](https://github.com/arc-mcp/arc-1/pull/1354)) | `SAPDiagnose traces` analyses return data; the hit list was always empty and times were 0. Non-aggregated traces record up to 256 KB. | none |
| Syntax checks and includes ([#1309](https://github.com/arc-mcp/arc-1/pull/1309), [#1305](https://github.com/arc-mcp/arc-1/issues/1305), [#1310](https://github.com/arc-mcp/arc-1/pull/1310), [#1411](https://github.com/arc-mcp/arc-1/pull/1411), [#1342](https://github.com/arc-mcp/arc-1/pull/1342)) | An include is checked and activated in its main program, which ends "Select a master program" refusals. An inactive check without a draft no longer reports false errors, and errors in later message lists are no longer dropped. | none |
| Writes ([#1367](https://github.com/arc-mcp/arc-1/pull/1367), [#1352](https://github.com/arc-mcp/arc-1/pull/1352), [#1353](https://github.com/arc-mcp/arc-1/pull/1353), [#1345](https://github.com/arc-mcp/arc-1/pull/1345), [#1399](https://github.com/arc-mcp/arc-1/pull/1399)) | A server-driven save is reported as saved when only the unlock fails, and `APLO` source is validated first. On 7.50 a just-created program can be changed despite a lingering 404. On BTP, `create_package` finds the responsible user itself and lock conflicts name an ADT action, not `SM12`. | none |
| Reads and search ([#1363](https://github.com/arc-mcp/arc-1/pull/1363), [#1359](https://github.com/arc-mcp/arc-1/pull/1359), [#1373](https://github.com/arc-mcp/arc-1/pull/1373), [#1369](https://github.com/arc-mcp/arc-1/pull/1369), [#1365](https://github.com/arc-mcp/arc-1/pull/1365), [#1364](https://github.com/arc-mcp/arc-1/pull/1364), [#1404](https://github.com/arc-mcp/arc-1/pull/1404), [#1303](https://github.com/arc-mcp/arc-1/pull/1303), [#1421](https://github.com/arc-mcp/arc-1/pull/1421), [#1420](https://github.com/arc-mcp/arc-1/issues/1420)) | Missing function modules, `DDLX`, `SKTD` and service consumption models are told apart from route or discovery errors. `tadir_lookup` marks pending deletions as `deleted`, not as ghosts. abapGit `list_repos` no longer fails on S/4HANA Cloud Public Edition. 7.50 table reads skip a failing request. `SAPDiagnose object_state` compares function modules, which always failed before, and refuses `PCFN`. | none |
| CDS delete guidance ([#1349](https://github.com/arc-mcp/arc-1/pull/1349), [#1405](https://github.com/arc-mcp/arc-1/pull/1405)) | A refused `DDLS` delete lists the blocking objects and no longer suggests stripping associations and activating, which SAP rejects for RAP compositions. | Delete mutually referencing views together in Eclipse ADT. |
| Credentials and dependencies ([#1347](https://github.com/arc-mcp/arc-1/pull/1347), [#1375](https://github.com/arc-mcp/arc-1/pull/1375)) | abapGit diagnostics that repeat a credential sent on the request are omitted. The optional BTP AppRouter module pins a patched `ws` (GHSA-37g9-w4hg-h9qr). | Reinstall the AppRouter module if you deploy it. |

Test-only changes: [#1366](https://github.com/arc-mcp/arc-1/pull/1366), [#1368](https://github.com/arc-mcp/arc-1/pull/1368), [#1371](https://github.com/arc-mcp/arc-1/pull/1371), [#1372](https://github.com/arc-mcp/arc-1/pull/1372), [#1374](https://github.com/arc-mcp/arc-1/pull/1374), [#1396](https://github.com/arc-mcp/arc-1/pull/1396).

**New configuration**

- `ARC1_USER_PACKAGE_AUTHORIZATION` / `--user-package-authorization` — default `standard`; `xsuaa-attribute` turns on per-user package grants.
- `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` — now read for a directly configured `SAP_URL`.

**Tool-surface changes**

- `SAPRead`: types `XSLT`, `TYPE`, `ENHS`, `SRVC`, `DTIX/DF`, `PCFN`, `SIA1`, `SIA6`, `SIA7`, `UIPG`, `UIST`; on BTP also `SOD1`, `SOD2`, `TRAN`; `include="transaction_definition"` on `TRAN`; key fields on `TTYP`.
- `SAPWrite`: types `SIA1`, `SIA6`, `SIA7`, `UIPG`, `UIST`; `dryRun` on source updates and edits; `expectedResultHash`; `loadUnit` in `TABL/DTT` source.
- `SAPDiagnose`: action `atc_exemption_proposal` with `worklistId` and `markerId` (on-premise); `maxResults` applies to trace `statements`.
- `SAPActivate`: an unsupported `type` is refused before SAP is called.
- `SAPSearch`: `deleted` on `tadir_lookup` rows.

## 1.11.0 — security fix, RAP service generator and more object types (2026-11-22)

Upgrade for the security fix. On XSUAA deployments plan one fresh MCP sign-in per user, rename
`totalRows` in `SAPQuery` consumers and refresh your MCP client's tool list.

### Security and upgrade actions

| Change | Impact | Action |
|---|---|---|
| Security fix ([692b8d4](https://github.com/arc-mcp/arc-1/commit/692b8d46c2fa905e6488456f587bf3f26f25065c), GHSA-r7hv-jxhp-8xh8) | A crafted `SAPDiagnose` dump or trace `id` could address other ADT paths on the SAP system. Ids are now encoded as one path segment and dot segments are refused. | Upgrade. |
| XSUAA OAuth proxy ([#1228](https://github.com/arc-mcp/arc-1/pull/1228), [#1243](https://github.com/arc-mcp/arc-1/pull/1243)) | Refresh tokens are bound to the issuing client; previously issued ones are rejected. | Upgrade every instance before resuming OAuth traffic. See [the migration](updating.md#xsuaa-auth-121-refresh-token-migration). |
| SQL results ([#1225](https://github.com/arc-mcp/arc-1/pull/1225)) | Free SQL returns at most `maxRows` rows. `totalRows` is now `sapReportedTotalRows`, a diagnostic value; `rowLimitReached` reports a reached cap. | Rename the field in consumers. |
| Audit logs ([#1246](https://github.com/arc-mcp/arc-1/pull/1246), [#1280](https://github.com/arc-mcp/arc-1/pull/1280)) | Source text and similar content arguments appear in every audit sink as length only. Refusals at the multi-target HTTP edge write an `mcp_route_denied` event. | Adjust log queries that matched argument excerpts. |
| AMDP probe ([#1222](https://github.com/arc-mcp/arc-1/pull/1222)) | `SAPManage` feature output no longer contains `amdp`; AMDP reads and writes are unchanged. | Remove `SAP_FEATURE_AMDP` and `--feature-amdp`; they are ignored with a warning. |

Details: [v1.11.0 upgrade notes](updating.md#v1110-renamed-result-field-and-audit-content).

### New

| Change | Impact | Action |
|---|---|---|
| RAP service generator ([#1279](https://github.com/arc-mcp/arc-1/pull/1279)) | `SAPWrite action="generate"` runs SAP's own generator on a table and creates a complete UI or Web API service in one call. Not on SAP_BASIS 7.50. | Run with `dryRun=true` first. See [RAP service generator](tools.md#rap-service-generator). |
| More object types ([#1131](https://github.com/arc-mcp/arc-1/pull/1131), [#1130](https://github.com/arc-mcp/arc-1/issues/1130), [#1128](https://github.com/arc-mcp/arc-1/pull/1128), [#1127](https://github.com/arc-mcp/arc-1/issues/1127), [#1154](https://github.com/arc-mcp/arc-1/pull/1154)) | Read and write API packages and assignments (`SOD1`, `SOD2`, on-premise), SAP object types and node types (`RONT`, `NONT`); write `SMBC`. | Activate the `RONT` before its root `NONT`. |
| Source edits ([#1223](https://github.com/arc-mcp/arc-1/pull/1223), [#1275](https://github.com/arc-mcp/arc-1/pull/1275)) | `SAPWrite action="edit_content"` replaces one exact text match in a `PROG`, `INCL` or `TABL`. Tables and structures support `format="editable"` reads and `expectedSourceHash`. | Read with `format="editable"` first and pass its hash. Denying `SAPWrite.update` does not deny `edit_content`. |
| Service bindings ([#1199](https://github.com/arc-mcp/arc-1/pull/1199), [#1270](https://github.com/arc-mcp/arc-1/pull/1270)) | `SAPRead type="SRVB" include="service_info"` returns OData versions, publication state, URL and entity sets. Other `include` values are refused. | none |
| Transports and logs ([#1268](https://github.com/arc-mcp/arc-1/pull/1268), [#1047](https://github.com/arc-mcp/arc-1/issues/1047), [#1250](https://github.com/arc-mcp/arc-1/pull/1250)) | `SAPTransport create` accepts `requestType="W"` for Customizing requests (not on 7.50). `SAPQuery application_log` filters by severity. | none |
| Pinned multi-target writes ([#1226](https://github.com/arc-mcp/arc-1/pull/1226), [3fef4d4](https://github.com/arc-mcp/arc-1/commit/3fef4d4ab660daf4c441fba58f4d42ead7880161)) | Pinned principal-propagation routes serve `SAPWrite` and activation through the single-target handlers, no longer class and interface source only. | Review [pinned writes](multi-target-writes.md) before granting write access. |
| Access control ([#1244](https://github.com/arc-mcp/arc-1/pull/1244), [#1283](https://github.com/arc-mcp/arc-1/pull/1283), [#1234](https://github.com/arc-mcp/arc-1/pull/1234)) | Optional client-IP allowlist on SAP BTP Cloud Foundry. `SAP_DENY_ACTIONS` denies a plugin tool by its exact `Custom_<name>`. Experimental per-user SAP identity without BTP through a local SAML bearer issuer. | All off by default. See the [allowlist limits](security-guide.md#client-ip-allowlist-sap-btp-cloud-foundry-opt-in), [extensions](extensions.md) and [local SSO](local-sso-experimental.md). |

### Fixes

| Change | Impact | Action |
|---|---|---|
| Package allowlist ([#1259](https://github.com/arc-mcp/arc-1/pull/1259), [#1257](https://github.com/arc-mcp/arc-1/issues/1257)) | Subtree rules such as `ZFOO/**` follow the object's super-package chain. Writes that took a minute or more under broad rules take under a second. | none |
| Discovery ([#1258](https://github.com/arc-mcp/arc-1/pull/1258), [#1256](https://github.com/arc-mcp/arc-1/issues/1256), [#1265](https://github.com/arc-mcp/arc-1/pull/1265), [#1260](https://github.com/arc-mcp/arc-1/issues/1260), [#1271](https://github.com/arc-mcp/arc-1/pull/1271)) | Server-driven types and table settings are no longer refused when the caller's discovery differs from the startup user's or SAP omits media types. Communication targets (`COTA`) are readable on SAP BTP. | none |
| Message classes ([#1229](https://github.com/arc-mcp/arc-1/pull/1229), [#1233](https://github.com/arc-mcp/arc-1/pull/1233), [#1255](https://github.com/arc-mcp/arc-1/pull/1255), [#1254](https://github.com/arc-mcp/arc-1/issues/1254), [#1267](https://github.com/arc-mcp/arc-1/pull/1267), [#1269](https://github.com/arc-mcp/arc-1/pull/1269)) | `batch_create` stores the supplied messages and no longer fails on SAP BTP. Invalid names and message numbers are refused before SAP is called. `deleteMessages` removes single messages on update. | none |
| Clearer errors ([#1276](https://github.com/arc-mcp/arc-1/pull/1276), [#1277](https://github.com/arc-mcp/arc-1/pull/1277), [#1272](https://github.com/arc-mcp/arc-1/issues/1272), [#1278](https://github.com/arc-mcp/arc-1/pull/1278), [#1249](https://github.com/arc-mcp/arc-1/pull/1249), [#1264](https://github.com/arc-mcp/arc-1/pull/1264), [#1262](https://github.com/arc-mcp/arc-1/issues/1262), [#1266](https://github.com/arc-mcp/arc-1/pull/1266), [#1261](https://github.com/arc-mcp/arc-1/issues/1261)) | A failed table activation names the field with line and column. A failed SAP connection shows its cause, for example `ERR_TLS_CERT_ALTNAME_INVALID`. Clearer answers for 7.50 table syntax checks and not-found repeats, `FUGR` reads by function module name and unsupported `batch_create` types. | On 7.50, wait 60 seconds before re-reading a just-created object. |
| Cookie extraction ([#1284](https://github.com/arc-mcp/arc-1/pull/1284)) | `arc1-cli extract-cookies` finds the browser on Linux, accepts a cookie file in a Windows drive root and deletes its temporary browser profile. | none |

**New configuration**

- `ARC1_ALLOWED_CLIENT_IPS` / `--allowed-client-ips` — default empty (off).
- `SAP_PP_SAML_*` — experimental local SAML bearer issuer; inactive until configured.
- `SAP_DENY_ACTIONS` — also accepts `Custom_<name>`; startup fails if that plugin tool is not loaded.

**Tool-surface changes**

- `SAPWrite`: actions `generate` (with `generator`) and `edit_content`; types `SOD1`, `SOD2`, `SMBC`, `RONT`, `NONT`; `expectedSourceHash` for `TABL`; `deleteMessages` on MSAG update.
- `SAPRead`: types `SOD1`, `SOD2`, `RONT`, `NONT`; `include="service_info"` on `SRVB`; `format="editable"` on `TABL`.
- `SAPActivate`: types `RONT`, `NONT`.
- `SAPTransport`: `requestType` (`K`, `W`) on `create`.
- `SAPQuery`: `applicationLog.severities`, `sapReportedTotalRows`, `rowLimitReached`.

## 1.10.1 — more reliable SAP reads and edits (2026-11-07)

No new configuration is required. This patch improves existing SAP reads and edits.

| Change | Impact | Action |
|---|---|---|
| Sessions and bounded reads ([#1187](https://github.com/arc-mcp/arc-1/pull/1187), [#1195](https://github.com/arc-mcp/arc-1/pull/1195)) | Rotated cookie files are picked up before CSRF bootstrap outside a live stateful operation. Reads with response limits can still obtain a token from SAP’s older discovery endpoint. | Use `SAP_COOKIE_FILE` for refreshed cookies; inline cookie strings still require a restart. |
| Class enhancements ([#1197](https://github.com/arc-mcp/arc-1/pull/1197), [#1204](https://github.com/arc-mcp/arc-1/pull/1204)) | `SAPRead CLAS` extension summaries get five seconds instead of two. On SAP 758, `SAPRead CLAS extensions="sources"` uses active generated revisions instead of the failing generic enhancement serializer. Technology and runtime switch applicability remain unknown. | If sources report `class_source_release_unknown`, run `SAPManage(action="probe")` and retry, or set `SAP_ABAP_RELEASE` on a single-target deployment. |
| Direct enhancement reads ([#1208](https://github.com/arc-mcp/arc-1/pull/1208)) | `SAPRead ENHO` avoids metadata requests that can dump on SAP 758, using active generated source where needed. | On 758, allow repository search as well as read access, including for BAdIs. If ENHO reads report an unknown SAP release, run `SAPManage(action="probe")` and retry, or set `SAP_ABAP_RELEASE` on a single-target deployment. |
| Include search ([#1205](https://github.com/arc-mcp/arc-1/pull/1205)) | `INCL` and `FUGR/I` searches find function-group includes missed by SAP's type filter. | Narrow the query if the 1000-candidate warning appears; use `PROG/I` for broad standalone-include scans. |
| ABAP edits ([#1203](https://github.com/arc-mcp/arc-1/pull/1203), [#1201](https://github.com/arc-mcp/arc-1/pull/1201)) | Pre-write lint accepts valid `GET PERMISSIONS`. `add_unit` now accepts full-line comment wrappers around one FORM/MODULE block and writes them verbatim. | For `edit_unit`, keep markers inside the block. |
| Legacy deletion ([#1192](https://github.com/arc-mcp/arc-1/pull/1192)) | Program/function-group deletion verifies whether SAP exposes text-pool support before choosing its legacy path. | Where that API is absent, check inactive text drafts in SAP GUI; ARC-1 cannot inspect them. |

CI now separates fresh-activation where-used diagnostics from required checks; this does not repair
SAP's indexing behavior ([#1188](https://github.com/arc-mcp/arc-1/pull/1188)).

## 1.10.0 — security fixes and SAP compatibility (2026-11-03)

Replace standalone executables, review the [HTTP upgrade guidance](updating.md#v1100-http-request-validation),
and refresh your MCP client's tool list.

| Change | Impact | Action |
|---|---|---|
| HTTP validation ([#1184](https://github.com/arc-mcp/arc-1/pull/1184), [#1185](https://github.com/arc-mcp/arc-1/pull/1185)) | MCP POSTs require parsed JSON. Compressed JSON/form requests return 415, including OAuth. | Send uncompressed bodies; use `Content-Type: application/json` for MCP. |
| Extension discovery ([#1143](https://github.com/arc-mcp/arc-1/pull/1143), [#1158](https://github.com/arc-mcp/arc-1/pull/1158), [#1146](https://github.com/arc-mcp/arc-1/pull/1146), [#1145](https://github.com/arc-mcp/arc-1/pull/1145)) | Source reads add bounded extension context; missing results do not prove absence. | Use `extensions="none"` for source alone. See [coverage](tools.md#extension-discovery). |
| Focused reads ([#1144](https://github.com/arc-mcp/arc-1/pull/1144), [#1124](https://github.com/arc-mcp/arc-1/pull/1124)) | New `methodView="signature"` returns one declaration from the class’s own main source; enhancement fallback reports provenance and gaps. | Do not combine `method` with `format="structured"`; read inherited signatures from their interface/superclass. |
| Metadata and context ([#1141](https://github.com/arc-mcp/arc-1/pull/1141), [#1100](https://github.com/arc-mcp/arc-1/pull/1100), [#1157](https://github.com/arc-mcp/arc-1/pull/1157), [#1078](https://github.com/arc-mcp/arc-1/pull/1078)) | Partial on-prem SHLP reads, preserved key includes, fewer false dependencies, and wider classic-text compatibility. | SHLP coverage remains partial. |
| Data filters ([#1150](https://github.com/arc-mcp/arc-1/pull/1150)) | Read types reject filters they ignore. | Use TABLE_QUERY `where`/`columns` for portable filtering. |
| ATC ([#1118](https://github.com/arc-mcp/arc-1/pull/1118), [#1137](https://github.com/arc-mcp/arc-1/pull/1137), [#1171](https://github.com/arc-mcp/arc-1/pull/1171), [#1140](https://github.com/arc-mcp/arc-1/pull/1140)) | Single-object `atc` requires type/name; `url` is refused. Known on-prem targets reject `atc_ci`; unstarted runs return incomplete evidence. | Use `atc` with DEVC on-prem; inspect incomplete runs before retrying. |
| Function modules ([#1162](https://github.com/arc-mcp/arc-1/pull/1162), [#1164](https://github.com/arc-mcp/arc-1/pull/1164), [#1165](https://github.com/arc-mcp/arc-1/pull/1165), [#1168](https://github.com/arc-mcp/arc-1/pull/1168)) | Preserved parameter typing, group-aware syntax checks, and clearer partial-create recovery. | Read existing objects before repair; do not repeat create. |
| Includes and locks ([#1166](https://github.com/arc-mcp/arc-1/pull/1166), [#1151](https://github.com/arc-mcp/arc-1/pull/1151)) | Clearer group guidance; unverified lock holders remain unknown. | Supply `group`; check CTS when uncertain. |
| Dumps and variants ([#1103](https://github.com/arc-mcp/arc-1/pull/1103), [#1120](https://github.com/arc-mcp/arc-1/pull/1120), [#1172](https://github.com/arc-mcp/arc-1/pull/1172)) | 7.50 dump details use feed summaries; clearer list-window and unavailable-variant errors. | Use ST22 for older dumps or missing variable values. |
| Feature probes ([#1181](https://github.com/arc-mcp/arc-1/pull/1181), [#1126](https://github.com/arc-mcp/arc-1/pull/1126)) | Gateway failures stay unknown; MIME negotiation stays resource-specific. | Single-target startup outage: `SAPManage(action="probe")` or restart. Restart to refresh completed partial probes. |
| Pre-write lint ([#1119](https://github.com/arc-mcp/arc-1/pull/1119), [#1169](https://github.com/arc-mcp/arc-1/pull/1169)) | Better type context and parser-limit guidance. | Verify SAP-accepted code before rewriting for parser limitations. |
| Dependencies and executables ([#1102](https://github.com/arc-mcp/arc-1/pull/1102), [#1129](https://github.com/arc-mcp/arc-1/pull/1129), [#1155](https://github.com/arc-mcp/arc-1/pull/1155), [#1114](https://github.com/arc-mcp/arc-1/pull/1114), [#1183](https://github.com/arc-mcp/arc-1/pull/1183)) | Patched dependencies, retired Forge exception, and verified embedded Node. | [Replace executables](local-development.md#single-file-executable-no-nodejs-no-node_modules); updating host Node does not patch them. For npm/CF/Docker/MCPB, verify Node **22.23.4+**, **24.22.1+** or **26.12.1+** on those major lines. [Restage CF](btp-administration.md#change-and-restart-matrix) with an updated buildpack or pull/rebuild Docker. |

## 1.9.0 — OAuth registration policy and clearer approval

This release requires `@arc-mcp/xsuaa-auth` 1.2.0 or later. Upgrade every instance before
enabling the optional policy below, then configure the same value on every instance.

| Change | Impact | Action |
|---|---|---|
| DCR return-address allowlist ([#1091](https://github.com/arc-mcp/arc-1/pull/1091)) | `ARC1_OAUTH_DCR_REDIRECT_URI_PATTERNS` / `--oauth-dcr-redirect-uri-patterns` restricts new registrations and return addresses in existing client IDs. Unset retains the default admission rules; an explicitly empty value denies all DCR callbacks. | Follow the [configuration reference](configuration-reference.md#a4-xsuaa-oauth-btp): allow every callback the intended client registers, use exact client-owned BAS callbacks, and avoid empty deployment-template values. |
| Clearer approval page and guidance ([#1091](https://github.com/arc-mcp/arc-1/pull/1091), [#1092](https://github.com/arc-mcp/arc-1/pull/1092)) | Shorter copy, readable destination details, keyboard focus and responsive styling. Approval remains required for every new authorization flow; token refresh does not repeat it. There are no consent exemptions. | Read [client approval](xsuaa-setup.md#client-approval). Only approve connections you started in a trusted client; application names are self-declared. |
| Registration errors and audit ([#1091](https://github.com/arc-mcp/arc-1/pull/1091)) | Disallowed callbacks now return `400 invalid_client_metadata` instead of a server error. Callback URLs with credentials or fragments are rejected even when the new policy is unset. Rejections emit `oauth_client_registration_rejected`. | Correct incompatible client callbacks. Collect stderr/file audit logs for OAuth lifecycle events; the BTP Audit Log sink does not forward them. |
| Dependency maintenance ([#1089](https://github.com/arc-mcp/arc-1/pull/1089)) | Updates the locked `ip-address` dependency to 10.7.4. | None. |
| Consistent include-read denials ([#1094](https://github.com/arc-mcp/arc-1/pull/1094)) | `SAPRead.INCL` is accepted as a deny rule and also blocks FUGR include expansion, including expansion implied by `grep`. Plain FUGR metadata reads remain available. | Operators using this deny rule should expect expanded FUGR reads to be refused. |

**Policy limits:** The manual XSUAA client uses a separate callback policy. Tightening the DCR
allowlist does not revoke access or refresh tokens. Widening it can restore previously filtered
callbacks; rolling back to an older ARC-1 version removes this restriction. After upgrading,
check normal browser approval and MCP reconnect before applying a narrower policy.

The separate [node-forge risk exception](security-guide.md) remains limited to
28 October 2026, 00:00 Europe/Berlin; this release does not remediate that dependency issue.

## 1.8.0 — OAuth consent and scoped SAP workflows (2026-10-23)

XSUAA operators: upgrade every instance before resuming sign-ins and restart sign-ins already in
progress. Refresh your MCP client's tool list after upgrading.

| Change | Impact | Action |
|---|---|---|
| OAuth client approval ([#1088](https://github.com/arc-mcp/arc-1/pull/1088)) | Every new browser authorization flow requires explicit client approval, including existing SSO sessions and manual clients. Token refreshes do not repeat it. Existing registered client IDs remain usable. | Read [client approval](xsuaa-setup.md#client-approval), configure the canonical public HTTPS `ARC1_PUBLIC_URL`, including any path prefix, and review [proxy and rate-limit requirements](xsuaa-setup.md#stateless-dcr). |
| Scoped multi-target writes ([#1080](https://github.com/arc-mcp/arc-1/pull/1080)) | Pinned strict-PP routes support separately enabled CLAS/INTF writes. Aggregate and shared-Basic routes remain mutation-free. | Follow [write setup](multi-target-writes.md): global write switch, destination restrictions and exact write grants are all required. |
| IDE navigation ([#1025](https://github.com/arc-mcp/arc-1/pull/1025)) | Adds SAP ADT MCP navigation and optional Eclipse links without changing source/JSON results. | Follow [IDE integration](ide-integration.md); Eclipse links require explicit configuration. |
| Direct package browsing ([#1081](https://github.com/arc-mcp/arc-1/pull/1081)) | Explicit `packageScope="direct"` lists bounded direct contents and immediate subpackages without recursion. Completeness remains unknown. | Use [direct mode](tools.md#sapread) where indexed package search is unavailable; narrow by advertised `objectType` when needed. |
| Table settings and previews ([#1087](https://github.com/arc-mcp/arc-1/pull/1087), [#1074](https://github.com/arc-mcp/arc-1/pull/1074)) | `TABL/DTT` can update native `loggingEnabled`; TABLE_CONTENTS enforces the requested row cap even when SAP returns a lookahead row. | Activate logging changes and check SAP's `rec/client` setting; see [technical settings](tools.md#technical-table-settings). |
| Diagnostics ([#1084](https://github.com/arc-mcp/arc-1/pull/1084), [#1076](https://github.com/arc-mcp/arc-1/pull/1076)) | Gateway HTML whitespace parsing is more efficient; package preflight failures retain uncertainty about missing metadata APIs. | Treat an unverified package as unverified, not as proof it does not exist. |
| Cloud Foundry and PP sessions ([#1082](https://github.com/arc-mcp/arc-1/pull/1082), [#1086](https://github.com/arc-mcp/arc-1/pull/1086)) | CF uploads retain required compiled public modules; single-target Cloud Connector PP reuses bounded, per-user sessions to reduce repeated logins. | Review [session and incident limits](security-guide.md); multi-target routes retain request-local transport. |

**OAuth upgrade notes:** `ARC1_OAUTH_DCR_ENABLED=false` disables new registrations only.
This upgrade does **not** invalidate existing access or refresh tokens; independently verify any
incident-response invalidation. The separate [node-forge risk exception](security-guide.md) remains
limited to 28 October 2026, 00:00 Europe/Berlin.

## 1.7.0 — application data, diagnostics and safer authoring (2026-10-22)

Refresh your MCP client's tool list. Existing data-preview permissions also enable the new data actions below; review the opt-outs before upgrading.

| Change | Impact | Action |
|---|---|---|
| Saved texts and logs ([#1012](https://github.com/arc-mcp/arc-1/pull/1012), [#1024](https://github.com/arc-mcp/arc-1/pull/1024)) | `SAPQuery.long_text` reads saved classic SAPscript texts; `application_log` reads SLG1 messages by log number. Both require data-preview permission and data scope; BTP ABAP is unsupported. | To exclude either, add `SAPQuery.long_text` or `SAPQuery.application_log` to `SAP_DENY_ACTIONS`. See [data actions](tools.md#sapquery). |
| Diagnostics ([#1020](https://github.com/arc-mcp/arc-1/pull/1020), [#1029](https://github.com/arc-mcp/arc-1/pull/1029), [#1019](https://github.com/arc-mcp/arc-1/pull/1019)) | Filter dumps using advertised conditions; syntax-check up to 20 stored objects. Missing reports remain unchecked. | Inspect incomplete results; see [syntax batches](tools.md#check-several-objects-for-syntax-errors). |
| References and transport reviews ([#1026](https://github.com/arc-mcp/arc-1/pull/1026), [#1022](https://github.com/arc-mcp/arc-1/pull/1022), [#1008](https://github.com/arc-mcp/arc-1/pull/1008)) | Package-filter references and request positions/snippets; append lookup avoids an invalid preflight. Transport diffs retain missing-history and non-source gaps. | Follow [bounded reviews](review-workflows.md); empty results do not prove absence. |
| Source and metadata reads ([#1037](https://github.com/arc-mcp/arc-1/pull/1037), [#1017](https://github.com/arc-mcp/arc-1/pull/1017)) | Program/include reads support bounded nested expansion; cached SRVB metadata remains valid JSON. | Request `expand_includes`; inspect omitted sources. |
| ABAP documentation ([#1049](https://github.com/arc-mcp/arc-1/pull/1049), [#1051](https://github.com/arc-mcp/arc-1/pull/1051), [#1055](https://github.com/arc-mcp/arc-1/pull/1055), [#1015](https://github.com/arc-mcp/arc-1/pull/1015)) | Class/method edits replace supplied documentation and move it with visibility changes. FUNC parameters accept short descriptions; KTD parent descriptions become optional. | Write function texts in the original language; activate before checking native synchronization. |
| Activation and connectivity ([#1050](https://github.com/arc-mcp/arc-1/pull/1050), [#1046](https://github.com/arc-mcp/arc-1/pull/1046), [#1043](https://github.com/arc-mcp/arc-1/pull/1043)) | Activation allows five minutes. Stateful CSRF discovery gains a compatibility retry; cold-client startup reduces unused SAP sessions. | After timeout/cancellation, inspect inactive objects and refresh source before retrying: completion is uncertain. |
| Standalone downloads ([#1027](https://github.com/arc-mcp/arc-1/pull/1027)) | Optional executables bundle Node.js for Windows, Linux and macOS. | Verify checksums; review [unsigned-binary, SQLite and extension limits](local-development.md). |
| Dependencies and installation ([#1054](https://github.com/arc-mcp/arc-1/pull/1054), [#1059](https://github.com/arc-mcp/arc-1/pull/1059), [#1060](https://github.com/arc-mcp/arc-1/pull/1060), [#1052](https://github.com/arc-mcp/arc-1/pull/1052)) | Updates follow-redirects, Hono and its Node adapter; documents the Windows native-build workaround. The node-forge advisory remains unresolved. | Review the [exception expiring 28 October](security-guide.md) and [Windows instructions](local-development.md). |
| Test evidence ([#1013](https://github.com/arc-mcp/arc-1/pull/1013), [#1016](https://github.com/arc-mcp/arc-1/pull/1016), [#1058](https://github.com/arc-mcp/arc-1/pull/1058)) | Improves release prerequisites, denial regressions and sanitized where-used diagnostics. | `none` |

## 1.6.0 — optional target access and safer authoring (2026-10-17)

No new mandatory settings; refresh your MCP client's tool list after upgrading.

| Change | Impact | Action |
|---|---|---|
| Per-user target access ([#677](https://github.com/arc-mcp/arc-1/pull/677)) | In BTP multi-system mode, opt-in `ARC1_MULTI_TARGET_AUTHORIZATION=xsuaa-attribute` restricts reader discovery and calls to IAM-assigned targets, not automatically discovered SAP accounts. Default `standard` keeps access unchanged. | Start with [static XSUAA roles](multi-target-authorization.md); IAS is optional. |
| BAdI implementations ([#939](https://github.com/arc-mcp/arc-1/pull/939)) | Create, update and delete `ENHO/XHB`, including filters. ABAP Cloud requires a released BAdI. | Follow [BAdI write limits](tools.md#badi-implementation-writes-enho). |
| Table types ([#963](https://github.com/arc-mcp/arc-1/pull/963), [#966](https://github.com/arc-mcp/arc-1/pull/966)) | Author table types on ABAP Cloud and set built-in row length/decimals. | Read back after activation; [key restrictions](tools.md#table-type-updates) remain. |
| Table administration ([#979](https://github.com/arc-mcp/arc-1/pull/979), [#980](https://github.com/arc-mcp/arc-1/pull/980)) | Update technical settings and manage classic secondary indexes where SAP exposes them. | Review [settings](tools.md#technical-table-settings) and [index activation limits](tools.md#classic-secondary-indexes). |
| API visibility ([#967](https://github.com/arc-mcp/arc-1/pull/967)) | `apiVisibility` explicitly selects cloud-development/key-user visibility; omission keeps SAP's defaults. | `none` |
| Text pools ([#965](https://github.com/arc-mcp/arc-1/pull/965), [#976](https://github.com/arc-mcp/arc-1/pull/976), [#977](https://github.com/arc-mcp/arc-1/pull/977), [#978](https://github.com/arc-mcp/arc-1/pull/978)) | Class symbols work on ABAP Cloud. Writes report removed texts, avoid unsafe retries/empty-save drafts and verify pool activation. | Read [text-pool recovery guidance](tools.md#text-elements) before retrying an unverified save. |
| Source and metadata reads ([#585](https://github.com/arc-mcp/arc-1/pull/585), [#971](https://github.com/arc-mcp/arc-1/pull/971), [#973](https://github.com/arc-mcp/arc-1/pull/973), [#994](https://github.com/arc-mcp/arc-1/pull/994)) | Read inclusive source windows, SMBC configuration and v1-only service-binding metadata; exact lookup recognizes decorated names. | Supply both `lineStart` and `lineEnd` for a window. |
| Quick fixes ([#995](https://github.com/arc-mcp/arc-1/pull/995)) | Preserves proposal URLs/replacement whitespace and rejects missing classes/interfaces before evaluation. | [Review and syntax-check deltas](tools.md#quickfix-workflow); use `SAPWrite` to save. |
| Revision sources ([#998](https://github.com/arc-mcp/arc-1/pull/998)) | Revision feeds return usable source URLs on older SAP systems. | `none` |
| Missing-program errors ([#1002](https://github.com/arc-mcp/arc-1/pull/1002)) | Missing programs on NetWeaver 7.50 retain search guidance instead of unrelated class-include write advice. | `none` |
| Source-search capabilities ([#1006](https://github.com/arc-mcp/arc-1/pull/1006)) | Retains confirmed support per target despite unrelated user authorization failures; disabled search returns object-search guidance. | After Basis enables source search, restart ARC-1; single-target instances can also use `SAPManage action="probe"`. |
| Legacy ADT responses ([#1007](https://github.com/arc-mcp/arc-1/pull/1007)) | Rejects empty HTML as data/write success; preserves legacy media-type fallback after CSRF refresh and returns URI-confirmed search names. | Read back attempted changes before retrying an invalid response. Native 7.40 SP04 confirmation remains pending. |
| Package listings ([#999](https://github.com/arc-mcp/arc-1/pull/999)) | Refuse systems without advertised package-filtered search, avoiding unrelated objects in package results. | On affected systems, use name/type search or SAP's native package browser. |
| Query results ([#983](https://github.com/arc-mcp/arc-1/pull/983), [#984](https://github.com/arc-mcp/arc-1/pull/984)) | Data-preview cells retain native whitespace; SQL uses CRLF framing. The reporter [verified the CRLF fix on 7.40 SP22](https://github.com/arc-mcp/arc-1/issues/955#issuecomment-6143358475). | Trim cells explicitly if your consumer needs trimmed values. |
| Local source files ([#981](https://github.com/arc-mcp/arc-1/pull/981)) | Codex can send local source through its existing ARC-1 connection without model transcription. | Use the [file workflow](codex-file-source.md). |
| Larger HTTP writes ([#972](https://github.com/arc-mcp/arc-1/pull/972)) | `ARC1_MAX_HTTP_REQUEST_BYTES` permits an optional increase from 100 KiB, up to 16 MiB. | Check [admission and memory limits](configuration-reference.md#http-request-bodies) before increasing it. |
| Documentation and tests ([#997](https://github.com/arc-mcp/arc-1/pull/997)) | Clarifies configuration and security guidance; strengthens live workflow checks and cleanup. | `none` |
| Transport ownership ([#1003](https://github.com/arc-mcp/arc-1/pull/1003)) | Reassignment supplies the owner to both legacy and newer CTS handlers, fixing the empty-user error on NetWeaver 7.50. | `none` |
| BTP test fixtures ([#1001](https://github.com/arc-mcp/arc-1/pull/1001)) | Keeps parent-owned table indexes out of standalone create fixtures; documents the BTP preview row-limit caveat. | `none` |

Known dependency risk: the SAP SDK chain still includes `node-forge` affected by
[GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv). Recheck the advisory before deployment.

## 1.5.2 — safer text pools and SAP compatibility fixes (2026-10-10)

Fixes for text pools, source edits, navigation and system detection. No new mandatory settings;
refresh your MCP client's tool list after upgrading.

| Change | Impact | Action |
|---|---|---|
| Text-pool deletion safeguards ([#952](https://github.com/arc-mcp/arc-1/pull/952), [#959](https://github.com/arc-mcp/arc-1/pull/959), [#969](https://github.com/arc-mcp/arc-1/pull/969)) | PROG/FUGR deletion refuses inactive text pools where the service is available. This supersedes automatic draft activation during deletion. | Review with the author and explicitly activate before retrying; see [text-pool guidance](tools.md#text-elements). |
| Text writes and activation ([#946](https://github.com/arc-mcp/arc-1/pull/946), [#949](https://github.com/arc-mcp/arc-1/pull/949)) | Writes request whole-pool activation after unlocking, including pending edits to other text parts. `SAPActivate` accepts `REPT`/`PROG/PX` and reports `requested`. | Newly created programs need their first owner activation. |
| Completion and references ([#929](https://github.com/arc-mcp/arc-1/pull/929), [#930](https://github.com/arc-mcp/arc-1/pull/930)) | Completion returns `{proposals: [{text}], complete, hint?}`. Positioned references report SAP's actual search scope. | Adapt completion consumers; inspect `complete`, `searchedFor` and warnings. |
| HANA detection ([#937](https://github.com/arc-mcp/arc-1/pull/937), [#964](https://github.com/arc-mcp/arc-1/pull/964)) | NHI discovery alone no longer implies HANA; verified ABAP Environment components do. | `none` — unconfirmed does not mean non-HANA. |
| ADT discovery ([#953](https://github.com/arc-mcp/arc-1/pull/953)) | Collections without advertised media types remain discoverable. | `none` |
| Pre-write validation ([#945](https://github.com/arc-mcp/arc-1/pull/945), [#947](https://github.com/arc-mcp/arc-1/pull/947), [#958](https://github.com/arc-mcp/arc-1/pull/958)) | Lint rejection precedes object creation. Literal-spacing findings are advisory; valid DDLX header/search annotations pass preflight. | `none` |
| Domain fixed values ([#944](https://github.com/arc-mcp/arc-1/pull/944)) | Oversized values are refused before SAP can truncate them. | Limit low/high to 10 characters and descriptions to 60. |
| Method edits ([#961](https://github.com/arc-mcp/arc-1/pull/961)) | Body edits preserve method headers/comments; removal includes attached ABAP Doc and cleans boundary spacing. | `none` |
| Syntax checks ([#951](https://github.com/arc-mcp/arc-1/pull/951), [#960](https://github.com/arc-mcp/arc-1/pull/960)) | Structures resolve correctly; proposed-source checks against absent objects report `checked:false`. | Verify object identity before interpreting findings. |
| API release state ([#931](https://github.com/arc-mcp/arc-1/pull/931)) | Function modules resolve their parent group; namespaced object URIs are encoded correctly. | `none` |
| Business-configuration documentation ([#934](https://github.com/arc-mcp/arc-1/pull/934)) | KTD creation resolves `SMBC/TYP` parents. | Supply a nonempty `refObjectDescription`. |
| Grouped SQL diagnostics ([#962](https://github.com/arc-mcp/arc-1/pull/962)) | Explains native count-only GROUP BY generation failures. | Include grouping columns alongside `COUNT(*)`. |
| Guarded table-entity reads ([#968](https://github.com/arc-mcp/arc-1/pull/968)) | Active DDLS proof permits recognized table-entity lineage; unknown shapes remain refused. | `none` — existing [blocklist limits](authorization.md) apply. |

## 1.5.1 — authentication safeguards and SAP compatibility (2026-10-04)

Stricter authentication and cache isolation, safer deployment archives, and compatibility fixes.
No new mandatory settings; check the actions below if you use XSUAA or definition navigation.

| Change | Impact | Action |
|---|---|---|
| Function-module dependencies and group lookup ([#911](https://github.com/arc-mcp/arc-1/pull/911)) | `SAPContext(deps)` extracts dependencies from function bodies. Automatic group lookup also recognizes SAP_BASIS 750's decorated function names in existing callers, including `SAPRead FUNC`, update/delete, activation and typed where-used. | `none` — existing explicit-group requirements and authorization checks remain in place. |
| XSUAA startup guard ([#916](https://github.com/arc-mcp/arc-1/pull/916)) | HTTP startup fails closed when configured XSUAA credentials cannot be loaded, even with another authentication method configured. | Ensure a valid XSUAA binding before starting with XSUAA enabled. |
| Principal-propagation cache isolation ([#917](https://github.com/arc-mcp/arc-1/pull/917)) | Activation invalidates shared cached source in PP-enabled setups instead of promoting it across identities. Subsequent reads return to SAP for authorization. | `none` — single-identity cache behavior is unchanged. |
| Deployment archive exclusions ([#913](https://github.com/arc-mcp/arc-1/pull/913)) | MTAR packaging excludes additional root credential/cache artifacts and AppRouter test/local-environment files. | Rebuild and inspect deployment archives; see [BTP deployment](btp-cloud-foundry-deployment.md). |
| Namespaced function-group includes ([#905](https://github.com/arc-mcp/arc-1/pull/905)) | Include creation accepts namespace-correct names and normalizes lowercase parent-group names. | Check the group's main-program INCLUDE statement after creation; insertion behavior varies by system. |
| Legacy ADT media types ([#909](https://github.com/arc-mcp/arc-1/pull/909)) | Class metadata reads and class/program creation retry narrowly matched legacy content-handler errors with concrete media types. | `none` — source/include media types remain unchanged. |
| Definition navigation ([#910](https://github.com/arc-mcp/arc-1/pull/910)) | Navigation sends the current source and position to SAP's definition resolver. | Supply the source URI, non-empty source, a 1-based line and 0-based column. |
| CDS lineage ([#914](https://github.com/arc-mcp/arc-1/pull/914)) | Blocked-source checks traverse ordinary view entities and projections. Transient analytical queries still fail closed. | `none` — existing [lineage policy limits](authorization.md) still apply. |

## 1.5.0 — guarded source edits and verified reads (2026-10-02)

Safer SAP edits, more object types and clearer failure reporting. **No new mandatory settings.**
Refresh your MCP client's tool list after upgrading.

<a id="150-upgrade-checklist"></a>

### Before upgrading

Check the rows that apply to you. Coming from before 1.4? Also follow [earlier migrations](updating.md).

| Your setup | Action |
|---|---|
| **Gateway/WAF User-Agent rules** | Review rules for the new default, `arc-1/<version>`. See [request identification](configuration-reference.md#sap-connection). |
| **stderr is your only audit destination** | Keep `ARC1_LOG_LEVEL=info` or configure another sink: `warn`/`error` now hide INFO audit events. See [logging](log-analysis.md#log-levels). |
| **Custom extensions or XML text consumers** | Use [supported extension APIs](extensions.md); `ctx.client` exposes reviewed reads only. Check the [XML decoding migration](updating.md#v150-xml-text-and-cached-summaries). |
| **Shared SAP identity over HTTP** | Login sessions are now reused. Follow the [credential rotation procedure](security-guide.md#shared-sap-login-lifetime-and-credential-rotation); renewal does not revoke sessions or tickets. |
| **Optional browser UI/AppRouter** | Rebuild and redeploy the MTAR to include its dependency fixes. |
| **Automated ENHO reads** | Omit `version` or use `auto`; explicit active/inactive requests are now refused. See [enhancement reads](tools.md#enhancement-reads). |

!!! warning "Known dependency risk"
    `node-forge` 1.4.0 remains affected by [GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv).
    No patched version was available at release preparation. Review the advisory before deploying;
    keep alerts open and apply the planned server/AppRouter dependency patch when available.

### Highlights for developers

- **Protect concurrent edits:** optional [source preconditions](tools.md#source-preconditions) refuse
  a write if source changed since your read. **You must pass `expectedSourceHash` to get this protection.**
- **Check before saving:** [read-only syntax checks](tools.md#read-only-syntax-checks) validate existing
  objects or proposed source. Check `checked`, not just an empty findings list.
- **More repository objects:** [application logs and job definitions](tools.md#server-driven-object-writes)
  (`APLO`, `SAJC`, `SAJT`) and [lock objects](tools.md#lock-object-writes-enqu) (`ENQU`), where SAP supports them.
- **Smaller edits and searches:** insert [FORM/MODULE units](tools.md#procedural-unit-surgery), add
  [inherited interface methods](tools.md#actionadd_method-atomic-definition-implementation-insert),
  and [search function-group includes](tools.md#function-group-source-search). Check search coverage warnings.

### Stricter safeguards to expect

Class, metadata and RAP edits better preserve existing drafts. Blank source updates and invalid
method-visibility changes are refused. Some calls now need a lock even when no write results.
See [editing behavior](tools.md#sapwrite) and [RAP limits](tools.md#rap-handler-scaffolding).

- **Table types:** do not supply `rowType` just to bypass a refusal—it resets the definition to a
  standard table/key. Use ADT/SE11 to preserve unsupported settings. See [TTYP updates](tools.md#table-type-updates).
- **Unverified results:** requested versions, table subtypes and deletions must be confirmed.
  Inspect a refusal or incomplete result before retrying. See [read versions](tools.md#active-vs-inactive-source)
  and [server-driven writes](tools.md#server-driven-object-writes).
- **Extension POST failures:** check the business outcome before retrying; a failure does not prove
  nothing happened. See [retry behavior](extensions.md#writing-non-adt-odataicf).

Other fixes improve XML/error handling, blocked-source checks, function-group transports,
Windows paths, dependencies and test tooling. The [changelog](https://github.com/arc-mcp/arc-1/blob/main/CHANGELOG.md)
lists individual changes; [authorization](authorization.md#cost-and-what-this-is-not) and
[diagnostics](log-analysis.md) explain their operating requirements.

??? note "Full change list"
    Grouped by outcome; PR links provide the implementation and review history.

    **Editing and write safety**

    - Class surgery reads the current draft under the SAP lock. ([#845](https://github.com/arc-mcp/arc-1/pull/845))
    - Optional source hashes detect stale edits; empty updates and unsafe FUNC fallbacks are refused. ([#853](https://github.com/arc-mcp/arc-1/pull/853))
    - Metadata updates and RAP scaffolding preserve changes made before locking. ([#879](https://github.com/arc-mcp/arc-1/pull/879), [#857](https://github.com/arc-mcp/arc-1/pull/857))
    - TTYP updates preserve omitted descriptions and row types when safe. ([#891](https://github.com/arc-mcp/arc-1/pull/891))
    - Inherited interface methods are supported; invalid redefinition visibility changes are refused. ([#900](https://github.com/arc-mcp/arc-1/pull/900), [#902](https://github.com/arc-mcp/arc-1/pull/902), [#903](https://github.com/arc-mcp/arc-1/pull/903))
    - FORM/MODULE insertion avoids replacing a whole program or include. ([#880](https://github.com/arc-mcp/arc-1/pull/880))
    - Table/structure writes recheck the subtype and refuse unverified routes. ([#873](https://github.com/arc-mcp/arc-1/pull/873), [#874](https://github.com/arc-mcp/arc-1/pull/874))
    - Server-driven deletes honor advertised prechecks and verify absence afterwards. ([#847](https://github.com/arc-mcp/arc-1/pull/847))
    - Extensions expose reviewed reads and report uncertain POST/execution outcomes without transient replay. ([#886](https://github.com/arc-mcp/arc-1/pull/886), [#887](https://github.com/arc-mcp/arc-1/pull/887))

    **Tools, reads and results**

    - Read-only syntax checks accept existing objects or proposed source. ([#855](https://github.com/arc-mcp/arc-1/pull/855))
    - Application logs, job catalogs and job templates gain repository read/write support. ([#876](https://github.com/arc-mcp/arc-1/pull/876))
    - Lock objects gain reads, writes, batch creation and activation. ([#877](https://github.com/arc-mcp/arc-1/pull/877))
    - Function-group grep searches bounded include expansion. ([#889](https://github.com/arc-mcp/arc-1/pull/889), [#888](https://github.com/arc-mcp/arc-1/pull/888))
    - Enhancement reads use the correct hook and legacy BAdI endpoints. ([#901](https://github.com/arc-mcp/arc-1/pull/901))
    - Explicit server-driven read versions are verified; hyperfocused calls accept versions. ([#846](https://github.com/arc-mcp/arc-1/pull/846), [#856](https://github.com/arc-mcp/arc-1/pull/856))
    - Generic server-driven calls use registered object routes. ([#849](https://github.com/arc-mcp/arc-1/pull/849))
    - Blocked-source lineage checks use the active catalog and cover pooled/cluster tables. ([#848](https://github.com/arc-mcp/arc-1/pull/848), [#863](https://github.com/arc-mcp/arc-1/pull/863))
    - Transport checks/history resolve function modules and group-owned includes. ([#576](https://github.com/arc-mcp/arc-1/pull/576))
    - SAP XML text is decoded once, avoiding double-escaped metadata updates. ([#890](https://github.com/arc-mcp/arc-1/pull/890))
    - Malformed SAP errors no longer stall parsing; diagnostics improve while abapGit protects sensitive details. ([#893](https://github.com/arc-mcp/arc-1/pull/893), [#894](https://github.com/arc-mcp/arc-1/pull/894))

    **Operations, dependencies and tests**

    - Outbound SAP requests have a configurable User-Agent. ([#859](https://github.com/arc-mcp/arc-1/pull/859), [#796](https://github.com/arc-mcp/arc-1/issues/796))
    - Configured log levels take effect; SAP authorization guidance is corrected. ([#816](https://github.com/arc-mcp/arc-1/pull/816))
    - Shared HTTP logins are reused; CSRF diagnostics improve session troubleshooting. ([#871](https://github.com/arc-mcp/arc-1/pull/871), [#860](https://github.com/arc-mcp/arc-1/pull/860))
    - Optional AppRouter URI, HTTP and logging dependencies are updated. ([#882](https://github.com/arc-mcp/arc-1/pull/882), [#897](https://github.com/arc-mcp/arc-1/pull/897))
    - Server IP-address and URI dependencies receive corrections. ([#883](https://github.com/arc-mcp/arc-1/pull/883), [#899](https://github.com/arc-mcp/arc-1/pull/899), [#898](https://github.com/arc-mcp/arc-1/pull/898))
    - Windows policy paths and test exclusions accept platform path formats. ([#598](https://github.com/arc-mcp/arc-1/pull/598), [#599](https://github.com/arc-mcp/arc-1/pull/599))
    - Evaluation conversations preserve tool-call IDs and group results correctly. ([#854](https://github.com/arc-mcp/arc-1/pull/854))
    - Integration cleanup deletes mutually referencing DDLS fixtures together. ([#872](https://github.com/arc-mcp/arc-1/pull/872))

## 1.4.0 — CDS types, safer writes, and diagnostics (2026-09-23)

Adds CDS type authoring, extension report execution, and paged ST22 diagnostics.
BTP/XSUAA operators should read the [1.4.0 upgrade guidance](updating.md#xsuaa-callback-hardening)
before deploying.

| Change | Impact | Action |
|---|---|---|
| CDS type authoring ([#832](https://github.com/arc-mcp/arc-1/pull/832)) | Adds discovery-gated `DRTY` reads, creates, source updates, deletion and activation through the existing server-driven engine; verified on SAP_BASIS 758 and 816. | Use plain `define type` source and activate after saving. Read the [SDO limitations and deletion guidance](tools.md#server-driven-object-writes). |
| Extension report execution ([#829](https://github.com/arc-mcp/arc-1/pull/829)) | Extensions can call `ctx.run.programRun(name)` to run an active classic ABAP report and return its list output. Selection parameters and variants are not supported. | Optional: requires `SAP_ALLOW_PLUGIN_EXECUTE=true`, `SAP_ALLOW_WRITES=true`, and a `write`-scoped tool; see [Extensions](extensions.md). |
| XSUAA redirect URIs ([#813](https://github.com/arc-mcp/arc-1/pull/813)) | `xs-security.json` no longer lists the `cursor://` and `vscode://` redirect URIs that XSUAA now rejects on `cf create-service` and `cf update-service` (`Malformed redirect URIs detected`). IDE callback validation remains in ARC-1. | MTA: rebuild and redeploy. Manual XSUAA: remove those entries from the complete landscape descriptor before creating or updating the service; preserve the other settings. |
| OAuth callback hardening ([#678](https://github.com/arc-mcp/arc-1/pull/678)) | XSUAA callbacks are restricted to your deployment. Clients using the shared manual client ID can no longer redirect to arbitrary CF/BAS tenants. | Follow the [upgrade table](xsuaa-setup.md#upgrading-an-existing-deployment) before a full deployment: register custom public callbacks, preserve existing UI routes, and use DCR for custom CF/BAS clients. |
| Connectivity session reuse ([#807](https://github.com/arc-mcp/arc-1/pull/807)) | One Connectivity proxy client is kept for the whole stateful SAP operation, including the closing request, preventing premature client disposal from causing `Service cannot be reached` during these writes. | Upgrade the deployed server; no configuration change. |
| Server-driven where-used ([#809](https://github.com/arc-mcp/arc-1/pull/809)) | `SAPNavigate(action="references")` now queries the correct object URI for server-driven types such as `DSFD`, avoiding misleading empty results from a program lookup. | `none` |
| Older ADT backends ([#828](https://github.com/arc-mcp/arc-1/pull/828)) | Authentication/CSRF bootstrap can fall back to legacy discovery. Empty or unexpected CTS responses now produce an explanatory error instead of claiming no transports or a missing request. | No configuration change. Consumers must handle the CTS error; successful bootstrap does not establish support for every tool on an older backend. |
| Procedural edit lint ([#597](https://github.com/arc-mcp/arc-1/pull/597)) | With no probed or configured release, `edit_unit` uses the parser’s supported ceiling for both lookup and pre-write lint, avoiding false rejection of unchanged modern syntax. Explicit release and custom lint settings still apply. | `none`; see [lint configuration](configuration-reference.md). |
| Publication failure diagnostics ([#795](https://github.com/arc-mcp/arc-1/pull/795)) | Failed service-binding publication is not automatically replayed for transient errors. A bounded, read-only state check helps explain whether publication succeeded; it does not repair or republish. | Inspect the returned state before taking further action. The existing one-time 403 token-refresh replay remains. |
| Unconfirmed creates ([#830](https://github.com/arc-mcp/arc-1/pull/830)) | Repository, package, transport and FLP creates no longer replay automatically after ambiguous transient failures. Errors explain that the object may already exist. | Read or search for the object before repeating a create; a reported error does not prove nothing was saved. |
| Concurrent procedural edits ([#831](https://github.com/arc-mcp/arc-1/pull/831)) | `edit_unit` reads editable source under the SAP lock, preserving drafts and changes completed before the lock. Class-method and class-definition surgery are outside this fix. | `none` |
| Bounded ST22 history ([#835](https://github.com/arc-mcp/arc-1/pull/835)) | Dump reads can window and page the feed beyond SAP’s 100-entry response ceiling and report coverage limits. | Check the returned completeness and continuation information; see [diagnostics](tools.md#sapdiagnose). |
| Concurrent HTTP tests ([#836](https://github.com/arc-mcp/arc-1/pull/836)) | Local tests keep each request on its own server, preventing cross-test port interference. No production behavior changes. | `none` |

## 1.3.0 — CI, safer writes, and runtime fixes (2026-09-17)

Adds quality gates, bounded relations, safer authoring, and clearer partial-result evidence. Defaults need
no configuration change.

| Change | Impact | Action |
|---|---|---|
| BTP Audit Log ([#802](https://github.com/arc-mcp/arc-1/pull/802)) | Restores mTLS delivery and flushes pending records during graceful shutdown. | If enabled, verify the [X.509 binding](btp-cloud-foundry-deployment.md#optional-btp-audit-log-sink) and delivery. |
| Runtime cleanup ([#803](https://github.com/arc-mcp/arc-1/pull/803), [#806](https://github.com/arc-mcp/arc-1/pull/806)) | Stateful writes close SAP sessions. Cached BTP HTTP 304 responses no longer terminate the server. | After upgrading, remove any `ARC1_CACHE=none` workaround. |
| SAP 7.50 data policy ([#800](https://github.com/arc-mcp/arc-1/pull/800)) | With `SAP_BLOCKED_DATA_SOURCES`, targets lacking required lineage metadata deny the read as `DATA_POLICY_UNAVAILABLE`; the query is not executed. | Update rules that enumerate denial codes; never clear the blocklist as a workaround. |
| ATC and package CI ([#772](https://github.com/arc-mcp/arc-1/pull/772), [#779](https://github.com/arc-mcp/arc-1/pull/779)) | ATC accepts up to 20 objects with explicit coverage. `atc_ci` and harmless `unittest_ci` gate package sets; missing or incomplete evidence cannot pass. | Require `complete:true` for object batches; see the [CLI guide](cli-guide.md) for CI. |
| Safer writes ([#788](https://github.com/arc-mcp/arc-1/pull/788), [#789](https://github.com/arc-mcp/arc-1/pull/789), [#790](https://github.com/arc-mcp/arc-1/pull/790)) | Batches validate all input before creation. Batch activation and UIAD writes distinguish confirmed saves from unknown outcomes and attach errors to affected objects. | Inspect outcomes before retrying; for UIAD, read the retained descriptor first. |
| Repository discovery ([#769](https://github.com/arc-mcp/arc-1/pull/769), [#786](https://github.com/arc-mcp/arc-1/pull/786), [#787](https://github.com/arc-mcp/arc-1/pull/787)) | Search honors `objectType`; package reads report limits and unknown completeness. Experimental `SAPNavigate.relations` adds bounded live relationships. | Do not treat results as a complete inventory; check [relations limits](live-relations.md). |
| KTD, text pools, and DTEL ([#749](https://github.com/arc-mcp/arc-1/pull/749), [#750](https://github.com/arc-mcp/arc-1/pull/750), [#766](https://github.com/arc-mcp/arc-1/pull/766), [#768](https://github.com/arc-mcp/arc-1/pull/768), [#774](https://github.com/arc-mcp/arc-1/pull/774)) | KTD updates merge addressed nodes and short texts, with `dryRun` preview. Program/function-group text pools are writable, and partial DTEL updates preserve stored metadata. | Copy KTD node names from `SAPRead`; read a text-pool part before replacing it. |
| SQL and error privacy ([#785](https://github.com/arc-mcp/arc-1/pull/785), [#804](https://github.com/arc-mcp/arc-1/pull/804)) | Long freestyle SQL is safely line-wrapped. `ARC1_MINIMAL_ERRORS` also redacts classified SQL failures and internal blocklist denials. | `none` |

**Verification limits:** BTP UIAD writes, BTP package CI, and successful on-premises ATC CI remain unverified
end to end. Incomplete results remain failures.

## 1.2.0 — bounded data access and deployment hardening (2026-09-03)

This release bounds data-preview memory, adds an optional data-source blocklist, identifies direct-connect
systems, fixes local-class method reads, and patches the optional BTP AppRouter.

| Change | Impact | Action |
|---|---|---|
| Add the ARC-1 Updates newsletter | Major release, upgrade, and security updates are available by email. | [Join ARC-1 Updates](newsletter.md). |
| Bound data-preview memory ([#739](https://github.com/arc-mcp/arc-1/pull/739)) | Data-preview bodies are capped at 2 MiB per tool call and two concurrent data results per process by default; `SAPQuery.maxRows` is capped at 10,000. Oversized results return `DATA_RESPONSE_TOO_LARGE` without partial rows, and CF Node old-space now scales with instance memory. | Review batch and file consumers. Prefer fewer rows and columns. To raise limits, size memory and both data-result settings together using the [RAM sizing table](btp-administration.md#data-preview-ram-sizing); Docker/direct-push deployments must also align their numeric `NODE_OPTIONS` limit. |
| Add an experimental data-source blocklist ([#740](https://github.com/arc-mcp/arc-1/pull/740)) | `SAP_BLOCKED_DATA_SOURCES` can deny exact tables or CDS entities, including resolved lineage. It only narrows existing access and adds metadata requests when enabled. Malformed `TABLE_QUERY` identifiers are now rejected. | `none` by default. Before enabling it, read [Authorization & Roles](authorization.md#experimental-data-source-blocklist) and test metadata access and latency. |
| Identify direct-connect systems ([#735](https://github.com/arc-mcp/arc-1/pull/735)) | `ARC1_SYSTEM_LABEL` / `--system-label` adds a single-target system label to MCP instructions. It is ignored in multi-target mode. | Optional: set a stable label such as `ERP production (read-only)` when the client hides `ARC1_SERVER_NAME`. |
| Fix local-class method reads ([#744](https://github.com/arc-mcp/arc-1/pull/744)) | `SAPRead(type="CLAS", method=...)` now selects implementation or test-class includes for local methods. Explicit `include` still wins. | `none` |
| Patch the optional BTP AppRouter ([#738](https://github.com/arc-mcp/arc-1/pull/738)) | Removes a pre-authentication denial-of-service path in `arc1-ui-router`. The AppRouter now requires Node.js 22.12 or newer; the MCP server was not affected. | If you use `mta-ui-approuter.mtaext`, rebuild and redeploy the MTAR. Otherwise, `none`. |

## 1.1.2 — ATC completeness follows SAP's run lifecycle (2026-08-31)

| Change | Impact | Action |
|---|---|---|
| Correct ATC completion evidence ([#729](https://github.com/arc-mcp/arc-1/pull/729)) | ARC-1 follows SAP's asynchronous ATC run to `Completed` instead of comparing informational counters with visible findings. Structured results expose run status and completion evidence. | `none` — runs previously reported as incomplete may now complete successfully. |

## 1.1.1 — you get the scope you asked for (2026-08-20)

| Change | Impact | Action |
|---|---|---|
| Bind the configured ATC variant ([#708](https://github.com/arc-mcp/arc-1/pull/708)) | Omitting `variant` now uses the system default; an unknown variant errors instead of falling back to `DEFAULT`. Results include `variant` and `variantSource`. | Re-baseline stored ATC finding counts because the corrected variant can change results. |
| Stop polling settled ATC worklists ([#710](https://github.com/arc-mcp/arc-1/pull/710)) | Settled runs return promptly. Incomplete runs still report `complete:false`, and `arc1-cli atc` still exits `3`. | `none` |
| Honor `user=*` for transport lists ([#706](https://github.com/arc-mcp/arc-1/pull/706)) | `SAPTransport(action="list", user="*")` now returns all visible owners and preserves SAP ordering. | Expect larger lists; use `user=<name>` to narrow them. |

## 1.1.0 — a truthful CLI for SAP CI workflows (2026-08-18)

The CLI now shares the MCP server's configuration, authentication, authorization, safety, and audit path.

| Change | Impact | Action |
|---|---|---|
| Harden CLI automation ([#703](https://github.com/arc-mcp/arc-1/pull/703)) | Adds stable `unittest`, `atc`, `diff`, and offline `lint` commands. Exit codes are `0` pass, `1` evaluated/tool failure, `2` CLI/config error, and `3` incomplete evidence. Unavailable or uncertain Git operations no longer report success. | Pin the version in CI, preserve exit codes, and treat `3` as incomplete. Remove `SAPGit.commit` callers. See [Updating → v1.1.0](updating.md#v110-clici-hardening-compatibility-changes). |
| Add transport source diffs ([#671](https://github.com/arc-mcp/arc-1/pull/671)) | `arc1 diff` and `SAPTransport(diff)` compare request revisions, including class includes, while retaining non-source objects as inventory. | `none` |
| Add opt-in gzip for WAF-blocked data preview ([#694](https://github.com/arc-mcp/arc-1/pull/694)) | Gzips only the affected data-preview request bodies; it does not relax access controls. | Prefer a scoped WAF fix. If that is unavailable and logs confirm the issue, set `SAP_GZIP_DATAPREVIEW_BODY=true`. |
| Correct ADT source search ([#683](https://github.com/arc-mcp/arc-1/pull/683)) | Source search now uses the live ADT contract and distinguishes disabled service from missing authorization. | `none` |
| Correct `TABLE_QUERY` IN/NOT IN guidance ([#691](https://github.com/arc-mcp/arc-1/pull/691)) | ARC-1 quotes and escapes comma-separated values. | Pass `values: "T000,T001"`, not pre-quoted values. |
| Patch transitive dependencies ([#672](https://github.com/arc-mcp/arc-1/pull/672)) | Updates patched versions of `fast-uri`, `ip-address`, `hono`, and `postcss`. | `none` |
| Fail closed when SAP skips syntax checks ([#681](https://github.com/arc-mcp/arc-1/pull/681)) | A `notProcessed` response now returns `checked:false` instead of an empty clean result. | Consumers must check `checked` as well as `hasErrors`. |
| Fix CSRF/session pairing and 7.50 table functions ([#680](https://github.com/arc-mcp/arc-1/pull/680), [#693](https://github.com/arc-mcp/arc-1/pull/693)) | Bearer-authenticated requests keep tokens with their session cookie; CDS table functions remain writable on SAP_BASIS 750. | `none` |

## 1.0.2 — completes the 1.0.1 release (2026-08-03)

The package is identical to 1.0.1. This release completed its SBOM and MCP Registry publication and fixed
the release-workflow gate ([#669](https://github.com/arc-mcp/arc-1/pull/669)). No action is required.

## 1.0.1 — three total-outage fixes (2026-08-03)

Upgrade if you use strict-schema clients, Windows plugins, or FLP tile listing.

| Change | Impact | Action |
|---|---|---|
| Accept inapplicable FUNC metadata ([#665](https://github.com/arc-mcp/arc-1/pull/665)) | Fixes a 1.0.0 regression that rejected all `SAPWrite` calls from clients that populate every schema field. | `none`; on 1.0.0, set `ARC1_SCHEMA_NULLABLE_OPTIONALS=on` as a workaround. |
| Load plugins on Windows ([#662](https://github.com/arc-mcp/arc-1/pull/662)) | Stops POSIX permission checks from rejecting every Windows plugin path at startup. | `none` |
| Fix FLP tile listing ([#663](https://github.com/arc-mcp/arc-1/pull/663)) | Uses the Pages association and avoids an SAP short dump on every `flp_list_tiles` call. | `none` |
| Correct CTS transport checks ([#659](https://github.com/arc-mcp/arc-1/pull/659)) | Parses candidate requests, locks, and fatal diagnostics correctly; adds `operation=create|modify`. Transport creation remains Workbench-only. | `none` |

## 1.0.0 — semver commitment, experimental multi-target, bounded tool results (2026-07-31)

ARC-1 adopts semantic versioning, adds experimental read-only multi-target routing, bounds large tool results,
and expands ABAP authoring. Cache-warmup settings must be removed before upgrading.

| Change | Impact | Action |
|---|---|---|
| Add experimental multi-target endpoints ([#579](https://github.com/arc-mcp/arc-1/pull/579), [#628](https://github.com/arc-mcp/arc-1/pull/628)) | BTP CF can expose pinned system routes and an aggregate `/multi/mcp` route. The mode is mutation-free and default-off. | Set `ARC1_MULTI_TARGET_ENDPOINTS=true` only after reading [Multi-System Setup](multi-target-setup.md) and [Multi-Target Administration](multi-target-administration.md). |
| Bound tool results and reject unknown parameters ([#583](https://github.com/arc-mcp/arc-1/pull/583)) | Adds caps and truncation metadata to large results, makes transport lists headers-only by default, compacts JSON, and rejects unknown top-level tool arguments. | Fix callers that send unknown arguments. Pass `summary=false` when transport object lists are required. |
| Remove cache warmup ([#573](https://github.com/arc-mcp/arc-1/pull/573)) | Removes repository-wide warmup indexes; usages now query SAP's live index. ARC-1 refuses to start when retired settings remain. | Remove `ARC1_CACHE_WARMUP`, `ARC1_CACHE_WARMUP_PACKAGES`, `--cache-warmup`, `--cache-warmup-packages`, and `SAP_BTP_DESTINATIONS`. Existing SQLite source caches migrate automatically. |
| Expand ABAP authoring ([#571](https://github.com/arc-mcp/arc-1/pull/571), [#637](https://github.com/arc-mcp/arc-1/pull/637), [#634](https://github.com/arc-mcp/arc-1/pull/634), [#612](https://github.com/arc-mcp/arc-1/pull/612), [#604](https://github.com/arc-mcp/arc-1/pull/604)) | Adds `edit_unit`, FUGR structural include CRUD, function-module processing metadata, and DTDC/DSFD support. | `none` |
| Add UIAD reads and ATC variant discovery ([#642](https://github.com/arc-mcp/arc-1/pull/642), [#611](https://github.com/arc-mcp/arc-1/pull/611)) | Adds `SAPRead type="UIAD"` and `SAPDiagnose action="atc_variants"`; server-driven types are discovery-gated. | `none` |
| Improve OAuth discovery and deployment identity ([#632](https://github.com/arc-mcp/arc-1/pull/632), [#606](https://github.com/arc-mcp/arc-1/pull/606)) | Publishes RFC 9728 metadata in OIDC mode and adds `ARC1_SERVER_NAME`. | Set a unique server name for multiple instances. Entra ID users may need `SAP_OIDC_DISCOVERY=false` if discovery returns `AADSTS9010010`. |
| Enable app-to-app principal propagation ([#605](https://github.com/arc-mcp/arc-1/pull/605)) | Allows `OAuth2JWTBearer` token exchange while preserving user identity and existing authorization limits. | Redeploy the MTA; manual services should apply their route-specific `xs-security.landscape.json`. |
| Improve runtime and protocol reliability ([#638](https://github.com/arc-mcp/arc-1/pull/638), [#639](https://github.com/arc-mcp/arc-1/pull/639), [#646](https://github.com/arc-mcp/arc-1/pull/646), [#648](https://github.com/arc-mcp/arc-1/pull/648), [#613](https://github.com/arc-mcp/arc-1/pull/613), [#631](https://github.com/arc-mcp/arc-1/pull/631), [#601](https://github.com/arc-mcp/arc-1/pull/601)) | Fixes PP object creation, startup tool listing, class-include transport writes, AUnit alert parsing, recursive release reconciliation, cookie reload, and browser MCP preflight. | `none` |
| Add tracing and release SBOMs ([#641](https://github.com/arc-mcp/arc-1/pull/641), [#633](https://github.com/arc-mcp/arc-1/pull/633), [#625](https://github.com/arc-mcp/arc-1/pull/625)) | Forwards inbound W3C trace context, records agent identity, publishes npm dependency SBOMs, and monitors AppRouter dependencies. | `none` |

New configuration: `ARC1_SERVER_NAME`, `ARC1_MULTI_TARGET_ENDPOINTS`,
`ARC1_MULTI_TARGET_ALLOW_BASIC_AUTH`, `SAP_OIDC_DISCOVERY`, `SAP_OIDC_SCOPES`, and
`ARC1_MCP_HTTP_RATE_LIMIT`. Defaults remain restrictive; see [Configuration](configuration-reference.md).

Key tool-surface changes: `SAPWrite.edit_unit`; DTDC, DSFD, and UIAD types; `SAPDiagnose.atc_variants`;
`SAPActivate.group`; result caps; `SAPTargets` on `/multi/mcp`; compact JSON results; and MCP server instructions.

Full upgrade checklist: [Updating → v1.0](updating.md#v10-upgrading-from-09x).

## 0.9 line — from ADT tool surface to deployable managed service (2026-05-08 → 2026-07-13)

The `0.9` line expanded authoring, diagnostics, deployment options, and the security boundary. The table keeps
only the user-visible highlights and actions; use [CHANGELOG.md](https://github.com/arc-mcp/arc-1/blob/main/CHANGELOG.md)
for every merged change.

| Version | Date | Highlights | Action |
|---|---|---|---|
| 0.9.27 | 2026-07-13 | Release-plumbing fix only ([#568](https://github.com/arc-mcp/arc-1/pull/568)). | `none` |
| 0.9.26 | 2026-07-13 | Adds `authorization_trace`; HTTP defaults to minimal errors; `ARC1_CACHE=auto` now uses memory, not SQLite ([#560](https://github.com/arc-mcp/arc-1/pull/560), [#552](https://github.com/arc-mcp/arc-1/pull/552), [#557](https://github.com/arc-mcp/arc-1/pull/557)). | Set `ARC1_CACHE=sqlite` if persistence is required. Authorization trace needs data access. |
| 0.9.25 | 2026-07-02 | Adds class text-symbol editing; DCR client IDs no longer expire by default ([#541](https://github.com/arc-mcp/arc-1/pull/541), [#540](https://github.com/arc-mcp/arc-1/pull/540)). | Set a stable `ARC1_DCR_SIGNING_SECRET` on BTP. |
| 0.9.24 | 2026-06-30 | Fixes unterminated `add_method` declarations and removes the incompatible MCPB signature block ([#539](https://github.com/arc-mcp/arc-1/pull/539), [#537](https://github.com/arc-mcp/arc-1/pull/537)). | Re-download the MCPB if a host rejected it. |
| 0.9.23 | 2026-06-29 | Enables BTP ABAP object/package creation, diff labels, and fresh post-activation reads ([#522](https://github.com/arc-mcp/arc-1/pull/522), [#534](https://github.com/arc-mcp/arc-1/pull/534)). | Use a regular cloud sub-package, not `$TMP` or the `ZLOCAL` structure package. |
| 0.9.22 | 2026-06-26 | Adds S/4HANA Public Cloud, `SAPContext.structure`, `odata_perf.clientWaitMs`, and portable schemas by default ([#524](https://github.com/arc-mcp/arc-1/pull/524), [#526](https://github.com/arc-mcp/arc-1/pull/526)). | Set `ARC1_SCHEMA_NULLABLE_OPTIONALS=on` only for a tested strict-schema client. |
| 0.9.21 | 2026-06-25 | Makes HTTP auth and strict PP mandatory; hardens safety; adds TTYP, API release, RAP extensions, FUGR includes, coverage, performance/trace diagnostics, and transport pre-checks ([#487](https://github.com/arc-mcp/arc-1/pull/487)). | Configure HTTP auth. Quickfixes need `write`; `odata_perf` needs data access; activate objects before transport release. |
| 0.9.20 | 2026-06-22 | Adds the default-off UI console and gated non-ADT plugin writes, plus SKTD support ([#485](https://github.com/arc-mcp/arc-1/pull/485), [#474](https://github.com/arc-mcp/arc-1/pull/474)). | Enable UI or raw plugin writes only when required; audit plugins first. |
| 0.9.19 | 2026-06-18 | Extracts XSUAA/PP auth, adds `Custom_*` plugins, and validates three-digit SAP clients ([#456](https://github.com/arc-mcp/arc-1/pull/456), [#454](https://github.com/arc-mcp/arc-1/pull/454)). | Pad clients to three digits; enable only audited plugins. |
| 0.9.18 | 2026-06-16 | Adds source diffs and headers-only transport lists; reduces probe log noise ([#445](https://github.com/arc-mcp/arc-1/pull/445), [#448](https://github.com/arc-mcp/arc-1/pull/448)). | `none` |
| 0.9.17 | 2026-06-15 | Adds `SAPTransport.remove_object`; fixes conditional requests through Cloud Connector ([#432](https://github.com/arc-mcp/arc-1/pull/432), [#440](https://github.com/arc-mcp/arc-1/pull/440)). | `none` |
| 0.9.16 | 2026-06-12 | Initializes class test includes before method surgery ([#429](https://github.com/arc-mcp/arc-1/pull/429)). | `none` |
| 0.9.15 | 2026-06-12 | Adds one-step Claude installation and makes empty environment values fall back to safe defaults ([#425](https://github.com/arc-mcp/arc-1/pull/425), [#427](https://github.com/arc-mcp/arc-1/pull/427)). | Review deployments that intentionally passed empty values. |
| 0.9.14 | 2026-06-11 | Enforces SRVB package gates, isolates PP caches, hardens grep regexes, and fixes MSAG language metadata ([#394](https://github.com/arc-mcp/arc-1/pull/394)). | `none` |
| 0.9.13 | 2026-06-09 | Clamps result limits and hardens abapGit, OAuth redirects, and transport deletion ([#388](https://github.com/arc-mcp/arc-1/pull/388)). | `none` |
| 0.9.12 | 2026-06-09 | Adds server-driven objects and CDS test cases; closes scope/package/auth gaps and fixes boolean parsing ([#356](https://github.com/arc-mcp/arc-1/pull/356), [#352](https://github.com/arc-mcp/arc-1/pull/352), [#363](https://github.com/arc-mcp/arc-1/pull/363)). | Reapply `xs-security.json` for the 30-day refresh-token setting. Data reads still require the `data` scope. |
| 0.9.11 | 2026-06-05 | Adds SAP_BASIS 816 compatibility and stops newer ABAP syntax from blocking writes ([#350](https://github.com/arc-mcp/arc-1/pull/350)). | `none` |
| 0.9.10 | 2026-06-05 | Preserves the TABL write-URL cache in safety-scoped clients ([#335](https://github.com/arc-mcp/arc-1/pull/335)). | `none` |
| 0.9.9 | 2026-06-04 | Adds expanded FUGR reads, transport targets, correct ATC variant binding, and configured master language ([#341](https://github.com/arc-mcp/arc-1/pull/341), [#339](https://github.com/arc-mcp/arc-1/pull/339), [#336](https://github.com/arc-mcp/arc-1/pull/336)). | Check `SAP_LANGUAGE` if created objects must use a different master language. |
| 0.9.8 | 2026-06-01 | Fixes XSUAA OAuth state handling in VS Code ([#325](https://github.com/arc-mcp/arc-1/pull/325)). | `none` |
| 0.9.7 | 2026-05-30 | Adds class-section surgery, object grep, `TABLE_QUERY`, package-subtree rules, and headless BTP user-token exchange ([#307](https://github.com/arc-mcp/arc-1/pull/307), [#316](https://github.com/arc-mcp/arc-1/pull/316), [#309](https://github.com/arc-mcp/arc-1/pull/309)). | `TABLE_QUERY` needs data access. Use `ZFOO/**` for hierarchy-based package scope. |
| 0.9.6 | 2026-05-27 | Adds layered rate limiting and fixes DDIC routing ([#276](https://github.com/arc-mcp/arc-1/pull/276)). | Optionally set `ARC1_RATE_LIMIT` for multi-user deployments. |
| 0.9.5 | 2026-05-11 | Adds TADIR lookup source modes, deferred batch activation, a stable DCR secret, and correct RAP include placement ([#270](https://github.com/arc-mcp/arc-1/pull/270), [#267](https://github.com/arc-mcp/arc-1/pull/267)). | `db`/`both` lookup needs `sql`; set `ARC1_DCR_SIGNING_SECRET` on BTP. |
| 0.9.4 | 2026-05-10 | Adds local-class method editing, RAP implementation generation, structured FUNC parameters, TADIR lookup, object-state diagnostics, and release override ([#261](https://github.com/arc-mcp/arc-1/pull/261), [#260](https://github.com/arc-mcp/arc-1/pull/260)). | Set `SAP_ABAP_RELEASE` only when probing is wrong. |
| 0.9.3 | 2026-05-09 | Adds FUGR/FUNC writes and the Viewer+SQL XSUAA role collection ([#251](https://github.com/arc-mcp/arc-1/pull/251), [#246](https://github.com/arc-mcp/arc-1/pull/246)). | Reapply `xs-security.json` for the new role collection. |
| 0.9.2 | 2026-05-08 | Release-plumbing only ([#244](https://github.com/arc-mcp/arc-1/pull/244)). | `none` |
| 0.9.1 | 2026-05-08 | Fixes descriptions and XML entities; removes npm from the Docker runtime ([#242](https://github.com/arc-mcp/arc-1/pull/242), [#240](https://github.com/arc-mcp/arc-1/pull/240)). | Do not expect `npm` inside the runtime image. |
| 0.9.0 | 2026-05-08 | Removes invented ADT aliases, merges `STRU` into `TABL`, and renames `FTG2` to `FEATURE_TOGGLE` ([#223](https://github.com/arc-mcp/arc-1/pull/223), [#219](https://github.com/arc-mcp/arc-1/pull/219), [#224](https://github.com/arc-mcp/arc-1/pull/224)). | Use canonical types: `FUGR/FF`, `VIEW/DV`, `TRAN/T`, `TABL`, `FEATURE_TOGGLE`, and `MSAG`. |

## 0.1 – 0.8 — early history (2026-03-31 → 2026-05-06)

These versions established ARC-1's TypeScript server, BTP connectivity, 12-tool surface, authorization model,
and deployment support. They are retained for upgrade history.

| Version | Date | Summary |
|---|---|---|
| 0.8.0 | 2026-05-06 | Breaking: stateless HMAC-signed OAuth DCR store; security headers, opt-in CORS, and `ARC1_PUBLIC_URL` |
| 0.7.2 | 2026-04-28 | ETag source cache; active/inactive `version` on `SAPRead`; HANA detection |
| 0.7.1 | 2026-04-27 | Restores `npx arc-1` execution |
| 0.7.0 | 2026-04-26 | Breaking authorization refactor; RAP preflight and scaffolding |
| 0.6.10 | 2026-04-20 | Adds `SAPGit`, the 12th tool; ADT type probe; NW 7.50 coverage |
| 0.6.9 | 2026-04-17 | CDS impact, PrettyPrint, revision/transport history, AUTH/FTG2/ENHO reads, PP fix |
| 0.6.8 | 2026-04-16 | Object package moves, SKTD documents, 503 and CSRF retry |
| 0.6.7 | 2026-04-15 | DCLS, MIME discovery, SAP error hints, concurrency limiter |
| 0.6.6 | 2026-04-14 | CI only: wait for Docker before MCP Registry publication |
| 0.6.5 | 2026-04-14 | ATC quickfixes, type normalization, CDS lint, CF/BTP write fixes |
| 0.6.4 | 2026-04-14 | CI only: MCP Registry OCI annotation |
| 0.6.3 | 2026-04-14 | CI only: MCP Registry `mcpName` |
| 0.6.2 | 2026-04-14 | BTP CF deployment, safe defaults, more writes, package/FLP management, transport enhancements |
| 0.6.1 | 2026-04-10 | API release state, BSP/UI5 types, class hierarchy, CTS negotiation |
| 0.6.0 | 2026-04-08 | Breaking: package allowlist defaults to `$TMP` and is enforced; removes `allowTransportableEdits` |
| 0.5.0 | 2026-04-08 | Breaking scope changes, two-dimensional authorization, Zod validation |
| 0.4.4 | 2026-04-07 | CI only: native arm64 runners |
| 0.4.3 | 2026-04-07 | CI only: separate dependency stage for arm64 |
| 0.4.2 | 2026-04-07 | CI only: avoid QEMU arm64 crash |
| 0.4.1 | 2026-04-07 | CI only: npm self-upgrade fix |
| 0.4.0 | 2026-04-07 | DDIC, DDLX/SRVB, source surgery, caching, diagnostics, where-used, abaplint presets |
| 0.3.0 | 2026-04-01 | Direct BTP ABAP Environment OAuth connectivity |
| 0.2.0 | 2026-03-31 | E2E infrastructure, XML error cleanup, CI hardening, tool improvements |
| 0.1.4 | 2026-03-31 | npm provenance metadata |
| 0.1.3 | 2026-03-31 | npm 11.5+ for trusted publishing |
| 0.1.2 | 2026-03-31 | npm OIDC publishing and docs navigation |
| 0.1.1 | 2026-03-31 | Initial 11-tool TypeScript release |

### Breaking change: 0.7.0 authorization refactor

Version 0.7.0 replaced legacy authorization settings with a single action-policy matrix. ARC-1 stops at
startup if removed settings are still present.

- Remove `SAP_READ_ONLY`, `SAP_BLOCK_DATA`, `SAP_BLOCK_FREE_SQL`, `SAP_ENABLE_TRANSPORTS`,
  `SAP_ENABLE_GIT`, `SAP_ALLOWED_OPS`, `SAP_DISALLOWED_OPS`, `ARC1_PROFILE`, and `ARC1_API_KEY`, plus
  their matching CLI flags.
- Replace them with positive opt-ins: `SAP_ALLOW_WRITES`, `SAP_ALLOW_DATA_PREVIEW`,
  `SAP_ALLOW_FREE_SQL`, `SAP_ALLOW_TRANSPORT_WRITES`, `SAP_ALLOW_GIT_WRITES`, and `SAP_DENY_ACTIONS`.
  The first three mappings invert the old boolean meaning.
- Replace `ARC1_API_KEY` with `ARC1_API_KEYS="key:profile"`. BTP deployments must update
  `xs-security.json` and redeploy the MTA.

See [Updating → v0.7 Authorization Refactor](updating.md#v07-authorization-refactor-breaking-change) for
the full migration and role-collection checks.

## How these notes are maintained

`CHANGELOG.md` remains the exhaustive, machine-generated list. This page records only user-visible impact
and actions.

Add new entries newest-first with the repository's
[`/release-notes` guidance](https://github.com/arc-mcp/arc-1/blob/main/.claude/commands/release-notes.md)
before merging the release PR. Keep the summary to one or two sentences, group related PRs, and move
implementation detail to linked documentation. `tests/unit/server/release-notes.test.ts` checks that every
released version is present; the release workflow links this page from each GitHub Release.
