# ARC-1 Idea Roadmap

**Last reviewed:** 2026-12-01

This page is ARC-1's idea parking lot. It records worthwhile work that is **not implemented now** so
it does not disappear, but it is not a delivery schedule and it does not answer "what should we do
next?". Listing an idea does not promise that it will be built.

The page deliberately contains no completed section. When an idea ships, is rejected, or is fully
subsumed by another capability, remove it from this page. Git history remains the archive.

## How to use this page

- Search by ID, category, or keyword before opening an issue or starting design work.
- Read an item's status and resume trigger before investing in it.
- Revalidate the current product, SAP endpoints, MCP specification, and linked evidence before
  implementation. A parked idea can become obsolete.
- Keep one row and one detail section per independently useful outcome. Avoid umbrella entries.
- Update priority, effort, category, status, and evidence when new information changes the idea.

### Keep it current with every change

Contributors and coding agents check this page before starting and before finishing a change,
including fixes, documentation, refactors, and research. Update the roadmap in the same PR:

- **New work to do later:** add a focused idea with the missing outcome, evidence or PR links,
  priority, effort, category, status, and the condition for resuming it. Reuse an existing item
  when it covers the same outcome; check Git history before allocating an unused ID.
- **Partly done:** describe only the remaining work and reassess the labels in both the overview
  and details.
- **Done:** remove the overview row and detail section once the outcome is implemented and
  verified. Keep release history in [Release Notes](release-notes.md).
- **PR closed without implementation:** keep the unfinished idea and its PR links.

Record the affected IDs in the PR description, or write "No roadmap impact" after checking.
The PR template includes this check; unrelated changes do not require a roadmap edit.

### Labels

Priorities express potential value or urgency, **not execution order**:

| Priority | Meaning |
|---|---|
| **P1** | Important strategic, security, or compatibility gap; review regularly |
| **P2** | Material improvement with an acceptable workaround or partial coverage today |
| **P3** | Speculative, niche, or blocked idea; retain until its explicit trigger occurs |

Effort is a rough end-to-end estimate including research, implementation, tests, documentation, and
review: **XS** (hours), **S** (1–2 days), **M** (3–5 days), **L** (1–2 weeks), **XL** (2–4 weeks).
It is not a commitment.

| Status | Meaning |
|---|---|
| **Ready** | The gap and a credible implementation direction are understood |
| **Needs research** | The outcome is useful, but the contract or design is not sufficiently proven |
| **Blocked** | A named external or technical prerequisite is missing |
| **Revisit on trigger** | Do not invest until the item states what changed |
| **Contributor-driven** | Useful bounded work that can proceed when someone supplies the missing evidence |
| **Parked proposal** | Substantial prior work exists, but it needs a fresh decision and review before revival |

## At a glance

The table is grouped by category so it can be scanned as an idea inventory without implying a work
sequence.

| ID | Idea | Priority | Effort | Status | Category |
|---|---|---:|---:|---|---|
| [ARCH-01](#arch-01) | Discovery-driven endpoint routing | P1 | M | Needs research | Architecture |
| [ARCH-02](#arch-02) | Server-driven source-state version verification | P3 | S | Ready | Architecture |
| [FEAT-59](#feat-59) | Stable API for isolated tenants in embedded hosts | P3 | L | Revisit on trigger | Architecture |
| [FEAT-93](#feat-93) | Broader pinned PP mutation capabilities | P2 | L | Implementing (ADR-0011) | Architecture |
| [SEC-16](#sec-16) | Client ID Metadata Documents (CIMD / SEP-991) | P2 | L | Revisit on trigger | Auth / Compatibility |
| [COMPAT-29](#compat-29) | Microsoft Entra's MCP sign-in address in OIDC mode | P2 | S | Needs research | Auth / Compatibility |
| [SEC-15](#sec-15) | Durable DCR signing-key lifecycle | P2 | L | Needs research | Auth / Operations |
| [COMPAT-06](#compat-06) | Outbound proxy policy beyond the direct SAP client | P2 | M | Needs research | Compatibility |
| [COMPAT-07](#compat-07) | CDS view-entity replacement lineage | P2 | S | Needs research | Compatibility |
| [COMPAT-26](#compat-26) | CDS join-result wrapper lineage | P3 | S | Needs research | Compatibility |
| [COMPAT-27](#compat-27) | Prove DCL predicate lineage under the data-source blocklist | P2 | M | Needs research | Compatibility |
| [COMPAT-28](#compat-28) | Prove extended CDS view lineage under the data-source blocklist | P2 | M | Needs research | Compatibility |
| [COMPAT-16](#compat-16) | API-release directory cleanup | P2 | S | Needs research | Compatibility |
| [COMPAT-17](#compat-17) | Direct package browser release coverage | P2 | S | Needs research | Compatibility |
| [COMPAT-18](#compat-18) | Remaining cached source and metadata misses on 7.50 | P2 | S | Needs research | Compatibility |
| [COMPAT-19](#compat-19) | Remaining BTP IDE navigation qualification | P1 | S | Needs environment | Compatibility |
| [COMPAT-20](#compat-20) | Canonical ADT editor identity for AI edits | P2 | M | Needs research | Compatibility |
| [COMPAT-21](#compat-21) | Eclipse Copilot links and exact project selection | P2 | M | Needs research | Compatibility |
| [COMPAT-12](#compat-12) | Deletion with another user's text draft | P3 | S | Needs research | Compatibility |
| [COMPAT-15](#compat-15) | Empty inactive text-pool recovery | P2 | M | Needs research | Compatibility |
| [SEC-14](#sec-14) | DNS rebinding and Host-header hardening | P3 | M | Revisit on trigger | Security |
| [SEC-17](#sec-17) | Qualify additional abapGit credential echo formats | P3 | M | Revisit on trigger | Security |
| [SEC-18](#sec-18) | Implicit data reads by SQL and CDS functions | P2 | M | Needs research | Security |
| [SEC-29](#sec-29) | Fuzz SAP response parsers | P3 | S | Needs research | Security |
| [SEC-20](#sec-20) | Require dependency and CodeQL security checks on `main` | P1 | XS | Ready | Security |
| [SEC-21](#sec-21) | Socket policy calibration | P3 | S | Revisit on trigger | Security |
| [SEC-22](#sec-22) | SBOMs for the Docker image, MCPB bundle and executables | P3 | S | Revisit on trigger | Security |
| [SEC-28](#sec-28) | Expected SAP target pin (system, client, user) | P3 | S | Needs research | Security |
| [SEC-19](#sec-19) | Registered agent identity and downstream tool scopes | P2 | L | Needs research | Auth / Security |
| [SEC-23](#sec-23) | Local SAML bearer: wider validation | P2 | M | Experimental | Auth / Security |
| [SEC-30](#sec-30) | Client certificates for the standalone server's direct SAP HTTPS | P3 | M | Revisit on trigger | Auth / Security |
| [SEC-24](#sec-24) | Certificate pinning for direct SAP connections | P3 | M | Revisit on trigger | Security |
| [SEC-25](#sec-25) | Per-user package list for OIDC identities | P3 | M | Revisit on trigger | Auth / Security |
| [SEC-26](#sec-26) | Per-user action restrictions from an XSUAA attribute | P2 | M | Needs research | Auth / Security |
| [SEC-27](#sec-27) | Tool descriptions that show the caller's package list | P3 | S | Revisit on trigger | Auth / Security |
| [COMPAT-22](#compat-22) | Integration Suite remote MCP discovery and cross-user validation | P2 | M | Needs research | Compatibility |
| [COMPAT-24](#compat-24) | Uniform not-found for reads of deleted objects | P3 | S | Needs research | Compatibility |
| [FEAT-03](#feat-03) | Enhancement authoring beyond BAdI implementations | P2 | L | Needs research | ABAP authoring |
| [FEAT-85](#feat-85) | Set the ABAP language version of packages and objects | P1 | M | Needs research | ABAP authoring |
| [FEAT-108](#feat-108) | Create RAP service definition extensions | P2 | M | Needs research | ABAP authoring |
| [FEAT-101](#feat-101) | Business configuration generator (`smbc`): 7.58 and BTP runs | P2 | S | Needs research | ABAP authoring |
| [FEAT-102](#feat-102) | Generator listing and further SAP generators | P3 | M | Needs research | ABAP authoring |
| [FEAT-05](#feat-05) | Safe rename and extract refactorings | P3 | L | Needs research | Developer workflow |
| [FEAT-21](#feat-21) | ABAP F1 documentation | P3 | S | Needs research | Developer workflow |
| [FEAT-106](#feat-106) | Search text in one BSP application | P2 | S | Needs research | Developer workflow |
| [FEAT-30](#feat-30) | ABAP cleaner integration | P3 | L | Revisit on trigger | Developer workflow |
| [FEAT-66](#feat-66) | Interactive confirmation for destructive actions | P3 | L | Blocked | Safety / UX |
| [FEAT-75](#feat-75) | Delete mutually-referencing objects as one set | P2 | S | Ready | Developer workflow |
| [FEAT-76](#feat-76) | Parameterized extension service calls | P2 | M | Needs research | Integration |
| [FEAT-77](#feat-77) | Verified read-only POST operations for extensions | P2 | M | Needs research | Integration |
| [FEAT-22](#feat-22) | Safe gCTS mutation workflows | P3 | L | Needs research | Integration |
| [FEAT-107](#feat-107) | Preview a serialized abapGit file before push | P2 | M | Needs research | Integration |
| [FEAT-34](#feat-34) | Translation workflows beyond text symbols | P3 | L | Needs research | Localization |
| [FEAT-62](#feat-62) | Transaction definition authoring | P3 | M | Blocked | Object coverage |
| [FEAT-70](#feat-70) | Additional table technical settings | P3 | S | Needs research | Object coverage |
| [FEAT-72](#feat-72) | CDS index drafts, lifecycle and XINX reads | P3 | M | Blocked | Object coverage |
| [FEAT-73](#feat-73) | Additional server-driven object types | P3 | S | Needs research | Object coverage |
| [FEAT-99](#feat-99) | Schema check for remaining JSON server-driven types | P3 | S | Needs research | Object coverage |
| [FEAT-109](#feat-109) | IAM publication and additional authoring coverage | P3 | M | Needs research | Object coverage |
| [FEAT-100](#feat-100) | Value helps for API packages and assignments | P3 | S | Needs research | Object coverage |
| [FEAT-78](#feat-78) | Preserve and edit table type definitions | P2 | M | Needs research | Object coverage |
| [FEAT-09](#feat-09) | Cross Trace result reader | P2 | M | Needs research | Diagnostics |
| [FEAT-69](#feat-69) | Wider syntax-batch qualification | P3 | S | Needs research | Diagnostics |
| [FEAT-105](#feat-105) | Caller-named main program for include syntax checks | P3 | S | Revisit on trigger | Diagnostics |
| [FEAT-110](#feat-110) | Request an ATC exemption for one finding | P3 | S | Revisit on trigger | Diagnostics |
| [FEAT-71](#feat-71) | Dictionary activation log | P3 | M | Needs research | Diagnostics |
| [FEAT-91](#feat-91) | Validate the legacy dump user filter | P2 | S | Needs research | Diagnostics |
| [FEAT-74](#feat-74) | Qualify dump-filter matching | P2 | S | Needs research | Diagnostics |
| [FEAT-94](#feat-94) | Verify the dump feed window on more releases | P3 | S | Needs environment | Diagnostics |
| [FEAT-50](#feat-50) | ADT type-probe fixture coverage | P3 | XS each | Contributor-driven | Diagnostics |
| [FEAT-32](#feat-32) | Stable data-preview pagination | P3 | M | Needs research | Data access |
| [FEAT-86](#feat-86) | Additional stored-text profiles and persistence | P3 | M | Needs research | Data access |
| [FEAT-87](#feat-87) | Preserve repeated spaces in general data queries | P2 | S | Needs research | Data access |
| [FEAT-88](#feat-88) | Application-log discovery and wider qualification | P3 | M | Needs research | Data access |
| [FEAT-89](#feat-89) | Additional typed data-cluster use cases | P3 | M | Needs research | Data access |
| [FEAT-95](#feat-95) | Retire the TABLE_CONTENTS sqlFilter | P3 | S | Needs research | Data access |
| [FEAT-98](#feat-98) | Native CDS preview route | P3 | S | Revisit on trigger | Data access |
| [FEAT-90](#feat-90) | Historical transport scope beyond source | P2 | M | Needs research | Developer workflow |
| [FEAT-36](#feat-36) | Type information | P3 | S | Blocked | Code intelligence |
| [FEAT-79](#feat-79) | DDIC-aware dependency context | P2 | M | Needs research | Code intelligence |
| [FEAT-96](#feat-96) | Bounded class overview and large-read policy | P2 | M | Needs research | Code intelligence |
| [FEAT-97](#feat-97) | Complete SHLP definitions and effective appends | P3 | M | Needs research | Object coverage |
| [FEAT-42](#feat-42) | Additional CI output formats | P3 | XS | Revisit on trigger | CI |
| [OPS-02](#ops-02) | Bounded deep health check | P3 | S | Needs research | Operations |
| [OPS-05](#ops-05) | SAP Cloud Logging and OpenTelemetry | P2 | L | Revisit on trigger | Operations |
| [OPS-06](#ops-06) | Per-user SAP session reuse beyond single-target Cloud Connector PP | P2 | M | Needs research | Operations |
| [OPS-07](#ops-07) | Signed single-file executables | P3 | M | Revisit on trigger | Operations |
| [OPS-08](#ops-08) | SAP outage isolation and queue deadlines | P2 | M | Needs research | Operations |
| [FEAT-07](#feat-07) | Native TLS listener | P3 | M | Revisit on trigger | Operations |
| [DOC-02](#doc-02) | Basis administrator handbook | P2 | M | Ready | Documentation |

## Architecture

<a id="arch-01"></a>
### ARCH-01 — Discovery-driven endpoint routing

- **Priority / effort / status:** P1 / M / Needs research
- **Category:** Architecture

**Idea.** Use ADT discovery to choose read endpoints where SAP supports more than one route.

**Why it remains.** Ordinary single-identity TABL source reads now use the advertised legacy
structures service when it matches the SAP_BASIS 750 SP02 discovery contract. DOMA, DDLX, BDEF and
SRVB still use their native collection paths. ENHO has subtype-specific readers and release
protections. Further routing changes need evidence of a compatible alternative or a misroute.

**Resume with.** Revisit the remaining families when a concrete misroute and its safe native
alternative are confirmed. Keep the existing behavior when discovery is unavailable and verify the
alternative under the calling SAP identity on at least two releases.
See [the original routing plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-05-08-discovery-driven-endpoint-routing.md).

<a id="arch-02"></a>
### ARCH-02 — Server-driven source-state version verification

- **Priority / effort / status:** P3 / S / Ready
- **Category:** Architecture

**Remaining gap.** `SAPDiagnose object_state` refuses DRTY. On SAP_BASIS 758 and 816, metadata
identified active-only, inactive-only and divergent states. Equal hashes also occurred with two
confirmed versions. Activating a draft between metadata and source caused source substitution.
Replaying SAP's unquoted ETag in `If-Match` still returned the substituted source. Quoted tags
were untested. See the
[DRTY qualification](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-drty-object-state-qualification.md).

**Resume with.** Start with DRTY. Reuse the explicit version metadata check and bracket source
reads with metadata to detect a changed version or metadata ETag. Report missing versions only
when metadata supports absence. Preserve source ETags, UTF-8 byte lengths and hashes, and
document the limits of separate GETs. Qualify other types before enabling them. See the
[routing evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/completed/2026-09-25-server-driven-generic-routing.md).

<a id="feat-59"></a>
### FEAT-59 — Stable API for isolated tenants in embedded hosts

- **Priority / effort / status:** P3 / L / Revisit on trigger
- **Category:** Architecture

**Remaining gap.** Hosts that serve multiple tenants need a stable contract for isolating
configuration, SAP sessions and audit context across tenants, including during upgrades.
The experimental [`arc-1/embed` API](deployment.md#embedded-in-a-nodejs-host-experimental)
provides one read-only host per SAP system with each user's own headers or client certificate
([#1321](https://github.com/arc-mcp/arc-1/issues/1321)).

**Resume when.** A team using the read-only API can describe a tenant lifecycle or upgrade
requirement it cannot meet with separate hosts. Evaluate writes, shared accounts, data preview
and free SQL in separate proposals, as [agreed in #1321](https://github.com/arc-mcp/arc-1/issues/1321#issuecomment-7476205286).

<a id="feat-93"></a>
### FEAT-93 — Broader pinned PP mutation capabilities

- **Priority / effort / status:** P2 / L / Implementing (ADR-0011)
- **Category:** Architecture

**Remaining gap.** PR [#1080](https://github.com/arc-mcp/arc-1/pull/1080) shipped the scoped
CLAS/INTF contract (ADR-0010). [ADR-0011](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0011-broader-pinned-pp-mutations.md)
replaces the per-resource adapter design of draft PR
[#1142](https://github.com/arc-mcp/arc-1/pull/1142) with the single-target handlers plus six
multi-target controls.

- **Done (PR 1 of its [plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-11-12-pinned-writes-shared-handlers.md)):**
  every `SAPWrite` action except `edit_content`, and `SAPActivate activate`, CLAS/INTF included;
  the ADR-0010 adapter is removed. Three live runs on A4H 758 (Cloud Connector PP) found and
  confirmed fixes for four defects; the last run passed 14 of 15 items. Package refusals held live
  with asymmetric lists.
- **Still open:** preaudit expansion, which SAP never produced in seven fixtures (unit tests only).
- **Later, each with its own admission keys, tests and live evidence:** package and CTS management
  (`checkTransport` made dual; body-carried requests in `refactoring.ts`/`transport.ts`), SRVB
  publication, and — only on request — quickfix, formatter settings, profiler trace and FLP.
- **Excluded:** Git, custom plugins and aggregate/Copilot/Basic writes.

**Resume when.** The owner requests a later PR, or a fixture reproduces preaudit expansion live. Do not add per-resource adapters, a duplicate write switch, or per-type allowlists; a
type that cannot resolve its package or carries its request outside `corrNr` is refused at admission.
The entry stays open until the expanded scope is implemented and verified live.

**Prior work.** [#906](https://github.com/arc-mcp/arc-1/pull/906), the
[alternatives assessment](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-22-multi-target-write-strategy.md)
and [V2 roadmap](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/multi-target-v2-roadmap.md)
remain design history; revalidate older gap statements against the current scoped implementation.

## Authentication, compatibility, and security

<a id="sec-16"></a>
### SEC-16 — Client ID Metadata Documents (CIMD / SEP-991)

- **Priority / effort / status:** P2 / L / Revisit on trigger
- **Category:** Auth / Compatibility

**Idea.** In XSUAA mode, let OAuth clients identify themselves with an HTTPS metadata-document URL
next to Dynamic Client Registration (DCR). Default-off, with one setting: the client hosts ARC-1 may
fetch documents from. In OIDC mode the identity provider does this work; see
[COMPAT-29](#compat-29) for Entra.

**Why it can wait.** MCP 2026-07-28 deprecated DCR, but only a revision released on or after
2027-07-28 may remove it. On the current release cycle that is September 2027. Claude, VS Code,
ChatGPT, and Codex support CIMD and still support DCR. Copilot Studio, Cursor, and SAP Integration
Suite document only DCR or a preconfigured client, so DCR stays in any case. CIMD itself is still an
IETF draft: MCP 2026-07-28 refers to version 00, the draft of the next MCP release (planned for
2027-03-30) to version 03.

**Resume when.** A supported client drops DCR, a deployment needs CIMD, or the March 2027 MCP release
is published. Finish before the first MCP revision that removes DCR.

**Remaining work.**

1. Move ARC-1 to `@arc-mcp/xsuaa-auth` 2.0, on which the CIMD draft is built. 2.0 adds `iss` to
   sign-in responses. Behind a path prefix, ARC-1 publishes its issuer with a trailing slash and 2.0
   sends `iss` without one, so a client that follows the MCP specification refuses the sign-in.
   ARC-1's unit tests do not catch this.
2. Bring xsuaa-auth PR #124 to version 03. On 2026-12-22 it accepted the published documents of
   Claude, Claude Code, VS Code, and Codex. It refused ChatGPT, because it ignores
   `token_endpoint_auth_methods_supported`, and GitHub Copilot desktop, because one custom-scheme
   redirect URI rejects the whole document. It also caches failures, which the standard forbids.
3. Review the outbound fetch, which an unauthenticated caller can trigger through `/authorize`.
4. Add ARC-1's setting and metadata flag, then sign in with real CIMD and DCR clients, at the root
   and behind a path prefix.

**Evidence.**

- [xsuaa-auth PR #124 — current implementation](https://github.com/arc-mcp/xsuaa-auth/pull/124),
  which replaces [xsuaa-auth PR #57](https://github.com/arc-mcp/xsuaa-auth/pull/57)
- [arc-1 PR #711 — threat model and architecture research](https://github.com/arc-mcp/arc-1/pull/711)
- [arc-1 PR #712 — earlier ARC-1 wiring](https://github.com/arc-mcp/arc-1/pull/712); rebuild it on
  the then-current `main` instead of rebasing
- [MCP deprecated features](https://modelcontextprotocol.io/specification/2026-07-28/deprecated),
  [MCP roadmap](https://modelcontextprotocol.io/development/roadmap), and
  [IETF CIMD draft 03](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-client-id-metadata-document-03)

Closing those pull requests does not close this idea.

<a id="compat-29"></a>
### COMPAT-29 — Microsoft Entra's MCP sign-in address in OIDC mode

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Auth / Compatibility

**Idea.** Let an OIDC deployment send clients to a sign-in address that differs from the token
issuer. Microsoft recommends its `…/oauth21/2026-08` endpoints for MCP clients and servers. They also
offer CIMD as a preview, so clients such as Claude and Codex need no app registration of their own.

**Gap.** ARC-1 uses `SAP_OIDC_ISSUER` both to check tokens and to tell clients where to sign in, but
Entra access tokens keep the `…/v2.0` issuer. With `…/v2.0`, clients reach the endpoints behind the
documented [`AADSTS9010010` failure](oauth-jwt-setup.md#microsoft-entra-id-caveat-aadsts9010010). With
`…/oauth21/2026-08`, ARC-1 answers valid tokens with `401`. Checked on 2026-12-22 with a local
stand-in, not with a real tenant.

**Next step.** Sign in with Claude through a real tenant. Entra's guide sets the app identifier to
ARC-1's public `/mcp` URL, and Entra allows such identifiers only on a domain verified in the tenant,
so a default BTP address may not qualify. If the sign-in works, add one optional setting for the
advertised address that defaults to `SAP_OIDC_ISSUER`.

**Evidence.** [Entra guide for MCP servers](https://learn.microsoft.com/en-us/entra/agent-id/secure-mcp-server-with-entra-id),
[Entra protocol versions](https://learn.microsoft.com/en-us/entra/identity-platform/oauth-oidc-protocol-versions),
[app identifier rules](https://learn.microsoft.com/en-us/entra/identity-platform/identifier-uri-restrictions),
and [#630](https://github.com/arc-mcp/arc-1/issues/630).

<a id="sec-15"></a>
### SEC-15 — Durable DCR signing-key lifecycle

- **Priority / effort / status:** P2 / L / Needs research
- **Category:** Auth / Operations

**Idea.** Give self-hosted and Cloud Foundry deployments an explicit, durable lifecycle for the
HMAC key behind stateless DCR client identifiers, including rotation and multi-instance behavior.

**Why it remains.** `ARC1_DCR_SIGNING_SECRET` solves stable redeploys when operators manage it, but
automatic generation, storage, and safe rotation remain deployment-specific. CIMD may materially
reduce the DCR population, so the remaining problem should be measured before adding a secret
service.

**Resume when.** We know which supported deployments still require durable DCR and can specify
rotation overlap, failure behavior, and an operator-owned secret store. See
[the research note](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-07-31-durable-dcr-signing-key-lifecycle.md)
and
[PR #607](https://github.com/arc-mcp/arc-1/pull/607).

<a id="compat-06"></a>
### COMPAT-06 — Outbound proxy policy beyond the direct SAP client

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Compatibility

**Idea.** Identify which separately constructed outbound clients need environment proxy support,
and define the routing and trust policy for each.

**Why it remains.** The direct SAP client uses the standard proxy variables for built-in ADT
operations, extension `ctx.http` calls, and manifest requests. ADT requests that authenticate per
user or with a BTP service key, identity provider requests, audit delivery, browser discovery, and
HTTP clients created by extensions have their own routing.
[Direct SAP client proxy configuration](configuration-reference.md#tls-proxy-notes)

**Resume when.** A deployment can reproduce a failure on a specific outbound client. Qualify its
redirects, TLS, and `NO_PROXY` behavior, including OAuth metadata where relevant. Keep Destination
Service and Cloud Connector routing isolated. [Original direct ADT plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/http-forward-proxy-env-support.md)

<a id="compat-07"></a>
### COMPAT-07 — CDS view-entity replacement lineage

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Compatibility

**Remaining gap.** [#848](https://github.com/arc-mcp/arc-1/pull/848) maps DDIC-based replacement
SQL views through `DDLDEPENDENCY OBJECTTYPE=VIEW`. SAP also permits CDS view-entity replacements;
these remain unmapped and fail closed.

Direct CDS view entities and transactional projection views are handled by the graph traversal
after [#912](https://github.com/arc-mcp/arc-1/issues/912). Read-only checks on 758 SP02 and 816 SP01
found two active table replacements per system, both classic. Since both CDS forms have a `STOB`
row, a view-entity mapping needs independent proof of the target kind. SAP activation code
corroborates the entity-name form. See the [catalog evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-compat-07-replacement-catalog.md).

**Resume with.** A live table using a CDS view-entity replacement, verified `VIEWREF`/`STOB` identities,
and graph-alias/blocklist regressions before broadening the catalog join.

<a id="compat-26"></a>
### COMPAT-26 — CDS join-result wrapper lineage

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Compatibility

**Remaining gap.** With the experimental data-source blocklist active, a CDS dependency graph that
contains a `TYPE=RESULT` node is denied as an unsupported kind. SAP emits this anonymous wrapper
around a joined view and the association targets read through it; `/SSB/CORE_DD_TILE` has one on
758 and 816. See the
[capture notes](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-cds-set-operation-lineage.md#remaining-unsupported-shape).

**Resume with.** A user report, or captures showing which relations and contents the wrapper can
have. Validate its exact shape as for set operands, pass its sources into the normal checks, and
keep unknown kinds fail-closed.

<a id="compat-27"></a>
### COMPAT-27 — Prove DCL predicate lineage under the data-source blocklist

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Compatibility

**Remaining gap.** The active blocklist refuses access-controlled CDS views. SAP's SQL dependency
graph identifies a DCL object but can omit association targets and user-defined aspect sources
used by its predicate. Allowing such views on graph lineage alone can expose a blocked source
through result-row presence. The fail-closed refusal protects the boundary but limits standard
view usability.

**Resume with.** Capture active DCL source and association/aspect resolution on representative
750/758/816 systems. Prove every predicate source and its nested lineage before permitting a
view; keep incomplete DCL metadata fail-closed.

<a id="compat-28"></a>
### COMPAT-28 — Prove extended CDS view lineage under the data-source blocklist

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Compatibility

**Remaining gap.** The active blocklist refuses a CDS view when active DDLS metadata declares a
view extension. The SQL dependency graph alone does not prove all extension sources or expressions,
so allowing the base view from its graph can miss a blocked table. The refusal preserves the policy
boundary but limits access to extended views.

**Resume with.** Capture extension metadata, active source and dependency graphs for extended
views on representative 750/758/816 systems. Prove every extension contributor and its nested
lineage before permitting the base view; keep incomplete extension metadata fail-closed.

<a id="compat-16"></a>
### COMPAT-16 — API-release directory cleanup

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Compatibility

**Remaining gap.** On 816 and BTP, the original C4-after-C1 test deleted its class
while C4 was still RELEASED: the visibility-mismatch error hid an applied release.
The owner is absent but an APIS directory entry remains. [#967](https://github.com/arc-mcp/arc-1/pull/967)
now discloses the actual state and revocation instruction. Fresh 816 and BTP validation
that revokes every released contract before deletion leaves no directory entry; a supported
recovery for the old residue is still unproven. A post-deletion empty API_STATE is
not evidence that revocation preceded deletion. See the [plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-10-09-api-release-visibility.md).

**Resume with.** Isolate the native released-contract deletion behavior on disposable
classes and establish a supported ADT repair for existing APIS residue. Verify both
owner and directory state, preserve user intent, and never edit catalog rows or add
automatic revocation to deletion. Pre-existing BTP SUSH entries are separate evidence.

<a id="compat-12"></a>
### COMPAT-12 — Deletion with another user's text draft

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Compatibility

**Remaining gap.** Where the text-pool service is advertised, program and function-group
deletion holds owner and pool locks and refuses explicit inactive pool metadata; it never
activates a draft automatically. Validated discovery can permit owner-only deletion on
legacy systems without that service, where inactive SAP GUI text drafts cannot be checked.
The caller's inactive feed is not an ownership or absence check.
The remaining qualification is two users, recording transports and principal
propagation, including drafts outside a shared request and competing locks. See the
[cross-user deletion evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-10-09-cross-user-text-delete.md).

**Resume with.** Two authorized SAP test identities: save a draft as one user and
attempt PROG/FUGR deletion as the other, both inside and outside a shared transport
request, including lock races and principal propagation. Establish feed visibility,
SAP's activation/delete authorization and the existing guard's behavior;
preserve per-user identity, package checks and native authorizations. Avoid silently
activating or discarding another user's draft.

<a id="compat-15"></a>
### COMPAT-15 — Empty inactive text-pool recovery

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Compatibility

**Remaining gap.** Empty CLAS/FUGR pools can remain inactive despite successful
activation responses and an empty inactive-object feed (758/816; CLAS also BTP).
Writes report explicit pool state and skip a proven active, already-empty symbols
save. They do not repair existing drafts. Clearing a never-activated nonempty draft
can still produce this state; symbols alone cannot establish whole-pool emptiness.

**Resume with.** A supported native repair, or a qualified whole-pool precondition
for refusing the hazardous clear across active/working versions and all parts.
Preserve drafts and per-user authorization; do not add placeholder texts or write
catalog rows automatically. See the
[state plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-10-12-text-pool-state.md).

<a id="compat-17"></a>
### COMPAT-17 — Direct package browser release coverage

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Compatibility

**Remaining gap.** Native 740 SP04 and package-specific denial remain unverified.
Explicit `packageScope=direct` is live-qualified on 750 SP02, 758 SP02, 816 SP01
and BTP ABAP Environment 921 SP03. An independently verified empty package and a
missing name produced identical zero-byte roots on 758 and 921, so the existing
ambiguous-result error applies to both. See the
[qualification record](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-direct-package-browser-qualification.md).

**Resume with.** Sanitized native root/expansion evidence on 740 SP04, or a
same-identity native signal that establishes empty-package visibility under
restricted permissions. Preserve direct scope, client budgets and unknown
completeness. See [#1065](https://github.com/arc-mcp/arc-1/issues/1065),
[the initial research](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-22-legacy-package-browser.md)
([research PR #1071](https://github.com/arc-mcp/arc-1/pull/1071)) and
[the implementation plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-10-22-direct-package-browser.md).

<a id="compat-18"></a>
### COMPAT-18 — Remaining cached source and metadata misses on 7.50

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Compatibility

**Evidence.** The 7.50 ICM caches a 404 that lacks `sap-cache-control` for the exact URL
(60 seconds by default). A 7.58 or 8.16 system that sends `+0` does not cache these misses.
[#1266](https://github.com/arc-mcp/arc-1/pull/1266) closed the reported
[message-class case](https://github.com/arc-mcp/arc-1/issues/1261) with a retry hint.
The [7.50 program retest](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-prog-inactive-package-lookup.md) verified
that a `PROG` can have saved source while the default package metadata URL still returns 404.
After an exact repository match, ARC-1 checks the object's own metadata with
`?version=inactive` for both programs and classes.

On 7.50 SP02 over direct HTTPS Basic, a fresh `$TMP` class reproduced the same cached
404. The alternate read returned `CLAS/OC` with the expected name and package, first
`inactive` and then `active` after activation. A rule excluding `$TMP` blocked the write.
With `$TMP` allowed, updating both local includes, editing a method, activating and
deleting worked while the original URL still returned 404. The alternate URL and
repository search confirmed deletion.

For a versionless `CLAS` test include miss, ARC-1 checks the parent include list before reading
`?version=inactive`. On 7.50 SP02 this recovered the saved draft and the activated source
while the first URL still returned 404. If both URLs have cached misses, the edit is refused.

**Remaining gap.** A prior miss on the source URL itself can still delay a program source read.
Other object families, including message classes, can still receive repeated metadata 404s.
If both metadata URLs for a program or class return 404, the package check still refuses the operation.

**Resume with.** Qualify a native alternate read for a specific affected endpoint after a genuine
miss. Verify the requested version and read back a saved object. Preserve fail-closed package
checks wherever metadata authorizes a mutation.

<a id="compat-19"></a>
### COMPAT-19 — Remaining BTP IDE navigation qualification

- **Priority / effort / status:** P1 / S / Needs environment
- **Category:** Compatibility

**Remaining gap.** A4H/100 has successful discovery/source samples but recurring 120-second source
read timeouts, reproduced on original 0.9.27 too. Second-user SAP identity, a known-but-ungranted
live `xsuaa-attribute` target and PP-only multi-instance routing remain unqualified.

**Already verified.** Public-router OAuth, pinned/aggregate PP and shared-Basic reads, request-local
Eclipse preferences, restart/token refresh, and actual Copilot → SAP ADT MCP → VS Code opening.
[Evidence and timeout trace anchors](https://github.com/arc-mcp/arc-1/blob/main/docs/research/ide-navigation-verification.md#historical-btp-matrix).

**Resume with.** Trace the client-100 SAP/Connectivity source path, obtain a second authorized identity
and denied-target account, then test an isolated PP-only multi-instance deployment. Keep the existing
shared-Basic test app at one instance. Retain required aggregate `target`; stale Copilot validator
recovery uses window reload and stable separate entries.

<a id="compat-20"></a>
### COMPAT-20 — Canonical ADT editor identity for AI edits

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Compatibility

**Remaining gap.** Canonical opening does not establish dirty-buffer reuse, Keep/Undo, save,
validation, transport or activation parity with the [ABAP Bridge](https://github.com/arc-mcp/arc1-abap-bridge).
Local ADT session recovery, same-name/type collisions, includes and other clients also need qualification.

**Already verified.** The simplified runtime `7b00407a` passed pinned/aggregate BTP reads, SAP name/type
resolution, exact URI encoding, clicked interface/CDS opening and an explicit missing-object stop case.
Earlier native-error retries failed; instructions cannot enforce cross-server behavior.
[Current acceptance](https://github.com/arc-mcp/arc-1/blob/main/docs/research/ide-navigation-verification.md#final-simplified-runtime-acceptance).

**Resume with.** Diagnose local session logoff; test dirty buffers and each edit/save operation on
disposable objects. A local picker could save each developer's confirmed connection/target mapping;
SAP's first-match SID fallback cannot verify backend/client. No ARC-1 VS Code mapping settings remain.
[Decisions and original requirements](https://github.com/arc-mcp/arc-1/blob/main/docs/research/ide-navigation-decisions.md).

<a id="compat-21"></a>
### COMPAT-21 — Eclipse Copilot links and exact project selection

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Compatibility

**Remaining gap.** Direct Eclipse Copilot clicking and exact project/backend matching. User screenshots
show chooser and source but do not identify whether the direct or adjacent HTTP handoff link initiated it.
Same SID/client can describe different backends; ARC-1 cannot force a chooser.

**Already verified.** Local `npx`, HTTP/BTP pinned/aggregate reads, preference forwarding, rendering,
restart recovery and native-dialog opening for CLAS/INTF/PROG/DDLS. Isolated Claude plugin preference
substitution passed; installed ARC-1 UI and Desktop opening remain unqualified.
Namespaced Eclipse opening is unverified. Live HTTP evidence used the retired combined `on` mode;
the current `eclipse`-only mode has automated coverage, pending a fresh live Eclipse run.

**Resume with.** Enable the `adt` handler and manually click a fresh answer containing only the direct
link. Qualify project-name authorities, collisions, missing/cloud projects and other OSes before richer
links or a companion. Keep per-client opt-in; defer the plugin dropdown pending a minimum-client policy.
[Options and evidence limits](https://github.com/arc-mcp/arc-1/blob/main/docs/research/ide-navigation-decisions.md#eclipse-contract-and-unresolved-selection).

<a id="sec-14"></a>
### SEC-14 — DNS rebinding and Host-header hardening

- **Priority / effort / status:** P3 / M / Revisit on trigger
- **Category:** Security

**Idea.** Add explicit hostname/origin enforcement for self-hosted HTTP deployments where ARC-1 is
reachable without a trusted reverse proxy.

**Why it remains.** A previous implementation in
[PR #500](https://github.com/arc-mcp/arc-1/pull/500) was deferred. Mandatory authentication and the
recommended reverse-proxy deployment reduce present urgency, but they do not make this class of
hardening universally irrelevant.

**Resume when.** ARC-1 supports or documents an exposed self-hosted topology that cannot rely on a
trusted proxy. Rebase the prior work and re-evaluate forwarded-header trust rather than assuming
the old patch is still correct.

<a id="sec-17"></a>
### SEC-17 — Qualify additional abapGit credential echo formats

- **Priority / effort / status:** P3 / M / Revisit on trigger
- **Category:** Security

**Already verified.** [#894](https://github.com/arc-mcp/arc-1/pull/894) covers recognizable credential
labels, sensitive URLs and unresolved encodings. Synthetic dispatcher tests now cover request-local
value matching in errors, repository checks and HTTP 200 clone/pull object diagnostics.

**Remaining gap.** An actual SAP echo is unverified. Short values embedded in words and arbitrary
transformations are outside the matching rule. Matching a common word can omit ordinary detail.

**Resume when.** A privately reported, redacted SAP diagnostic identifies an echo format outside
the current coverage or an omission that interferes with normal use. Model that shape with inert
fixtures and verify its effect on ordinary diagnostics.

<a id="sec-18"></a>
### SEC-18 — Implicit data reads by SQL and CDS functions

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Security

**Remaining gap.** The SQL dependency graph omits customizing tables that currency/unit conversion
functions read; reproduced on 750, 758 and 816. Direct SQL time-zone functions can likewise
reveal blocked `TTZCU` values. Current blocklist checks refuse known implicit-dependency and
unreviewed function calls in active CDS sources, and allow only reviewed table-independent scalar
functions in direct SQL. The complete set of backend implicit reads is unproven. See the earlier
[CDS metadata evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-04-issue-912-cds-lineage.md#separately-tracked-limitations).

**Resume with.** Research authoritative function-dependency metadata or a positively audited
function subset across representative releases. Keep new or unproven implicit-read functions
fail-closed; do not infer complete lineage from the present graph or a guessed table list.

<a id="sec-29"></a>
### SEC-29 — Fuzz SAP response parsers

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Security

**Idea.** Property-based or fuzz tests for the parsers that read SAP responses: `src/adt/xml-parser.ts`,
feed/dump parsers, error-text extraction and bounded-response handling. vibing-steampunk's fuzzing
found three unbounded allocations in its decoders (v2.59.0).

**Why it remains.** ARC-1 tests live-derived fixtures and targeted malformed, oversized and
adversarial inputs. The CI suite lacks a bounded fuzzing or property-based parser job.
[Error and text parser tests](https://github.com/arc-mcp/arc-1/blob/main/tests/unit/adt/errors.test.ts),
[response budget tests](https://github.com/arc-mcp/arc-1/blob/main/tests/unit/adt/http.test.ts),
[vibing-steampunk v2.59.0](https://github.com/oisee/vibing-steampunk/releases/tag/v2.59.0).

**Resume with.** Pick a small, maintained library (for example fast-check), bound each run so CI
time stays flat, start with the XML error and feed parsers, and turn every finding into a fixed
regression fixture.

<a id="sec-20"></a>
### SEC-20 — Require dependency and CodeQL security checks on `main`

- **Priority / effort / status:** P1 / XS / Ready
- **Category:** Security

**Remaining gap.** Security checks report on PRs, but no ruleset requires them. A red
`Dependency security` check or a high CodeQL finding does not stop a merge. The `main` ruleset only
has deletion, non-fast-forward and pull-request rules (checked 2026-11-01).

**Resume with.** Add a ruleset for the default branch with two rules:

- Required status check `Dependency security` from GitHub Actions (integration ID `15368`). Leave
  "require branches to be up to date" off: it would force a re-merge and full CI on every open PR.
- A `code_scanning` rule for CodeQL with security alerts at `high_or_higher` and general alerts at
  `none`. Do not require the `CodeQL` status check instead.

Before enabling it, watch the merge panel on a normal PR, a release PR and a Dependabot PR:

- Release PRs only run their workflows after a maintainer approves them:
  [#1093](https://github.com/arc-mcp/arc-1/pull/1093) never ran Dependency Review,
  [#1079](https://github.com/arc-mcp/arc-1/pull/1079) did. The required check waits until then.
- `CodeQL` was `neutral` on #1079 although every analysis passed. Confirm that does not block.
- [GitHub exempts Dependabot PRs](https://docs.github.com/en/code-security/concepts/code-scanning/merge-protection#exceptions-and-limitations)
  analyzed by default setup from code-scanning rules, so only `Dependency security` applies there.

Afterwards, prove that a harmless failing check is refused, and update the warning in
[section 13](security-guide.md#13-dependency-supply-chain-security).

<a id="sec-21"></a>
### SEC-21 — Socket policy calibration

- **Priority / effort / status:** P3 / S / Revisit on trigger
- **Category:** Security

**Remaining gap.** The Socket GitHub App reports on every PR, but ARC-1 has not verified that its
dashboard policy blocks anything on a real dependency change.

**Resume when.** A customer asks for malicious-package blocking, or SEC-20 is in place and adding
Socket to it would be useful. Review results on real dependency PRs first, block known malware, and
keep behavior signals such as install scripts and network access as warnings because legitimate
packages trigger them. Add `Socket Security: Pull Request Alerts` to the required checks only after that.

<a id="sec-22"></a>
### SEC-22 — SBOMs for the Docker image, MCPB bundle and executables

- **Priority / effort / status:** P3 / S / Revisit on trigger
- **Category:** Security

**Remaining gap.** Releases publish an SBOM for the root npm production graph only. It does not
describe Alpine packages in the image, the MCPB after `better-sqlite3` is removed, or the executables.
Scheduled scans also rebuild the image, so they say nothing about an already published digest.

**Resume when.** A customer deploying one of these artifacts needs its inventory. Generate each
SBOM from the built artifact, keep the release non-gating, and do not reuse the npm SBOM.

<a id="sec-28"></a>
### SEC-28 — Expected SAP target pin (system, client, user)

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Security

**Idea.** Optional settings that state which SAP system ID, client and (for shared Basic) user a
single-target instance must reach. ARC-1 would verify the reached identity before forwarding the first tool operation
and repeat the check whenever the authenticated SAP session changes. A mismatch would refuse the call. vibing-steampunk ships this as `--expect` (v2.60.0,
[compare notes](https://github.com/arc-mcp/arc-1/blob/main/docs/compare/01-vibing-steampunk.md)).

**Why it remains.** Single-target mode trusts `SAP_URL`/destination as configured. `ARC1_IDE_SYSTEM_ID`
and `ARC1_SYSTEM_LABEL` are labels, not checks, so a mistyped host, a copied `.mtaext` or a
destination repointed to another system is not detected. Multi-target validates and uses the
destination's configured `sap-sysid` and `sap-client` for routing and request configuration
([registry](https://github.com/arc-mcp/arc-1/blob/main/src/server/destination-registry.ts),
[runtime](https://github.com/arc-mcp/arc-1/blob/main/src/server/multi-target-runtime.ts)).
It checks the resolved destination against its descriptor. No check compares those configured
values with an identity reported by the reached SAP backend.

**Resume with.** ARC-1 already reads `userName` from `GET /sap/bc/adt/core/http/systeminformation`
([helper](https://github.com/arc-mcp/arc-1/blob/main/src/adt/system-information.ts)). The [BTP package-responsible check](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-btp-package-responsible.md)
verified the username. A separate read-only HTTPS Basic check on SAP_BASIS 7.58 returned a nonempty
username and both the system ID and client fields. Neither check exercised an identity mismatch.
Older backends may lack the resource. The [abap-adt-api v10.0.0 implementation](https://github.com/marcellourbani/abap-adt-api/commit/f9ea76f)
types `systemID` and `client` on this response. Verify that SAP returns both fields and that they
identify the reached backend on 7.50, 7.58, 8.16 and BTP. Look for another cheap, read-only source
where needed. [sapcli](https://github.com/jfilak/sapcli/blob/87e7701/sap/adt/system.py) also reads
`systemID` and uses a separate Atom feed for system metadata. A configured logical-system name can
retain the original SID after a system copy. Require identity from the reached system. [vibing-steampunk #382](https://github.com/oisee/vibing-steampunk/issues/382)
documents the mismatch. Define behavior for per-user PP (check SID/client only), scope any cached verification to the
authenticated SAP session, and fail closed with an error that names the expected and reached values without
exposing secrets.

<a id="sec-19"></a>
### SEC-19 — Registered agent identity and downstream tool scopes

- **Priority / effort / status:** P2 / L / Needs research
- **Category:** Auth / Security

**Idea.** Investigate a supported credential flow carrying a registered Cloud Identity Services
agent identity and original user context, with downstream permissions narrowed for the invoked tool.

**Why it remains.** SAP ref. 137800 requires these properties. ARC-1's PP flow preserves user context,
but `clientAgent` is only an audit label and MCP tool scopes do not narrow the SAP credential per tool.
See the [2026-10-21 evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-21-sap-api-policy-custom-mcp.md).

**Resume with.** Tenant/release-specific SAP documentation and a test tenant supporting the required
agent registration, delegation and scope contract. Prove user/agent attribution and fail-closed
behavior without broadening existing PP or multi-target exceptions. Do not invent an IAS setup
requirement or claim this resolves the separate ADT-channel permission question.

<a id="sec-23"></a>
### SEC-23 — Local SAML bearer: wider validation

- **Priority / effort / status:** P2 / M / Experimental
- **Category:** Auth / Security

**Remaining gap.** The experimental, single-target OIDC issuer signs a short-lived SAML bearer
assertion for an explicitly configured, administrator-controlled NameID claim. SAP trusts its
certificate in SAML2. The [setup guide](local-sso-experimental.md), [ADR-0011](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0011-local-saml-bearer-issuer.md), [completed design plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/completed/2026-11-14-local-saml-bearer-pp-experimental.md) and security risk register describe this PR's scope.

ARC-1 signs a `OneTimeUse` condition. [Code inspection and session tests](https://github.com/arc-mcp/arc-1/pull/1521)
covered SAP_BASIS 758 and 816. The validation code records assertions from the `Authorization`
header for replay checks only when this condition is present. On both releases, an untrusted
assertion yielded `200` with a live session cookie and `401` on its own. With a local stand-in
enforcing single use in front of A4H 758, each of 30 tool calls signed in once, including reads,
writes, activation and checks.

On A4H 758 and 816, verify that SAP accepts a trusted assertion with the condition, allows multiple
ADT requests per tool call and rejects a second logon with the same assertion. IAS token scope
and claim mapping also remain open.

In earlier tests on A4H 758/001, 20 sequential SAML reads created 20 `SECURITY_CONTEXT` rows,
one per call. Same-cookie SAP logoff removed an isolated row immediately. Automatic cleanup passed
50 sequential plus 10 parallel reads and six updates with the test user's row count back at baseline
immediately and after 10 seconds. Per-user session reuse is no longer required for this measured
session-pressure case. The contributor's earlier 816 test also predates `OneTimeUse`.
A4H 758 accepted an unrelated Recipient; R25 records the accepted residual risk and per-target key
requirement.

**Resume when.** A4H 758 or 816 trusts a test signing key for a real SAML logon, IAS is available for
an end-to-end test, a deployment still hits SAP session pressure after logoff, or another S/4HANA
release needs qualification. Any future session reuse must remain tied to a verified user and credential
lifetime, account for expiry and revocation, and never cross users or fall back to `SAP_USER`.

<a id="sec-30"></a>
### SEC-30 — Client certificates for the standalone server's direct SAP HTTPS

- **Priority / effort / status:** P3 / M / Revisit on trigger
- **Category:** Auth / Security

The experimental `arc-1/embed` API presents a client certificate that its host supplies for each user's SAP login ([#1321](https://github.com/arc-mcp/arc-1/issues/1321)). The remaining gap is the standalone server (stdio, HTTP), which has no option for a certificate on its direct SAP connection. sapcli can use a certificate and private key for outbound HTTPS. ARC-1 already supports managed principal propagation through Cloud Connector. A certificate configured on the server would introduce a separate SAP identity and key lifecycle. [sapcli implementation](https://github.com/jfilak/sapcli/commit/858d6a6), [ARC-1 enterprise authentication](enterprise-auth.md).

**Resume when.** A standalone direct-connect deployment requires certificate authentication and can supply a test identity, trust chain and rotation procedure. Demonstrate which SAP user the certificate maps to through renewal and expiry. Qualify per-user isolation in the intended deployment before adding configuration.

<a id="sec-24"></a>
### SEC-24 — Certificate pinning for direct SAP connections

- **Priority / effort / status:** P3 / M / Revisit on trigger
- **Category:** Security

**Idea.** An `SAP_TLS_PINNED_SHA256` setting that accepts exactly one SAP certificate by its SHA-256
fingerprint, requested in [#1272](https://github.com/arc-mcp/arc-1/issues/1272) for self-signed systems
reached by IP address.

**Why it remains.** The documented path covers that case without code: trust the exported certificate
with `NODE_EXTRA_CA_CERTS` and reach the system under a name in the certificate
([configuration reference](configuration-reference.md#self-signed-certificate-or-access-by-ip-address-without-sap_insecure)).
Local probes with undici 8.12.4 on Node 22 found two traps for an implementation:

- `checkServerIdentity` is not called for a self-signed or untrusted certificate. With
  `rejectUnauthorized: false` plus a `checkServerIdentity` that returns an error, a request still
  went through with HTTP 200. The pin must be checked in a custom undici connector after the handshake.
- On a resumed TLS session `getPeerCertificate()` returns no certificate. The connector needs
  `maxCachedSessions: 0` and must treat a missing certificate as a mismatch.

**Resume when.** Users report that neither a trusted certificate nor a hosts entry is possible in
their environment.

<a id="sec-25"></a>
### SEC-25 — Per-user package list for OIDC identities

- **Priority / effort / status:** P3 / M / Revisit on trigger
- **Category:** Auth / Security

**Idea.** Read the per-user package list from a verified OIDC claim (for example an Entra ID group or app-role mapping) as well as from the XSUAA attribute `arc1_packages`.

**Why it remains.** The first version ([#1307](https://github.com/arc-mcp/arc-1/issues/1307)) is XSUAA only. With `ARC1_USER_PACKAGE_AUTHORIZATION=xsuaa-attribute`, OIDC users carry no attribute and cannot write. A claim source needs its own contract for claim names, union across groups, size limits and revocation, and live evidence from at least one identity provider.

**Resume when.** A deployment that authenticates through OIDC needs package narrowing per user.

<a id="sec-26"></a>
### SEC-26 — Per-user action restrictions from an XSUAA attribute

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Auth / Security

**Idea.** Narrow `SAP_DENY_ACTIONS` per user from a verified XSUAA attribute, so that one group on a shared instance gets fewer tool actions than another (for example no deletion or no transport actions) without a second instance.

**Why it remains.** Deferred from [#1307](https://github.com/arc-mcp/arc-1/issues/1307), which covers packages only. Scopes are too coarse for this, and XSUAA unions attribute values across roles, so a deny list from one role is cancelled by a role without it. The design must decide between allow and deny semantics under that union and how tool listings reflect the result.

**Resume when.** A deployment needs different action sets per user group on one instance and an allow-list design survives the union semantics.

<a id="sec-27"></a>
### SEC-27 — Tool descriptions that show the caller's package list

- **Priority / effort / status:** P3 / S / Revisit on trigger
- **Category:** Auth / Security

**Idea.** With the per-user package list active, show the caller's effective packages in the `SAPWrite` description instead of the server list, so the model does not propose packages that the user's grant refuses.

**Why it remains.** Deferred from [#1307](https://github.com/arc-mcp/arc-1/issues/1307). Tool descriptions are built from the server configuration and frozen by the tool-definition snapshots; per-user descriptions also cost schema budget per session.

**Resume when.** Users with narrowed grants report repeated refused writes caused by the description.

<a id="compat-22"></a>
### COMPAT-22 — Integration Suite remote MCP discovery and cross-user validation

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Compatibility

**Idea.** Qualify native tool discovery, two-user authorization and the intended VS Code assistant
on a read-only gateway route. See the [Free pilot and repeatable tests](https://github.com/arc-mcp/arc-1/blob/main/docs/research/sap-mcp-gateway-retest.md).

**Why it remains.** The v0.9.27 Free pilot imported one tool from a separate schema catalog.
The v1.10.1 retest published all twelve standard tools from a release-specific snapshot. VS Code
invoked all twelve with the same developer’s read scope. Nine succeeded, including Git after
a feature probe, and ARC-1 denied three for insufficient scope. A4H workload statistics confirmed
the developer’s mapped ABAP user on the class read. Both runs used Basic authentication for
catalog discovery and JWT bearer exchange at runtime. Native protected discovery, synchronization
and a second user’s ABAP authorization decision still need live evidence.
See the [source and validation boundary](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-21-sap-api-policy-custom-mcp.md#remote-mcp-gateway-validation-boundary).

**Resume with.** One operator can qualify the assistant, refresh, tool filtering, errors and quotas
while the Free pilot is available. Use a second developer with different SAP permissions for
cross-user identity and denial. Repeat native discovery and synchronization when SAP documents
a supported credential or the tenant's selector changes. Check roadmap delivery and Free availability
against the runbook before testing new features. Do not silently substitute a shared credential
for PP or present transport success as ADT permission. The gateway is optional for custom MCP.
Registered agent identity remains [SEC-19](#sec-19).

<a id="compat-24"></a>
### COMPAT-24 — Uniform not-found for reads of deleted objects

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Compatibility

**Idea.** Report a deleted or missing object the same way for every `SAPRead` type, so a caller can
verify a delete from the read alone.

**Why it remains.** The [first pinned-write qualification](https://github.com/arc-mcp/arc-1/pull/1226)
found different post-delete results on 758. Read-only controls qualified the FUNC source and
metadata response on 758/816. On 750, FUNC metadata lacks the structured FL/110 key. The 750 FUGR
fallback already reports not found. On 758/816, the FUGR structure 422 means the generated main
program is missing, while the group can have its own entry in the Function Builder directory.
Omitted-group FUNC reads and 758 ENHO depend on repository search, where no hit leaves existence
unconfirmed. DDLX/SKTD distinguish the observed 750 ADT route failure from confirmed absence on
758/816. Other 404s report that existence is unconfirmed.
[Native observations](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-function-builder-read-absence.md).

**Resume with.** Qualify an independent same-group existence result for the 758/816 FUGR 422.
Find a language-independent 750 FUNC absence signal and an authorized native lookup for unresolved
FUNC and ENHO subtype reads. For DDLX/SKTD, qualify more releases, restricted SAP roles and
versioning outcomes for deleted objects that retain revision history. The pinned-write checklist
still calls for exact `SAPSearch` corroboration.

## Developer workflows

<a id="feat-03"></a>
### FEAT-03 — Enhancement authoring beyond BAdI implementations

- **Priority / effort / status:** P2 / L / Needs research
- **Category:** ABAP authoring

**Idea.** Extend guarded enhancement authoring past BAdI implementations: source-code plug-ins
(`ENHO/XHH`), enhancement spots and BAdI definitions.

**Why it remains.** `SAPWrite type="ENHO"` creates, updates and deletes BAdI implementations
(`ENHO/XHB`) on-prem and on BTP (C1-released BAdIs with `useInSAPCloudPlatform`), including filter
values. `SAPRead type="ENHS"` reads active BAdI spots and their definitions. Hook, class and spot
authoring have no proven create/update contract.

**Evidence.** SAP publishes an AFF representation for ENHO v2 source-code plug-ins. It supplies
the file format for source and metadata. The native ADT create and update contract still needs
qualification. [SAP AFF change](https://github.com/SAP/abap-file-formats/commit/4ad378d8).

**Resume with.** For hooks: capture live ADT traffic for one source-code plug-in, then follow the XHB
pattern (discovery gate, package gate, read-back; evidence:
`docs/research/2026-10-07-enho-xhb-write-contract.md`).

<a id="feat-85"></a>
### FEAT-85 — Set the ABAP language version of packages and objects

- **Priority / effort / status:** P1 / M / Needs research
- **Category:** ABAP authoring

**Idea.** Let `SAPManage` create/change a package with an ABAP language version and let `SAPWrite` set or
change an object's version on-prem: in a classic package any object may be switched to ABAP for Cloud
Development; in an ABAP Cloud package every object must be ABAP Cloud.

**Why it remains.** ARC-1 never sends a language version on-prem: `buildPackageXml` omits
`pak:languageVersion` (ADT reports it as editable; "ABAP for Cloud Development" is `5`), and object creates
inherit the package default. Updates keep the stored version (ENHO re-sends it since
[PR #939](https://github.com/arc-mcp/arc-1/pull/939)). The ENHO re-test had to switch its cloud package in
Eclipse (`docs/research/2026-10-07-enho-xhb-write-contract.md`).

**Resume with.** Capture Eclipse's package and object property saves for a version change, check which
object types expose `adtcore:abapLanguageVersion` as writable, and refuse a classic version in an ABAP
Cloud package before any write.

<a id="feat-108"></a>
### FEAT-108 — Create RAP service definition extensions

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** ABAP authoring

A developer extending a RAP service needs an extension object that can expose an additional entity. ARC-1 creates ordinary SRVD objects with `srvd:srvdSourceType="S"`. sapcli serializes `X` for extensions and tests its create envelope. ARC-1's live BTP evidence covers the ordinary definition. [ARC-1 create XML](https://github.com/arc-mcp/arc-1/blob/46d969fb4/src/handlers/write-helpers.ts), [live SRVD qualification](https://github.com/arc-mcp/arc-1/blob/46d969fb4/docs/research/2026-06-27-btp-rap-create-verification.md), [sapcli extension change](https://github.com/jfilak/sapcli/commit/79269041d1747e6c2142693860e21ea9e935f847).

**Resume with.** Capture an ADT extension on a disposable, extensible base service. Verify how SAP identifies the base, read back the extension source and type, activate it, and confirm the exposed entity. Record the result for an ineligible base and check cleanup after partial creation before exposing a write.

<a id="feat-05"></a>
### FEAT-05 — Safe rename and extract refactorings

- **Priority / effort / status:** P3 / L / Needs research
- **Category:** Developer workflow

**Idea.** Expose previewable, SAP-backed rename and extract-method refactorings with explicit impact
evidence.

**Why it remains.** Package moves already exist and are no longer part of this item. Rename and
extract have a larger blast radius than text edits and need a trustworthy preview, collision
handling, activation strategy, and partial-failure story.

Declaration quick-fix deltas work after [the #993 URI correction](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-13-quickfix-exact-uri.md); the provider URI alone does not imply an unsupported flow. This does not qualify rename/extract.

**Resume with.** Prove the relevant ADT refactoring contracts live and design preview-first output
that never silently performs multi-object changes.

<a id="feat-21"></a>
### FEAT-21 — ABAP F1 documentation

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Developer workflow

**Idea.** Return concise SAP documentation for a symbol or keyword from the current code context.

**Why it remains.** The [live F1 probe](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-abap-f1-documentation.md)
found browser HTML on SAP_BASIS 7.50, 7.58 and 8.16. Keyword misses and positions without help
also returned HTTP 200, with different page content by release. Native search hits exceeded 64 KiB
on 7.58 and 8.16. Eclipse uses a separate command for code-element information.

**Evidence.** abap-adt-api v10.1.0 and fr0ster v25.0.0 discover the native keyword documentation
resource and follow keyword queries and topic links. Their implementations use the HTML surface.
[abap-adt-api implementation](https://github.com/marcellourbani/abap-adt-api/commit/09a34de),
[fr0ster implementation](https://github.com/fr0ster/mcp-abap-adt/pull/404).

**Resume with.** Verify a discovery-advertised, structured keyword result on two supported releases,
including an explicit no-result signal and measured response bounds. Qualify contextual identifier
documentation separately if SAP exposes a distinct contract.

<a id="feat-106"></a>
### FEAT-106 — Search text in one BSP application

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Developer workflow

A maintainer tracing a component ID or OData service name may know the deployed UI5 app but have no filename. ARC-1 can list folders and read a named file. Dassian searches text files in the app and returns matching paths. Its implementation can stop at a result count and silently skips failed reads, so a no-match result can be incomplete. [ARC-1 BSP read qualification](https://github.com/arc-mcp/arc-1/pull/727), [Dassian implementation](https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/BspHandlers.ts).

**Resume with.** Compare listing and reading manually with a bounded search on one small and one large app. Measure ADT calls, bytes and matches, including a no-match search. Test mixed-case and namespaced paths, nested folders, binary files and an unreadable file. Report partial coverage when a file, byte or time limit is reached.

<a id="feat-30"></a>
### FEAT-30 — ABAP cleaner integration

- **Priority / effort / status:** P3 / L / Revisit on trigger
- **Category:** Developer workflow

**Idea.** Offer ABAP cleaner proposals as an explicit, reviewable formatting/refactoring action.

**Why it remains.** Research exists, but a Java runtime, profile management, process sandbox,
versioning, and source-diff contract would add substantial operational weight. SAP Pretty Printer
and abaplint already cover the common low-cost cases.

**Resume when.** Repeated user demand justifies the runtime dependency and a maintainer agrees to
support it. Re-evaluate the current [SAP ABAP cleaner](https://github.com/SAP/abap-cleaner) CLI and
license before designing the integration.

<a id="feat-66"></a>
### FEAT-66 — Interactive confirmation for destructive actions

- **Priority / effort / status:** P3 / L / Blocked
- **Category:** Safety / UX

**Idea.** Ask for in-protocol confirmation immediately before a destructive action while retaining
all server-side authorization and safety gates.

**Why it remains.** ARC-1 stays on SDK v1 under its
[MCP compatibility decision](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0006-mcp-legacy-era-until-triggers.md).
The proposed pull-based confirmation flow needs a compatible SDK and verified client support.
Confirmation must also survive retries without creating duplicate mutations.

**Unblock when.** The ADR's migration triggers are met and supported clients have verified
confirmation UX. Design intent binding, expiry, idempotency, and non-interactive refusal before
implementation. Complete confirmation before acquiring an ADT lock.

<a id="feat-75"></a>
### FEAT-75 — Delete mutually-referencing objects as one set

- **Priority / effort / status:** P2 / S / Ready
- **Category:** Developer workflow

**Idea.** Let `SAPWrite` delete a bounded object set in one ADT mass-deletion request, so a RAP
composition parent and its `association to parent` child can be removed without editing source.

**Why it remains.** Deleting either side through `SAPWrite` returns 400 (DDIC 039) on 758 and 816.
Eclipse ADT can delete mutually referencing DDLS together. ARC-1 currently uses the native
set request for integration cleanup. [#872](https://github.com/arc-mcp/arc-1/pull/872),
[SAP ADT release notes](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/version-3-2).

**Evidence.** On SAP_BASIS 758 SP02 and 816 SP01, ADT advertises v1 `/deletion/check` and
`/deletion/delete`. For an active test composition in `$TMP`, checking the parent alone returned
`isDeletable=false` with one external strong reference. Checking both in one request marked each
deletable, with zero external references, no included objects, and transport recording off. The
delete response returned both URIs in reverse request order with `isDeleted=true`. Metadata returned
404 for both afterwards. 750 SP02 advertised neither endpoint. ABAP environment (921 SP03)
advertised both in a read-only discovery probe.

**Resume with.** Agree a bounded single-target `SAPWrite` action. Resolve and gate every actual
package before the exact-set preflight, reject additional objects and transport recording, and
match `isDeleted` results by URI. Keep a lost or ambiguous result unknown and avoid replaying the
delete request. Reuse the request shape in `deleteObjectSet` (`tests/integration/crud-harness.ts`).

<a id="feat-90"></a>
### FEAT-90 — Historical transport scope beyond source

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Developer workflow

**Remaining gap.** Source diffs leave Dictionary objects, text pools, function-group sources, metadata,
deletions and Customizing keys unreviewed. Keep these gaps explicit; current metadata is not
historical evidence.

**Evidence.** [#1008](https://github.com/arc-mcp/arc-1/pull/1008) narrows the implementation to
bounded MCP source review. Fresh A4H/001 probes found DOMA/DTEL/TTYP history feeds, but their
advertised content URIs returned HTTP 403 “Request version … is not supported”, including
with the exact advertised media types. [Research and family matrix](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-18-transport-review-mcp.md).

**Resume with.** A real review needs one specific missing family and a read-only probe returns
two retrievable historical payloads, transport attribution and the native content contract.
Start with that family; no generic serializer, guessed URL or ABAP/RFC helper fallback.

## Integration and localization

<a id="feat-76"></a>
### FEAT-76 — Parameterized extension service calls

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Integration

**Remaining gap.** [#884](https://github.com/arc-mcp/arc-1/issues/884) needs structured parameters
and results for custom report/SmartForms functions. Existing `ctx.run` operations are name-in,
text-out; raw HTTP requires explicit write authorization. The contributor's generic SOAP 6.20
endpoint is deprecated, and no supported binding has been verified for an extension helper.

**Resume with.** A redacted binding WSDL and harmless request/response/fault samples from an
authorized supported service, including table and empty-value behavior, auth route and retry
semantics. Start with a small transport-independent codec only if that contract supports it; a
named executor additionally needs explicit operation authorization and bounded results. Keep the
single-target identity and write ceiling. Execution remains extension-only under
[ADR-0009](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0009-abap-execution-and-rfc-belong-in-extensions.md);
do not add built-in report/class execution or direct RFC calls.
[Investigation](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-09-29-plugin-post-rfc.md).

<a id="feat-77"></a>
### FEAT-77 — Verified read-only POST operations for extensions

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Integration

**Remaining gap.** [#885](https://github.com/arc-mcp/arc-1/issues/885) has a valid read-only service
use case, but a path-only exception would also authorize write bodies on SOAP and batch endpoints.
Dedicated read endpoints, such as the extension sample's LISA POSTs, are narrower candidates.
Verified read-only GET services already work through `ctx.http.get`; no read-POST exception or
function-name purity claim is implemented.

**Resume with.** One narrow operation with verified non-mutating semantics and a request contract
that rejects other operations, changesets and dynamic report/function dispatch before network
access. Decide whether its data requires `read`, `data` or `sql` scope; define response limits,
auditing and safe retry behavior. A SAP-owner-reviewed service and authorized live tests must
support the claim. Do not use a broad URL/prefix or wildcard FM exception to bypass the ceiling.
[Investigation](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-09-29-plugin-post-rfc.md).

<a id="feat-22"></a>
### FEAT-22 — Safe gCTS mutation workflows

- **Priority / effort / status:** P3 / L / Needs research
- **Category:** Integration

**Idea.** Add a narrow set of gCTS mutations whose success can be verified reliably.

**Why it remains.** Read operations and conservative abapGit workflows exist; the original broad
"gCTS/abapGit integration" item is therefore obsolete. gCTS mutations remain risky because
backends and asynchronous postconditions vary.

**Evidence.** sapcli verifies that named objects are present in a repository before committing them
and exposes a preview of the selected set. Backend completion and recovery still need separate
qualification. [sapcli implementation](https://github.com/jfilak/sapcli/commit/1f113ad).

**Resume with.** Pick one customer-backed operation, capture live contracts on the target release,
require the existing Git-write gates, and define verifiable postconditions and recovery behavior.

<a id="feat-107"></a>
### FEAT-107 — Preview a serialized abapGit file before push

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Integration

Teams sharing a repository want to see which changes a selected object would commit. ARC-1 can select objects for push. The bridge's file reader accepts a repository key, filename and local or remote version. It reads a file table by basename and converts bytes to text. A missing row can therefore look like an empty text file, and two directories can contain the same basename. [User workflow and 758 bridge check](https://github.com/arc-mcp/arc-1/issues/1316#issuecomment-7325189864), [bridge implementation](https://github.com/abapGit/ADT_Backend/blob/da0c291257f53e88cc821e9d60992525f682cc41/src/zcl_abapgit_res_repo_files.clas.abap).

**Resume with.** On an authorized repository with the bridge installed, verify that each side can be tied to the same selected object and path. Exercise duplicate basenames, new, deleted, empty and binary files, differences in permissions, and bounded downloads. Measure repository work as well as diff size. If either side is ambiguous, report that a preview is unavailable. Stage-by-transport and hunk commits require different bridge capabilities.

<a id="feat-34"></a>
### FEAT-34 — Translation workflows beyond text symbols

- **Priority / effort / status:** P3 / L / Needs research
- **Category:** Localization

**Idea.** Add language-aware translation status and editing for assets not covered by text symbols
and message-class maintenance, such as OTR-backed texts.

**Why it remains.** Program/class/function text elements and message classes already have useful
coverage, so the old generic "translation support" entry overstated the gap.

**Resume with.** Start from a concrete translator workflow, identify authoritative language and
fallback behavior, then validate the read/write APIs on two releases.

## Object coverage

<a id="feat-62"></a>
### FEAT-62 — Transaction definition authoring

- **Priority / effort / status:** P3 / M / Blocked
- **Category:** Object coverage

**Idea.** Author one transaction variant through its native ADT object lifecycle.

**Why it remains.** The [explicit definition read](tools.md#native-transaction-definitions) is
verified for an existing dialog transaction on BTP ABAP 2611 (SAP_BASIS 921 SP03). The tested 7.50,
7.58 and 8.16 systems retain classic metadata and do not advertise the native category. Creation
and its lifecycle still need live qualification.

**Unblock when.** A maintainer agrees on one variant and an owned disposable fixture on a capable
system, and the native create, transport, read-back and cleanup contract can be verified.

<a id="feat-70"></a>
### FEAT-70 — Additional table technical settings

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Object coverage

**Idea.** Qualify storage-type updates and additional load-unit transitions for `TABL/DTT`.
The supported load-unit transition changes an activated column-store table from an
empty native value to Page Preferred (`P`). Table DDL annotations are outside this gap.

**Why it remains.** SAP varies editable settings by release and table. Each additional
transition needs native evidence and activation read-back before ARC-1 exposes it.

**Resume with.** A concrete use case and native editable-field evidence on the target
releases; qualify activation, recording transports and preservation of other pending settings.
See [the implemented contract](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-12-table-technical-settings.md).

<a id="feat-72"></a>
### FEAT-72 — CDS index drafts, lifecycle and XINX reads

- **Priority / effort / status:** P3 / M / Blocked
- **Category:** Object coverage

**Remaining scope.** Qualify distinct `DTIX/DF` inactive reads, the CDS entity-index mutation
lifecycle and the separate XINX extension-index read contract. The active `DTIX/DF` read is
covered on SAP_BASIS 921 SP03. An explicit inactive GET of the active-only fixture returned
the active version. See [the read contract](https://github.com/arc-mcp/arc-1/issues/1327)
and [classic-index evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-12-table-indexes.md).

**Unblock when.** Obtain a CDS table entity with a visible, distinct inactive index draft and
an owned fixture for qualifying package and transport recording, save and database activation.
For XINX, obtain a readable seed object and capture its native identity and representation.

<a id="feat-73"></a>
### FEAT-73 — Additional server-driven object types

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Object coverage

**Idea.** Add CDS aspect (DRAS) reads first and qualify scalar function implementation
reference (DSFI) separately.

**Why it remains.** DRAS reads and the standalone native lifecycle are verified on SAP_BASIS
816 SP01. BTP 921 SP03 also returned a readable aspect. The 758 collection was advertised but
its search found no instances. DSFI returned AFF JSON on 758, 816 and BTP. Its advertised
metadata media type differed between 758 and 816, and its distinct draft and activation
lifecycle remains unverified.
[ADT evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-dras-dsfi-adt-contract.md)

**Resume with.** Agree a read-only DRAS scope and measure its schema cost. Require
backend-confirmed versions and test mutation and activation admission separately. For any
DRAS authoring change, qualify dependencies and transport recording. For DSFI, qualify a
distinct draft and its relationship to the scalar function definition and implementation.

<a id="feat-99"></a>
### FEAT-99 — Schema check for remaining JSON server-driven types

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Object coverage

**Idea.** Check `update` sources of further AFF-JSON server-driven types (for example DESD, EVTB, COTA, SAJC) against the schema SAP serves under `<object>/schema`.

**Why it remains.** SMBC, UIPG and APLO validate against SAP's source schema. SAP silently dropped
an out-of-schema SMBC enum and an [unknown APLO subobject field](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-09-28-aplo-sajc-sajt-adt-contract.md#aplo-source-schema).
The remaining types still need individual qualification.

**Resume with.** Per type, confirm the `objecttypeschema` link and media in the metadata, then test
an invalid value and an unchanged active-source round trip. Qualify the create schema separately
if enabling the check for create. Reuse the registry setting when the evidence warrants it.

<a id="feat-109"></a>
### FEAT-109 — IAM publication and additional authoring coverage

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** Object coverage

SAP BTP ABAP Environment records SIA1 catalogs, SIA6 apps and SIA7 catalog memberships as repository objects. Eclipse publishes catalogs and apps separately. On SAP_BASIS 921 SP03 a disposable catalog changed from unpublished to published, and an empty external app already reported published on its first read. The catalog member list independently confirmed the assignment. On a separate fixture, native reads showed a change from unpublished to published between public calls without an explicit publish request from the test. [SAP editor workflow](https://help.sap.com/docs/sap-btp-abap-environment/abap-environment/iam-app-creation-and-settings).

**Resume with.** For publication, identify the full set of generated catalog and role-template artifacts, their package ownership, failure recovery and safe removal using a catalog with no runtime consumers. For service-bearing apps, qualify a disposable service and check every generated authorization artifact. Before extending writes to another release or SAP product, repeat collision, lock, membership preservation and cleanup tests under the native principal. Transport-recorded changes require a separate qualification with a disposable recording package, an owned modifiable request and independent CTS readback. [Catalog creation](https://github.com/arc-mcp/arc-1/issues/1389) · [IAM app creation](https://github.com/arc-mcp/arc-1/issues/1390) · [Assignment creation](https://github.com/arc-mcp/arc-1/issues/1391).

<a id="feat-100"></a>
### FEAT-100 — Value helps for API packages and assignments

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Object coverage

**Idea.** Offer the value helps Eclipse uses when editing API packages (SOD1) and API package assignments (SOD2): the tag values per category (`/sap/bc/adt/aps/com/sod1/tagvaluehelp/values`), the package types, and the API object lookup of the assignment wizard (`apiobjecttype`, `tadir`, `odatav4groupservice`, `leadingbusinessobjecttype`, `$apidetails`).

**Why it remains.** ARC-1 reports SAP’s findings after a refused save. The editor’s value helps would let callers choose values before saving. Native package-type and tag-category lists and a bounded TADIR lookup were verified on 7.58, 8.16 and BTP ABAP Environment. The sampled tag-value lists and the OData V4 sub-object response for an absent group were empty. See the [SOD1 evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/abap-types/types/sod1.md) and [SOD2 evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/abap-types/types/sod2.md).

**Resume with.** Capture a nonempty tag-value list and a populated OData V4 sub-object response from the Eclipse wizard. Decide which verified choices can be explained in an existing error hint and which need a selector.

<a id="feat-101"></a>
### FEAT-101 — Business configuration generator (`smbc`): 7.58 and BTP runs

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** ABAP authoring

**Idea.** Verify `SAPWrite(action="generate", generator="smbc")` on BTP ABAP Environment and investigate support on SAP_BASIS 7.58.

**Why it remains.** `smbc` ran on 8.16 only. BTP lists it under the same root `/sap/bc/adt/bct/generators/ui/smbc`, so ARC-1 admits it there, but no BTP run confirmed the contract (for example under which URI the transport object answers). On 7.58 the feed lists it under `/sap/bc/adt/bct/generators/smbc` with other media types, and it was never run there, so ARC-1 refuses that root. Closed PR [#1122](https://github.com/arc-mcp/arc-1/pull/1122) listed it as supported on 7.58 and was refused on its `schema` link.

**Resume with.** A BTP `smbc` run in a `ZLOCAL` subpackage with read-back of every object. For 7.58: capture a run on a disposable customizing table (proposal, validation, preview with its operation marker, run and the transport object's name on the request), add the root to `PATH_PREFIXES` in `src/adt/service-generator.ts` and 7.58 fixtures to `tests/unit/handlers/generate-service.test.ts`. Evidence: [research note](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-02-smbc-generator.md).

<a id="feat-102"></a>
### FEAT-102 — Generator listing and further SAP generators

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** ABAP authoring

**Idea.** List the generators a system offers (for example `SAPRead type="GENERATORS"`) and run further ones, such as the CSN, analytics or extension-field generators SAP_BASIS 8.16 lists.

**Why it remains.** 8.16 lists ten generators with `fetchAllGenerators=true`; 7.58 lists none without a referenced object. #1122's listing returned about 14,000 characters on 8.16, mostly media types and long descriptions, and each generator has its own input contract. A model can only use a generator ARC-1 has verified, so a listing alone helps little. SAP's own MCP server offers a generic list/schema/run trio (`abap_objects_generator_*`) for its broad catalog; ARC-1 supports two stable choices and keeps the action small.

**Resume with.** A concrete use case for one more generator, a compact listing (id, title, applicable object types, whether ARC-1 can run it), captured responses for that generator on the releases it ships with, and an eval showing the listing helps a model more than a sentence in the tool description.

<a id="feat-78"></a>
### FEAT-78 — Preserve and edit table type definitions

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Object coverage

**Remaining gap.** Preserve and edit access type, keys, initial row count, and reference or range
rows on update. Expose the initial row count and range structure name on reads if needed.

**Why it remains.** `SAPRead` lists the stored access type, primary key and secondary keys.
`SAPWrite` builds a standard table with a non-unique standard key. An explicit `rowType` still
replaces the rest of the definition. The existing refusal for complex definitions without `rowType`
is documented under [table type updates](tools.md#table-type-updates). About one in six table types
on the tested S/4HANA 2023 system has such a definition.

**Resume with.** SAP_BASIS 758 and 816 preserved nine complex definitions in a native
description-only PUT using the stored `<ttyp:tableType>` envelope. Use that approach for a scoped
update after checking pending drafts, object identity, and transported and translated objects. Keep
the refusal for unverified shapes and qualify row or key changes separately.
[Native round-trip evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/abap-types/types/ttyp.md#native-description-only-updates--2026-12-01).

## Diagnostics, data, and code intelligence

<a id="feat-09"></a>
### FEAT-09 — Cross Trace result reader

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Diagnostics

**Idea.** Read and summarize completed Cross Trace records through ADT.

**Why it remains.** A disposable 758 trace confirmed that one native header can supply record counts
and timestamps. A trace header can appear while recording is still in progress, and SAP display
permissions can include traces owned by other users. Record metadata can carry messages, properties
and call stacks even when content is disabled.

**Resume with.** Prove the current ABAP session identity, local recording provenance and completion
contract on the intended ARC-1 route. Start with a byte-capped, allowlisted summary of one trace ID.
[Live qualification](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-12-01-cross-trace-result-qualification.md).

<a id="feat-74"></a>
### FEAT-74 — Qualify dump-filter matching

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Diagnostics

**Remaining gap.** Bounded typed filters and optional schema discovery are implemented for dump
lists, with A4H/001 positive/negative runtime-error matches and synthetic mixed-day/paging controls.
Other releases/auth routes and advertised attributes/operators are not qualified. Wildcard and
whitespace string values remain refused. Model success remains uneven; earlier failures are retained.

**Resume with.** A concrete target or filter task. Verify a positive and negative match on that
target, including date bounds and caller identity, before broadening values or claiming support.
Keep schema discovery optional and ordinary list/detail behavior unchanged.
[Extraction and evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-17-dump-filter-extraction.md).

<a id="feat-69"></a>
### FEAT-69 — Wider syntax-batch qualification

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Diagnostics

**Remaining gap.** Explicit CLAS/INTF/PROG/DDLS lists are implemented through `SAPDiagnose syntax`,
with bounded requests and per-object evidence. A4H/001 establishes the native batch contract;
other releases, live BTP/PP and additional type families remain unqualified.

**Resume with.** A concrete target/type need and comparison with its native single-object checks.
Transport integration additionally needs policy, failure isolation and source reconciliation:
a current-source check never proves a historical transport snapshot. No automatic collector or
hidden raw-HTTP scheduling. [Plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-10-19-bounded-syntax-checks.md).

<a id="feat-105"></a>
### FEAT-105 — Caller-named main program for include syntax checks

- **Priority / effort / status:** P3 / S / Revisit on trigger
- **Category:** Diagnostics

**Idea.** An optional `SAPRead type="SYNTAX"` / `SAPDiagnose action="syntax"` parameter that names the
main program an `INCL` is checked in, sent as `?context=`, as proposed in
[#1305](https://github.com/arc-mcp/arc-1/issues/1305).

**Why it remains.** ARC-1 uses the main program that the include metadata names when SAP lists exactly
one, and otherwise returns `checked:false` with up to five candidates. A caller-named program helps only
the several-programs case: SAP validates `?context=` against its own main-program list and rejects any
other program ("Master program X is invalid for include Y"), even one that contains the `INCLUDE` but was
never generated (8.16, `SAPMS38M`). Stored and draft code can be checked through the main program itself.
`SAPActivate` has the same gap: an include with several main programs is refused, while an explicit
`?context=` from SAP's list activates it on 7.58 and 8.16.
The `SAPRead` and `SAPDiagnose` schemas sit at their description-count budgets in
`scripts/ci/check-tool-schema-budget.ts`, so a parameter also needs a budget raise and snapshot updates.

**Resume when.** A user needs to check unsaved text of an include that has several main programs. Accept
only a program from SAP's list and reuse the metadata path in `src/handlers/syntax.ts`.

<a id="feat-110"></a>
### FEAT-110 — Request an ATC exemption for one finding

- **Priority / effort / status:** P3 / S / Revisit on trigger
- **Category:** Diagnostics

**Remaining gap.** `SAPDiagnose action="atc_exemption_proposal"` prepares SAP's proposal on 758 and 816
([#1341](https://github.com/arc-mcp/arc-1/pull/1341)). Sending the request is not built, and approvers and
reasons are not listed. [#990](https://github.com/arc-mcp/arc-1/issues/990) was closed without evidence
from the reporter's landscape (BTP central check system).

**Design.** Existing `write` scope and `SAP_ALLOW_WRITES`, no new flag or scope. Request only, one finding
per call, no shared SAP user over HTTP, package allowlist against the object's real package. Submit only
if SAP enables `thisFinding` in a fresh proposal. Never widen the scope. Extensions cannot provide it
because they may not POST to ADT paths.

**Resume when.** A user needs to send requests through ARC-1 and can test it on their system; for a central
check system, a working proposal call there comes first.
[Contract, SAP code findings and open points](https://github.com/arc-mcp/arc-1/blob/main/docs/research/issues/990-atc-exemption-request.md).

<a id="feat-71"></a>
### FEAT-71 — Dictionary activation log

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** Diagnostics

**Remaining gap.** [#1011](https://github.com/arc-mcp/arc-1/pull/1011) verified a readable advertised
DOMA log on 758. Saved logs have no verified latest-attempt correlation. Two model evaluations
misinterpreted historical evidence despite explicit caveats; other types/releases remain unqualified.
A failed `TABL` activation now appends SAP's check of the inactive draft (field, line, column; verified
on 7.54), and `TTYP`/`DTEL` activation already names the cause, so the log is not needed for those cases.

**Resume with.** A concrete historical-log workflow that preserves uncertainty, or independent
native correlation evidence. Keep the experiment deferred and never label saved messages as proof
of a recent activation. [Failed controls](https://github.com/arc-mcp/arc-1/blob/5725fab6515f7a410e3e488003ae1a7aa3d8c249/docs/research/2026-10-17-diagnostic-main-decision.md).

<a id="feat-91"></a>
### FEAT-91 — Validate the legacy dump user filter

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Diagnostics

**Remaining gap.** The older user-only path still inserts its trimmed value into the query grammar.
Typed-filter calls validate this value, but ordinary calls preserve existing behavior. The extraction
adds compatibility tests rather than changing SAP user-name or wildcard semantics without evidence.

**Resume with.** Verify supported username characters and matching semantics, then add a narrow
validator without schema discovery on the legacy path. Retain fail-before grammar tests and a live
positive match. [Original finding](https://github.com/arc-mcp/arc-1/blob/5725fab6515f7a410e3e488003ae1a7aa3d8c249/docs/research/adt-vscode-1.2/evidence/diagnostics-review/claude-review-1.md).

<a id="feat-94"></a>
### FEAT-94 — Verify the dump feed window on more releases

- **Priority / effort / status:** P3 / S / Needs environment
- **Category:** Diagnostics

**Remaining gap.** Dump lists from a SAP_BASIS release below 7.53 carry a note when the older feed
handler may have cut them to 24 hours. The class per release comes from SAP Note correction
instructions; the window itself was read on 7.50 (24 hours) and 7.58 (2000 days) only. 7.31, 7.40,
7.51 and 7.52 run the same older class, and 7.53–7.57 and 8.16 the newer one, unverified. A target
that reports its release neither to the probe nor to the caller's own read, and has no
`SAP_ABAP_RELEASE`, gets no note.

**Resume with.** A target on one of those releases: read the `compute_timestamp_from` call in its
dump feed handler, or list dumps older than one day and compare with ST22. Adjust the release
threshold only on that evidence. [Mechanism and release table](https://github.com/arc-mcp/arc-1/blob/main/docs/dev-guide.md#dump-detail-on-sap_basis-750).

<a id="feat-50"></a>
### FEAT-50 — ADT type-probe fixture coverage

- **Priority / effort / status:** P3 / XS per fixture / Contributor-driven
- **Category:** Diagnostics

**Idea.** Add recorded ADT type-availability probe fixture sets from SAP product lines and
authorization setups not represented in the replay tests.

**Why it remains.** The probe classifier needs real discovery and endpoint responses from more
landscapes, including cloud and restricted-authorization setups. Existing synthetic fixtures test
branches, but cannot replace release-specific evidence.

**Resume with.** Follow the
[fixture contribution guide](https://github.com/arc-mcp/arc-1/blob/main/docs/probe-adt-types.md),
compare the existing fixture sets, and contribute sanitized captures plus replay assertions for the
observed verdicts. Prior context:
[issue #162](https://github.com/arc-mcp/arc-1/issues/162),
[PR #163](https://github.com/arc-mcp/arc-1/pull/163), and
[PR #170](https://github.com/arc-mcp/arc-1/pull/170).

<a id="feat-32"></a>
### FEAT-32 — Stable data-preview pagination

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** Data access

**Idea.** Support bounded continuation of large table previews without suggesting that ADT
freestyle SQL supports a reliable generic `OFFSET`.

**Why it remains.** Result caps protect memory, but callers cannot request the next stable page.
Offset pagination is not supported by the relevant ADT endpoint and would be unstable without an
ordering key.

**Resume with.** Design keyset pagination for named-table preview where a unique ordering can be
proven. Refuse ambiguous tables, preserve all data-preview gates, and include a schema-only mode if
it can reuse the same safe contract.

<a id="feat-86"></a>
### FEAT-86 — Additional stored-text profiles and persistence

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** Data access

**Remaining gap.** `SAPQuery(action="long_text")` covers guarded discovery, ordered reads, stored header
references, and bounded phrase search for the qualified FF06/4103 classic ITF profile
([implementation and evidence](https://github.com/arc-mcp/arc-1/pull/1012)). Other container/code-page
profiles, legacy ITCRF references, and non-ITF/STXB text remain unsupported. 750 systems without the
ADT preview endpoint stay unsupported. Memory, archives, custom/upgrade persistence, and Smart Forms or
Adobe form layouts need separate API evidence; they cannot be inferred from ordinary table bytes.

**Resume with.** A concrete unsupported customer case and independently generated SAP oracle
fixtures for that profile or persistence route. Preserve exact keys, typed errors, current-user
identity, data gates/blocklists, cumulative budgets, and content-redacted audit logs. Matching
rereads are not a snapshot; opaque compressor trailers are not authenticated. Keep
[#1000](https://github.com/arc-mcp/arc-1/issues/1000)'s companion-service option extension-only
and separate from this reader, as with FEAT-76.
No RFC or dynamically executed ABAP fallback belongs in the reader
([ADR-0009](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0009-abap-execution-and-rfc-belong-in-extensions.md)).

<a id="feat-87"></a>
### FEAT-87 — Preserve repeated spaces in general data queries

- **Priority / effort / status:** P2 / S / Needs research
- **Category:** Data access

**Remaining gap.** The tested 816 ADT preview handler condenses repeated spaces inside SQL
literals. General `TABLE_QUERY` and free-SQL predicates can therefore match a different key.
The stored-text reader preserves its own literals; the general query paths still need a fix.
The behaviour is release-specific: on 7.58 (2026-11-16) a `TABLE_QUERY` equality on an `STXL`
`TDNAME` containing 19 internal spaces returned 37 rows with exactly 19 spaces and none with
1, 2, 18, 20 or 31.

**Resume with.** Positive and negative live cases for leading, internal and trailing spaces in
equality, LIKE and IN predicates. Preserve existing query semantics and safety gates; qualify the
backend grammar before generalizing the stored-text workaround.

<a id="feat-88"></a>
### FEAT-88 — Application-log discovery and wider qualification

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** Data access

**Remaining gap.** Exact `SAPQuery(application_log)` reads use SAP's native OData service;
restricted-user allow/deny checks passed on 7.58. Severity filtering, the whole-log message count,
detail level and positional context values are available. Still missing: finding logs by
object/time range, per-severity counts and context-field labels (native `HeaderSet` provides both
but would add a third request whose restricted-user behaviour is untested), long-text/detail bodies,
BTP ABAP, principal propagation and additional active-service releases. The native service does not
expose message class, number or variables; those exist only in BALDAT and stay excluded. Positive
`$top` limits output, not SAP's full-log load. Do not add `/$count`, broad text searches, or BALDAT
fallback without separate authorization and resource-cost evidence.
The earlier restricted-user checks covered unfiltered reads; severity filtering still needs its
own restricted-user allow/deny qualification.

**Resume with.** A concrete support workflow and an active service on the target landscape.
Qualify native filters, time zones, DCL/BAdI restrictions and pagination before expanding the tool;
for `HeaderSet`, a restricted-user test first.
See the [native-reader investigation](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-18-application-log-native-reader.md).

<a id="feat-89"></a>
### FEAT-89 — Additional typed data-cluster use cases

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** Data access

**Remaining gap.** [PR #844](https://github.com/arc-mcp/arc-1/pull/844) also proposes INDX/custom
clusters, DDIC layouts and legacy formats. Stored SAPscript texts and native application-log reads
do not replace these capabilities. Broad integration is deferred: the proposed parser needs
independent allocation/row/depth limits, exact fragment identity, and qualified encoding/layout
semantics. Prefer purpose-specific native APIs where available.

**Resume with.** A named customer workflow that cannot use an existing API, plus sanitized native
fixtures and expected values across the relevant releases/platforms. Preserve data gates, blocklists,
current-user identity, and bounded output; no RFC or executed ABAP fallback in core (ADR-0009).

<a id="feat-95"></a>
### FEAT-95 — Retire the TABLE_CONTENTS sqlFilter

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Data access

**Remaining gap.** `TABLE_CONTENTS` sends `sqlFilter` as a bare condition to the DDIC data preview.
The tested 758 and 816 systems refuse these bodies with "Only SELECT statement is allowed";
ARC-1 points callers to `TABLE_QUERY` `where`. The documented 750 test system returns 404 for both data-preview
collections, so it cannot settle compatibility on other 750 systems. The DDIC
preview does accept a full `SELECT`, but on 758 and 816 it runs whatever table that statement names and
ignores `ddicEntityName`, so wrapping the condition into a `SELECT` would turn TABLE_CONTENTS into
free SQL outside the data-source analyzer and the `allowFreeSQL` gate.

**Resume with.** A deprecation path, or a named preview-enabled target that accepts a condition-only
body. Any retained support needs evidence that the body cannot select another table or bypass the
free-SQL gate. Check the SELECT prefix guard with Unicode case folding too. Do not build a
`SELECT` from caller text for the DDIC preview.

<a id="feat-98"></a>
### FEAT-98 — Native CDS preview route

- **Priority / effort / status:** P3 / S / Revisit on trigger
- **Category:** Data access

**Idea.** Read CDS entity data through `/sap/bc/adt/datapreview/cds` for SAP users granted that route
but not `/datapreview/freestyle` ([#1194](https://github.com/arc-mcp/arc-1/issues/1194)). Closed draft
[#1198](https://github.com/arc-mcp/arc-1/pull/1198) added `SAPRead type=CDS_PREVIEW` for active DDLS
without parameters: it resolves the CDS entity, builds the SELECT itself and keeps the data-preview gates
and blocklist. Parameters and association paths would extend it.

**Why it remains.** The route grants nothing narrower. On SAP_BASIS 758 and 816, `/cds` and `/ddic` run any
SELECT body, whatever `ddlSourceName` or `ddicEntityName` names. On 758, `/cds` and `/freestyle` both run it
through `CL_ADT_DP_OPEN_SQL_HANDLER`, which checks authorization for every table or view the SELECT reads,
and `TABLE_QUERY` returned the same rows and DCL filtering. Granting `/freestyle` with
`SAP_ALLOW_FREE_SQL=false` covers the same reads.

**Resume when.** An authorization trace of a restricted user shows `/cds` returning rows that `/freestyle`
refuses for the same SELECT, or SAP limits the `/cds` SQL body to the view in `ddlSourceName`. Start from
the closed PR's branch.

<a id="feat-36"></a>
### FEAT-36 — Type information

- **Priority / effort / status:** P3 / S / Blocked
- **Category:** Code intelligence

**Idea.** Return inferred or declared ABAP type information at a source position.

**Why it remains.** No reliable endpoint has been found on the available systems. Reconstructing
types locally would duplicate a compiler incompletely.

**Unblock when.** ADT discovery exposes a supported endpoint and it can be demonstrated on a real
object and release.

<a id="feat-79"></a>
### FEAT-79 — DDIC-aware dependency context

For the DDIC lookup, abap-adt-api can require an exact name and a usable ADT URI. These options provide a reference for verifying which object a bare type name denotes. [Upstream implementation](https://github.com/marcellourbani/abap-adt-api/commit/dbcccf2).

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Code intelligence

**Remaining gap.** `SAPContext(deps)` now reserves bounded lookup slots for explicit OO and literal
function references. At `maxDeps=5`, `SU_USER/BAPI_USER_GET_DETAIL` returns five class contracts
on SAP_BASIS 750 SP02 and 758 SP02. Bare body types can still reach the class endpoint, and the
compressor has no DDIC contracts. A local class declared in another include of a global class
still counts as an explicit reference and fails its lookup. Function-module signature parameter
types remain outside dependency extraction. [Function-body parser and original reproducer](https://github.com/arc-mcp/arc-1/pull/911)

**Resume with.** Verify bounded object-kind resolution and useful DDIC contracts for ambiguous body
types, then qualify signature type references on both releases. Recheck attempted candidates and
contracts at the same limit, including failed reads and per-user source authorization.

<a id="feat-96"></a>
### FEAT-96 — Bounded class overview and large-read policy

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Code intelligence

**Remaining gap.** An optional bounded class overview and a predictable large-source response policy
could help unknown-member discovery. Define completeness, continuation, and opt-in/default behavior
before changing existing full-source reads. Broader local/interface/inherited signature resolution
also needs explicit ownership and ambiguity rules. Existing named-method, grep, range and own-MAIN
signature reads cover focused requests; they do not establish a complete inherited API.

**Evidence.** [Focused-read implementation and live measurements](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-29-read-token-quick-wins/README.md)
separate returned model context from SAP transfer. The October 31 BTP/HTTP qualification and
strict model traces also expose unnecessary follow-up reads after a sufficient method body; a
wording-only experiment did not improve that sample, and the post-review five-case run still
failed the implementation-only call budget. Metadata first adds a call when the member
is already known, and caching alone does not shrink returned source.

SAP's ADT MCP offers a symbol map for one class or interface include. fr0ster also supports program event and routine outlines. Use the single-include case as the comparison baseline and measure both returned text and backend transfers. [SAP tool inventory](https://community.sap.com/t5/technology-blog-posts-by-sap/abap-development-tools-mcp-server-major-update-available/bc-p/14509150/highlight/true), [fr0ster partial source reads](https://github.com/fr0ster/mcp-abap-adt/pull/414).

**Resume with.** Compare equal completed unknown-member tasks across representative classes and
clients, including retries and discovery calls. Demonstrate a useful improvement before adding a
default cap or automatic overview. Preserve source/editable hashes, version and per-user cache
boundaries, and explicit full reads.

<a id="feat-97"></a>
### FEAT-97 — Complete SHLP definitions and effective appends

- **Priority / effort / status:** P3 / M / Needs research
- **Category:** Object coverage

**Remaining gap.** Native active partial SHLP metadata is available through SAPRead and SAPContext.
Selection-method/exit headers, collective assignments, parameter positions/defaults, inactive content
and effective append provenance remain unavailable. The bounded reader needs no SQL or execution.

**Resume with.** A concrete full-definition use case, an independent complete-definition oracle and
positive append fixtures covering switch/interface semantics. Preserve data/SQL permissions and
keep execution/export extensions outside core. BTP and live restricted-user/PP qualification remain
separate evidence requirements. See [native evidence](https://github.com/arc-mcp/arc-1/blob/main/docs/research/abap-types/types/shlp.md) and
[implementation plan](https://github.com/arc-mcp/arc-1/blob/main/docs/plans/2026-10-29-shlp-native-metadata.md).

## CI and operations

<a id="feat-42"></a>
### FEAT-42 — Additional CI output formats

- **Priority / effort / status:** P3 / XS / Revisit on trigger
- **Category:** CI

**Idea.** Add JUnit or Code Climate output to `arc1-cli check` for a CI platform that needs it.

**Why it remains.** Text, JSON, and Checkstyle already cover current workflows. More serializers are
cheap but create maintenance surface without a consumer.

**Resume when.** A supported CI integration cannot consume the existing formats; add only its
specific format with a golden-file test.

<a id="ops-02"></a>
### OPS-02 — Bounded deep health check

- **Priority / effort / status:** P3 / S / Needs research
- **Category:** Operations

**Idea.** Add an optional health probe that checks the configured SAP target and reports a bounded,
non-secret failure class.

**Why it remains.** `/health` intentionally proves process liveness only. A deep check can consume
SAP capacity, fail during transient maintenance, and needs an authentication policy.

**Resume with.** Define separate readiness semantics, a short timeout, rate limiting or caching,
and output that never exposes SAP responses or credentials.

<a id="ops-05"></a>
### OPS-05 — SAP Cloud Logging and OpenTelemetry

- **Priority / effort / status:** P2 / L / Revisit on trigger
- **Category:** Operations

**Idea.** Export structured logs, traces, and metrics through an OpenTelemetry-compatible path and
document SAP Cloud Logging integration.

**Why it remains.** ARC-1 has structured logs and audit sinks, but no supported OTel pipeline or
Cloud Logging binding. Operational logging and the BTP Audit Log sink serve different purposes;
adding Cloud Logging must preserve the audit contract.

**Resume when.** A production operator needs Cloud Logging or requires migration of an existing
Application Logging deployment. Define the required signals, retention, service binding, and
exporter support before implementation.

<a id="ops-06"></a>
### OPS-06 — Per-user SAP session reuse beyond single-target Cloud Connector PP

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Operations

**Idea.** Reuse a per-user SAP session across MCP HTTP requests for the routes that still log on
again for every tool call: multi-target PP clients and single-target PP destinations that return a
Bearer token (OAuth2UserTokenExchange), a SAMLAssertion, or a credential without a usable JWT expiry.

**Why it remains.** HTTP mode builds an MCP Server per request. The shared single-target transport
and, since [#1085](https://github.com/arc-mcp/arc-1/issues/1085), single-target Cloud Connector PP
transports (keyed by the exact per-user credential and route) are reused until ten minutes or JWT
expiry. The affected deployment still needs to confirm the cause of its reported 400 responses.
Multi-target clients and the Bearer/SAMLAssertion PP routes are still built per request,
so each tool call logs on again and refetches a CSRF token. On SAP_BASIS 816 such bursts coincided
with fresh stateful contexts failing (`400 Session not found`); see the
[investigation](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-09-27-sap-816-session-failures.md).
SAMLAssertion requests also send `x-sap-security-session: create`, so reuse there needs its own
evidence.

**Resume when.** A multi-target or Bearer/SAMLAssertion PP deployment reports `400 Session not found`
or failed stateful closes under load, or SAP logon volume becomes an operator concern. Key any cache
by SAP identity and token lifetime, keep users isolated, keep ADR-0007's request-local Basic
credentials, and keep ADR-0010's per-call drift checks. Reuse the single-target bound and revocation
notes in
[security-model R21](https://github.com/arc-mcp/arc-1/blob/main/docs/security-model.md#r21-shared-login-credential-freshness).

<a id="ops-07"></a>
### OPS-07 — Signed single-file executables

- **Priority / effort / status:** P3 / M / Revisit on trigger
- **Category:** Operations

**Idea.** Close the gaps of the unsigned Node SEA executables shipped with each release: code
signing/notarization, embedded UI assets, `ARC1_PLUGINS` support, and a Windows arm64 target.

**Why it remains.** The executables remove the thousands-of-files antivirus scan, but an unsigned
Windows binary is still scanned once on first start, and the SEA build does not embed the UI assets
or verify plugin loading. Signing needs a certificate and secret handling that the project does not have.

**Resume when.** Users report SmartScreen/Defender blocks despite checksums, or a supported
`windows-11-arm` runner is available. Define the signing identity and key custody first; verify
plugin loading in a SEA before claiming support.

<a id="ops-08"></a>
### OPS-08 — SAP outage isolation and queue deadlines

- **Priority / effort / status:** P2 / M / Needs research
- **Category:** Operations

**Idea.** Define target-specific circuit-breaker behavior and bounded queue waits for SAP calls.

**Why it remains.** SAP ref. 137800 calls for outage protection. ARC-1 has HTTP timeouts, bounded
retry paths and concurrency admission, but no built-in circuit breaker; ordinary semaphore waits
lack a queue deadline. Entirely inconclusive feature probes, including HTTP 502/503/504, repeat on
later calls to that multi-target route; single-target mode repeats them in the background, with one login a
minute and at most five full probes. Neither those probes nor a semaphore suppress outage traffic.
See the [current gap assessment](https://github.com/arc-mcp/arc-1/blob/main/docs/research/2026-10-21-sap-api-policy-custom-mcp.md).

**Resume with.** Define transient-failure classification, target isolation, recovery probes, queue
deadlines and actionable errors. Test outage/recovery without replaying uncertain writes, treating
one user's authorization denial as a system outage, or letting one failed target block healthy ones.
Compare application and gateway controls before choosing where the breaker belongs.

<a id="feat-07"></a>
### FEAT-07 — Native TLS listener

- **Priority / effort / status:** P3 / M / Revisit on trigger
- **Category:** Operations

**Idea.** Let the standalone HTTP server terminate TLS directly with documented certificate
loading and rotation behavior.

**Why it remains.** A reverse proxy or platform router is the supported and more capable default.
Native TLS is useful only where operators cannot deploy one.

**Resume when.** A real supported topology requires direct termination. Specify certificate-chain
loading, encrypted key handling, reload/rotation, HTTP-to-HTTPS behavior, and integration tests.

## Documentation

<a id="doc-02"></a>
### DOC-02 — Basis administrator handbook

- **Priority / effort / status:** P2 / M / Ready
- **Category:** Documentation

**Idea.** Create a short Basis-first entry point that connects the existing deployment, role,
principal-propagation, Cloud Connector, certificate, transport, and troubleshooting material.

**Why it remains.** The facts exist across several accurate pages, but a Basis administrator still
has to infer the ownership sequence and evidence handoffs. This is consolidation and review, not a
second deployment runbook.

**Resume with.** Build a role-based index and checklist from the canonical pages, then have an
independent Basis administrator validate terminology and handoff steps. Keep configuration details
in their existing single sources of truth.
