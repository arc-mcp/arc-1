# Cross-Project Feature Matrix

Comparison of developer features, deployment and security controls for the projects in the
[comparison index](README.md). Each project document lists the upstream source revision and evidence.
ARC-1 is checked against `main` at [`46d969fb4`](https://github.com/arc-mcp/arc-1/commit/46d969fb4). The function-group entry includes the subsequent [shared walker on main](https://github.com/arc-mcp/arc-1/pull/1348). Upstream release dates use UTC. The AWS Accelerator
column describes its [last public implementation](04-aws-abap-accelerator.md) before deprecation.
[SAP's documented backend and per-tool limits](J4D/02-sap-abap-mcp-server-vscode.md) apply to the
SAP column.

_Last updated: 2026-12-01 (feature and infrastructure scan)._

## Legend

- ✅ = Supported
- ⚠️ = Partial or limited
- ❌ = Absent in the checked source or documented interface
- N/A or — = Outside the project's scope or artifact type
- Unknown = Public vendor sources do not establish the closed implementation detail

---

## 1. Core Architecture

| Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|---------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Language | TypeScript | Java (shared ADT stack) | Go 1.26 | TypeScript | TypeScript | Python (Docker base 3.12) | TypeScript | TypeScript | TypeScript (Dassian source), compiled JavaScript (MCPB) | Python 3.12+ |
| Tool count | 12 core intent tools (1 in hyperfocused mode). Aggregate routing can add `SAPTargets` | 34 IDs in October overview, plus docs/explain in Help (live count varies by release and destination) | 1 / 98 / 148 (hyperfocused / focused / expert) | 128 listed on main (126 handlers + 2 local tools) | 16 read-only | 15 (last public implementation) | 287 core / 40 compact (on-prem stdio, data off; varies by binary) | 3 (hierarchical), variable flat mode | 62 Dassian / 25 frozen MCPB | 43 top-level CLI groups (no MCP tools) |
| ADT client | Custom TypeScript client (undici). Direct shared `SAP_URL` connections honor `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` | SAP ADT client shared by Eclipse and VS Code | Custom (Go) | abap-adt-api 8.4.3 (pinned) | Custom (axios) | Custom (aiohttp) | `@mcp-abap-adt/adt-clients` (Axios; optional RFC) | N/A (SAP Cloud SDK for OData) | abap-adt-api 7.1.3 locked (Dassian main) | Custom (requests) |
| npm package | ✅ `arc-1` (`arc-1`, `arc1`, `arc1-cli`, `arc1-source` bins) | ❌ (VS Code extension and Eclipse plug-in) | ❌ (binary) | ✅ [0.1.1 on npm](https://registry.npmjs.org/mcp-abap-abap-adt-api/0.1.1) uses SDK 1, main uses SDK 2 | ✅ [1.2.0 on npm](https://registry.npmjs.org/mcp-abap-adt/1.2.0) uses SDK 1, main uses SDK 2 | ❌ | ✅ `@mcp-abap-adt/core` + 11 other server variants | ❌ | ❌ (MCPB) | N/A (Python wheel or Git install) |
| Docker image | ✅ `ghcr.io/arc-mcp/arc-1` (Linux amd64 and arm64) | ❌ | ❌ | ⚠️ Non-root Dockerfile and smoke test; no public image publication found | ⚠️ (Dockerfile for local builds) | ⚠️ (historical recipe, missing copied environment template) | ⚠️ (Dockerfile and Compose for local builds) | ❌ | ⚠️ (local/Smithery recipe on Node 18, no published image verified) | ⚠️ (Dockerfile for local build) |
| Standalone executable (no runtime install) | ✅ (unsigned Node SEA for Linux/macOS x64 and arm64 and Windows x64, with SHA-256 checksums. Signing tracked in OPS-07) | N/A (IDE-hosted server) | ✅ (6 Go targets, CI-built + checksums) | ❌ (npm bin requires Node) | ❌ | ❌ (no public artifact or build path in this repo) | ✅ (v17.1.0; self-build with organization's licensed RFC SDK) | ❌ | ❌ | ❌ (pipx launchers require Python) |
| Stars (2026-12-01) | 277 | N/A (closed source) | 544 | 215 | 210 | 58 | 111 | 145 | 22 Dassian / 0 MCPB | 115 |
| Active development | ✅ (v1.11.0 release and active main through `46d969fb4`) | ✅ (VS Code v1.2.1, 2026-11-12; Eclipse ADT 3.62 notes cover the new MCP tools) | ✅ (v2.62.1, 2026-11-16; 25 releases since 2026-04-27) | ⚠️ Community update 2026-09-16 (`1602da7`, SDK 2 stdio); published npm 0.1.1 remains the documented release | ⚠️ (main SDK 2/TLS in Sep, last commit 2026-10-25) | ❌ Deprecated (2026-10-13, successor access gated) | ✅ Very (v26.0.0, 2026-11-30 UTC; 63 releases since Jun 24) | ⚠️ Low (dual destinations and V4 lookup fixes merged 2026-05-22) | ✅ (Dassian main 2026-10-19, PRs open through Dec 1; MCPB frozen 2026-03-31) | ✅ (rolling wheel `1.0.dev967+87e7701`, 2026-11-29) |
| GitHub release count (2026-12-01) | 74 | N/A (7 distinct VS Code Marketplace versions) | 80 | 0 | 0 | 0 | 202 | 0 | 0 in both repos | 1 (rolling `latest` prerelease) |
| Latest version or source | [v1.11.0](https://github.com/arc-mcp/arc-1/releases/tag/v1.11.0), main `46d969fb4` | [VS Code 1.2.1](https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode) | [v2.62.1](https://github.com/oisee/vibing-steampunk/releases/tag/v2.62.1) | npm 0.1.1, main `1602da7` | Manifest 1.2.0, main `11346da` | Untagged, last code `e8cd4413` (2026-08-11) | [v26.0.0](https://github.com/fr0ster/mcp-abap-adt/releases/tag/v26.0.0) | Manifest 1.0.0, MCP reports 2.0.0, main `9ae49cf` | Dassian 2.0.0 (`9da9e31`), MCPB package 2.0.0 and manifest 1.0.0 (`e6f2b1e`) | [`latest`](https://github.com/jfilak/sapcli/releases/tag/latest) wheel `1.0.dev967+87e7701` |

## 2. MCP Transport

| Transport | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|-----------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| stdio | ✅ | ❌ | ✅ | ✅ (SDK v2 with 2026-07-28 and 2025-11-25 protocol paths on main) | ✅ | ⚠️ (internal FastMCP path, shipped entry point uses HTTP) | ✅ | ⚠️ (exported helper, package start script does not invoke it) | ✅ | N/A (CLI) |
| HTTP Streamable | ✅ (stateless Streamable HTTP) | ✅ (local Streamable HTTP, 2236 in VS Code and 2234 in Eclipse) | ✅ (v2.38.0) | ❌ (external FLUJO stdio proxy only) | ❌ (native HTTP reverted, external FLUJO relay) | ✅ | ✅ | ✅ | ✅ | N/A |
| SSE | ❌ (no standalone legacy SSE transport) | ❌ | ❌ | ❌ | ❌ | ⚠️ (server parameter, shipped entry points use Streamable HTTP) | ✅ | ⚠️ (Streamable HTTP session events only) | ❌ | N/A |
| TLS/HTTPS | ❌ (native listener uses HTTP. Reverse proxies and platform routers terminate TLS) | ❌ (documented MCP listener uses local HTTP) | ❌ | ❌ MCP listener (stdio); outbound SAP HTTPS verified by configuration | ❌ | ⚠️ (load-balancer TLS in central deployment) | ✅ (v4.6.0) | ❌ | ⚠️ (Azure terminates TLS; native HTTP listener) | N/A |

## 3. Authentication

| Auth Method | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|-------------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Basic Auth | ✅ | ⚠️ (SAP RFC password supported; HTTP Basic not documented) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ (SAP destination) | ✅ | ✅ |
| Cookie-based | ✅ | Unknown (closed IDE session internals) | ✅ | ❌ external cookies; internal SAP session cookies | ⚠️ (Basic session cookies only) | ✅ | ⚠️ (stdio session record may store cookies) | ❌ | ❌ | ✅ (session cookies, external auth plug-in) |
| API Key (MCP) | ✅ | ✅ (generated local bearer token) | ✅ (shared bearer or X-API-Key; required off loopback) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A |
| OIDC/JWT (MCP) | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ (SAP-bound JWT comes in a request header) | ✅ (XSUAA JWT) | ❌ (optional Entra browser authorization gate, separate MCP bearer tokens) | N/A (CLI) |
| XSUAA OAuth | ✅ | Unknown (closed SAP Cloud HTTP authentication details) | ❌ | ❌ | ❌ | ❌ (FastMCP upstream IdP OAuth) | ⚠️ (XSUAA service key / browser grant in stdio; no MCP OAuth issuer) | ✅ | ✅ (outbound SAP service-account credentials) | ✅ (outbound BTP OAuth password and refresh grants) |
| BTP Service Key | ✅ | Unknown (closed SAP Cloud HTTP authentication details) | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ (outbound XSUAA service key) | ❌ |
| Principal Propagation | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ (X.509) | ⚠️ (callers supply their own SAP JWT/Basic; no Cloud Connector exchange) | ✅ (hierarchical mode, execution destination) | ❌ | ❌ |
| MCP OAuth 2.0 per-user | ✅ (XSUAA OAuth proxy with auth-code/PKCE + stateless DCR; per-user SAP identity when paired with PP/Destination) | ❌ | ❌ | ❌ | ❌ | ✅ (enterprise FastMCP OAuth, optional X.509 SAP identity) | ❌ | ✅ (XSUAA authorization code and JWT for hierarchical mode) | ✅ (built-in authorization-code/PKCE, per-user SAP login) | N/A (CLI) |
| SAML | ⚠️ (experimental single-target local SAML bearer issuer for PP. SAMLAssertion destinations are supported separately) | Unknown (closed IDE SSO details) | ✅ (v2.39.0+, PR #97) | ❌ | ❌ | ✅ | ❌ (rejected by server since v16.0) | ❌ | ❌ | ⚠️ (external HTTP auth plug-in) |
| X.509 Certificates | ❌ (no direct SAP client-certificate auth. Cloud Connector PP is a separate route) | Unknown (closed IDE connection details) | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ (outbound SAP HTTPS mTLS) |
| Kerberos / SNC SSO | ❌ (RFC belongs in extensions, ADR-0009) | ⚠️ (RFC SSO via configured IDE connection) | ✅ (v2.61.0, Windows, via NW RFC SDK) | ❌ | ❌ | ❌ | ✅ (SNC over RFC on Windows x64 and macOS arm64) | ❌ | ❌ | ✅ (optional PyRFC SNC) |
| Device Flow (OIDC) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ (not a supported server grant) | ❌ | ❌ | ❌ |
| Browser login page | ✅ (XSUAA browser sign-in with ARC-1 client approval. Local BTP service-key browser OAuth) | ⚠️ (IDE/Joule sign-in; MCP uses bearer) | ✅ (local browser SAP SSO, refreshed cookies) | ❌ | ❌ | ✅ (enterprise OAuth redirect to upstream IdP) | ✅ (SAP browser authorization code, stdio) | ✅ (XSUAA authorize/callback routes) | ✅ | ⚠️ (external HTTP auth plug-in may drive browser) |
| Authentication overview (MCP ingress and SAP) | MCP HTTP: API key, OIDC/JWT or XSUAA. SAP: Basic, cookies, BTP service-key OAuth or configured destination/PP, with an experimental local SAML bearer route | MCP local bearer; SAP RFC SSO/password or Cloud HTTP | SAP Basic/cookies, browser/SAML, SNC; shared MCP key | 2 SAP credential inputs (Basic and configured broker-issued bearer); 0 MCP auth providers | MCP stdio, SAP Basic | SAP Basic, X.509, cookie, reentrance ticket and SAML paths, plus MCP OAuth/OIDC | 3 stdio (Basic, SNC, browser JWT); 2 HTTP/SSE (Basic, supplied SAP JWT) | XSUAA at MCP ingress, Basic or PP at SAP | MCP OAuth/browser login, optional Entra browser gate; SAP Basic or outbound XSUAA/token/Entra service-account credentials | 4 HTTP strategies (Basic, BTP OAuth, mTLS, external plug-in) plus optional RFC/SNC |

## 4. Safety & Security

| Safety Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|----------------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Read-only mode | ✅ (server default. Write, CTS and Git privileges require opt-ins) | ✅ (server and source edits opt-in) | ✅ | ❌ | N/A (all 16 tools are reads) | ❌ | ✅ (dedicated `-ro` binaries) | ❌ | ❌ | ❌ |
| Op allowlist/blocklist | ✅ | ⚠️ (edit opt-in and system allowlist) | ✅ | ❌ | ❌ | ❌ | ✅ (`--deny-actions`, v24.0.0) | ⚠️ (service discovery filters, no HTTP method allowlist on main) | ⚠️ (specific raw-HTTP restrictions, no configurable tool denylist) | ❌ |
| Package restrictions | ✅ | ✅ (v1.2 destination/package restrictions) | ✅ | ❌ | ❌ | ❌ | ✅ (write-argument / resolved-package allowlist; v24.0.0) | ❌ | ❌ | ⚠️ (check-in guards existing object's package) |
| Block free SQL | ✅ | N/A (no free SQL) | ✅ | ❌ | N/A (no arbitrary SQL tool) | N/A | ✅ (data tools off by default; deny SQL separately) | ❌ | ❌ | ❌ |
| Table/CDS source policy | ✅ (experimental exact blocklist + live transitive CDS lineage) | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ (table-name lists; no SQL or CDS lineage analysis) | ❌ | ❌ | ❌ |
| Transport gating | ✅ | ⚠️ (human-in-the-loop selection) | ✅ | ❌ | ❌ | ❌ | ✅ (`--allowed-requests`, v24.0.0) | ❌ | ❌ | ❌ |
| Dry-run mode | ⚠️ (RAP scaffolding preview, behavior implementation and service generation dry runs, SKTD/KTD update preview, syntax/pre-write checks) | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ (gCTS object commit preflight) |
| Audit logging | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ (usage tracking and CloudWatch deployment) | ❌ | ❌ | ⚠️ (tool-error diagnostics, not all-call auditing) | ❌ |
| Input sanitization | ✅ (Zod) | ⚠️ (documented creation validation; internal implementation not re-checked) | ✅ | ✅ (bounded Zod v4 inputs and validated library contracts) | ⚠️ (declared schemas and targeted runtime checks) | ✅ (defusedxml) | ✅ (Zod) | ✅ (Zod) | ⚠️ | ⚠️ (argparse) |
| MCP elicitation | ⚠️ (extension `ctx.elicit` for MCP clients declaring support. Core uses configured safety rules) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (core prompts; client capability checked for source edits) | N/A |
| Try-finally lock safety | ✅ | Unknown (closed lock implementation) | ✅ | ❌ | N/A | ✅ | ✅ (v4.5.0) | N/A | ⚠️ (abap-adt-api) | ✅ |
| MCP scope system (OAuth) | ✅ (tool/action scopes, admin-only ceiling and SAP authorization. Opt-in target grants further restrict multi-target access) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ (role templates declared, per-tool scope enforcement absent in main) | ❌ | N/A |
| Layered rate limiting | ✅ (3 layers: per-IP edge + per-user MCP quota + server-wide SAP semaphore) | ❌ | ❌ | ❌ | ❌ | ⚠️ (search throttle and ALB/WAF guidance) | ❌ | ❌ | ❌ | N/A |
| `Retry-After` honoring (429/503) | ✅ (RFC 7231, clamped 60 s, audit records source) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| DNS-rebinding protection (Host-header allowlist) | ❌ (gap → SEC-14) | Unknown (local bearer transport documented; Host check is closed) | ❌ | ❌ | ❌ | ⚠️ (ALB host-rule guidance, no app-level host allowlist evidenced) | ✅ (v7.2.0) | ❌ (disabled on served HTTP route) | ❌ | N/A (no MCP listener) |
| Expected-target pin (SID/client/user checked after logon) | ❌ (validates destination metadata and reads SAP user on supported routes. No post-logon SID/client/user pin) | Unknown (closed implementation; public destination allowlist) | ✅ (`--expect`, v2.60.0; older SID fallback caveat #382) | ❌ (outbound SAP origin is pinned; no post-login tuple check) | ❌ (SAP origin checked, no SAP identity comparison) | ❌ (configured target selector, no post-logon identity comparison) | ❌ (reads SID and user; no expected-value check) | ❌ (named destinations only) | ❌ (configured selections, no post-logon SID/client/user comparison) | ❌ (reports identity via `abap systeminfo`) |

### 4.1 Supply-Chain Security (SEC-11, Tier 1)

Where the rest of §4 covers *runtime* guardrails, this sub-table covers *build-time and distribution-time* guardrails — the controls that make the published npm package and Docker image trustworthy. The scan uses public workflow definitions, package manifests and release assets. "—" means the project does not ship the relevant artifact. Public source can establish the presence of a control. Private repository settings and unpublished build pipelines are outside that evidence.

| Control | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|---|---|---|---|---|---|---|---|---|---|---|
| Dependabot (or equivalent) | ✅ | N/A (closed src) | ❌ | ❌ | ❌ | ❌ | ✅ ([first Dependabot PR](https://github.com/fr0ster/mcp-abap-adt/pull/135) 2026-07-01; no public config file) | ❌ | ⚠️ (alerts remediated in Oct, no version-update config on main) | ✅ (weekly pip, GitHub Actions and Docker) |
| `npm audit` PR gate | ✅ | N/A (closed src) | N/A (Go) | ✅ | ✅ (prod deps, high threshold) | N/A (Python) | ✅ (CI since v8.12.0) | ❌ | ❌ | N/A (Python) |
| GitHub Dependency Review | ✅ | N/A (closed src) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| CodeQL / SAST in CI | ✅ (GitHub CodeQL Default Setup) | N/A (closed src) | ⚠️ (Go static correctness checks; no CodeQL workflow) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Container image scanning | ✅ (Trivy advisory on Docker/release builds and scheduled amd64/arm64 maintenance checks) | N/A (closed src) | — | ❌ (image build and offline startup test) | ❌ (build and stdio smoke only) | ⚠️ (container scan guidance, no workflow) | ❌ (image build/smoke; no scanner in workflows) | — | ❌ (public Dockerfile, no scan workflow) | ❌ (local Docker build recipe, no public scanner workflow) |
| Workflow `permissions:` minimum | ✅ (explicit workflow/job token permissions. Publish and upload jobs receive their required writes) | N/A (closed src) | ✅ (read-only by default; publish job opts into write) | ✅ (`contents: read`) | ✅ (`contents: read`) | ❌ | ⚠️ (one CI job read-only; release-wide contents write) | ❌ | ❌ | ⚠️ (wheel publisher grants `contents: write`; test job has no explicit minimum) |
| Third-party action SHA pinning | ✅ (third-party actions pinned to full SHAs. GitHub-owned actions use version tags) | N/A (closed src) | ❌ | ❌ | ❌ | ❌ | ⚠️ (meaning-vector checks pinned; other jobs use tags) | ❌ | ❌ | ❌ |
| npm package provenance | ✅ (trusted publishing with `npm publish --provenance`) | N/A (closed src) | N/A (Go) | ❌ | ❌ | N/A (Python) | ❌ | ❌ | ❌ | N/A (Python) |
| CycloneDX release SBOM (npm production graph) | ✅ (best-effort production lockfile asset on releases) | N/A (closed IDE distribution; no public npm release graph) | N/A (Go binary; no npm production graph) | ❌ (no generation in public workflows or package scripts) | ❌ (no generation in public workflows or package scripts) | N/A (Python, optional container SBOM guidance) | ❌ (none in public release workflow/assets) | ❌ (no generation or release assets) | ❌ (no SBOM in source, build scripts or GitHub releases) | N/A (Python wheels; no npm graph) |
| Secret/leak scanning | ✅ (GitHub secret scanning + push protection) | Unknown (closed build pipeline) | ✅ (pre-push + CI, v2.59.0) | ❌ (no public scan job; repo settings not exposed) | ❌ (no public scan job, repository settings not exposed) | ❌ (no public workflow or scanner configuration) | ❌ (no scan in public CI; GitHub settings unverified) | ❌ (no public CI, repository settings not exposed) | ❌ (no public scan configuration; GitHub settings unverified) | ❌ (no public scan job; repository settings unverified) |
| Parser fuzzing in CI | ❌ (gap → SEC-29) | Unknown (closed build pipeline) | ✅ (advisory three-parser job) | ❌ (bounded XML fixture tests) | ❌ (unit and protocol fixtures) | ❌ (no public tests or CI workflow) | ❌ (fixtures and tests; no fuzz job) | ❌ (no public CI or tests on main) | ❌ (Jest fixtures and manual agent self-test, no fuzz job) | ❌ (unit fixtures; no fuzz job) |
| `SECURITY.md` policy | ✅ | N/A (closed src) | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| Private Vulnerability Reporting | ✅ | ✅ (SAP Product Security Response Team) | ❌ | ❌ | ❌ | ❌ | ⚠️ (policy directs to GitHub advisory; anonymous intake unverified) | ❌ | ❌ (disabled in both repository APIs) | ❌ |

The best-effort CycloneDX asset covers the npm production lockfile. [SEC-22](../../docs_page/roadmap.md#sec-22) tracks Docker image, MCPB and executable SBOM coverage. The [artifact verification guide](../../docs_page/security-guide.md) describes the available checksums, provenance and signing status.

## 5. ABAP Read Operations

| Read Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|-------------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Programs (PROG) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ | ✅ | ✅ | N/A | ✅ | ✅ |
| Classes (CLAS) | ✅ | ✅ (file read and include symbols, v1.2) | ✅ | ✅ | ✅ | ✅ | ✅ | N/A | ✅ | ✅ (incl. locals, test) |
| Interfaces (INTF) | ✅ | ✅ (file read and include symbols, v1.2) | ✅ | ✅ | ✅ | ❌ | ✅ | N/A | ✅ | ✅ |
| Function modules (FUNC) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ | ❌ | ✅ | N/A | ✅ | ✅ (auto-group) |
| Function groups (FUGR) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ | ❌ | ✅ | N/A | ✅ (bulk) | ✅ |
| Includes (INCL) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ | ❌ | ✅ | N/A | ✅ | ✅ |
| CDS views (DDLS) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ (`GetCDSView`) | ✅ | ✅ | N/A | ✅ | ✅ |
| Behavior defs (BDEF) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ❌ | ✅ (`GetBehaviorDefinition`) | ✅ | ✅ | N/A | ✅ | ✅ |
| Service defs (SRVD) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ (`GetServiceDefinition`) | ✅ | ✅ | N/A | ✅ | ✅ |
| Service bindings (SRVB) | ✅ | ✅ (business-service list/info and binding actions) | ✅ | ✅ (`bindingDetails`) | ❌ | ✅ | ✅ | N/A | ✅ (`rap_binding_details`) | ✅ |
| Tables (DDIC) | ✅ | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ (table read with HTTP 404 structure fallback) | ⚠️ (type-specific legacy routes) | ✅ | N/A | ✅ | ✅ |
| Table contents | ✅ (native DDIC data preview, opt-in and data-scope gated) | ⚠️ (SQL Notebook in IDE) | ✅ | ✅ | ✅ (standard ADT preview, table-name constrained) | ❌ (unmerged data-preview PR #16) | ✅ (opt-in data tools) | N/A | ✅ | ✅ (freestyle SQL) |
| Packages (DEVC) | ✅ | ⚠️ (object search and package editor) | ✅ | ✅ | ✅ | ✅ | ✅ | N/A | ✅ | ✅ |
| Metadata ext (DDLX) | ✅ | ✅ (ADT repository file read, v1.2) | ❌ | ❌ | ❌ | ❌ | ✅ | N/A | ❌ | ✅ (native DDLX CLI) |
| Structures | ✅ (TABL structures + `SAPContext action=structure` include tree and append/extension discovery) | ✅ (ADT repository file read, v1.2) | ✅ | ✅ | ✅ | ❌ | ✅ | N/A | ❌ | ✅ |
| Domains | ✅ | ❌ | ❌ | ✅ | ⚠️ | ❌ | ✅ | N/A | ❌ | ✅ (native DOMA read) |
| Data elements | ✅ | ⚠️ (DTEL editor; MCP family coverage varies by backend) | ⚠️ (GetTypeInfo for DTEL) | ✅ | ⚠️ | ❌ | ✅ | N/A | ❌ | ✅ |
| Enhancements (BAdI/ENHO) | ✅ (`ENHO` BAdI and source plug-in reads, plus separate active `ENHS` BAdI spot reads) | ⚠️ (BAdI implementations and spots documented in IDE) | ✅ (named ENHO routes since v2.58.0) | ❌ | ❌ | ❌ | ✅ (`GetEnhancementImpl` on-prem and cloud since v25.0.0) | N/A | ❌ | ✅ (ENHS list and ENHO/BAdI tooling) |
| Authorization fields (AUTH) | ✅ (`GET /sap/bc/adt/aps/iam/auth/{name}`) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ✅ (`GET /sap/bc/adt/aps/iam/auth/{name}`) |
| Feature toggles (`FEATURE_TOGGLE`; deprecated alias `FTG2`) | ✅ (states only, `GET /sap/bc/adt/sfw/featuretoggles/{name}/states`; renamed from `FTG2` in audit Plan B) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ✅ (states + toggle/check/validate) |
| Source version history | ✅ (`VERSIONS` list + `VERSION_SOURCE` fetch via `GET {sourceUrl}/versions` Atom feed) | ⚠️ (IDE ABAP Timeline; transport diff in MCP) | ✅ (3 tools: list/compare/get) | ✅ (`revisions()` + `getObjectSource(url, {version})`) | ❌ | ❌ | ✅ (list, source, diff, and transport where SAP supplies it; v8.2–8.5) | N/A | ✅ (`abap_revisions` lists revisions) | ❌ |
| Transactions | ✅ | ⚠️ (TRAN editor documented in v1.2) | ✅ | ❌ | ✅ | ❌ | ✅ | N/A | ❌ | ✅ (TRAN/T read/create/activate) |
| Free SQL | ✅ (opt-in and SQL-scope gated) | ⚠️ (SQL Notebook in IDE; no public MCP SQL tool) | ✅ | ✅ | ❌ | ❌ | ✅ (disabled by default; explicit data opt-in) | N/A | ✅ | ✅ |
| Exact object-directory lookup | ✅ (`SAPSearch searchType=tadir_lookup`; ADT quick search, grouped by requested name) | ⚠️ (repository search and name/type to URI) | ⚠️ (exact indexed search; package inventory) | ⚠️ (`searchObject` quick search; no TADIR exact resolver) | ✅ (search) | ❌ | ✅ | N/A | ✅ | ✅ |
| System info / components | ✅ (`SYSTEM` and installed `COMPONENTS` reads) | ⚠️ (destination list; broader destination metadata planned) | ✅ | ❌ | ❌ | ❌ | ✅ | N/A | ❌ | ✅ |
| BOR business objects | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Messages (T100, `MSAG`; deprecated alias `MESSAGES`) | ✅ (read+write; canonical short type `MSAG` from audit Plan B) | ⚠️ (MSAG editor documented in v1.2) | ✅ | ❌ | ❌ | ❌ | ✅ (message-class and message reads/writes; v8.6.0+) | N/A | ❌ | ✅ (MSAG and individual messages) |
| Text elements | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ (read/write program, function group and class pools) | N/A | ❌ | ✅ (program/class text symbols) |
| Variants | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Structured class decomposition (metadata + includes) | ✅ | ✅ (list file URIs, read includes, document symbols) | ⚠️ (separate GetClassComponents/GetClassInclude) | ✅ (class metadata + include links; source is fetched separately) | ❌ | ❌ | ✅ (metadata, local includes, outline and source parts) | N/A | ⚠️ (metadata and class-local include reads via separate tools) | ✅ (locals, tests and macros) |
| Grep/regex search within source (SAPRead `grep`) | ✅ (matches +context, line numbers; method-annotated for CLAS; literal fallback) | ❌ | ✅ (GrepObject/GrepObjects) | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| GetProgFullCode (include traversal) | ✅ (`SAPRead expand_includes` for PROG, INCL and FUGR on premises. A shared bounded walker parses INCLUDE statements and reports omissions) | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ (`GetIncludesList` + per-include reads; wrapper removed) | N/A | ⚠️ (bulk discovered FUGR sources; no equivalent generic PROG traversal) | ❌ |
| SKTD (Knowledge Transfer Documents) | ✅ (SKTD/KTD Markdown, including populated node texts, writable-node index and short texts) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |

## 6. Write / CRUD Operations

| Write Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|--------------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Create objects | ✅ | ✅ (create, discover types and validate input) | ✅ | ✅ | ❌ | ✅ | ✅ | N/A | ✅ | ✅ |
| Update source | ✅ | ✅ (opt-in exact replacement via v1.2 file tool) | ✅ | ✅ | ❌ | ✅ | ✅ | N/A | ✅ | ✅ |
| Delete objects | ✅ | ❌ (October announcement lists deletion as future work) | ✅ | ✅ | ❌ | ❌ | ✅ | N/A | ✅ | ✅ (supported object families) |
| Dependency-aware DDLS CRUD guidance (update/activate/delete hints) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Activate | ✅ | ✅ (`abap_object_activate`) | ✅ | ✅ | ❌ | ✅ | ✅ | N/A | ✅ | ✅ |
| Batch activate | ✅ | ✅ (multi-object activation) | ✅ | ✅ | ❌ | ✅ (dependency retry, generation-only handling) | ✅ | N/A | ✅ (v2.0, Apr 2026) | ✅ (mass activation) |
| Lock/unlock | ✅ | Unknown (no documented generic MCP lock tools) | ✅ | ✅ | ❌ | ✅ | ✅ | N/A | ✅ | ✅ |
| EditSource (surgical) | ✅ (method and class-section edits, procedure edits/additions and exact text replacement) | ✅ (exact string replacement via `abap_object_edit_file`) | ✅ | ❌ | ❌ | ⚠️ (class method updates, limited contract) | ❌ | N/A | ✅ (method splice with CRLF and class-local includes) | ❌ |
| CloneObject | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Execute ABAP | ❌ (core. Named execution is a separately gated extension capability) | ❌ | ✅ | ✅ (`runClass`) | ❌ | ❌ | ✅ | N/A | ✅ | ✅ (`abap run`, `program execute`) |
| RAP CRUD (BDEF, SRVD, DDLX, SRVB) | ✅ (DDLS, DDLX, DCLS, BDEF, SRVD, SRVB write) | ⚠️ (generators, repository files and binding actions) | ⚠️ (BDEF/SRVD; SRVB create/publish; DDLX absent) | ❌ | ❌ | ✅ (BDEF, SRVD, SRVB) | ✅ (all incl. DDLX) | N/A | ⚠️ (BDEF create, SRVB details and publish/unpublish) | ✅ (native BDEF/SRVD/DDLX/SRVB lifecycle; SRVB publishes/unpublishes) |
| Domain write (DOMA) | ✅ | ❌ (classic DDIC, out of scope) | ⚠️ (create/activate; v2.59.0) | ⚠️ (generic create; dedicated property setter is open PR #25) | ❌ | ❌ | ✅ | N/A | ⚠️ (helper create; registration and lifecycle fixes proposed) | ⚠️ (writable ADT model in check-in, standalone domain command read-only) |
| Data element write (DTEL) | ✅ | ⚠️ (create/edit documented in IDE) | ⚠️ (create/activate; v2.59.0) | ⚠️ (generic create; dedicated property setter is open PR #25) | ❌ | ❌ | ✅ | N/A | ⚠️ (helper create; registration and lifecycle fixes proposed) | ✅ |
| Multi-object batch creation | ✅ (item-level package/transport overrides) | ⚠️ (native RAP generator) | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Deterministic RAP preflight (TABL/BDEF/DDLX/DDLS static checks) | ✅ (`src/adt/rap-preflight.ts`, default-on `preflightBeforeWrite` with per-call override) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| RAP behavior-pool handler scaffolding | ✅ (`SAPWrite action=scaffold_rap_handlers` dry-run/autoApply, native CLAS include writes, auto-creates missing `lhc_*` skeletons in CCIMP only — both DEFINITION + IMPLEMENTATION blocks per SAP-canonical layout, verified against demo `BP_DEMO_RAP_STRICT`) | ⚠️ (RAP generator; dedicated handler tool not documented) | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Generate Behavior Implementation (RAP one-shot) | ✅ (`SAPWrite action=generate_behavior_implementation` — auto-discover BDEF via rootEntityRef, scaffold all handlers in CCIMP, write under one lock, optionally activate; reliable equivalent of Eclipse ADT's Cmd+1 "Generate Behavior Implementation" quickfix without the broken server endpoint) | ⚠️ (RAP object generator; distinct behavior-only operation not documented) | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| AFF schema validation (pre-create) | ✅ (registered AFF types, including batch-create) | ⚠️ (AFF retrieval and separate creation validation) | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Type auto-mappings (CLAS→CLAS/OC) | ✅ | ✅ (Eclipse ADT) | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ✅ | ✅ (ADTObjectType) |
| Create test class | ✅ (whole CLAS `testclasses` write initializes a missing CCAU include) | ⚠️ (creation/generators) | ✅ | ⚠️ (`createTestInclude`) | ❌ | ✅ | ✅ | N/A | ✅ (abap_create_test_include) | ✅ (class write test_classes) |
| Table write (TABL) | ✅ (TABL/DT + TABL/DS subtype routing; #285 follow-up) | ⚠️ (IDE editor and generic repository edit capability) | ✅ | ✅ | ❌ | ❌ | ✅ | N/A | ✅ | ✅ |
| Package create (DEVC) | ✅ | ✅ (generic creation and package support) | ✅ | ✅ | ❌ | ❌ | ✅ | N/A | ✅ | ✅ |
| Service binding create (SRVB) | ✅ | ✅ (RAP generators; binding publish/unpublish actions) | ✅ (CreateObject) | ✅ (generic `createObject`; dedicated publish/unpublish) | ❌ | ✅ | ✅ | N/A | ❌ | ✅ |
| Message class write (MSAG) | ✅ | ⚠️ (create/edit documented in IDE) | ✅ (create and language-specific text update) | ⚠️ (generic create; no message-entry tool) | ❌ | ❌ | ✅ | N/A | ❌ | ✅ |
| DCL write (DCLS) | ✅ | ⚠️ | ❌ | ✅ (generic create + source write) | ❌ | ❌ | ❌ | N/A | ❌ | ✅ |
| SKTD write (Knowledge Transfer Docs) | ✅ (create and update Markdown, including multi-node routing and optional `shortTexts`. Update supports preview) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Server-driven objects (8.16+: DESD, EVTB, DTSC, CSNM, EVTO, COTA) | ✅ (discovery-gated read, create/update/delete and activation. Coverage varies by type and backend) | ⚠️ (selected IDE types, including DTSC; no all-type MCP qualification) | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Function group write (FUGR create / delete) | ✅ (issue #250; create+delete; package via packageRef) | ⚠️ (IDE create/edit, MCP deletion planned) | ✅ | ✅ (generic create/delete) | ❌ | ❌ | ✅ | N/A | ❌ | ✅ |
| Function module write (FUNC create / source-update / delete, + `processingType`/`updateTaskKind` for Remote-Enabled Modules and V1 update modules) | ✅ (issue #250 + PR #634; requires `group`; SAPGUI `*"…"*` parameter comment blocks auto-stripped on PUT; processing attributes applied by a follow-up locked metadata PUT — SAP ignores them on create — and readable back via `SAPRead includeSignature=true`) | ⚠️ (IDE create/edit; MCP deletion planned) | ⚠️ (create/update/delete; RFC-enabled create; V1 not established) | ⚠️ (generic create/update/delete with group; no dedicated processing or signature options) | ❌ | ❌ | ✅ (source-based signatures; SAP GUI comment-block refusal remains open #389) | N/A | ❌ | ⚠️ (no signature mgmt) |
| Function module signature management (structured `parameters` array — IMPORTING/EXPORTING/CHANGING/TABLES/EXCEPTIONS/RAISING) | ✅ (issue #252; `SAPWrite(type='FUNC', parameters=[…])` builds the source-based signature clause; `SAPRead(type='FUNC', includeSignature=true)` returns parsed JSON — verified live on a4h S/4HANA 2023 + NPL 7.50 SP02; closes fr0ster #77 parameter-loss class) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |

## 7. Code Intelligence

| Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|---------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Find definition | ✅ | ❌ (LSP-side, not MCP) | ✅ | ✅ | ❌ | ❌ | ❌ | N/A | ✅ (Apr 2026) | ❌ |
| Find references | ✅ | ❌ (LSP-side) | ✅ | ✅ | ❌ | ❌ | ✅ | N/A | ✅ | ✅ (where-used with scope) |
| Code completion | ✅ | ❌ (LSP-side) | ✅ | ✅ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Context compression | ✅ (SAPContext extracts compact dependency contracts and supports bounded depth) | ⚠️ (class/interface include outline) | ✅ (auto, 7-30x) | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Method-level surgery | ✅ (read or edit one global or local class method) | ⚠️ (document symbols and exact file replacement) | ✅ (95% reduction) | ❌ | ❌ | ❌ | ⚠️ (read parts of methods/events/routines; full-source writes) | N/A | ✅ (`abap_edit_method`) | ❌ |
| ABAP AST / parser | ✅ (embedded abaplint for local lint, source analysis and edits. Newer ABAP grammar coverage is limited) | ✅ (Eclipse ADT, IDE-side) | ✅ (native Go port) | ❌ | ❌ | ❌ | ✅ | N/A | ❌ | ❌ |
| Semantic analysis | ⚠️ (bounded static dependency and pre-write RAP/CDS checks) | ⚠️ (Eclipse, IDE-side) | ❌ | ❌ | ❌ | ❌ | ✅ | N/A | ❌ | ❌ |
| Call graph analysis | ❌ | ❌ | ✅ (5 tools) | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Type hierarchy | ✅ (data-gated `SAPNavigate hierarchy` via structured query or free SQL) | ⚠️ (LSP-side) | ✅ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| CDS dependencies | ✅ | ⚠️ (LSP-side) | ✅ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| CDS impact analysis (upstream+downstream) | ✅ (`SAPContext action=impact`, RAP-aware buckets) | ❌ | ✅ (GetCDSImpactAnalysis) | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| CDS sibling DDLS/DDLX consistency | ✅ (PR #177 2026-04-22 — detects asymmetric metadata-extension coverage across sibling variants in same package) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| DDIC structure hierarchy (includes/appends) | ✅ (`SAPContext action=structure`, `type=TABL`: recursive includes plus append/extension structures, with A4H 2025 where-used fallback) | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (`GetStructuresList` with append discovery) | N/A | ❌ | ❌ |

## 8. Code Quality

| Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|---------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Syntax check | ✅ | ✅ (`abap_object_check`, v1.2) | ✅ | ✅ | ❌ | ⚠️ (stored-source check, reported completion gaps) | ✅ | N/A | ✅ | ✅ |
| ATC checks | ✅ | ✅ (MCP ATC start/result since v1.1) | ✅ | ✅ | ❌ | ⚠️ (summary option, reported empty on failure) | ✅ (`RunATC`, findings and results by Display ID) | N/A | ✅ (severity grouping) | ✅ (checkstyle/codeclimate) |
| abaplint (local offline) | ✅ | ❌ (uses native ATC) | ✅ (native Go port, 8 rules) | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Unit tests | ✅ (harmless-only AUnit with coverage, JUnit output and CI checks) | ✅ (`abap_unit_run_tests`; coverage planned) | ✅ | ✅ | ❌ | ⚠️ (coverage option, reported false pass on fallback) | ✅ | N/A | ✅ (Apr 2026) | ✅ (coverage, JUnit4/Sonar results, JaCoCo coverage output) |
| CDS unit tests | ✅ (`generate-cds-unit-test` skill closes the loop: discover testable semantics → generate test class → `SAPWrite`/`SAPActivate` → run via `SAPDiagnose(unittest)`. On SAP_BASIS 8.16+ the discovery step uses SAP-native `SAPDiagnose(cds_testcases)` — CDS Test Double Framework, PR #351; older releases fall back to DDL semantic analysis) | ⚠️ (via run_unit_tests) | ❌ | ❌ | ❌ | ❌ | ✅ | N/A | ❌ | ❌ |
| API release state (clean core) | ✅ (read C0–C4 and release/revoke supported contracts with verified visibility) | ⚠️ (Eclipse, IDE-side) | ✅ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ✅ (DDL and SRVD state read/write) |
| Fix proposals | ✅ | ✅ (deterministic quick fixes and separate Joule AI fixes) | ❌ | ✅ | ❌ | ❌ | ❌ | N/A | ✅ (Apr 2026) | ❌ |
| PrettyPrint | ✅ | ⚠️ (IDE-side) | ✅ | ✅ | ❌ | ❌ | ❌ | N/A | ✅ (Apr 2026) | ❌ |
| Migration analysis | ⚠️ (workflow skills for ECC-to-S/4HANA migration, backed by ATC, usage and clean-core evidence) | ⚠️ (separate Joule and Custom Code Migration Agent workflow) | ❌ | ❌ | ❌ | ⚠️ (ADT request with demonstration fallback) | ❌ | N/A | ❌ | ❌ |

## 9. Transport / CTS

| Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|---------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| List transports | ✅ | ✅ (request lookup / validation) | ✅ | ✅ | ❌ | ✅ | ✅ | N/A | ✅ | ✅ (-r/-rr/-rrr detail) |
| Create transport | ✅ (Workbench K. Customizing W where organizer discovery supports it, verified on 7.58 and 8.16) | ✅ (`abap_transport_create_request`) | ✅ | ✅ | ❌ | ❌ | ✅ | N/A | ✅ (K/W and helper-backed T) | ✅ (5 types: K/W/T/S/R) |
| Release transport | ✅ (request/task release with bounded terminal-state evidence) | ⚠️ (Transport Organizer in IDE) | ✅ | ✅ | ❌ | ❌ | ❌ | N/A | ✅ | ✅ (recursive) |
| Recursive release | ✅ (tasks and parent request with terminal-state checks) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ✅ (recursive) |
| Delete transport | ✅ (recursive) | ❌ | ✅ (modifiable only) | ✅ (`transportDelete`) | ❌ | ❌ | ❌ | N/A | ✅ (`transport_delete`) | ✅ |
| Transport contents | ✅ (`get` includes tasks and objects. `list summary=false` includes object lists. `diff` adds bounded revision-based review) | ✅ (request lookup and unified source diff, v1.1) | ⚠️ (GetTransport returns objects/tasks; issue #393 on 7.50) | ✅ | ❌ | ❌ | ✅ (`GetTransport` / `ReadTransportObjects`, request or task) | N/A | ✅ | ✅ (-rrr objects) |
| Current object transport lock / assignment candidates | ✅ (`history` legacy action name; not complete history) | ❌ | ✅ (GetTransportInfo, transport choice) | ⚠️ (URI resolve only) | ❌ | ❌ | ❌ | N/A | ⚠️ (URI resolve only) | ❌ |
| Transport assign | ✅ (owner reassignment, optional recursive application to tasks) | ⚠️ (Transport Organizer in IDE) | ✅ (add/move entries via ZADT_VSP) | ❌ | ❌ | ❌ | ❌ | N/A | ✅ (object assignment, owner change, add user) | ✅ (reassign owner) |
| Transport gating | ✅ | ⚠️ (human-in-the-loop selection) | ✅ | ❌ | ❌ | ❌ | ✅ (`--allowed-requests`, v24.0.0) | N/A | ❌ | ❌ |
| Inactive objects list | ✅ (rich user/deleted/transport metadata + flat fallback) | ⚠️ (IDE-side) | ✅ | ✅ (`inactiveObjects`) | ❌ | ❌ | ✅ | N/A | ✅ (`abap_inactive_objects` plus release precheck) | ✅ |

## 10. Diagnostics & Runtime

| Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|---------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Short dumps (ST22) | ✅ (focused sections by default + `includeFullText` opt-in, PR #174) | ✅ (FQL feed query, v1.2) | ✅ | ✅ | ❌ | ❌ | ✅ | N/A | ✅ | ✅ (list and formatted detail) |
| ABAP profiler traces | ✅ (list, detail and statement reads. Capture requests can be started, listed and cancelled on supported backends) | ❌ (planned MCP read tool) | ✅ | ✅ | ❌ | ❌ | ✅ | N/A | ✅ (8 tools: list/params/config/hit-list/statements/db-access/delete×2) | ❌ |
| System messages (SM02) | ✅ (`SAPDiagnose action=system_messages`, ADT feed, PR #174 2026-04-21) | ✅ (FQL feed query, v1.2) | ❌ | ❌ | ❌ | ❌ | ✅ (v5.0.0) | N/A | ❌ | ❌ |
| Gateway error log (IWFND) | ✅ (`SAPDiagnose action=gateway_errors`, on-prem, list + detailUrl/id detail modes, PR #174 2026-04-21) | ✅ (FQL feed query, v1.2) | ❌ | ❌ | ❌ | ❌ | ✅ (v5.0.0, on-prem) | N/A | ❌ | ❌ |
| ADT feed reader (unified) | ✅ (dedicated dump, system-message and gateway-error reads, plus ABAP profiler diagnostics) | ✅ (feed query and schema tools, v1.2) | ❌ | ⚠️ (`feeds` lists feed definitions; `dumps` reads ST22; generic entry reader is library v10.1.0 only) | ❌ | ❌ | ✅ (v5.0.0, 5 types) | N/A | ❌ | ⚠️ (generic Atom listing and formatted dumps) |
| SQL traces | ⚠️ (ST05 read/arm/disarm and SAP analysis link. Cross Trace record reader is FEAT-09) | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| OData perf probe (sap-statistics) | ✅ (`SAPDiagnose action=odata_perf`, gw* timing split + routing verdict; verified 750/758/816) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| CDS Show-SQL (createstatements) | ✅ (`SAPDiagnose action=cds_sql`, native CREATE VIEW; verified 750/758/816) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| Authorization trace (SUAUTHVALTRC / STUSERTRACE) | ✅ (`SAPDiagnose action=authorization_trace`, on-prem, data-preview gated) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | N/A | ❌ | ❌ |
| ABAP debugger | ❌ | ⚠️ (Eclipse debugger, IDE-side, not MCP) | ✅ (native ADT/RFC routes; DAP and local UI) | ✅ | ❌ | ❌ | ✅ (v17.2.0) | N/A | ❌ | ❌ |
| AMDP/HANA debugger | ❌ | ⚠️ (Eclipse, IDE-side) | ✅ (7 tools) | ❌ | ❌ | ❌ | ✅ (7 tools, v17.2.0) | N/A | ❌ | ❌ |
| Execute with profiling | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | N/A | ❌ | ❌ |

## 11. Advanced Features

| Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|---------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Feature auto-detection | ✅ (8 probes + ADT discovery/MIME + standalone type-availability probe with multi-signal classifier, PR #163) | ⚠️ (ADT compatibility detection and generator/type/action listings) | ✅ | ⚠️ (raw ADT discovery/feature metadata tools; fixed tool catalog) | ❌ | ❌ | ⚠️ (configured system kind; discovery gates selected reads) | ❌ | ❌ | ✅ (ADT discovery/MIME) |
| Caching (SQLite) | ✅ | ⚠️ (SAP documents client cache; storage engine closed) | ✅ (opt-in response cache; memory or SQLite) | ❌ SQLite (bounded in-memory source/result snapshots) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| ETag source revalidation | ✅ (`If-None-Match`, active/inactive cache keys) | Unknown (closed cache implementation) | ❌ (caller digest conditional instead) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| UI5/Fiori BSP | ⚠️ (read-only: BSP list/browse/file read + `BSP_DEPLOY` metadata; no upload/write CRUD) | ❌ | ⚠️ (7 registered; write handlers present, live support varies) | ❌ | ❌ | ❌ | ❌ | ❌ | ⚠️ (BSP list/read/search and app-index metadata) | ✅ (OData upload/download) |
| abapGit/gCTS | ✅ (`SAPGit` gated abapGit lifecycle and gCTS reads) | ❌ (AFF file interface; no Git MCP tool documented) | ⚠️ (ZIP export/import; gCTS registration unreachable #410) | ✅ abapGit | ❌ | ❌ | ✅ (abapGit only, v24.2.0; on-prem/cloud) | N/A | ✅ (abapGit list/pull, despite gCTS labels) | ✅ (gCTS selective commit and local abapGit-format round-trip; native and optional helper-backed abapGit flows) |
| BTP Destination Service | ✅ | ❌ (IDE-managed projects or destinations) | ❌ | ❌ | ❌ | ❌ | ❌ (stdio named service-key destinations) | ✅ | ❌ | ❌ |
| Cloud Connector proxy | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Multi-system support | ⚠️ (experimental BTP pinned and aggregate reads. Exact-grant scoped writes on pinned strict-PP routes. Aggregate, Copilot and shared Basic routes are read-only) | ✅ (local IDE projects/destination list and allowlist) | ⚠️ (local profiles, target selected at startup) | ❌ | ❌ | ✅ (configured enterprise YAML targets) | ✅ (SAP URL and credentials per HTTP/SSE caller) | ❌ (fixed discovery and execution destinations, no target selection) | ✅ (SAP UI Landscape XML, Apr 2026) | ✅ (kubeconfig contexts) |
| OData bridge | ⚠️ (built-in service metadata, performance and FLP integrations plus policy-gated extension calls) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (V2/V4 catalog, metadata and entity CRUD) | ❌ | ✅ (BSP, FLP via OData) |
| Lua scripting engine | ❌ | ❌ | ✅ (50+ bindings) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| WASM-to-ABAP compiler | ❌ | ❌ | ❌ (moved to ABAPiti in v2.60.0) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| MCP client configurator | ❌ | N/A (IDE-embedded) | ❌ | ❌ | ❌ | ❌ | ✅ (11 clients) | ❌ | ❌ | ❌ |
| CLI mode (non-MCP) | ✅ (generic `call` and `tools`, named read/search/activate/SQL/syntax/AUnit/ATC/diff shortcuts, offline lint. Direct SAP calls use one Basic/cookie target) | ❌ (external CLIs connect to the IDE-hosted MCP server) | ✅ (native Cobra CLI for ADT, graph, diagnostics, CTS and more) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (43 groups, primary interface) |
| Health endpoint | ✅ (unauthenticated HTTP liveness, with multi-target registry status when enabled) | ❌ | ✅ (`/health` liveness) | ⚠️ (local MCP `healthcheck`; no HTTP listener) | ❌ | ⚠️ (Docker health script and cached MCP connection status) | ✅ (v4.3.0) | ✅ (`/health` HTTP route) | ✅ (public process health with runtime versions, separate SAP logon tool) | ❌ |
| RFC connectivity | ❌ (core; optional external local ADT-to-RFC bridge) | ✅ (IDE RFC SSO/password SAP connection) | ✅ (classic RFC; Windows SNC path optional) | ❌ | ❌ | ❌ | ✅ (sap-rfc-lite) | ❌ | ❌ | ✅ (PyRFC, optional) |
| MCPB one-click install | ✅ (release `.mcpb` asset, smoke-tested, unsigned) | ❌ (Marketplace VSIX and Eclipse ADT distribution) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (committed packages; older than current Dassian tools) | ❌ |
| Lock registry / recovery | ❌ | Unknown (closed lock implementation) | ❌ | ❌ | ❌ | ❌ | ✅ (stdio leftover sessions; explicit held HTTP state) | ❌ | ❌ | ❌ |
| Batch HTTP operations | ❌ (purpose-specific SAP batches for creation, activation, syntax and ATC) | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (core read envelopes, compact batches, selected native batches) | ❌ | ❌ | ❌ |
| RAG-optimized tool descriptions | ⚠️ (intent descriptions and routing guidance) | ⚠️ (SAP documents context and token optimization; no schema benchmark) | ❌ | ❌ | ❌ | ❌ | ✅ (semantic retrieval checks in CI) | ❌ | ❌ | ❌ |
| Embeddable server (library mode) | ❌ (public extension SDK only. Embeddable multi-tenant server API remains FEAT-59) | ❌ (documented distribution is Eclipse/VS Code ADT) | ❌ | ❌ | ❌ | ❌ | ✅ (`@mcp-abap-adt/lib` and `EmbeddableMcpServer`) | ❌ | ❌ | ❌ |
| Error intelligence (hints) | ✅ (typed SAP errors mapped to release-aware actions for locks, authorization, transport, activation, unsupported routes and response limits) | ⚠️ (ADT compatibility and error handling documented) | ❌ | ⚠️ (preserved SAP context and redaction, no ARC-1-style hints) | ❌ | ❌ | ✅ (typed SAP operation failures and authentication hints) | ⚠️ (entity/schema hints and typed operation errors) | ✅ (extensive) | ✅ (typed error hierarchy) |

## 12. Token Efficiency

Vibing-steampunk reports its schema estimates and class examples in its [tagged README](https://github.com/oisee/vibing-steampunk/blob/c10a25cae70a032b87daa7c96906d0ecd6b588a5/README.md). ARC-1 schema counts come from its own tool fixtures.

| Feature | ARC-1 | SAP ABAP MCP | vibing-steampunk | fr0ster | sapcli |
|---------|-------|---|-----------------|---------|--------|
| Schema token cost | ~232 (hyperfocused) / ~11.5K–18.8K (standard configurations, measured on main) | Not measured (34 public October IDs; exact live catalog not re-checked) | ~200 (hyperfocused) / ~14K (focused) / ~40K (expert) | Varies (287 core / 40 compact on-prem stdio with data off; tokens unmeasured) | N/A (CLI) |
| Context compression | ✅ (SAPContext extracts compact dependency contracts and supports bounded depth) | ⚠️ (class/interface include outline) | ✅ Auto-appended contracts (upstream reports 7–30× for class definitions) | ❌ | N/A |
| Method-level surgery | ✅ (read or edit one global or local class method) | ⚠️ (document symbols and exact file replacement) | ✅ (upstream reports 95% fewer tokens for a method edit versus a full-class round trip) | ⚠️ (read parts of methods/events/routines; full-source writes) | N/A |
| Hyperfocused mode (1 tool) | ✅ (~232 schema tokens on measured default) | ❌ | ✅ (~200 tokens) | ❌ | N/A |
| Compact/intent mode | ✅ (12 core intents, filtered by configuration, features and authorization) | ⚠️ (generic tool families; no alternate mode documented) | N/A | ✅ (40 on-prem stdio, data off) | N/A |

## 13. Testing & Quality

| Metric | ARC-1 | SAP ABAP MCP | vibing-steampunk | mcp-abap-abap-adt-api | mcp-abap-adt (mario) | AWS Accelerator | fr0ster | btp-odata-mcp | dassian-adt / abap-mcpb | sapcli |
|--------|-------|---|-----------------|----------------------|---------------------|-----------------|---------|---------------|------------------------|--------|
| Unit tests | 13,531 passing in 504 Vitest files (Node 24.11.1, main `46d969fb4`, 2026-12-01) | Unknown (closed build pipeline) | ✅ (Go unit tests; count configuration-dependent) | 12 Node test cases (mostly local HTTP/XML fixtures) | ✅ (Jest fixtures + node:test suites) | 0 | ✅ (`node:test`; Jest removed in v24.0.2) | 0 | 4 Jest unit-test files (Dassian main) | 158 `test/unit/test_*.py` modules |
| Integration tests | ✅ (on-prem CI integration/E2E. BTP smoke/integration suites run locally) | Unknown (closed build pipeline) | ✅ (live SAP suites; advisory emulator CI) | ✅ (local HTTP/XML and installed stdio tests; opt-in live read canary) | 12 live SAP cases (opt-in) | ❌ | ✅ | ❌ | ✅ (6 opt-in SAP integration files and 1-write-path E2E file) | ✅ (shell scripts) |
| CI/CD | ✅ (release-please + reliability telemetry) | Unknown (closed build pipeline) | ✅ (CI-built tag releases, checksums, -race, shuffled tests) | ✅ CI (Linux/Windows Node 22/24, packaged stdio, non-root Docker); no automated publication shown | ✅ (Node 22/24 checks, npm audit and Docker smoke) | ❌ | ✅ (build, type checks, tests, audit, semantic retrieval and release verification) | ❌ | ❌ | ✅ (Python 3.13 tests/lint, Codecov, rolling wheel) |
| Input validation | Zod v4 | Documented type and create-input validation | Custom | Zod v4 and generated pinned-library parameter contracts | Declared JSON Schema + manual checks | Pydantic | Zod v4 | Zod | Manual | argparse |
| Linter | Biome | N/A | golangci-lint (new correctness findings) | — | — | — | Biome | ESLint | — | pylint + flake8 + mypy |

---

## Adoption priorities

The [feature assessment](10-adoption-priorities.md) records the two December 1 selections that reached main on December 2. SAPContext prioritizes explicit dependency lookups within its existing budget, and SAPRead accepts `TYPE` or `TYPE/DG` for classic type-group declarations. The [idea roadmap](../../docs_page/roadmap.md) records the remaining candidates and the evidence each needs.

---

## Deployment and workflow comparison

ARC-1 can run locally or as a managed HTTP service. Administrators set package, transport, data,
and action limits. BTP routes support per-user SAP access, with selected mutations on pinned
principal-propagation routes and read-only access on aggregate and shared-Basic routes.
[Deployment](../../docs_page/btp-overview.md) · [Pinned writes](../../docs_page/multi-target-writes.md)

Vibing-steampunk v2.62.1 spans a native CLI, three MCP modes, and optional runtime tooling.
fr0ster v26.0.0 offers separate core and compact servers, read-only builds, partial source
navigation, read batches, and package-oriented abapGit.
[Vibing-steampunk](01-vibing-steampunk.md) · [fr0ster](05-fr0ster-mcp-abap-adt.md)

SAP's server runs inside Eclipse and VS Code. Its 1.2 tool family documents repository file reads,
opt-in edits, object checks, AFF retrieval, ATC exemptions, and feed queries. Availability depends
on backend release and destination. [SAP ADT MCP](J4D/02-sap-abap-mcp-server-vscode.md)

The Mario wrappers focus on stdio, Dassian exposes a desktop bundle and a hosted OAuth route,
sapcli supports ADT automation from the command line, and the BTP bridge discovers and calls
OData V2 and V4 services. [Project index](README.md)

---

## Update History

| Date | Update |
|------|--------|
| 2026-12-01 | Feature and infrastructure refresh across the comparison index. Updated upstream trackers and the ARC-1 column, verified current release counts, and documented SAP ADT 1.2, fr0ster v26, the AWS successor, and sapcli's rolling wheel. |
| 2026-11-24 | Infra-focused scan of all seven tracked projects: added standalone-executable, Kerberos/SNC, expected-target-pin, secret-scan and parser-fuzzing rows; marked AWS Accelerator deprecated; refreshed activity; ARC-1 SAML ⚠️ (experimental bearer issuer) and MCPB ✅. Proposed the expected-target check and generated parser tests, now tracked as SEC-28 and SEC-29. |
| 2026-06-26 | Covered table include and append context, BSP reads, MCP OAuth, RAP preflight and dry-run support. |
| 2026-06-24 | Reviewed fr0ster v7.2.1 and sapcli, including HTTP host validation and CDS API release workflows. |
| 2026-06-05 | Added the "SAP ABAP MCP" column for SAP's official `SAPSE.adt-vscode` bundled ABAP MCP server: headless Eclipse/Equinox + Anthropic MCP Java SDK 1.0.1, localhost Streamable HTTP on port 2236, static bearer token, 14 built-in tools plus dynamic backend IDE Actions, ABAP Cloud/RAP-generation scope, disabled by default, part of Joule for Developers, GA Q2 2026. Detailed teardown: [J4D/02-sap-abap-mcp-server-vscode.md](J4D/02-sap-abap-mcp-server-vscode.md). |
