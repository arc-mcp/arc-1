# ARC-1 Developer Guide — Extended Reference

Verbose companion to [AGENTS.md](../AGENTS.md) (the always-loaded agent guide). AGENTS.md keeps
task→file routing and config terse to save per-session tokens; this file holds the full Key-Files
gotchas (hard-won, live-verified) that used to live there, and points at the existing verbose config
reference. When AGENTS.md routes you
to a task and you need the deep background (exact endpoints, version quirks, verified behaviors),
read the matching row here. Content moved verbatim from the pre-2026-06 root file; module pointers
reflect the post-consolidation handler layout (dispatch.ts + per-tool modules + write/ package).

## BTP documentation

`docs_page/btp-overview.md` is the shared task map for people and assistants; the deployment
runbook owns the ordered commands. Example READMEs explain their files, not another setup sequence.
Keep the map readable as raw Markdown as well as HTML. `docs_page/multi-target-authorization.md`
owns target-access readiness and the static-role procedure; the old setup anchor links there.
`docs_page/llms.txt` is only a short entry/task map, copied unchanged by MkDocs; there is no manifest
or custom build hook. The optional worksheet owns handoff inputs, expected evidence and stop conditions.

In operator prose, call `standard` **standard access** and `xsuaa-attribute` **target-filtered access**.
These are the only two accepted values; use them consistently in examples and runtime state. Filtering is
optional IAM-assigned target access, not automatic discovery of SAP accounts or a mandatory IAS setup.

When changing setup guidance, check the relevant runtime/descriptor and existing examples together.
Run the focused documentation/profile tests and strict MkDocs build, then follow the affected task
from Start Here. Verify one next step, no overwritten settings and distinct evidence for safe reads
and SAP identity. Keep code-review notes and test results out of public setup instructions.

Optional human/LLM comparison: give readers the same task and source revision (single PP, multi PP,
unknown OAuth scope, or adding a client). Record correct profile/next step, unresolved inputs,
unsafe suggestions and unnecessary page changes, before and after. Supply Start Here explicitly
and note whether HTML or raw Markdown was used. A passing build is not a measured usability gain;
ordinary corrections need no paid model run or live deployment.

## Configuration — full reference

Lives in [docs_page/configuration-reference.md](../docs_page/configuration-reference.md) (defaults,
CLI flags, clamps, layer interactions — the user-facing reference is the single verbose source;
duplicating it here proved to drift). AGENTS.md keeps only the safety-relevant rows; the rest of its former compact table is under
"Moved from AGENTS.md" at the end of this file.

## Native IDE source links

VS Code navigation composes ARC-1 research with the local SAP ADT MCP resolver. The initialize hint in
`server-instructions.ts` is always sent to authorized connections; its wording makes navigation optional.
No ARC-1 flat-file URI builder or destination-map header
remains. Require a user-confirmed backend/client mapping; never infer it from a SID or bypass an
ARC-1 denial. [Native acceptance and limits](research/ide-navigation-verification.md).

Eclipse: `src/server/ide-links.ts` appends a separate, bounded text block after successful research
dispatch. Preserve source/JSON, ignore arbitrary backend URIs, and avoid extra SAP requests. The real
SID comes from config or the selected multi-target destination's `sap-sysid`, never its route alias.
HTTP requires both `ARC1_IDE_LINKS=eclipse` and a request-local `Arc1-Ide-Client: eclipse` preference.
Direct CLI exports stay undecorated. `src/cli-ide.ts` generates Eclipse fragments offline.
Tests: `server/ide-*`, `handlers/dispatch-ide-links`, `cli/ide-setup`, and `cli/runtime`.

## Live relations verification

From a repository checkout after `npm ci`:

```bash
npm run bench:context-parsing
```

The benchmark is synthetic CPU-only work: no SAP connection or credentials. It checks output
equality before comparing uncached/warm parsing time; it does not measure SAP latency or process RSS.

The smoke command builds ARC-1 and starts isolated read-only stdio servers against a real SAP system.
Export `TEST_SAP_URL`, `TEST_SAP_USER`, `TEST_SAP_PASSWORD` and `TEST_SAP_CLIENT` using your normal
local secret handling (do not put credentials in tracked files). It uses direct Basic authentication
with normal TLS verification, not a BTP principal-propagation or Cloud Connector deployment test.
Provide one to eight existing qualified roots (see the type table below), for example:

```bash
export TEST_RELATION_CASES='[{"action":"relations","type":"CLAS","name":"ZCL_ORDER","direction":"outgoing","depth":1,"maxResults":20}]'
npm run test:relations:smoke
```

Replace the example with an existing object. This command does not create fixtures or write to SAP.
It checks denied/available tool visibility, bounded traversal and missing-root rejection, and reports
counts rather than source bodies. Both scripts are typechecked, linted and included in the file-size
ratchet; live smoke is deliberately manual, not an automatic CI network dependency.
Feature prerequisites and result limits: [Live relations](../docs_page/live-relations.md).

## Experimental multi-target v1 — developer map

> **Read first:** ADR-0011 (`adr/0011-broader-pinned-pp-mutations.md`) supersedes ADR-0010's CLAS/INTF
> adapter. Listed `SAPWrite` actions and activation on pinned strict-PP routes now run through the
> single-target handlers (`plans/2026-11-12-pinned-writes-shared-handlers.md`). Where this map still
> describes the ADR-0010 adapter or its plan, that text is historical.

Terminology: **ARC-1 multi-target** means multiple SAP system/client targets. `mta.yaml` and an MTAR
use SAP's separate **Multi-Target Application** packaging terminology.

### Read order and request flow

1. Read [ADR-0006](adr/0006-experimental-read-only-multi-target.md) for the security boundary and
   [ADR-0007](adr/0007-shared-basic-identity-for-read-only-multi-target.md) for the default-off
   Basic shared-identity exception, then
   the [normative implementation plan](plans/destination-discovered-multi-target-v1.md). The
   [setup](../docs_page/multi-target-setup.md) and
   [administration](../docs_page/multi-target-administration.md) guides are the user/operator contract.
   For opt-in target authorization, also read
   [ADR-0008](adr/0008-opt-in-xsuaa-target-authorization.md), the
   [accepted spec](plans/xsuaa-target-authorization.md) and its linked implementation/live-validation
   record. These qualify only enforced mode; standard behavior must remain unchanged.
   For scoped writes, read [ADR-0010](adr/0010-pinned-pp-multi-target-writes.md), its
   [implementation contract](plans/2026-10-22-multi-target-pinned-writes.md), and the
   [operator guide](../docs_page/multi-target-writes.md).
2. At startup, `src/server/destination-discovery.ts` projects subaccount destinations into a
   secret-safe shape, `destination-registry.ts` validates them, and `server.ts`/`http.ts` create the
   pinned and aggregate HTTP factories.
3. An authenticated request selects a target from the pinned path or explicit aggregate `target`.
   `multi-target-server.ts` performs the early policy/scope/rate checks; `server.ts` performs the
   uncached selected-destination lookup and drift check; PP stays per-user, while Basic credentials
   are bound behind `multi-target-shared-auth-state.ts`; `dispatch.ts` runs the normal tool pipeline.
4. `SAPTargets` is an aggregate-only MCP tool. Standard readers get target/description/identity when multiple
   targets exist; admins get secret-safe registry diagnostics and passive Basic runtime health.
   Enforced readers get the tool only with more than one granted active target; zero grants expose
   no tools, and one target stays explicit in the SAP tool schemas. Admins get complete bounded
   diagnostics at zero/one/many grants, not execution permission. There is no HTTP target-catalog endpoint and
   catalog reads never probe SAP.

### Invariants

- Default off; BTP CF only; XSUAA-only route auth; `ARC1_CACHE=none`; standard tool mode; UI,
  plugins and shared cookies remain unavailable. ADR-0010 permits only scoped CLAS/INTF writes and
  whole-owner activation on explicitly enabled pinned PP targets with exact write grants; aggregate,
  Copilot and Basic routes remain mutation-free. Transport/Git management remains unavailable. PP
  targets are strict per-user. Basic is a separate default-off shared identity, never fallback, and
  requires exactly one CF instance. ATC and ABAP Unit are available as workload-producing reads;
  operators can disable them with `SAP_DENY_ACTIONS`.
- `/mcp` is never assigned a discovered destination. In standard mode an optional single-target `/mcp` is configured
  independently and may coexist with pinned `/<PUBLIC-SYSTEM>/<CLIENT>/mcp` and aggregate
  `/multi/mcp` routes. Enforced mode rejects that mixed configuration before startup network calls.
- The public target is immutable `SYSTEM-OR-ALIAS/CLIENT`. Without `arc1.target_alias`, the public
  system segment is the real SID. An alias is allowed only to distinguish independent systems that
  reuse a real SID/client; it never replaces the required real `sap-sysid` or `sap-client` used by
  SAP. Exactly one public ID is mounted per destination, and duplicate checks use that ID.
- Destination names stay out of routes and reader output. Secret-projected Admin `SAPTargets`
  diagnostics may expose the internal destination name and real SID/client.
  Raw URLs, credentials, tokens, certificates, and Cloud Connector location IDs never enter the
  registry or `SAPTargets` output.
- Effective access is the intersection of the structural v1 ceiling, instance ceiling, destination
  policy, XSUAA scope, and the selected propagated/shared SAP identity's authorization. No layer may
  expand another.
- Discovery is a startup snapshot. Non-secret destination changes require an app restart, and
  per-request drift checks fail closed until that restart. Basic User/Password rotates hot through
  a process-wide per-target gate: HMAC generation only, bounded queue/timeout, bounded retained
  rejected generations, one auth attempt, and no raw secret in retained/output state.

### Change these together

- Pinned writes (ADR-0011): `multi-target-write-surface.ts` (admission), verified request
  projection/runtime config, the `pinnedWrite` barrier in `src/adt/http.ts`, `isPinnedTransportAllowed`
  in `safety.ts`, activation scope in `devtools.ts` (`confirmPreaudit`), the dispatch recheck, and the
  focused `pinned-shared-{handlers,families}` / `http-pinned-write` / `multi-target-writes` tests.
- Destination properties/validation: `multi-target-destination-config.ts`,
  `multi-target-identity.ts`, `destination-discovery.ts`, `destination-registry.ts`,
  `multi-target-runtime.ts`, and their tests. Target syntax, pinned route matchers, aggregate pattern,
  and edge-rate matching must continue to share the identity module.
- Tool/action surface: `multi-target-tools.ts`, `multi-target-server.ts`, `src/authz/policy.ts`,
  `src/handlers/dispatch.ts`, tool-definition budget checks, and focused policy/tool tests.
- Routes/auth/metadata: `src/server/{http,server}.ts`, XSUAA scopes/roles, and
  `http-multi-target-routes.test.ts` plus `multi-target-pp-retry.test.ts`.
- Feature evidence: `multi-target-feature-state.ts`, `src/handlers/feature-cache.ts`, probe call sites,
  and feature-cache/multi-target-server tests. A Basic credential-generation change clears successful
  evidence.
- Shared Basic auth: `multi-target-shared-auth-state.ts`, selected-destination request preparation,
  centralized final/synthetic 401 classification in ADT HTTP, catalog passive health, and focused
  lockout/rotation/secret-leak tests. Construct one guard per process, never per MCP server/transport.
- Catalog behavior: `multi-target-catalog.ts`, the `SAPTargets` definition/handler, both user guides,
  and `multi-target-server.test.ts`.
- Deployment prerequisites: `src/server/{config,types}.ts`, `mta.yaml`, its extension example, setup
  docs, `config.test.ts`, `mta-descriptor.test.ts`, and `plugin-manifest.test.ts`.

### Focused verification

```bash
npx vitest run \
  tests/unit/server/destination-discovery.test.ts \
  tests/unit/server/destination-registry.test.ts \
  tests/unit/server/multi-target-destination-config.test.ts \
  tests/unit/server/multi-target-runtime.test.ts \
  tests/unit/server/multi-target-basic-auth.test.ts \
  tests/unit/server/multi-target-shared-auth-state.test.ts \
  tests/unit/server/multi-target-tools.test.ts \
  tests/unit/server/multi-target-server.test.ts \
  tests/unit/server/multi-target-pp-retry.test.ts \
  tests/unit/server/http-destinations.test.ts \
  tests/unit/server/http-multi-target-routes.test.ts \
  tests/unit/handlers/multi-target-errors.test.ts \
  tests/unit/authz/policy.test.ts

npx vitest run \
  tests/unit/server/config.test.ts \
  tests/unit/server/mta-descriptor.test.ts \
  tests/unit/plugin/plugin-manifest.test.ts

npm run btp:validate
```

### Shared mutation lifecycle

`src/adt/crud.ts::withLockedMutation` (lock → operation → unlock in one stateful session; an unlock
error replaces the primary error) serves `safeUpdateSource` and `safeUpdateClassInclude` in every
mode. Pinned multi-target writes (ADR-0011) use the same single-target handlers; there is no separate
pinned lifecycle or adapter. Their extra controls are central:

- **Admission** — `multi-target-write-surface.ts` (`SHARED_PINNED_ACTIONS`, single-target Zod keys,
  `preaudit=false`, caller transports on both lists; `edit_content` is not admitted, and
  `pruneDefinition` drops its fields and guidance from the catalog), applied by the HTTP gate and again in
  `handleToolCall`, which repeats `multiTargetInvocationDecision` for every tool when
  `config.targetId` is set. A new `SAPWrite`/`SAPActivate` policy row fails
  `pinned-shared-handlers.test.ts` until it is listed or explicitly not admitted.
- **Wire barrier** — a write-enabled pinned client carries `pinnedWrite`; `AdtHttpClient.request()`
  turns off transient (503/429/DB) retries for POST/PUT/DELETE and refuses any `corrNr` (any case,
  every occurrence) not on both lists. Definitive rejections keep their single retry (401, 406/415
  negotiation, and a 403 only with `x-csrf-token: Required`; a plain 403 is not resent). A write path
  carrying the CTS request anywhere other than `corrNr` must be refused at admission.
- **Lock request** — `lockObject` checks the `CORRNR` SAP returns (a save without `corrNr` is
  recorded there) and unlocks before refusing. A save with no request at all is SAP's decision.
- **Single target** — `SAP_ALLOWED_TRANSPORTS`: `handleToolCall` refuses a caller's off-list request before
  the first SAP call and `request()` checks every `corrNr`. A request that SAP returns (lock, create check,
  package move, catalog deletion, API state) needs `checkObjectTransport` where it is read. `set_api_state` has
  no lock: SAP records it in the request that already holds the `APIS` entry, even if the caller names another.
- **Create without a request** — `resolveCreateTransport` skips `$` packages. Otherwise a pinned
  check needs explicit non-recording or one lock request allowed by both lists before any batch
  write. On 7.58 and 8.16 SAP generated requests for PROG, INCL, INTF and FUGR without naming them
  in the response. Server-driven creates (including UIAD) rely on SAP's own checks.
- **Activation scope** — `confirmPreaudit` refuses objects SAP adds that are neither requested nor a
  sub-resource of a requested object. Caller `preaudit=false` is refused at admission and in
  `handlers/activate.ts`; the only internal `preaudit=false` is the exact text-pool URI after
  `edit_text_symbols` (`text-elements.ts`), which SAP cannot widen.
- **Disabled targets** — `isOperationAllowed` refuses mutations when `multiTargetWrite.enabled` is false.

Focused tests: `tests/unit/adt/{mutation-compatibility,http-pinned-write}.test.ts`,
`tests/unit/handlers/pinned-shared-{handlers,families}.test.ts`, and `pinned-post-save.test.ts` for the
steps after a save (text-pool activation, `batch_create` activation, REPT repair). The optional destructive integration
test `tests/integration/mutation-lifecycle.integration.test.ts` creates and deletes one unique `$TMP`
class using the configured direct test identity; it does not exercise PP routing.

## Key Files for Common Tasks — full reference

One entry per feature, one sentence per line, so a search returns short hits:
`grep -n -i '<object type, tool action or file>' docs/dev-guide.md`, then read the whole entry around the hit
(from its `###` heading to the next). Where an entry has a **Background** part, the text before it is the
current routing (maintained in AGENTS.md until 2026-11-24) and the background is the older, longer note kept
for its gotchas; if the two disagree on a file path, the first part wins.

### Add new read operation

`src/adt/client.ts`, `src/handlers/read.ts`, `src/handlers/tools.ts` (for structured format, also `src/adt/xml-parser.ts`, `src/adt/types.ts`)

### Add ADT slash alias to `SLASH_TYPE_MAP`

`src/handlers/object-types.ts`, `tests/unit/handlers/slash-type-map.test.ts`
needs `docs/research/abap-types/types/<short>.md` evidence, verify live `<adtcore:type>` first (#218)

**Background** (Add new ADT slash alias to `SLASH_TYPE_MAP`):
`src/handlers/object-types.ts` (`SLASH_TYPE_MAP` + `SLASH_TYPE_EVIDENCE` + `KNOWN_BASE_TYPES`), `tests/unit/handlers/slash-type-map.test.ts`.
Citation guard needs a matching `docs/research/abap-types/types/<short>.md` evidence file;
verify against live `<adtcore:type>` first (#218).

### SAPWrite TABL subtype routing (TABL/DT vs /DS, #285)

`src/handlers/object-types.ts`, `src/handlers/write-helpers.ts`, `src/handlers/write/create.ts`, `src/handlers/{schemas,tools}.ts`
reads collapse to bare `TABL`

**Background** (Add SAPWrite TABL subtype (TABL/DT vs TABL/DS create routing, #285)):
`src/handlers/object-types.ts` + `src/handlers/write-helpers.ts` + `src/handlers/write/create.ts` (`normalizeWriteObjectType`, `canonicalTablType`, `objectBasePath` + `buildCreateXml` per subtype;
update/delete/activate route through `resolveTablObjectUrlForWrite()`), `src/handlers/{schemas,tools}.ts`.
Reads collapse slash forms to bare `TABL` via SLASH_TYPE_MAP.
Without `/ddic/tables` (7.50/7.51), mutations need a search hit of `TABL/DS`: a failed or empty search is refused, because `/structures/` answers for tables too there.
Without discovery data, only a fresh `/tables/` hit is trusted.
Legitimate structures are therefore refused on 7.50/7.51 when the user lacks repository-search access.

### AUTH/FEATURE_TOGGLE/ENHO/VERSIONS/MSAG-style reads

`src/adt/client.ts`, `src/adt/xml-parser.ts`, `src/adt/types.ts`, `src/handlers/read.ts`, `src/handlers/{schemas,tools}.ts`

**Background** (Add AUTH/FEATURE_TOGGLE/ENHO read (read-only DDIC metadata; deprecated alias `FTG2` accepted with warning)):
`src/adt/client.ts`, `src/adt/xml-parser.ts`, `src/adt/types.ts`, `src/handlers/read.ts`, `src/handlers/schemas.ts`, `src/handlers/tools.ts`

### Automatic source plug-ins (PROG/INCL/FUNC/FUGR; reusable CLAS hooks)

`src/adt/source-plugin-{parser,resources,discovery}.ts`, `src/handlers/extension-read.ts`
preserve main-object context and replacement graph; all optional reads use the shared session.
[Evidence/API](research/2026-10-29-source-plugin-discovery/README.md).

### Automatic BDEF extensions

`src/adt/bdef-extension-{parser,candidates}.ts`, `src/adt/bdef-extensions.ts`, `src/handlers/extension-read.ts`
WUL is only a candidate index; verify active statements against declared base entities.
[Evidence](research/2026-10-29-bdef-extension-implementation/README.md).

### Class enhancement discovery

`src/adt/class-extensions.ts`, `src/adt/enhancement-include.ts`, `src/handlers/extension-read.ts`
selected hooks and owning-class EXTED_OBJ are independent providers.
[Contract/limits](dev/class-extension-discovery.md).

### ENHO subtype reads

`src/adt/enhancements.ts`, `src/adt/client.ts`, `src/handlers/read.ts`
758 resolves the exact subtype first to avoid dumping probes;
other known releases use XHB first, then one exact subtype fallback;
legacy XH also serves BAdIs; qualified source-unavailable cases can use an exact active generated-include revision.
[Wire evidence and limits](research/abap-types/types/enho.md).

### Read message classes via `MSAG` (canonical short type added in audit Plan B; `MESSAGES` deprecated alias)

`src/handlers/read.ts` (case 'MSAG'/'MESSAGES'), `src/handlers/schemas.ts`, `src/handlers/tools.ts`, `src/adt/client.ts` (`getMessageClassInfo`)

For MSAG writes (#1462), see `src/adt/message-class.ts` and `src/handlers/write/message-class.ts`.
On 750, 758 and 816, `?all_languages=X` lists two-letter codes. Exact GETs take one SAP
language key (`?language=S` reads Spanish, `?language=ES` reads English). The root language
reports the session. PUT uses two letters. T100U flags are shared, so check other languages
under lock before treating a missing number as new. This lookup applies to on-premise systems.

### Add source revision history read (VERSIONS / VERSION_SOURCE)

`src/adt/client.ts`, `src/adt/xml-parser.ts`, `src/adt/types.ts`, `src/handlers/read.ts`, `src/handlers/schemas.ts`, `src/handlers/tools.ts`

### Add DCL (access control) read/write

`src/adt/client.ts`, `src/handlers/read.ts` + `src/handlers/write.ts`, `src/handlers/schemas.ts`, `src/handlers/tools.ts`

### Add fix proposal / quickfix operation

`src/adt/devtools.ts`, `src/handlers/diagnose.ts`, schemas/tools + tests
proposal POST URIs must stay exact; transport sends SAP context in headers.
Preserve delta/state whitespace (#993); see `docs/research/2026-10-13-quickfix-exact-uri.md`.

### OData-based read (non-ADT) / FLP ops

`src/adt/ui5-repository.ts` → `src/handlers/read.ts` / `src/adt/flp.ts` → `src/handlers/manage.ts`

**Background** (Add OData-based read (non-ADT)):
`src/adt/ui5-repository.ts`, `src/handlers/read.ts`, `src/handlers/tools.ts`, `src/handlers/schemas.ts`

### Add FLP operation

`src/adt/flp.ts`, `src/handlers/manage.ts`, `src/handlers/tools.ts`, `src/handlers/schemas.ts`

### Package create/delete/move (DEVC)

`src/handlers/manage.ts`, `src/adt/ddic-xml.ts`, `src/adt/refactoring.ts`, `{schemas,tools}.ts`
BTP cloud create: `buildPackageXml({cloud})` nests under the structure `superPackage` + SC `ZLOCAL`.
When `responsible` is omitted, `src/adt/system-information.ts` reads `userName` in the current ADT
session and falls back to the `createdBy` from a prior cloud object create by the same client.
[Package identity verification](research/2026-12-01-btp-package-responsible.md).

**Background** (Add package create/delete/move (DEVC)):
`src/handlers/manage.ts` (`handleSAPManage`), `src/handlers/tools.ts`, `src/handlers/schemas.ts`, `src/adt/ddic-xml.ts`, `src/adt/refactoring.ts`

### FUGR/FUNC write (#250)

`src/handlers/write.ts` + `write-helpers.ts`
FUNC bypasses `objectBasePath` (keep its throw); SAPGUI `*"…"*` blocks auto-stripped

**Background** (Add FUGR/FUNC write (#250)):
`src/handlers/write.ts` + `src/handlers/write-helpers.ts` (FUNC URL pre-resolution + `stripFmParamCommentBlock` in `handleSAPWrite`/`handleSAPActivate`), `buildCreateXml` (`FUGR`/`FUNC` cases — FUNC bypasses `objectBasePath('FUNC')`, keep that throw intact), `schemas.ts`/`tools.ts` (`FUGR` in `SAPWRITE_TYPES_ONPREM` + `group` field).
SAPGUI `*"…"*` blocks auto-stripped before PUT (SAP rejects FUNC_ADT028).

### PROG/INCL include expansion (`expand_includes`)

`src/adt/include-expansion.ts`, `src/handlers/expanded-read.ts`
abaplint sees only INCLUDE statements (a full parse is super-linear);
one deadline for the program and include reads; customer includes always and first, SAP/other namespaces only under a same-owner root;
each block names where it is included

**Background** (Read PROG/INCL with nested includes (`SAPRead expand_includes=true`)):
`src/adt/include-expansion.ts` (`findIncludeStatements` — abaplint `Statements.Include` on a copy that keeps only statements mentioning INCLUDE, at their rows, parsed in blocks of 2,000, because abaplint's structure pass is super-linear: 10k lines ≈ 0.8 s, 100k ≈ 108 s, 40k INCLUDE statements ≈ 3.4 s in one parse (2.120.71);
`expandIncludes` — customer includes first, then the rest breadth-first in the order found (deterministic); a shorter route can reuse parsed references from a source already read. Cycle guard, ownership rule, 5 levels / 80 sources / 20 s / 40k chars for text (a client with a 25k-token result limit refused an 81k-char SAPMV45A expansion and saved a 62 KB one to a file). Grep searches the whole block that reaches 4,000,000 characters and fetches no further includes.
`readProgramExpanded` — one deadline + the request's cancel signal for the program and include reads (the inactive-object lookup before it is outside)), `src/handlers/expanded-read.ts` (`=== name ===` blocks + `[include expansion]` note, customer code first;
refuses when `SAPRead.INCL` is denied), tests.

### FUGR structure read

`src/adt/client.ts` (`getFunctionGroup`), `src/adt/package-browser.ts` (`readFunctionGroupTree`).
7.50/7.51 answer 404 to the group structure. Then open only the `FUGR/FF` and `FUGR/I` folders of `nodestructure`, as
Eclipse does: the generic `repository/objectstructure` dumps on local classes on 7.50 SP25 (#1496, not on SP02).
An empty root means the group does not exist.

### FUGR expanded read (`expand_includes`)

`src/adt/include-expansion.ts` (`readFunctionGroupExpanded`), `src/handlers/expanded-read.ts`
bodies live in nested LZ…U01 includes; dynpros NOT reachable via ADT;
`grep` implies it and greps per include (`grepSourceBlocks`)

**Background** (Read FUGR full code tree (`SAPRead type=FUGR expand_includes=true`)):
`readFunctionGroupExpanded` uses the PROG/INCL walker with the generated function-pool name as the
root for ownership, source locations and cycle detection. It reads `/functions/groups/<group>/source/main`
and then `/programs/includes/<include>/source/main`. The requested version applies to every source.
`AdtClient.getFunctionGroupExpanded` returns whole blocks under the grep limits (no 40k-character
cut), omits sources excluded by ownership silently and uses `truncated` for expansion limits. The
MCP response names the ownership omissions.
Recursion is required — `FUNCTION…ENDFUNCTION` bodies live in nested `LZ<grp>U01/U02` includes.
Dynpros + GUI status are NOT reachable via ADT (SE51/SE41 only;
404 on a4h).

### FUNC structured parameters (#252)

`src/adt/fm-signature.ts`, `src/handlers/write/{create,update-delete}.ts`, `src/handlers/read.ts`
parameter-only updates read/splice under the lock; preserve the body after SAP’s empty-signature template comment

**Background** (Add FUNC structured parameters (#252)):
`src/adt/fm-signature.ts` (`buildFmSignatureClause`/`parseFmSignature`/`spliceFmSignature`), `src/handlers/write/{create,update-delete}.ts` + `src/handlers/read.ts` (splice signature into source on FUNC create+update when `args.parameters` set;
`handleSAPRead` returns `{source, signature}` when `includeSignature`), `schemas.ts`/`tools.ts`.
`FUNC` is excluded from `runPreWriteLint` LINTABLE_TYPES — abaplint can't parse source-based FM signatures.

### Add FUNC processing kind (normal / Remote-Enabled / update task)

`src/handlers/{schemas,tools}.ts` (strict creation-only fields), `src/handlers/write-helpers.ts` (creation envelope), `src/handlers/object-types.ts` (`functionModuleObjectUrl`), and `src/handlers/write/create.ts` (create shell → GET inactive root → locked metadata PUT → structural readback, shared by single + batch routing).
Keep `objectBasePath('FUNC')` fail-closed: a FUNC URL always needs its parent group.
The create POST deliberately carries NO processing attributes (SAP ignores them there and still makes a `normal` shell);
the locked PUT is the only writer, and its media type is negotiated then stripped to the bare type (on-prem rejects `; charset=…`).
Full lifecycle live-verified on 758 (v3) and 750 (v2). See [the research record](research/2026-07-28-func-processing-types.md).

### CLAS include writes

`src/handlers/write/update-delete.ts`, `src/adt/crud.ts` (`safeUpdateClassInclude` POST-creates a missing include under the class lock)

**Background** (Modify CLAS include writes):
`src/handlers/write/update-delete.ts` (`SAPWrite update` with `include=definitions|implementations|macros|testclasses`, parent-class lock + include URL PUT), `src/adt/crud.ts` (`safeUpdateClassInclude` — GET-probes the include and POST-creates it under the class lock when missing, e.g. fresh `testclasses`/CCAU), `src/adt/errors.ts` (`include-not-initialized` category), `schemas.ts`/`tools.ts`, tests.

### Package listing (`SAPRead type=DEVC`)

`src/adt/{client,package-contents,package-browser}.ts`
default indexed search; explicit `packageScope=direct` is bounded native browsing, never write-authorization evidence (details: dev-guide).

**Background** (Modify package listing (`SAPRead type=DEVC`)):
`src/adt/client.ts` (`getPackageContents`: indexed search; array API retained), `src/adt/{package-contents,package-browser}.ts`, `src/handlers/{read,schemas,tools,object-types}.ts`.
`packageScope=direct` uses two bounded native tree reads and preserves exact folder selectors;
never reuse it as authorization evidence. Both modes return array + `listing`, or structured `{objects, listing}`.
See `docs/plans/2026-10-22-direct-package-browser.md`.

### Modify current object transport status (`history` legacy action name)

`src/adt/transport.ts` (`getObjectTransports`: current lock only), `src/adt/types.ts` (`ObjectTransportHistory`), `src/handlers/transport.ts` (`handleSAPTransport` case `history`: lock + assignment candidates, not complete history), `src/handlers/schemas.ts`, `src/handlers/tools.ts`

### Transport history / create / TR_TARGET

`src/adt/transport.ts`, `src/handlers/transport.ts`, `src/authz/policy.ts`
only `/cts/transportrequests` sets the target, discovery-gated (7.58 yes, 7.50 no);
`release`/`release_recursive` run a fail-fast `getInactiveObjects` pre-check (`inactiveObjectsForTransport`) AFTER the `checkTransport` write gate — inactive objects hang SAP's release pipeline;
`create.requestType` defaults to Workbench K; Customizing W requires the same organizer capability as explicit targets

**Background** (Modify SAPTransport.create / transport target (TR_TARGET) / layer+target discovery):
`src/adt/transport.ts` (`createTransportWithTarget` sets the explicit target via `tm:root`/`newrequest` `POST /cts/transportrequests` — the only ADT path that sets it;
`CreateCorrectionRequest` at `/cts/transports` ignores `<TARGET>`.
`supportsExplicitTransportTarget(http)` discovery-gates it: true iff `/cts/transportrequests` advertises `transportorganizer.v1+xml` — 7.58 yes, 7.50 no.
`listTransportTargets`/`listTransportLayers` value-helps), `src/handlers/transport.ts` (`handleSAPTransport` create routing + `layers`/`targets` actions), `schemas.ts`/`tools.ts` (`requestType`/`target`/`transportLayer` params), `src/authz/policy.ts`, `src/adt/http.ts` (discovery accessors).
Customizing (`requestType=W`) always uses `newrequest`, passing the explicit target or an empty string.
Verified on 7.58 and 8.16. On 7.50 use SE09/SE10. Workbench K retains package/layer routing.

### Modify SAPTransport.check / transport preflight parsing

`src/adt/transport.ts` (`getTransportInfo` + `parseTransportInfo`), `src/handlers/transport.ts`, `src/handlers/{schemas,tools}.ts`, `tests/fixtures/xml/transport-check-*.xml`
live response is `REQUESTS/CTS_REQUEST/REQ_HEADER` plus `LOCKS/CTS_OBJECT_LOCK/LOCK_HOLDER`;
`OPERATION=I` means create and empty means modify. Never use `KORRFLAG` alone: 7.50 returns `RECORDING=X` with it blank.
Keep candidates bounded at the handler surface. Verified 750/758/816.

### Surface SAPTransport release-check report (#433)

`src/adt/transport.ts` (`parseReleaseReports` parses `tm:releasereports > chkrun:checkReport` from the `newreleasejobs` body
`removeNSPrefix` → `checkReport`/`@_status`/`@_statusText`, nested `checkMessage` `@_type`/`@_shortText`/`@_uri`;
`releaseTransport` returns raw `TransportReleaseReport[]`; `failedReleaseReports` = status present & ≠`released`). **A blocked release can return HTTP 200 with `chkrun:status≠released`** (e.g. `abortrelapifail`), while A4H/758 can return the same report after the request reached `R`.
Public release actions therefore preserve reports as diagnostics and reconcile them with bounded CTS evidence.
Requests must be observed `R`/`N`; SAP may remove released tasks from both organizer and task GET responses, so a frozen task is confirmed only by an accepted own submission or a terminal frozen parent.
Empty/garbage 200 bodies remain unverified; unexplained disappearance, ambiguity, or timeout is an error.
Live-verified A4H/758.

### Transport review diff (`SAPTransport action="diff"`)

`src/adt/transport-diff.ts` (pair selection, LIMU→R3TR rollup, per-part diffing), `src/handlers/transport-review.ts` (bounded pages and status-derived source state), `src/adt/revision-feed.ts` (`revisionTransportId`), `src/adt/client.ts` (`REVISION_URL_BUILDERS` + derived `REVISION_TYPES`).
Live wire facts (a4h 758): the versions feed carries the CTS id in **`adtcore:name`** on a `…/relations/transport/request` link
`@_title` is the transport DESCRIPTION, and an href tail can be `reference?obj_name=…`, so the tail is accepted only when it matches the CTS-id shape.
`<atom:id>` is the 5-digit version; `00000` = ACTIVE, `99999` = INACTIVE draft — only active source is selected for open requests;
neither work state is ever a baseline. Feed order is neither date nor version order (a4h returns `00002, 00000, 00001`) and an entry may carry **no `<atom:updated>` at all**, so undated entries sort after every dated one.
Version records reference the request on some objects and a **task** on others → match request ∪ tasks.
Feed URLs are per-type and not a pattern: DDLS/DCLS hang off the object (`…/sources/{n}/versions`) while their DDIC sibling SRVD uses `/source/main/versions` — add types only to `REVISION_URL_BUILDERS`, which `REVISION_TYPES` derives from.
For component-scoped entries, class includes come from the transport's own LIMU components (`CINC …====CCIMP` → implementations, `METH`/`CPUB`/… → main), never from diffing all five and guessing afterwards.
Result notes ride a SUCCESS payload, so they are sanitized against `ARC1_MINIMAL_ERRORS` locally (`describeError`) — dispatch's formatter never sees them.
One compact response; no stored session. Current bounds, gaps and workflow: `docs_page/review-workflows.md`.
Historical evidence: docs/plans/2026-08-03-transport-diff.md Also `src/adt/transport-review-budget.ts`.
Preserve uncertain/unavailable parts and non-source CTS scope;
status selects released/active source, pages are not snapshots.
Contract: `docs_page/review-workflows.md`; plan: `docs/plans/2026-10-18-transport-review-mcp.md`.

### gCTS / abapGit operation

`src/adt/gcts.ts` or `src/adt/abapgit.ts`, `src/handlers/git.ts`, `{schemas,tools}.ts`
abapGit payload/namespace/Accept must match abapGit's own ST transformations (the bridge 406s a wrong `Accept` and 400s a wrong root);
never fixture it from another client: docs/research/2026-07-29-abapgit-adt-bridge-contract.md

**Background** (Add gCTS / abapGit operation):
`src/adt/gcts.ts` or `src/adt/abapgit.ts`, `src/handlers/git.ts` (`handleSAPGit`), `src/handlers/tools.ts`, `src/handlers/schemas.ts`

### RAP preflight / scaffolding / generate_behavior_implementation

`src/adt/rap-preflight.ts` + `src/handlers/write-helpers.ts` / `src/adt/rap-handlers.ts` + `src/handlers/write/rap.ts` (skeletons → CCIMP only, never CCDEF) / `src/adt/rap-generate.ts`

**Background** (Add RAP deterministic preflight checks):
`src/adt/rap-preflight.ts`, `src/handlers/write-helpers.ts` (`runRapPreflightValidation`), `src/handlers/tools.ts`, `src/handlers/schemas.ts`, `tests/unit/adt/rap-preflight.test.ts`

### Add RAP behavior handler scaffolding logic

`src/adt/rap-handlers.ts`, `src/handlers/write/rap.ts` (`SAPWrite action=scaffold_rap_handlers`), `tools.ts`/`schemas.ts`, tests.
`ensureRapHandlerSkeletons` writes both DEFINITION + IMPLEMENTATION to **CCIMP only** (never CCDEF)
the activator rejects `cl_abap_behavior_handler` subclasses outside Local Definitions/Implementations.

### Add RAP behavior implementation orchestration (`SAPWrite action=generate_behavior_implementation`)

`src/adt/rap-generate.ts`, `src/adt/xml-parser.ts` (`parseClassMetadata` rootEntityRef), `src/handlers/write/rap.ts`, `schemas.ts`/`tools.ts`, `src/authz/policy.ts`, tests.
Composes scaffold + include-write + activate; auto-discovers BDEF via `<class:rootEntityRef>`.
Uses deterministic scaffolding without depending on quick-fix availability.

### Add new tool type

`src/handlers/tools.ts`, `src/handlers/schemas.ts`, `src/handlers/dispatch.ts`

### Add/modify tool input schema

`src/handlers/schemas.ts`, `src/handlers/tools.ts`

### Harden a tool against GPT/OpenAI arg pollution (null/empty-string overpopulation, stringified booleans)

`src/handlers/object-types.ts` + `src/handlers/dispatch.ts` (`stripLlmEmptyValues`
strips `null` + empty strings before Zod, except `EMPTY_STRING_MEANINGFUL_FIELDS`;
runs for every tool via `normalizeTypeArgsForValidation` at the `handleToolCall` choke-point;
also drops `include` where no part of an existing object can be meant (`INCLUDE_FREE_ACTIONS`, types without includes); for other CLAS/SFPF writes Zod refuses a wrong one, because dropping it would widen the write), `src/handlers/schemas.ts` (`looseOptionalBoolean` for EVERY optional boolean — never `z.coerce.boolean()`, which maps `"false"`→`true`), tests in `tests/unit/handlers/{dispatch-misc,schemas}.test.ts` + `tests/integration/llm-arg-normalization.integration.test.ts` (#360).

### DDIC domain/data-element write

`src/adt/ddic-xml.ts`, `src/adt/crud.ts`, `src/handlers/write/metadata-update.ts`, `src/handlers/write-helpers.ts`
every DTEL create needs the post-create PUT (POST drops description, labels, lengths);
partial metadata updates must carry every stored DTEL field, incl. the negative `deactivateInputHistory` flag (#771)

**Background** (Add DDIC domain/data element write):
`src/adt/ddic-xml.ts`, `src/adt/crud.ts`, `src/handlers/write.ts`

### ENQU (lock object) read/write (on-prem + BTP)

`src/adt/lock-object.ts`, `src/handlers/{read,write-helpers}.ts`, `src/handlers/write/create.ts`
`source` is the SAPRead JSON; a table change needs explicit `lockParameters` (details: dev-guide)

**Background** (Add/modify ENQU (lock object) read/write):
`src/adt/lock-object.ts` (`parseLockObject` via `getNestedArray`, `buildLockObjectXml`, `parseLockObjectDefinition`, `mergeLockObjectDefinition`, `getLockObject`), `src/handlers/read.ts` (`case 'ENQU'`), `src/handlers/write-helpers.ts` (metadata-write branch: `isMetadataWriteType`, `mergeMetadataWriteProperties`, `buildCreateXml` — the JSON arrives as `lockObjectSource`), `src/handlers/write/create.ts` (discovery gate + activation hint), `src/handlers/object-types.ts` (`objectBasePath`, `ENQU/DL` alias).
One XML document at `/sap/bc/adt/ddic/lockobjects/sources/{name}` (`application/vnd.sap.adt.lockobjects.v1+xml`), no `source/main`.
SAPRead returns JSON and SAPWrite takes the same JSON in `source`;
read-only keys ignored, unknown keys rejected. Live 758/816 + BTP 920: create needs `<enqu:content>` with a primary table (`SDDIC_ADT_ENQU/201` otherwise);
omitted parameters are derived with `parameterWanted=true` (already present after create in the latest runs), explicit ones honored;
update = lock → fresh developer-view GET in the same session → full-document PUT (no `lockModules`) → unlock. **An update that changes the table set with an empty parameter list makes SAP re-derive every parameter with `parameterWanted=false`** (ENQUEUE_ without key parameters) — `mergeLockObjectDefinition` refuses table changes without explicit `lockParameters`;
an explicitly empty array is also refused on update. Supplied table/parameter entries must include `lockMode`/`parameterWanted`.
Definition lock modes are E/S/X or empty, not runtime mode O.
Evidence: `docs/research/2026-09-28-enqu-lock-object-adt-contract.md`, fixture `tests/fixtures/xml/lockobject-emekkoe.xml`.

### ENHS/XSB (BAdI enhancement spot) read

`src/adt/enhancement-spot.ts`, `src/handlers/enhancement-spot-input.ts`, `src/handlers/read.ts`.
`SAPRead(type="ENHS")` uses `GET /sap/bc/adt/enhancements/enhsxsb/{spot}?version=active` and
requires native ENHS v2 XML with the requested active identity. The public parser follows the
spot's definition hierarchy. The shared unversioned GET used by `getEnhancementSpotBadis` keeps
SAP's raw filter checks for ENHO. Keep ENHS registration read-only and leave `objectBasePath`
and the separate relation root unchanged. The two-sibling fixture reuses a filter name with
different checks so a flattened result cannot pass. Live 758 SP02, 816 SP01 and BTP 921 SP03
advertised the collection. Legacy 750 SP02 discovery for the tested identity lacked it.

### TYPE/DG (classic type group) source read

`src/adt/type-group.ts`, `src/handlers/read-object-input.ts`, `src/handlers/bounded-source-result.ts`.
`SAPRead(type="TYPE")` reads `/sap/bc/adt/ddic/typegroups/{name}` for identity and version, then
`source/main` as `text/plain`. The name is lower-cased and encoded as one path segment, because a
delivered 750 group is named by its namespace alone (`/NS/`). **A missing unqualified name of six or
more characters returns HTTP 500 (`SADT_RESOURCE/028`), not 404**, on 750, 758 and 816, so the reader
refuses it before SAP I/O; a type pool name has at most five characters. With a saved draft on 758,
`active` returned the active source and `inactive` and `auto` returned the draft; without one,
`inactive` reports active metadata and is refused. An inactive source GET can return active text after a
draft disappears. Recheck the inactive identity, version and plain-text source link ETag before returning
the text, using the same response budget for all three GETs. Evidence: `docs/research/abap-types/types/type.md`.

`SAPNavigate(action="definition")` adds a type group declaration through the same reader. Keep `auto`: with an
own draft, SAP's position refers to the draft, not the active source (758 and 816). ADT sends no type or name
for any definition target, so `identifyAdtUri` (`src/adt/relation-objects.ts`) reads them from the URI.

### ENHO/XHB (BAdI implementation) write

`src/adt/enhancement-impl.ts`, `src/handlers/write-helpers.ts`, `src/handlers/write/create.ts`, `src/handlers/object-types.ts`
`src/adt/enho-filter.ts` — `source` is the SAPRead JSON; create = container POST, then locked PUT of the implementations (implementations in the POST fail in transportable packages;
details: dev-guide)

**Background** (Add/modify ENHO/XHB (BAdI implementation) write):
`src/adt/enhancement-impl.ts` (`parseBadiImplementationDefinition`, `mergeBadiImplementationDefinition`, `buildBadiImplementationXml`, `getBadiEnhancementImplementation`), `src/handlers/write-helpers.ts` (metadata-write branch — the JSON arrives as `enhancementSource`;
`ENHO_WRITE_UNAVAILABLE_HINT`), `src/handlers/write/create.ts` (discovery gate `isEnhoXhbEndpointAvailable`;
single and batch create POST `badiContainerXml` (no implementations) and then `saveBadiImplementationsAfterCreate` locks and PUTs the full document with the transport, as Eclipse does — implementations in the create POST fail in a transportable package with HTTP 500 "Screen output without connection to user" and leave a TADIR entry without content (live 816);
batch inline activation passes `adtcore:name`, without which SAP answers 403 "Resource   could not be locked" for ENHO), `getBadiEnhancementImplementation` (also returns the spot from `contentCommon/usages`, so an implementation list can start empty);
update refuses non-`BADI_IMPL` technologies; `src/adt/enho-filter.ts` renders filter trees as SAPRead's `filter` text and parses it back (`parseFilterCondition`, `buildFilterTreeXml`;
comparators = <> < <= > >= CP NP, AND before OR); `resolveBadiFilters` reads the spot (`getEnhancementSpotBadis`, `GET /sap/bc/adt/enhancements/enhsxsb/{spot}`), refuses BAdIs outside the spot and undeclared filter names, and copies each filter's type and `filterCheck` into `<enho:filterProperty>`;
the merge re-sends an unchanged stored `<enho:filterTree>` verbatim plus `example` and `customizingLock` (a rebuilt PUT resets them, live 816);
`"filter": ""` removes a filter, `src/handlers/object-types.ts` (`objectBasePath('ENHO')` → `/sap/bc/adt/enhancements/enhoxhb/`, so activation, transport, delete and the package gate hit the XHB object instead of the program fallback).
SAPRead and SAPWrite expose ENHO on BTP; authoring remains limited to XHB implementations of BAdIs released for Cloud development.
One XML document (`application/vnd.sap.adt.enh.enhoxhb.v4+xml`), no `source/main`;
the body mirrors SAP's GET (`enho:objectData` → `contentCommon` usages naming the ENHS/XSB spot → `contentSpecific/badiTechnology/badiImplementations`).
Update replaces the list but keeps stored `shortText`/`active`/`default` per known entry;
the spot cannot change. XHH/XH are not writable (FEAT-03); on BTP only C1-released BAdIs, live BTP test `tests/integration/btp-tool-dispatch.integration.test.ts` (`TEST_BTP_ENHO_PACKAGE`/`_SPOT`/`_BADI`/`_CLASS`, optional `_FILTER`).
Live-verified on 816 (in `$TMP` a POST with the implementations also works, but only the container POST + locked PUT works in a transportable package;
SAP checks class/interface consistency and filter values only at activation): `docs/research/2026-10-07-enho-xhb-write-contract.md`, fixture `tests/fixtures/xml/enhancement-implementation.xml`, live test `tests/integration/enho.integration.test.ts` (`TEST_ENHO_SPOT`/`TEST_ENHO_BADI`/`TEST_ENHO_CLASS`;
filters: `TEST_ENHO_FILTER_SPOT`/`_BADI`/`_NAME`/`_NAME2`).

**Repeat the BTP lifecycle test** (verified on SAP_BASIS 921 SP04). Use an isolated test tenant.
The test activates a real implementation. Check `SAPRead(type="ENHS", name="ADDRESS_PRINT_FORMAT")`,
the C1 release for cloud development and any overlapping implementations first. In a disposable
local package under `ZLOCAL`, activate a test class implementing `IF_ADDRESS_PRINT_FORMAT` with
an empty `IF_ADDRESS_PRINT_FORMAT~ADDRESS_FORMATTING` method. Set `TEST_BTP_SERVICE_KEY_FILE`,
`TEST_BTP_ENHO_PACKAGE` and `TEST_BTP_ENHO_CLASS` to the key path, package and class, then run

```sh
TEST_BTP_ENHO_SPOT=ADDRESS_PRINT_FORMAT TEST_BTP_ENHO_BADI=ADDRESS_PRINT_FORMAT \
TEST_BTP_ENHO_FILTER="RECEIVER_COUNTRY = 'DE'" \
npx vitest run --config vitest.integration.config.ts tests/integration/btp-tool-dispatch.integration.test.ts -t 'BAdI implementation'
```

Confirm the test passed without a skip. It deletes its ENHO and checks for HTTP 404. After
checking for leftovers, remove your test class and its empty package. The test exercises ADT
authoring only and does not invoke address formatting.

### Master language on create (#343)

`src/adt/ddic-xml.ts`, `src/handlers/write-helpers.ts`, `src/handlers/write/create.ts`
see docs/research/2026-06-04-issue-343-masterlanguage-on-create.md

**Background** (Set created-object master/original language from `SAP_LANGUAGE` (issue #343)):
`src/adt/ddic-xml.ts` (`normalizeAdtLanguage` + `language?` on DOMA/DTEL/SRVB `*CreateParams`), `src/handlers/write-helpers.ts` + `src/handlers/write/create.ts` (`buildCreateXml(..., language)` + inline SKTD body;
the 3 call sites pass `config.language`). Genuinely fixes DTEL/DOMA on the S/4 **v2** handler (per-object master `DD04L-DTELMASTER`/`DD01L-DOMMASTER` + text language `DD04T`/`DD01T-DDLANGUAGE`);
cosmetic for source objects (master is `TADIR` from the `sap-language` URL param);
NW 7.50 **v1** ignores the body. Default `EN` preserved. Live-verified on a4h 7.58 (HANA round-trip).
See `docs/research/2026-06-04-issue-343-masterlanguage-on-create.md`.

### Modify ADT service discovery / MIME types

`src/adt/discovery.ts`, `src/adt/http.ts`, `src/adt/legacy-content-handler.ts`
#907 adds one uncached retry for HTTP 400 `ExceptionContentHandlerNotFound` on wildcard class-metadata GETs and class/program collection POSTs.
Keep explicit/discovered types and unrelated errors unchanged;
unversioned metadata types fail on newer releases. Evidence: [legacy media types](research/2026-10-03-issue-907-legacy-media-types.md).

### Improve DDIC save diagnostics + SAP-domain error hints (T100/line + lock/auth/dependency hints)

`src/adt/errors.ts` (`extractDdicDiagnostics`, `formatDdicDiagnostics`, `classifySapDomainError`), `src/handlers/dispatch.ts` (`enrichWithSapDetails`, `formatErrorForLLM`)

### Add SAP error classification (new `category` + hint)

`src/adt/errors.ts` (`extractExceptionType`/`extractLockOwner`/`classifySapDomainError`/`SapErrorClassification`), `src/handlers/dispatch.ts` (`formatErrorForLLM`/`classifyError`), `tests/unit/adt/errors.test.ts`.
Ground hints in verified SAP Notes/KBAs
no speculative tcode pointers.

### SAP error text (entity decoding)

`src/adt/errors.ts` (`findElements`), `src/adt/xml-entities.ts`
extracted text is decoded once, never decode it again; regexes on the raw `responseBody` still see `&amp; &lt; &gt;`

**Background** (Read, match or print SAP error text):
`src/adt/errors.ts`, `xml-entities.ts` — the raw scanner decodes XML references once;
pass `{ plainText: true }` when wrapping already-extracted text that can start with `<`.
Raw-body classifiers remain separate. `abapgit.ts` inspects the entire error (up to 64 KiB) before extraction: credential terminology, sensitive URLs, duplicate diagnostic properties, or unresolved nested encodings cause all related diagnostics to be omitted together.
T100 variables are joined for inspection before SAP's field splits can hide a label or a credential.
Match the remote username, password/token, and wire header encoding only on the ADT request that sends them.
For clone/pull rows without rejections, inspect `msgText` within one 64 KiB budget for the response.
Retain row metadata when omitting message text.
Normal errors retain decoded detail and T100 class IDs. Handlers withholding diagnostics set `AdtApiError.diagnosticsOmitted` so dispatch does not infer a cause or retry advice from hidden text.
Keep raw-body scans linear; repeated opening tags must not restart an unbounded search for a closing tag.

### Make an error hint release-aware (e.g. 423 lock-handle on NW <7.51, #293)

`src/adt/release.ts` (`parseReleaseNumber`/`shouldWarnPreStatefulRelease`), `src/adt/errors.ts` (`classifySapDomainError` `abapRelease` param), `src/handlers/dispatch.ts` (`buildBaseErrorMessage`), `src/server/server.ts` (startup warn), tests.
Root cause: <7.51 ignores `X-sap-adt-sessiontype: stateful`.

### Release-gated content-type fallback

`src/adt/crud.ts` (`CONTENT_TYPE_FALLBACKS`
narrow allowlist, 415-only retry)

**Background** (Add release-gated content-type fallback (e.g. DTEL v2→v1 on 415)):
`src/adt/crud.ts` (`CONTENT_TYPE_FALLBACKS` — narrow static allowlist, 415-only retry in `createObject`+`updateObject`), `tests/unit/adt/crud.test.ts`.
Each entry must be a specific tested gap — not a generic retry loop.

### Add / update test skip reason

`tests/helpers/skip-policy.ts`, `tests/e2e/helpers.ts` (`classifyToolErrorSkip`), `docs/integration-test-skips.md`, `scripts/ci/summarize-skips.mjs`
keep all four in sync (skip messages are the taxonomy's public API).

### Live ADT type probe

`scripts/probe-adt-types.ts` (`npm run probe`), `src/probe/`, `tests/unit/probe/replay.test.ts`

**Background** (Run ADT type-availability probe against a live system):
`scripts/probe-adt-types.ts` (`npm run probe`), `src/probe/{catalog,runner,fixtures}.ts`, `tests/unit/probe/replay.test.ts`.
New fixtures: `npm run probe -- --save-fixtures tests/fixtures/probe/<name>`.

### CDS impact classifier

`src/adt/cds-impact.ts`, `src/adt/codeintel.ts`, tests

**Background** (Add CDS impact classifier / extend downstream grouping):
`src/adt/cds-impact.ts`, `src/adt/codeintel.ts` (`findWhereUsed`), `tests/unit/adt/cds-impact.test.ts`

### Inactive syntax check / post-save check

`src/adt/devtools.ts`, `src/handlers/write-helpers.ts` (`tryPostSaveSyntaxCheck`), `src/handlers/tabl-activation-diagnostics.ts`
failed TABL activation checks the resolved `/tables/` or `/structures/` draft even after errors

**Background** (Add inactive syntax-check support):
`src/adt/devtools.ts` (`syntaxCheck` options.version), `src/handlers/write-helpers.ts` (`tryPostSaveSyntaxCheck`)

### Method-level surgery

`src/context/method-surgery.ts`
`<localclass>~<method>` specifiers; bare and `zif_x~method` names shared by several local classes error.
Methods come from one pass over abaplint statements, because CCIMP sources have no class structure. abaplint reads the
SQL of an AMDP as ABAP, where a lone `|` can hide the `ENDMETHOD`, so that SQL is blanked first. When a METHOD/ENDMETHOD
still cannot be paired, listing, reading and editing all refuse; never drop a method. An unfinished statement, such as
`SORT lt BY a` without its period, can swallow the next METHOD, so a header line inside any statement refuses too.

**Background** (Add method-level surgery):
`src/context/method-surgery.ts`. `MethodInfo.containingClass` tracks the local class per METHOD block (CCDEF/CCIMP);
`extractMethod` honors `<localclass>~<method>` specifiers; ambiguous bare-name lookups across classes error.

### SAPRead method for class-local includes

`src/handlers/read.ts`, `src/handlers/object-types.ts`, `tests/unit/handlers/read.test.ts`
explicit `include=` wins (including `main`); otherwise `lhc_*`/`lcl_*`→implementations, `ltc_*`→testclasses, global/bare→MAIN;
raw include reads bypass the MAIN-only cache key

**Background** (Extend SAPRead method routing for class-local includes):
`src/handlers/read.ts` (`method=` selects a source, then lists/extracts), `src/handlers/object-types.ts` (`detectLocalHandlerInclude`), `src/adt/client.ts` (`getClassInclude`), `tests/unit/handlers/read.test.ts`.
Explicit `include=` is authoritative, including `main`; only an omitted include auto-routes `lhc_*`/`lcl_*`→implementations and `ltc_*`→testclasses, while global-interface/bare methods remain on MAIN.
Parse raw include bodies and bypass `cachedGet` for non-MAIN sections because its key has no include dimension.

### Procedural edits (`edit_unit` / `add_unit` / `edit_content`)

`src/context/{unit-surgery,content-splice}.ts`, `src/handlers/write/unit-surgery.ts`
PROG/INCL only (`edit_content` also TABL and FUNC); `edit_content` requires a fresh hash and unique exact match;
FUNC splices preserve the header, signature and ENDFUNCTION (`write/fm-splice.ts`).
Refuse candidates containing column-one `*"` lines. SAP_BASIS 758 and 816 dropped them on save.
Lock before read. `add_unit` appends at physical EOF without moving INCLUDEs;
incomplete MODULEs are refused.

**Background** (Add/modify procedural edits (`SAPWrite edit_unit` / `add_unit` / `edit_content`)):
`src/context/unit-surgery.ts`, `src/handlers/write/unit-surgery.ts`, `src/handlers/{write,schemas,tools}.ts`, `src/authz/policy.ts`, tests.
`edit_content` uses a required source hash and unique exact text match (PROG/INCL/TABL/FUNC;
offered under `SAP_SYSTEM_TYPE=onprem` and `auto`, including while detection is pending or reports BTP — only explicit `btp` selects the schema without it);
`edit_unit`/`add_unit` use FORM/MODULE for on-prem PROG/INCL (including `INCL group=`);
event blocks have no abaplint structure and stay unsupported.
`add_unit` appends at physical EOF without moving INCLUDEs; both actions refuse incomplete MODULE structures, allow same-line trailing `"` comments on `ENDFORM.`/`ENDMODULE.`, and reject extra statements after the closing statement.
Keep the fresh editable-source GET inside the SAP lock, without cached draft/version selection ([live evidence and scope](plans/2026-09-21-edit-unit-lock.md)).

### Source-write preview (`dryRun`)

`src/handlers/write/{dry-run,class-edit,unit-surgery,update-delete}.ts`, `src/handlers/editable-source.ts` (`dryRunError`)
Same uncached read, splice and pre-write checks as the write, without lock or PUT.
`resultHash` pins inputs the source hash misses (class `objectstructure`, FM description language).
An action that does not preview must refuse `dryRun` in `dryRunError`, never write.
Admit source previews before resolving the object, verify the supplied source hash before compiling, and enforce the input, SAP-response and output bounds in `write/dry-run.ts`.
Like the other dry runs, a preview skips `checkOperation(Update)` and the package gate; a `SAPRead` denial for the type refuses it.
SAP re-encodes on save (CRLF, trailing blanks, final line break), so stored bytes can differ from `resultHash`.
On 7.50 the first probe can leave a cached 404 for `testclasses`. Use `src/adt/source-read.ts` for editable reads.
It checks the parent class before requesting the inactive view, so a first write leaves that URL unqueried until creation.
A 404 on either follow-up refuses the edit, including unguarded initialization.

### SAPRead `grep` (#313)

`src/context/grep.ts`, `src/handlers/read.ts`
rejects `grep`+`method` together

**Background** (Add/extend SAPRead `grep` regex search):
`src/context/grep.ts` (`grepSource` — `gim` regex w/ literal fallback, ±3 context, 100-match cap), `src/handlers/read.ts` (`if (args.grep)` branch per source-bearing read;
CLAS uses `client.getClassInclude`; FUGR greps each expanded include via `grepSourceBlocks`, where a per-include literal miss is not an invalid pattern;
rejects `grep`+`method` together), `src/adt/client.ts` (`getClassInclude`), `schemas.ts`/`tools.ts`, tests (#313).

### edit_method for CCDEF/CCIMP includes

`src/handlers/write/class-surgery.ts`, `src/handlers/schemas.ts`
auto-detect `lhc_*`/`lcl_*`→implementations, `ltc_*`→testclasses

**Background** (Extend edit_method for class-local includes (CCDEF/CCIMP)):
`src/context/{method-surgery,abap-fragment}.ts`, `src/handlers/write/class-surgery.ts` (`detectLocalHandlerInclude` + `edit_method` include routing), `src/handlers/schemas.ts` (`validateSapWriteInput` accepts `include`), `tools.ts`, tests.
Auto-detect: `lhc_*`/`lcl_*`→implementations, `ltc_*`→testclasses, `zif_X~method`→MAIN.
`spliceMethod` validates method boundaries via abaplint (rejecting fragment parse failures and malformed boundaries without requiring full body syntax validation), allows same-line trailing `"` comments on `ENDMETHOD.`, refuses partial/mismatched/multi-block/out-of-block inputs, and preserves neighboring statements when a full-block replacement targets a method sharing its opening or closing line.

### Class-section surgery (#303)

`src/adt/class-structure.ts`, `src/adt/client.ts`, `src/adt/xml-parser.ts`, `src/handlers/write/class-surgery.ts`
client-side refuse-diff before PUT

For global CLAS creates, replacements and surgery, `assertClassMethodLayout` checks the final main source
when the target probe or configuration identifies 758. On 758 SP02 two `METHOD` starts on one physical
line caused `STRING_LENGTH_TOO_LARGE` in `CL_OO_SOURCE_SCANNER_CLASS` and invalidated the session.
A shared `ENDMETHOD. METHOD` boundary alone worked. Keep local includes and unknown releases out of this check.

**Background** (Add CLAS class-section surgery (`add_method`/`delete_method`/`edit_method_signature`/`change_method_visibility`/`edit_class_definition`, #303)):
`src/adt/class-structure.ts` (splice/diff helpers), `src/adt/client.ts` (`getClassStructure`), `src/adt/xml-parser.ts` (`parseClassStructure` — 7.50 split + 7.58+ unified shapes), `src/handlers/write/class-surgery.ts`, `src/handlers/{schemas,tools}.ts`, `src/authz/policy.ts`, tests + `objectstructure-clas-*` fixtures.
Refuse-policy diff runs client-side before PUT (adds need an IMPL stub;
orphan IMPLs rejected); `include=` writes skip it.

### SAPSearch tadir_lookup source variants

`src/handlers/search.ts`, `src/adt/client.ts`, `src/authz/policy.ts`
`db`/`both` escalate to sql scope

**Background** (Add SAPSearch tadir_lookup `source` variants (adt/db/both)):
`src/handlers/search.ts` (`handleSAPSearch` tadir_lookup branch + merge/splitBrain), `src/handlers/{schemas,tools}.ts` (`source` enum), `src/adt/client.ts` (`lookupObjectsViaDb` via `runQuery`), `src/authz/policy.ts`, `src/adt/types.ts`, tests.
`db`/`both` escalate to **sql scope** (viewer-only can't piggyback);
default `adt`.

### batch_create preflight / `activateAtEnd`

`src/handlers/write/create.ts` + `write/batch-results.ts`
validate the whole batch before creation; preserve confirmed/unknown persistence and invalidate caches on partial failures.

**Background** (SAPWrite batch preflight / `activateAtEnd`):
`src/handlers/write/create.ts` (`writeActionBatchCreate`) + `write/batch-results.ts`, `schemas.ts`/`tools.ts`, tests.
All deterministic checks precede creation; per-entry persistence survives failed writes/activation.
Invalidate confirmed/uncertain mutations, including failures.
Failed terminal activation never infers success from missing object messages.
`activateAtEnd` still activates the already-written subset after a runtime write failure.

### Hyperfocused mode

`src/handlers/hyperfocused.ts`, `src/handlers/tools.ts`

**Background** (Modify hyperfocused mode):
`src/handlers/hyperfocused.ts`, `src/handlers/tools.ts`

### List ATC check variants (`SAPDiagnose action=atc_variants`)

`src/adt/devtools.ts` (`listAtcVariants`
GET `/atc/variants?name=<pattern>`, **`name` is required — a bare/empty filter returns an empty list**, so it defaults to `*`;
Accept `application/vnd.sap.adt.nameditems.v1+xml`; `getAtcSystemDefaultVariant` — GET `/atc/customizing` → `systemCheckVariant`), `src/adt/xml-parser.ts` (`parseNamedItems` relocated here from `transport.ts`, `parseAtcSystemCheckVariant`), `src/handlers/diagnose.ts` (`atc_variants` case;
reuses the `variant` param as the filter). Read-only; live-verified 758 (184 variants) + 816 (215).

### ATC run (`SAPDiagnose action=atc`)

`src/adt/atc.ts` (`runAtcCheck`/`resolveCheckVariant`)
variant MUST bind at worklist creation; run with `clientWait=false`, poll a safe returned run location to `Completed` (unknown non-failure states keep polling), and use 10 s full-worklist settlement when SAP returns no usable location;
protocol deviations preserve worklist findings but remain incomplete;
`FINDING_STATS` is informational severity data, never completeness evidence (details: dev-guide)

**Background** (Modify ATC check run (`SAPDiagnose action=atc`)):
`src/adt/atc.ts` (`runAtcCheck`) — create the worklist with an explicit variant (an **empty** `checkVariant` runs the CI variant literally named `DEFAULT`, not `systemCheckVariant`;
`resolveCheckVariant` therefore reads `/atc/customizing` and rejects names absent from `/atc/variants`) → `POST /atc/runs?worklistId=<id>&clientWait=false` → when SAP returns a canonical host-relative `/atc/runs/<id>` `Location`, poll it with `application/vnd.sap.atc.run.v1+xml` until `Completed`, then fetch the worklist once.
Only known failure states (`not created`/`failed`/`cancelled`/`canceled`/`aborted`/`error`) terminate early;
unknown states remain pending until completion or deadline. SAP_BASIS 750 returns HTTP 200 synchronously without a location and polls `GET /atc/worklists/<id>` until the full XML excluding the volatile root timestamp is unchanged for 10 s.
An unsafe/missing async location uses the same safe worklist path to preserve findings but never gains terminal evidence, so it remains incomplete;
failure/deadline paths attempt one final worklist snapshot. Do NOT use `objectSetIsComplete`, `maximumVerdicts`, or the sum of `FINDING_STATS` as terminal/truncation evidence: live 758 worklists grew after `objectSetIsComplete=true`, the verdict cap is ignored, and Eclipse maps the triple to informational error/warning/info counters.
Complete results require terminal evidence plus matching worklist id, `objectSetIsComplete=true`, one valid objects container, processed objects, and valid object/finding rows.
`expectedFindingCount` remains only as a deprecated alias of `findingStatistics.total`;
on modern empty HTTP 201 responses the statistics/alias are null and raw infos are empty.
`truncated` is a compatibility field fixed at false until SAP exposes an independent reliable signal.
Equality with worklist findings is deliberately not required.
Evidence: [variant dossier](research/2026-08-19-atc-default-check-variant.md), [settlement dossier](research/2026-08-20-atc-completeness-polling.md), [issue #728 dossier](research/issues/728-atc-finding-stats-completeness.md).
Live-verified on A4H/758 and NPL/750.

**Class part links:** 758 links ATC findings in class methods and in the protected and private sections as `#type=CLAS%2F<OM|OSO|OSI>;name=<name>;start=<line in that part>`; 750 and 816 send `#start=<class line>`. `src/adt/atc-class-lines.ts` turns the first form into class lines at the end of `runAtcCheck` and `runAtcBatch`, with one read of the active source per class. SAP's own `urifragmentmappings` needs one request per link and ignores `version=active`, so it returns lines of an inactive draft that ATC did not check. Live-verified on 758 SP02.

### ATC exemption proposal (`SAPDiagnose action=atc_exemption_proposal`)

`src/adt/atc-exemption-proposal.ts`, `src/handlers/atc-proposal-runs.ts` and the structured single-object ATC result. A bounded process-local index retains the completed run ID for the same caller and target. SAP checks the current authorization on every read. The GET chain confirms local configuration, terminal run status, exact canonical worklist link and unique finding marker before asking SAP to prepare the proposal. Set a diagnostic resource family on these reads so wire logs omit marker-bearing paths and response details. Positive native tests used 758 SP02 and 816 SP01. Contract and SAP code findings: [research note](research/issues/990-atc-exemption-request.md); sending the request is parked as [FEAT-110](../docs_page/roadmap.md#feat-110).

### ATC object batches (`SAPDiagnose atc objects[]`, #770)

`src/adt/atc-batch.ts` + shared `src/adt/atc.ts` executor; `handlers/{schemas,tools,object-types,diagnose}.ts`.
Raw limit 20, deduplicate normalized identities, reconcile ATC R3TR object URIs, and retry only unreported objects once after a valid completed run under the same confirmed variant/deadline.
Never call absent records clean; keep finding ownership and per-run provenance.
TABL/DTEL/DOMA use ATC R3TR references (no editor/subtype probes;
TABL/DT and /DS share TABL). Single/package output stays unchanged.
[Plan](plans/2026-09-09-atc-object-batches.md), [verification](research/2026-09-09-issue-770-implementation-verification.md).

### CI ATC/AUnit

`src/adt/ci-quality.ts`, `src/handlers/{diagnose-ci,diagnose-fields}.ts`, `src/cli-checks.ts`
verified package scope, harmless-only AUnit, incomplete evidence never passes.

**Background** (CI ATC/AUnit (`SAPDiagnose atc_ci`/`unittest_ci`)):
`src/adt/ci-quality.ts` (ATC), `src/handlers/diagnose-ci.ts` (existing AUnit reconciliation), `src/handlers/diagnose-fields.ts`, `src/cli-checks.ts` — single-target, verified package selections, harmless-only AUnit, one deadline;
incomplete/empty evidence is never green. `atc_ci` supports BTP ABAP;
on-premise uses classic ATC. Only unknown systems stop after 60 s without initial progress;
package ATC on-premise is `atc` with `type="DEVC"`. Details: docs/research/2026-08-17-btp-ci-atc-aunit-communication-apis.md

### CDS test-case suggestions (8.16+)

`src/adt/devtools.ts`, `src/handlers/diagnose.ts`
discovery-gated, read-only

**Background** (Add CDS test-case suggestions (`SAPDiagnose action=cds_testcases`)):
`src/adt/devtools.ts` (`getCdsTestCases`/`parseCdsTestCases`/`supportsCdsTestCases` — `GET /sap/bc/adt/aunit/dbtestdoubles/cds/testcases?ddlsourceName=`, Accept `…dbtestdoubles.cds.testcases.v1+xml`;
parses `<cdstestcases:root>` → per-semantic `{title,testMethod,description,semanticType,calculatedField?}`), `src/handlers/diagnose.ts` (`handleSAPDiagnose` `case 'cds_testcases'` — discovery-gated via `supportsCdsTestCases`, **no object URL** (name → `?ddlsourceName=`), returns JSON + a `cl_cds_test_environment` scaffolding `hint`), `src/handlers/{schemas,tools}.ts` (action enum), `src/authz/policy.ts` (`SAPDiagnose.cds_testcases` = read). **Read-only;
SAP_BASIS 8.16+ only** — discovery-gated (`discoveryAcceptFor('…/cds/testcases')`), 758 → 404 → clean skip.
AI testdata/testmethod generation (Joule) NOT exposed; no probe-catalog entry (it's an endpoint, not a TypeCode).
Fixtures `tests/fixtures/xml/cds-testcases-*.xml`. Live-verified: a4h-2025 (816) → 200, a4h (758) → skip.

### Server-driven object reads and writes

`src/adt/{server-driven,object-schema}.ts`, `src/handlers/{read,write,write-helpers}.ts`
match each type’s advertised metadata and source media types.

**Background** (Add server-driven object (SDO) read via SAPRead (DESD/EVTB/DTSC/CSNM/EVTO/COTA/DSFD/UIAD/DTDC/DRTY/APLO/SAJC/SAJT/RONT/NONT — generic AFF objects)):
`src/adt/server-driven.ts` (`SDO_REGISTRY` code→href, `isServerDrivenObjectType`, `supportsServerDrivenObject` discovery-gate on the collection's advertised accept via the per-entry `discoveryMarker` (`blues`/`dtdc`), `getServerDrivenObject` — GET `…/{name}` (Accept `entry.metadataContentType`) for metadata + GET `…/{name}/source/main` for the source (**AFF JSON or DDL text**)), `src/adt/xml-parser.ts` (`parseServerDrivenMetadata(xml, rootLocalName)` — adtcore attrs + packageRef;
root is `blueSource` or `dtdcSource`), `src/adt/types.ts` (`ServerDrivenObjectMetadata`/`Result`), `src/handlers/read.ts` (early branch in `handleSAPRead` before the `switch`;
checks explicit version against returned metadata; bypasses caches;
JSON output). The `SAPREAD_TYPE_TABLE` rows DERIVE from `SDO_TYPES` (no tool-registry edit — registering the type in server-driven.ts is the only step;
consumed by both schemas.ts + tools.ts). **Gate is per-type/release-adaptive** (not hardcoded 8.16): EVTB also ships on S/4HANA 2023 (758);
DESD/DTSC/CSNM/COTA/EVTO need 8.16+. NO probe-catalog entry (816-only types break the recorded-fixture "zero unavailable/ambiguous" replay).
Fixtures `tests/fixtures/sdo/`. Live-verified: a4h-2025 (816) reads DESD+EVTB;
a4h (758) reads EVTB, skips DESD.

Read-only server-driven types use a read-table row and read entry. PCFN uses the same discovery and
version checks with a separate metadata entry and stays outside `SDO_TYPES` and `SDO_REGISTRY`.
Its metadata and source share a decoded response budget. The reader verifies identity, package,
version, source media type and required AFF structure before returning the complete source.
Keep direct and batch writes and activation refusals covered by public dispatch tests.

### Add server-driven object (SDO) write via SAPWrite/SAPActivate (create/update/delete + activate for DESD/EVTB/DTSC/CSNM/EVTO/COTA/DSFD/DTDC/UIAD/DRTY/APLO/SAJC/SAJT/RONT/NONT — UIAD uses a dedicated candidate-validation path)

`src/adt/server-driven.ts` (`createServerDrivenObject`
POST `<href>` metadata body w/ `entry.createType` + `entry.metadataContentType`;
`updateServerDrivenObjectSource` — lock→PUT `…/source/main` with the type's **`sourceFormat`** content type→unlock;
`deleteServerDrivenObject` — lock→advertised deletion check→DELETE→unlock→verify metadata absence;
`serverDrivenObjectUrl`, `buildServerDrivenMetadataXml`, `serverDrivenMetadataContentType`). **DTDC is the first NON-blue type**: its metadata root/ns/marker are per-entry (`metadataRootQName=dtdc:dtdcSource`, `metadataNamespace`, `metadataRootLocalName=dtdcSource`, `discoveryMarker=dtdc`);
the blue family shares the `BLUE_METADATA` spread. Registry carries per-type `createType` (NOT uniformly `/TYP` — EVTB=`EVTB/EVB`, DTDC=`DTDC/DF`, SAJC/SAJT = bare code, RONT=`RONT/ROT`, NONT=`NONT/NOT`;
SAJC/SAJT create bodies also need `additionalCreationProperties` derived from the AFF source) + `metadataContentType` (blues v1, EVTO/UIAD/SAJC/SAJT/RONT/NONT=v2, DTDC=`ddic.dtdc.v1`;
used for BOTH metadata GET Accept AND create POST) + `sourceFormat` (`json` for DESD/CSNM/EVTB/EVTO/COTA/APLO/SAJC/SAJT/RONT/NONT, **`text` for DTSC/DSFD/DTDC/DRTY** — the wrong content type is a hard 415;
it also gates the client-side `JSON.parse` in `handleServerDrivenObjectWrite`).
`src/handlers/write.ts` + `src/handlers/write-helpers.ts` (`handleServerDrivenObjectWrite` early branch in `handleSAPWrite`;
generic object URLs derive from `SDO_REGISTRY` via `objectBasePath`;
`enforceAllowedPackageForObjectUrl(…, accept?)` threads the metadata Accept so the allowlist resolves the real package).
`src/adt/client.ts` (`resolveObjectPackage(url, accept?)`). The `SAPWRITE_TYPE_TABLE` rows derive from `SDO_TYPES` like the read table (no tool-registry edit needed).
Most SDO creates write JSON source + leave the object **inactive** (→ SAPActivate);
APLO source saves are immediately active; UIAD saves are also active (see the dedicated row below);
lint/RAP-preflight/CDS-guard skipped (source is AFF JSON, not ABAP).
ADT **ignores `adtcore:masterLanguage`** on the SDO create body (live-verified) — master lang comes from the session `sap-language`, so `buildServerDrivenMetadataXml` omits it.
Gate is per-type/release-adaptive (like read). Cross-release live-verified: a4h-2025 (816) all types create (DESD + DTDC full create→source→activate→read→delete);
a4h (758) **EVTB/DSFD/DTDC/DRTY write works** (create→activate→delete), 816-only types return the clean 8.16+ error;
npl (7.50) gates all (no crash).

### SFPF layout actions

`src/adt/sfpf.ts` drives the server-driven *simple actions* of the Adobe form object (`upload`,
`download`, `downloadxsd`); the AFF JSON stays on the generic engine. Evidence:
`docs/research/abap-types/types/sfpf.md`. Gotchas (live 816): the action input must carry the blue
context (`objectUri`, `OBJECT_NAME`, `model_version`) or SAP answers OK without content; results are
double base64 (`uiInfo/content` = JSON `{"file": base64}`); `downloadxsd` is the v1 (UPPER-CASE)
schema; uploads target the form's current version and are read back, and an active form with a pending
inactive version is refused (SAP stores that upload under an empty name). A source update of an active form PUTs the source and then the active metadata with `header.description` under one lock (`activeFormMetadataForSave` in `server-driven.ts`); without the metadata PUT the draft has no layout. Create passes `header.abapLanguageVersion` of the AFF source into the create body (`affHeaderLanguageVersion`): SAP ignores the AFF header for it, and `CL_FP_FORM_READER` rejects non-cloudDevelopment forms as "legacy". Routing: `SAPRead`
`include=layout|schema` in `read.ts`, `SAPWrite update include=layout` in `write-helpers.ts` →
`write/sfpf.ts`; include rules in `object-types.ts` (`SAPREAD_TYPE_INCLUDES`, `sapWriteIncludeError`).

### SMBC source validation

With `schemaCheck` enabled in `SDO_REGISTRY`, `src/adt/object-schema.ts` interprets the schema from `<collection>/$new/schema` before create or `<object>/schema` before update.
SAP silently drops some invalid settings. The Accept header offers the 7.58 object-type schema and the 8.16 server-driven schema.
A final 404 or 406 permits the save with a read-back note. Other retrieval errors and malformed responses stop the save before mutation.

### UIAD candidate validation / manual creation

`src/adt/uiad.ts` + `src/handlers/write/uiad.ts`, JSON-artifact option in `src/adt/devtools.ts`, creation language version and source confirmation in `src/adt/server-driven.ts`.
Target full schema is `$schema` or object `/schema`, never `$new/schema`;
SAP checkruns needs `application/json`. Root readonly blocks, nested flags do not.
Keep AFF v1 compatibility when the target exposes only v2 schema, request-local validators, partial-write cache invalidation, and minimal-error redaction.
Evidence: `docs/research/2026-09-14-uiad-validation-implementation.md`.

### Add XML response parser

`src/adt/xml-parser.ts` (`parseXml` + `findDeepNodes`), `xml-entities.ts`
XML text and attributes are decoded exactly once, including numeric references;
CDATA stays literal. Never decode a parsed value again; use `escapeXmlAttr` when writing XML.
The custom decoder ignores document/external entities and avoids recursive expansion and ST22 reference-count limits.
Raw XML scanners such as `errors.ts` and KTD envelope surgery own their separate decoding boundary.

### Add safety check

`src/adt/safety.ts`

### PrettyPrint / lint rules / pre-write hints

`src/handlers/lint.ts` + `src/adt/devtools.ts` / `src/lint/{lint,config-builder}.ts` + presets/ / `src/lint/pre-write-hints.ts`

**Background** (Add/modify PrettyPrint action):
`src/adt/devtools.ts`, `src/handlers/lint.ts` (handleSAPLint), `src/handlers/tools.ts`, `src/handlers/schemas.ts`

### Add lint rule config

`src/lint/lint.ts`, `src/lint/config-builder.ts`, `src/lint/presets/`

### Limits on abaplint's work (R28)

`src/lint/abaplint-limits.ts`, `src/context/time-limit.ts`

Every module that parses must import `Registry` from `abaplint-limits.ts`; a test checks this. Reaching a limit throws
`AnalysisLimitError`. Never handle it like a source without findings: a partial parse can miss a method, a dependency or
a syntax error, so write paths must refuse. The limits patch internal abaplint files, so `package.json` pins the exact
version; run `tests/unit/lint/abaplint-limits.test.ts` before an upgrade.

### abaplint beyond its grammar ceiling (8xx)

`src/adt/features.ts` (`ABAPLINT_MAX_RELEASE`), `src/lint/config-builder.ts`
parser errors demoted to warnings when release > 758

**Background** (Adjust pre-write lint on releases beyond abaplint's grammar (8xx, e.g. SAP_BASIS 816 / ABAP Platform 2025)):
`src/adt/features.ts` (`ABAPLINT_MAX_RELEASE`=758 + `isBeyondAbaplintCeiling`), `src/lint/config-builder.ts` (`buildPreWriteConfig` `parserSeverity`).
abaplint v758 (its ceiling) can't parse new 816 syntax (CDS `define table entity`, `READ TABLE … WHERE`, RAP keywords) → would false-positive-block writes, so `parser_error`/`cds_parser_error` are **demoted to non-blocking warnings when `release > 758`** (activation is the definitive check);
still block on ≤758. Bump `ABAPLINT_MAX_RELEASE` + the `mapSapReleaseToAbaplintVersion` ceiling together when abaplint adds a newer grammar.
Tests: `tests/unit/{adt/features,lint/lint}.test.ts`.

### Add an ARC-1-native pre-write semantic hint for a new object type

`src/lint/pre-write-hints.ts` (add `inspect<Type>Source` → `LintResult[]` with `severity:'warning'`), `src/lint/lint.ts` (wire into `validateBeforeWrite()`, filename-gated by extension), `tests/unit/lint/{pre-write-hints,lint}.test.ts`

### Dependency / CDS-dep / contract / compressor

`src/context/{deps,cds-deps,contract,compressor,parse-cache}.ts`
parse memoization only AFTER authorized source retrieval; PP bypass stays mandatory

**Background** (Add dependency pattern):
`src/context/deps.ts`

### Add CDS dependency pattern

`src/context/cds-deps.ts`

### Add contract extraction for new type

`src/context/contract.ts`

### Modify context output format

`src/context/compressor.ts`

### Runtime + source-state diagnostics

`src/adt/{diagnostics,dump-feed-detail,dump-list-window}.ts`, `src/handlers/diagnose.ts`, `{schemas,tools}.ts`
the older dump feed can cover only 24 hours (verified on 7.50): 7.50 answers a detail 404 from the feed's HTML summary, and lists get a window note (details: dev-guide)

**Background** (Add runtime diagnostic):
`src/adt/diagnostics.ts`, `src/handlers/diagnose.ts`

### ABAP profiler capture and statement reads

`src/adt/diagnostics.ts`, `src/handlers/dispatch.ts`. Tune the non-aggregated capture size together
with the decoded-byte budget. The 4 MiB budget includes response bodies from all attempts in a single
statement read, including retries. The `application/xml` statements endpoint returns a flat call
sequence. On 7.58 it returned the full sequence with or without `$top`/`$skip`. Eclipse ADT 3.60.3
uses 30 MB as its default capture limit. ARC-1 uses 256 KB for non-aggregated traces because
the statements XML can be more than an order of magnitude larger than the trace file.
[SAP profiler settings](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/understanding-abap-profiler-settings)

### Add source state diagnostic

`src/adt/diagnostics.ts`, `src/adt/types.ts`, `src/handlers/diagnose.ts`, `src/handlers/schemas.ts`, `src/handlers/tools.ts`

### Add audit logging

`src/server/audit.ts`, `src/server/sinks/`

### Add audit event type

`src/server/audit.ts` (typed `*Event` interface + `AuditEvent` union);
emit via `logger.emitAudit({...})` at the call site.

### Add/modify rate limiting

**Layer 1** (HTTP edge): `src/server/auth-rate-limit.ts` + `src/server/http.ts` (`buildLimiter`, mounted on OAuth endpoints + `/mcp` before auth). **Layer 2** (per-user MCP): `src/server/mcp-rate-limit.ts` + `src/handlers/dispatch.ts` (top of `handleToolCall`;
returns MCP error w/ `retryAfter`, not HTTP 429). **Layer 3** (SAP-bound): shared `Semaphore` from `createAndStartServer` threaded through `buildAdtConfig`;
`parseRetryAfter` in `src/adt/http.ts`. Config in `src/server/{types,config}.ts`.
See `docs/adr/0004-layered-rate-limiting.md`.

### Dependabot / npm-audit / container scanning / action pinning

`.github/dependabot.yml` / `.github/workflows/{test,dependency-review,docker,release,security-scan}.yml`
third-party actions SHA-pinned with trailing tag comment

**Background** (Add/modify Dependabot config):
`.github/dependabot.yml` — npm + github-actions + docker, weekly.
Grouping + ignore rules in-file.

### Add/modify npm audit / SAST / dep review CI gate

`.github/workflows/test.yml` (`npm run audit:ci`), `audit-ci.json` (high/critical gate, no advisory exceptions);
`.github/workflows/dependency-review.yml` (vulnerability and license jobs).

### Add/modify container scanning

Trivy advisory in `docker.yml` + `release.yml`, scheduled native amd64/arm64 HIGH/CRITICAL maintenance gate in `security-scan.yml` (Mon/Wed/Fri), SARIF via `github/codeql-action/upload-sarif@v4`.
The Dockerfile's named `runtime` stage runs `apk upgrade`; every CI build sets `pull: true` + `no-cache-filters: runtime` so repository-only package updates cannot be hidden by the GHA cache.
Release scan + SARIF steps are explicitly non-blocking; keep the scheduled matrix red on real findings with `fail-fast: false`.
Tests: `tests/unit/workflows/container-security.test.ts`.

### Release npm SBOM

`.github/workflows/release.yml` (`publish-npm-sbom`), `tests/unit/server/release-sbom-workflow.test.ts`, `docs_page/security-guide.md`
production lockfile graph only; keep the job non-gating with job-level `continue-on-error: true`, check out the release tag, pin npm to `publish-npm`, validate version/shape, and never use destructive asset replacement

**Background** (Add/modify the release npm SBOM):
`.github/workflows/release.yml` (`publish-npm-sbom`) + `tests/unit/server/release-sbom-workflow.test.ts`.
This is a best-effort release asset: preserve job-level `continue-on-error: true` so generation/upload cannot fail the release.
Generate from the immutable release tag with the same pinned npm as `publish-npm`: `npm sbom --package-lock-only --omit=dev --sbom-format=cyclonedx --sbom-type=application`.
Validate Release Please/package/lock/SBOM versions before upload.
The asset covers only the root production npm graph, not Docker OS packages, MCPB contents, or extensions.
Upload retries compare GitHub's SHA-256 digest; never use `--clobber`, which deletes the existing asset first.

### Annotated release notes (per-release context for users + LLMs)

`docs_page/release-notes.md`, `.claude/commands/release-notes.md` (the `/release-notes` flow), `tests/unit/server/release-notes.test.ts`, `.github/workflows/release.yml` (`link-release-notes`)
annotate WHILE the release-please PR is open: `CHANGELOG.md` only gains the entry at merge and the test requires CHANGELOG ⊆ notes, so writing early keeps main green.
Context never goes into `CHANGELOG.md` (release-please owns it)

**Background** (Write/maintain the annotated release notes):
`docs_page/release-notes.md` (the page), `.claude/commands/release-notes.md` (the `/release-notes` method + entry template), `tests/unit/server/release-notes.test.ts` (coverage guard), `.github/workflows/release.yml` (`link-release-notes` appends the docs link to the GitHub Release body — append-only, idempotent, `continue-on-error: true`).
Division of labour: `CHANGELOG.md` stays 100% release-please-generated (one line per PR, never hand-edited except the pointer prose above the first version heading, which release-please preserves — it splits at the first `## [` version match);
the notes page adds impact, upgrade action, new config, and tool-surface changes.
Annotate **while the release-please PR is open** using its body as the source: `CHANGELOG.md` gains the entry only when that PR merges, and the guard asserts CHANGELOG ⊆ notes (never the reverse), so early annotation is legal and keeps `main` green.
The guard accepts a version only as its own `##`/`###` heading or as the leading cell of a table row — a prose mention is not annotation, and a bare `includes` would match `0.9.2` inside `0.9.27`.
Every claim in an entry must trace to a diff that was actually read;
unverifiable impact is written `(unverified)` rather than guessed.

### Pin a third-party GitHub Action

`uses: <owner>/<action>@<40-char-sha>  # <tag>` (trailing comment lets Dependabot bump SHA + tag together).
GitHub-owned `actions/*`/`github/*` stay tag-pinned.

### Update vulnerability reporting policy

`SECURITY.md` (Supported Versions, Reporting channels, Response SLAs, CVE handling, Out of Scope, Safe Harbor)

### Add CLI sub-command (`call`, `tools`, shortcuts)

`src/cli.ts` (Commander wiring), `src/cli-args.ts` (pure arg parsing + tests)
never duplicate Zod validation; `handleToolCall` does it.

### Add SAP version-quirk workaround (NW 7.50 / S/4 gating)

Prefer `extractExceptionType` in `src/adt/errors.ts` (structured XML error).
Body-marker heuristics only with a release-scoped guard
see `convertHtmlConflictToProperError` in `src/adt/crud.ts` (scoped to `abapRelease < 751`).
Inline-comment why the heuristic self-scopes. ADR-0002 (#199).

### Activation batch ED064 recovery

`src/adt/devtools.ts` (`activateBatch`)
pure ED064 retried once as singles; mixed real errors must NOT retry

**Background** (Add activation batch quirk recovery):
`src/adt/devtools.ts` (`activateBatch`, ED064 retry helper), `tests/unit/adt/{devtools,activation-timeout}.test.ts`.
Pure ED064 retries singles; mixed real errors must not retry.
The initial POST, preaudit confirmation and singles share one 300 s deadline and caller signal;
transient HTTP errors are not replayed.

### Plugin elicitation (`ctx.elicit`) / XSUAA / OIDC / DCR store

`src/server/plugin-loader.ts` (`buildMcpCapabilities`
only live elicitation path; core tools use the config safety ceiling, not interactive prompts) / XSUAA validation in the `@arc-mcp/xsuaa-auth` dep / `src/server/http.ts` / DCR store + OAuth proxy in the `@arc-mcp/xsuaa-auth` dep (revocation = rotate `ARC1_DCR_SIGNING_SECRET` or rebind XSUAA;
`KDF_LABEL` bump lives in the package)

**Background** (Add a plugin elicitation prompt (`ctx.elicit`)):
`src/server/plugin-loader.ts` (`buildMcpCapabilities`) — the only live elicitation path (opt-in, for extension tools).
Core tools have no interactive elicitation; destructive-op safety is the config ceiling (`allowWrites`/`allowedPackages`/`denyActions`).

### Add XSUAA/JWT auth

Provided by [`@arc-mcp/xsuaa-auth`](https://github.com/arc-mcp/xsuaa-auth) (`createXsuaaTokenVerifier` / `createChainedTokenVerifier`);
wired in `src/server/http.ts` + `src/server/server.ts`. (Was `src/server/xsuaa.ts`, extracted in #456.)

### Modify OAuth DCR client store / signed-token format

Now [`@arc-mcp/xsuaa-auth`](https://github.com/arc-mcp/xsuaa-auth)'s `StatelessDcrClientStore`;
ARC-1 sets `clientIdPrefix: 'arc1-'` + `dcrKdfLabel: 'arc1-dcr/v1'` in `src/server/http.ts`.
Bump the kdf label to revoke issued client_ids. Audit: `oauth_client_registered`/`oauth_client_lookup_failed`/`oauth_redirect_uri_registered`.
(Was `src/server/stateless-client-store.ts`, extracted in #456.)

### Modify scope enforcement

`src/authz/policy.ts` (`ACTION_POLICY`), `src/handlers/dispatch.ts` (runtime check), `src/server/server.ts` (tool listing filter)

### Modify OIDC token handling

`src/server/http.ts` (validateOidcToken, ~line 274)

### Add/modify auth scopes

`xs-security.json`, `src/authz/policy.ts`, `src/server/http.ts` (verifier wiring via `@arc-mcp/xsuaa-auth`), `src/handlers/dispatch.ts`

### Add / modify auth combination rule

`src/server/config.ts` (validateConfig at ~line 305), `src/server/types.ts` (ServerConfig), `tests/unit/server/config.test.ts`, `docs_page/enterprise-auth.md` (Coexistence Matrix)

### Layer B auth mechanism

`src/adt/http.ts` (`applyAuthHeader`
Basic / `samlAuthorization`→`Authorization`+`x-sap-security-session:create`), `src/server/server.ts` (`applyPerUserAuthTokens` sets PP creds incl. SAMLAssertion for S/4HC;
`buildAdtConfig` perUser flag — strips shared creds). New Layer B field must also be mapped in `src/adt/client.ts` httpConfig + set only per-user

**Background** (Add Layer B auth mechanism):
`src/adt/http.ts` (applyAuthHeader at ~line 830, fetchCsrfToken at ~line 669), `src/server/server.ts` (buildAdtConfig — perUser flag), `tests/unit/adt/http.test.ts`

### Add safety config option

`src/adt/safety.ts`, `src/server/config.ts`, `src/server/types.ts`

### Add an `AdtClient` instance field / modify `withSafety()` clone

`src/adt/client.ts` (`withSafety()` clones via `Object.assign(Object.create(AdtClient.prototype), this, { safety })`
skips the ctor so the live HTTP session/cookies are shared, and copies **every own field by reference automatically**, so a new field rides along with no re-attach list.
Just declare the field as a normal class field — plain TS `private`, NOT `#private` (Object.assign can't copy `#private`).
Caches/holders are shared by instance, not deep-copied), `tests/unit/adt/client.test.ts` (`describe('withSafety')` — the structural guard already asserts every field except `safety` is shared by reference).
Regression: #333 (a TABL cache field missing on the clone; stdio exempt — uses the constructor-built client).
TABL write routes are never cached — a long-lived client must re-ask SAP after a structure is recreated as a table (#285 guard) — and the write fallback evicts the read-route cache entry before probing.

### Modify `allowedPackages` pattern syntax (exact / `Z*` / `ZFOO/**` subtree)

`src/adt/safety.ts` (`decidePackageAllowed` + `checkPackage` + `intersectList.covers`), `src/adt/package-hierarchy.ts` (resolver + TTL cache, fail-closed), `src/adt/client.ts` (`getPackageHierarchyResolver` holder shared across clones, wires `fetchSuperPackage` + `getSubpackages` fallback), the per-tool handler modules (resolver at every `checkPackage`) + `src/handlers/manage.ts` (`invalidatePackageHierarchy()` on package mgmt), `src/adt/{gcts,abapgit}.ts`, tests.
Subtree match walks the super-package chain at runtime via `GET /sap/bc/adt/packages/{name}` (`fetchSuperPackage`/`parsePackageDocument`: the document must name the requested package, every name passes `normalizePackageName` before it goes into a path, a 404 above the checked package ends the chain, any other error denies)
do not expand the allowed subtree top-down on the normal path, a broad rule can hold hundreds of packages;
a 404 for the checked package itself triggers one read of the rule's root: found means the package is unknown (deny), not found means no packages resource (before 7.52) and falls back to the top-down `getSubpackages` walk;
sync `isPackageAllowed` returns false for non-root subtree hits — only async `checkPackage` resolves them.
Mutating ops gate the object's real package via the module-level `enforceAllowedPackageForObjectUrl(client, objectUrl, label)` helper in `src/handlers/write-helpers.ts` (resolve→`checkPackage`, fail-closed, no-op when unrestricted): used by `enforcePackageForExistingObject` (update/delete/surgery), `handleSAPActivate` (single + every batch object), and `change_package` (the real source).
SRVB publish/unpublish is gated the same way since #403: `src/handlers/activate.ts` passes `SERVICEBINDING_V2_ACCEPT` as the Accept override to `enforceAllowedPackageForObjectUrl` (the SRVB URL's default Accept returns JSON without `packageRef`;
the servicebinding XML renders it). The shared HTTP layer retries v1 XML once when a binding GET rejects v2 without advertising a type (#991;
`docs/research/2026-10-13-srvb-v1-compatibility.md`).
Per-user package list (#1307, `ARC1_USER_PACKAGE_AUTHORIZATION=xsuaa-attribute`): `src/server/user-package-authorization.ts` parses the verified XSUAA attribute `arc1_packages` (verifier status before values, each value one rule, roots through `normalizePackageName`) and `userSafetyFromToken` in `src/server/server.ts` sets `SafetyConfig.userAllowedPackages` for token identities, never for API keys. `checkPackage`/`decidePackageAllowed` and the abapGit gate check it as a second list at runtime, like `multiTargetWrite`; never merge it into `allowedPackages` statically, because `covers()` turns server `ZROOT/**` plus user `ZFI*` into deny-all. Early returns on an unrestricted server list must use `hasPackageRestriction`. An empty user list means the grant is missing or malformed: every mutation is refused with `USER_PACKAGE_GRANT_MISSING` (also in `checkTransport`/`checkGit`), not with `allowWrites=false`, so the model does not suggest `SAP_ALLOW_WRITES`.

### Add feature probe

`src/adt/features.ts` (`PROBES` array
one endpoint per feature; `classifyFeatureProbeStatus` keeps 502/503/504 inconclusive;
2xx and legacy unlisted errors (including 400/405/429/500) count as presence, 401/403/404 as unavailable.
Thread request options through every probe, including discovery).
Single-target mode repeats an incomplete startup probe in the background (`retryStartupProbe` in
`src/server/server.ts`). `probeFeatures` loads discovery first and stops on a 401: the other 13 requests would each
send a rejected password twice, which can lock the SAP user. Startup, its retry and the CLI also log in once before the
probe and skip it after a 401. When neither release request (components, syntax configurations) names a release and
one of them lost its connection or got a gateway failure, the probe is incomplete.

### Add feature-gated write guard

`src/handlers/write/rap.ts` (checkRapAvailable pattern), `src/adt/features.ts`

### Add E2E test

`tests/e2e/`, helpers in `tests/e2e/helpers.ts`, fixtures in `tests/e2e/fixtures.ts`

### Add/modify E2E fixture

`tests/e2e/fixtures.ts` (define object), `tests/fixtures/abap/` (source file), `tests/e2e/setup.ts` (sync logic)

### Guard source writes across tool calls (#850)

`src/handlers/editable-source.ts`, `src/adt/source-precondition.ts`, `src/adt/crud.ts`, `src/handlers/write/{class-edit,unit-surgery}.ts`.
`SAPRead format=editable` hashes fresh whole source/include; optional `expectedSourceHash` is checked under the write lock.
TABL resolves its URL with `resolveTablObjectUrlForWrite` so the read and the guarded write hash the same `/tables/` or `/structures/` resource.
Unsupported paths refuse it; omitted hashes retain unconditional behavior.
See [source preconditions](../docs_page/tools.md#source-preconditions).

### Modify source caching / ETag revalidation

`src/cache/caching-layer.ts`, `src/cache/cache.ts`, `src/cache/memory.ts`, `src/cache/sqlite.ts`, `src/adt/client.ts`

### Modify inactive-draft source awareness

`src/cache/inactive-list-cache.ts`, `src/handlers/read.ts`, `src/adt/client.ts`, `src/adt/xml-parser.ts`, `src/adt/types.ts`;
the list can fail and lacks other users' drafts, which `version=inactive` returns too (live on 758),
so it never proves that no draft exists

### Change source caching

`src/cache/caching-layer.ts`, `src/cache/{cache,memory,sqlite}.ts`, `src/handlers/cache-security.ts`;
preserve ETag revalidation for shared-identity clients. Handlers read through `sharedReadCache`, so
per-user clients neither send a shared ETag nor receive a shared body

### Add integration test

`tests/integration/adt.integration.test.ts`

### Add BTP ABAP integration test

`tests/integration/btp-abap.integration.test.ts`

Take the client options from `getBtpConnection` in `tests/integration/helpers.ts`. It reads `TEST_BTP_SERVICE_KEY`
(inline JSON) or `TEST_BTP_SERVICE_KEY_FILE`, else the server's `SAP_BTP_SERVICE_KEY_FILE`; `TEST_BTP_ACCESS_TOKEN`
reuses a named-user login.

### Add BTP smoke test

`tests/integration/btp-abap.smoke.integration.test.ts`

### BTP auth / Destination Service

`src/adt/oauth.ts` (browser OAuth) + `src/server/server.ts` (`buildAdtConfig` per-user destination) + `@arc-mcp/xsuaa-auth` dep

**Background** (BTP ABAP Environment auth):
`src/adt/oauth.ts`, `src/server/server.ts`

### BTP Destination Service / Connectivity proxy

[`@arc-mcp/xsuaa-auth/btp`](https://github.com/arc-mcp/xsuaa-auth) (`resolveBTPDestination` / `lookupDestinationWithUserToken` / `parseVCAPServices`);
used from `src/adt/http.ts` + `src/server/server.ts`. (Was `src/adt/btp.ts`, extracted in #456.)

### AFF schema / validation

`src/aff/schemas/` + `src/aff/validator.ts` / `src/handlers/write/create.ts` (create/batch_create paths)

**Background** (Add AFF schema):
`src/aff/schemas/` (add `{type}-v1.json`), `src/aff/validator.ts` (add type mapping)

### Modify AFF validation

`src/aff/validator.ts`, `src/handlers/write/create.ts` (create/batch_create paths)

### Add skip policy test

`tests/helpers/skip-policy.ts`

### Add expected error assertion

`tests/helpers/expected-error.ts`

### Add CRUD integration test

`tests/integration/crud-harness.ts`, `tests/integration/crud.lifecycle.integration.test.ts`

### Run integration/e2e concurrently vs one SAP system / isolate runs

`tests/helpers/run-id.ts` (`RUN_ID`/`TEST_RUN_ID`), `scripts/e2e-run-local.sh` (per-run port/PID/log), `tests/e2e/setup.ts` (race-tolerant fixture sync)
see "Testing — concurrent runs" below

### Opt into faster parallel integration runs

`vitest.integration.config.ts` (`TEST_FILE_PARALLELISM=true`, `maxWorkers: 2`)
default sequential; measure with `npm run test:runtime-report`

### Sweep leaked test objects after a crashed run

`scripts/test-janitor.ts` (`npm run test:cleanup`; dry-run by default, `-- --execute` deletes), `tests/helpers/test-prefixes.ts` (prefixes + pure selector, derived from the fixture list)

### CI coverage / reliability reporting

`scripts/ci/coverage-summary.mjs`, `scripts/ci/collect-test-reliability.mjs`, `.github/workflows/test.yml`

**Background** (Modify CI coverage reporting):
`scripts/ci/coverage-summary.mjs`, `.github/workflows/test.yml`, `.github/workflows/release.yml`

### Modify CI reliability reporting

`scripts/ci/collect-test-reliability.mjs`, `scripts/ci/assert-required-test-execution.mjs`, `.github/workflows/test.yml`

### BTP deployment/docs guidance

`docs_page/btp-overview.md` → one canonical runbook or task reference;
per-user targets: `docs_page/multi-target-authorization.md`. Use the deployed artifact's source revision;
research/specs are not shipped settings. Maintenance and optional walkthrough checks: `docs/dev-guide.md#btp-documentation`.

### Multi-target ADR-0006/0007 work

Read `docs/adr/0006-experimental-read-only-multi-target.md` and `docs/adr/0007-shared-basic-identity-for-read-only-multi-target.md`, then the normative `docs/plans/destination-discovered-multi-target-v1.md`, `docs_page/multi-target-setup.md`, and `docs_page/multi-target-administration.md`;
code is `src/server/{destination-discovery,destination-registry,multi-target-*,server,http}.ts`, `src/authz/policy.ts`, and `src/handlers/{dispatch,feature-cache}.ts`;
focused tests are `tests/unit/server/{destination-discovery,destination-registry,multi-target-*,http-destinations,http-multi-target-routes,mta-descriptor}.test.ts`, `tests/unit/authz/policy.test.ts`, and `tests/unit/handlers/multi-target-errors.test.ts`.
For writes also read ADR-0011 (supersedes ADR-0010's adapter), `docs/plans/2026-11-12-pinned-writes-shared-handlers.md` and `docs_page/multi-target-writes.md`;
code/tests: `src/server/multi-target-write-surface.ts`, the `pinnedWrite` barrier in `src/adt/http.ts`, the `targetId` recheck in `dispatch.ts`, `tests/unit/handlers/pinned-shared-{handlers,families}.test.ts`.
Keep aggregate/Basic mutation-free and an explicit action allowlist (types/inputs come from the single-target schema);
ATC/Unit are workload-producing reads. Basic is default-off/shared/one-instance and never PP fallback.
`SAPTargets` is aggregate-only. Real `sap-sysid`/`sap-client` remain mandatory.

### Stored SAPscript text (`SAPQuery action=long_text`)

`src/adt/stored-text/`, `src/handlers/{query-input,query-tool,long-text,long-text-input}.ts`, `tests/evals/scenarios/stored-text.ts`
exact-key classic ITF only; data scope/preview, no RFC/helper/free-SQL fallback.
SE71 forms (object `FORM`) wrap the TLINE fields in one `A0`/`A1` pair (#1497, seen on 750 SP23).
See `docs/research/2026-10-17-stored-text-integration-evals.md`.

### Service binding OData info (`SAPRead type=SRVB include=service_info`)

`src/adt/service-info.ts`, `src/handlers/{read,schemas,tools}.ts`, `tests/unit/handlers/service-info.test.ts`
uncached; unpublished means no entity-set evidence, not an empty service.
Contract: `docs/research/abap-types/types/srvb.md`

### API release write (`SAPManage set_api_state`)

`src/adt/api-release.ts`, `src/adt/client.ts`, `src/handlers/{manage,api-release-fields}.ts`
narrow v10 GET→PUT→GET contract. Omitted `apiVisibility` uses SAP defaults;
an explicit complete selection respects native ReadOnly metadata and is verified even on a no-op.
Contracts/visibility requirements vary by release/type; leave semantic validation to SAP.
Details: `docs/plans/2026-10-09-api-release-visibility.md`.

### Read FUNC processingType/updateTaskKind back

`src/adt/client.ts` (`getFunctionModuleProperties`), `src/adt/xml-parser.ts` (`parseFunctionModuleProperties`), `src/handlers/read.ts` (`includeSignature` branch)
the WRITE side lives in `src/handlers/function-processing.ts` + `write/create.ts`;
this is the read-back only, and it reports SAP's value verbatim (incl. kinds the create enum omits, e.g. `collectiveRun`)

### Text elements read/write (`SAPRead type=TEXT_ELEMENTS`, `SAPWrite action=edit_text_symbols`)

`src/adt/text-elements.ts` + `client.ts` wrappers, `src/handlers/{read,schemas,tools,object-types}.ts`, `write/update-delete.ts`
`objectType=PROG` (default), `CLAS`, or `FUGR`; `include`/`textPart` selects symbols/selections/headings (CLAS writes/default reads: symbols;
explicit reads return SAP bodies). Writes replace the whole part;
explicit empty source clears it. Lock the textelements object;
GET → PUT → GET reports removed texts/references, with matching Content-Type + Accept on PUT;
unlock, request whole-pool activation, then report explicit metadata state (pending edits to other text parts activate too).
An active, already-empty CLAS/FUGR symbols save is skipped under lock;
inactive drafts are not skipped. A never-activated PROG needs its first owner activation.
Discovery-gated, no legacy fallback; read failures propagate.
Class `include=text_symbols` remains supported. Details: docs/plans/2026-10-12-text-pool-state.md

### FUGR structural-include write (FEAT-18 sibling)

`src/handlers/write.ts` (objectUrl branch: `type=INCL`+`group` → `/functions/groups/{grp}/includes/{inc}`, flows the generic `safeUpdateSource` path)
lock the INCLUDE not the group (group 423s the PUT); the include's `containerRef` carries the group package (fail-closed gate intact).
Create/delete supported too: POST the group's `/includes` collection with CT `…functions.fincludes.v2+xml` (unversioned is refused);
name starts with `L<GROUP>` (namespace first: `/NS/LGROUP…`);
verify main-program insertion after create (see docs_page/tools.md).
Create gates `allowedPackages` on the GROUP's resolved package (the include inherits it and SAP ignores `_package`) — reuses `resolveFunctionGroupCreatePackage`, never `args.package`

### SKTD/KTD multi-node docs read/write

`src/adt/ddic-xml.ts`, `src/handlers/read.ts`, `src/handlers/write/{create,metadata-update}.ts`
write-side `getKtd()` must omit `version` so inactive drafts accumulate.
Shared routing, reversible Markdown, refusals, and write reports: [routing review](research/2026-09-08-pr766-ktd-routing-review.md);
wire contracts: [multi-node](research/2026-09-02-sktd-multi-node-write.md) and [short texts](research/2026-09-04-sktd-short-texts.md).

### RAP service generator (`SAPWrite action=generate`)

`src/adt/service-generator.ts`, `src/handlers/write/generate.ts`, `tests/unit/handlers/generate-service.test.ts`
refuse before any SAP request (dry runs POST too); SAP checks neither package nor request, and proposal keys, ids and response shapes differ between 7.58 and 8.16

### BDEF behavior EXTENSION create (`extend behavior for`)

`src/handlers/write/create.ts` (detect `extend behavior for X` → `baseBdef=X`) + `src/handlers/write-helpers.ts` (`buildCreateXml` BDEF emits `adtcore:adtTemplate(base_bdef)` BEFORE packageRef
trailing = ignored). Type stays BDEF/BDO; base must be `extensible`.
Details: docs/research/2026-06-25-bdef-behavior-extension-create.md

### Table technical settings (`TABL/DTT`)

`src/adt/table-settings.ts`, `src/handlers/write/table-settings.ts`, `src/handlers/{read,activate}.ts`
lock/read `version=inactive`/partial PUT/unlock; package gate uses the parent table.
New settings need parent TABL activation first; verify state after settings activation.
Contract: `docs/research/2026-10-12-table-technical-settings.md`.

### TTYP (table type) read/write (FEAT-65)

`src/adt/ddic-xml.ts` (`buildTableTypeXml`/`parseTableType`), `src/handlers/write/create.ts` (POST creates a CHAR shell → follow-up PUT sets the real row type;
`rowType`/`rowTypeKind` params), `src/adt/client.ts` (`getTableType`), `src/handlers/write-helpers.ts` (`mergeMetadataWriteProperties`
update replaces the definition: refuse an omitted `rowType` unless `plainStandardTable`;
details: docs/research/abap-types/types/ttyp.md). Reads preserve the native key order.
`secondaryKeysAllowed` is SAP's Further Secondary Keys setting for type genericity. With `notSpecified`,
the primary key determines secondary-key genericity. The read lists stored keys independently of this setting.
TRAN write is NOT supported — `/sap/bc/adt/aps/iam/tran` is absent on 758/816/7.50

### Unit test that starts an HTTP server

`tests/helpers/supertest-loopback.ts` (wired as `setupFiles`), `tests/unit/server/supertest-loopback.test.ts`
supertest binds `::` but addresses `127.0.0.1`, so a foreign IPv4 listener holding that ephemeral port answers instead (ECONNRESET / `Parse Error: Expected HTTP/` / wrong status);
keep bind and request in one address family

### Data-preview response memory boundary (#737)

`src/adt/{data-result-context,bounded-response,http,client}.ts`, `src/server/{context,runtime-memory,server}.ts`, `src/handlers/{dispatch,query}.ts`
the byte budget is cumulative per tool call and the data-result semaphore is process-wide;
never infer scope from URL paths

### Table secondary indexes (`TABL/DTI`)

`src/adt/{table-index,server-driven}.ts`, `src/handlers/{read,write-helpers,activate}.ts`
`TABLE~INDEX`, full JSON replacement; native `nodestructure` POST lists indexes.
Activation warnings leave database state unverified even when metadata says active.
Evidence: `docs/research/2026-10-12-table-indexes.md`.

### Authorization trace (`SAPDiagnose authorization_trace`)

`src/adt/authorization-trace.ts` (`getAuthorizationTrace`/`decodeAuthTraceRows`), `diagnostics.ts` re-export, `diagnose.ts`, `{schemas,tools}.ts`, `policy.ts`
data scope + `SAP_ALLOW_DATA_PREVIEW`; on-prem `SUAUTHVALTRC` via `runTableQuery`, TOBJ decode, client-side sort;
not SU53/STAUTHTRACE (details: `docs/research/2026-07-09-su53-authorization-analysis-adt-surface.md`)

### OData/SQL perf insight (`SAPDiagnose odata_perf`/`cds_sql`) + ICF-inactive guard

`src/adt/diagnostics.ts` (`probeODataPerformance`/`verdictFromStatistics`, `getCdsCreateStatements`/`parseCdsCreateStatements`), `diagnose.ts`, `{schemas,tools}.ts`, `policy.ts`, `errors.ts` (`icf-service-inactive` = 403 "Service cannot be reached" HTML)
odata_perf=data scope (host-relative path only, SSRF guard; `gwhub`→framework on 7.50);
`cds_sql` POST createstatements + CSRF + `Accept: …ddl.createStatements+xml`;
`statement` is an ARRAY_TAG (read `node.statement` as array).
Verified 750/758/816

### ST05 SQL-trace control (`SAPDiagnose sql_trace_state`/`set_sql_trace_state`/`sql_trace_directory`)

`src/adt/diagnostics.ts` (`getSqlTraceState`/`setSqlTraceState`/`getSqlTraceDirectory` + `parseSqlTraceState`/`parseSqlTraceDirectory`), `diagnose.ts`, `{schemas,tools}.ts`, `policy.ts`
`set`=write/Update GET→edit-raw-XML→PUT `/st05/trace/state` (CT `…perf.trace.state.v1+xml`, flips ALL instances);
`sql_trace_directory` returns SAP's TMC deep-link (no ADT SQL-record API).
ADT-native record reader = Cross Trace `/sap/bc/adt/crosstrace/*` (follow-up;
present on 758, request types incl. OData V4). Verified 758

### Trace context / agent attribution

`src/server/trace-context.ts` (validators), `src/server/{context,http}.ts`, `src/handlers/dispatch.ts`, `src/adt/http.ts` (`doFetch` = the one outbound injection point)
ARC-1 forwards `traceparent` verbatim and NEVER originates one (W3C non-participating pass-through);
`clientAgent` falls back to `User-Agent` because stateless HTTP makes `getClientVersion()` always undefined.
Rationale: docs/research/2026-07-30-sap-architecture-center-mcp-alignment.md

### HTTP-mode shared SAP transport / session reuse

`src/server/server.ts` (`createServer` option `defaultHttp`)
new requests replace the shared transport after ten minutes; existing requests retain theirs.
Keep `AdtClient` caches request-local and PP transports separate: single-target Cloud Connector PP reuses a per-credential transport from `src/server/per-user-transport.ts` (option `perUserTransports`, #1085).
This reduces logon churn associated with 816 session failures;
the SAP-internal cause remains inferred (docs/research/2026-09-27-sap-816-session-failures.md).

### Where-used CI / #1057

`tests/integration/where-used-details.integration.test.ts`, `tests/unit/workflows/where-used-containment.test.ts`, `vitest.where-used-diagnostic.config.ts`
required native reads use the pinned E2E interface/class pair;
fresh-activation diagnostics are separately non-blocking. Limits: `docs/dev-guide.md#where-used-ci-containment-1057`.

### SHLP partial metadata

`src/adt/search-help.ts`, `src/handlers/search-help*.ts`, read/context registry + schemas
active only; discovery presence is independent of Accept MIME entries

### Explicit syntax batches (`SAPDiagnose syntax objects[]`)

`src/adt/syntax-batch.ts`, `src/handlers/{syntax,schemas}.ts`
1–20 stored CLAS/INTF/PROG/DDLS objects, no source collector;
missing or ambiguous reports stay incomplete. [Plan](plans/2026-10-19-bounded-syntax-checks.md).

### Program text-pool activation (`REPT` / `PROG/PX`, #940)

`src/handlers/{object-types,activate}.ts`, `src/adt/text-elements.ts`
use the pool URI and its packageRef. Evidence and limitations: `docs/research/abap-types/types/rept.md`.

### SAPRead `lineStart`/`lineEnd` (raw line-range read)

`src/context/line-range.ts`, `src/handlers/read.ts`
mutually exclusive with `grep`/`method`; 1-based inclusive, `lineEnd` clamped not errored

### SAPQuery freestyle SQL lines, hints + IN-list chunking

`src/handlers/{query,query-errors}.ts`, `src/adt/{client,table-query}.ts`
ADT cuts physical SQL lines at 255 characters (7.58/8.16); `fitFreestyleSqlLines` wraps at the shared freestyle POST boundary.

### Extension client reads

`src/public/read-only-client.ts` + `src/server/safe-http-client.ts`
the explicit key list defines both type and runtime; never expose session factories, mutations or data/SQL methods as plain reads.

### Native IDE navigation

`src/server/ide-{request,links}.ts`, `src/cli-ide.ts`, server instructions, config/types + dispatch
VS Code uses SAP ADT MCP; Eclipse SID comes from server config, never a route alias

### Experimental live relations

`src/handlers/{live-relations,relation-input,relation-tool}.ts`, `src/adt/{repository-relations,relation-objects}.ts`, `src/context/relation-walk.ts`
automatic capability/deny-action projection, no result cache;
docs_page/live-relations.md

### Experimental data-source blocklist

`src/adt/{data-source-name,sql-source-analyzer,data-source-policy,internal-data-operations}.ts` + `client.ts`
one canonicalizer for every policy input; blank=off but a stray comma fails startup (details: dev-guide)

### Dump feed filters

`src/adt/feed-schema.ts`, `src/handlers/dump-filter-inputs.ts`, `src/adt/diagnostics.ts`
discovery is optional; preserve the legacy unfiltered request shape.
See `docs/dev-guide.md#dump-feed-filters`.

### Local file → connected Codex SAPWrite (#777)

`bin/arc1-source.js`, `docs_page/codex-file-source.md`, `tests/unit/cli/source-file.test.ts`
verify received bytes before calling the host's connected tool;
this helper never authenticates or connects to SAP.

### Local SAML bearer issuer

`src/adt/saml-bearer.ts`, `src/server/saml-bearer-client.ts`, `docs_page/local-sso-experimental.md`
require an explicit administrator-controlled NameID claim; `email` additionally needs boolean `email_verified=true`.

## Experimental data-source blocklist — developer map

Spec: [docs/research/2026-09-02-data-source-policy-design-reassessment.md](research/2026-09-02-data-source-policy-design-reassessment.md)
(normative; supersedes the earlier plan and allowlist dossier).

| Concern | Where |
|---|---|
| Canonical identity + CSV grammar + fingerprint | `src/adt/data-source-name.ts` — the ONE normalizer for config, caller roots, parser results, search results, decoded URIs, graph names/aliases and replacement catalog identities |
| Strict SQL subset + work budget | `src/adt/{sql-source-analyzer,sql-batch-limits}.ts` — pre-parse lexer then `@abaplint/core`; fixed input/batch bounds |
| Graph classification + lineage | `src/adt/data-source-policy.ts` |
| Structured TABLE_QUERY builder | `src/adt/table-query.ts` |
| Enforcement + batch authorization | `src/adt/client.ts` (`runQueryBatch`, `getTableContents`, `runTableQuery`) |
| ARC-1's own fixed reads | `src/adt/internal-data-operations.ts` |
| Config / startup visibility | `src/server/{config,effective-policy-log,ui-state}.ts`, `src/cli.ts` |
| Multi-target propagation | `src/server/{destination-registry,multi-target-runtime}.ts` |
| Client error rendering | `src/handlers/dispatch.ts` |
| Audit event | `src/server/audit.ts` (`data_source_policy_decision`) |

Gotchas worth knowing before changing anything here:

- **Validate raw ASCII before case folding.** `String.toUpperCase()` maps `ſ`→`S`, `ß`→`SS` and
  ligatures to `FF`/`FFI`, so folding first makes an "ASCII-only" validator accept non-ASCII. Trim
  ASCII whitespace only — `String.trim()` would strip U+3000/U+00A0 and let a padded value collapse
  onto a different identity.
- **Never rewrite an identifier.** The old builder stripped `[^\w/]`, so `USR02$` was authorized and
  `USR02` executed. Anything needing character removal is refused, blocklist on or off.
- **Blank is off, but a stray comma is not.** Once the trimmed value is non-empty every field is
  mandatory; `.filter(Boolean)` would silently disable the control.
- **Node kinds are classified explicitly.** `CDS_VIEW`/`CDS_VIEW_ENTITY`/`CDS_PROJECTION_VIEW` share
  the same traversal checks; `TABLE` is terminal and `CDS_TABLE_FUNCTION` is parsed but refused.
  The parser and evaluator share `CDS_VIEW_KINDS` ([#912 evidence](research/2026-10-04-issue-912-cds-lineage.md)). The exact
  `RELATED_OBJECTS_TREE → RELATED_OBJECTS_ENTRY → DCLS_OBJECT_LIST → DCLS/DL` chain is auxiliary and is
  validated then dropped from SQL lineage; its presence refuses the query because DCL predicate
  sources are not proven. Match exact `TYPE` values and exact nesting — never a name *containing*
  "RELATED"/"DCLS", or an auxiliary-looking subtree could hide a real source. A released view like
  `I_BUSINESSPARTNER` has this branch, and `HAS_DCL=X` means `AC_STATE` is not the only DCL signal.
- **Set operands are anonymous.** Validate the classic flat UNION list or view-entity binary groups
  before passing all their sources into the normal checks. Count the wrappers against the raw
  graph limits. Only real sources supply names and aliases. An operand has five properties with
  `AC_STATE=NA`, or four without `AC_STATE` on the legacy element-info graph; check that shape, not
  the media type. See the [native captures](research/2026-12-01-cds-set-operation-lineage.md).
- **Preserve empty properties.** `<entry key="DB_EXISTS"/>` means false (for example a transient
  analytical query); an omitted property on the legacy 750 graph remains unknown. Do not drop empty values.
- **`addMetrics=false`.** Metrics add payload, not topology. The v3 media type 406s on 750, which is
  what drives the element-info fallback.
- **One decision per logical request.** `runQueryBatch` unions all chunk sources and decides once;
  there is no cache, and no caller-supplied authorization receipt exists. Bound input length and
  chunk count/cumulative characters before parsing, including direct `runQueryBatch` callers.
- **Implicit reads need active source inspection.** Every CDS graph node must carry a DDLS URI
  identifying its canonical alias; fetch active metadata and source from constructed paths, refuse
  extended views, DCL access control, implicit-dependency function names and unreviewed function
  calls. Direct SQL accepts only reviewed table-independent scalar functions. Count active DDLS
  GETs in the per-decision metadata budget; never cache across decisions.
- **Fixtures are real captures.** `tests/fixtures/xml/cds-dependency-graph-*.xml` came from live 750 /
  758 and the sanitized 816 graph supplied in #912; provenance is in the linked research.
  Do not hand-write graph XML for kind decisions.

## Testing — concurrent runs, isolation & teardown

Run IDs and local server ports prevent object-name/process collisions, but overlapping runs still
share the SAP user, work processes, session capacity and lock table. CI serializes live jobs; avoid overlapping
local runs when investigating backend failures. On 816, fresh stateful contexts failed with
`400 Session not found` during bursts of new SAP logons. Transport reuse reduced logon churn and
passed subsequent checks; the SAP-internal cause remains inferred. See the
[investigation](research/2026-09-27-sap-816-session-failures.md). Mechanics:

- **Live CI queue** — integration, E2E and manual slow profiles share `…-sap-live-a4h` with
  `queue: max` and `cancel-in-progress: false`: one running job, up to 100 waiting jobs.
  Without `queue: max`, GitHub replaces the single pending job when another arrives.
  PR jobs check that the PR is open and its head still matches both before queuing and after
  waiting; stale jobs skip all SAP steps and emit a notice. A successful guard-only job is not a passed SAP suite.
  API lookup failure stops the job before SAP access. Manual dispatch deliberately tests the
  selected revision. Once a job starts SAP work, later pushes do not interrupt its teardown.
  Runs started from older workflow revisions retain their old settings; this queue does not
  coordinate local runs or fix the SAP 816 incident. See [GitHub's queue contract](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
- **Run identity** — `tests/helpers/run-id.ts` exports `RUN_ID`, a short LETTERS-ONLY token
  (`TEST_RUN_ID` env if set — sanitised to A-Z, capped at 4 — else 2 random letters per process;
  letters-only so one token works for both the alphanumeric `uniqueName` and the BDEF/CDS-safe
  `uniqueLettersName` with no lossy mapping). Every generated object name embeds it:
  `generateUniqueName` (`tests/integration/crud-harness.ts`) and the shared `uniqueName` /
  `uniqueLettersName` (`tests/e2e/helpers.ts`). This closes the same-millisecond cross-process
  collision window. LEAVE `TEST_RUN_ID` UNSET for an automatic per-run id — pin it only to make one
  run's objects recognisable, and never to the SAME value in two concurrent worktrees (they'd
  collide). `run-id.ts` loads `.env` itself, so a `.env`-set `TEST_RUN_ID` is honoured regardless of
  import order.
- **One e2e server per run** — `npm run test:e2e:full` now runs `scripts/e2e-run-local.sh`, which picks
  a FREE port and per-run PID/log paths (`/tmp/arc1-e2e-<id>.pid`, `/tmp/arc1-e2e-logs/<id>/`) and
  exports `TEST_RUN_ID`, so two local full runs don't kill each other (the old fixed port 3000 + fixed
  PID file meant the second run murdered the first). A trap stops the server even if start or the
  tests fail, and the start script kills its own spawn on a health-check timeout, so a failed start
  never leaks a write-enabled server. CI is unchanged: it runs start/test/stop separately on the fixed
  port 3000, one run at a time via the `…-sap-live-a4h` concurrency group. Overrides: `E2E_MCP_PORT`
  pins the port (skips the free-port probe and the listener sweep guard), `E2E_PID_FILE` /
  `E2E_LOG_DIR` pin paths, `E2E_MCP_URL` points the vitest client at the server. Note: under the
  orchestrator the e2e JSON/JUnit results land in the per-run `E2E_LOG_DIR`, not `test-results/` (so
  `npm run test:runtime-report`, which reads `test-results/`, reflects the integration suite — the F1
  measurement target — not orchestrated e2e runs).
- **Shared fixtures tolerate races** — `tests/e2e/setup.ts` reconciles a concurrent create (423 /
  "already exists") by re-polling the system instead of skipping; only a genuinely different fixture
  source (another branch mid-run) is skipped, and `assertSyncedFixturesActive` re-checks once after a
  short delay so a still-settling activation doesn't fail the sync. The rap SAPActivate tests create
  transient `$TMP` objects rather than mutating the shared fixtures.
- **Teardown backstop** — normal runs clean up after themselves (`CrudRegistry` + lock-aware
  `retryDelete`); a crashed/interrupted run leaks objects. `npm run test:cleanup`
  (`scripts/test-janitor.ts`) sweeps leftovers whose name strict-prefix-matches a canonical test
  prefix, excluding the managed persistent fixtures. Dry-run by default; `-- --execute` deletes.
  Prefixes + the pure selector live in `tests/helpers/test-prefixes.ts` (derived from
  `PERSISTENT_OBJECTS`), so the cleanup set can't drift from what the suites create. Needs only SAP
  creds (no running server). RAP/FUGR objects are intentionally out of scope (they self-clean and
  need ordered teardown).
- **Optional file parallelism** — `TEST_FILE_PARALLELISM=true npm run test:integration` runs up to two
  files in parallel (`maxWorkers: 2` cap in `vitest.integration.config.ts`; `fileParallelism:false`
  forces it to 1 otherwise). Default stays sequential because parallel files once exhausted SAP work
  processes ("Service cannot be reached"). Measure before/after with `npm run test:runtime-report` and
  watch for that error class before raising the cap. Size it against the system's `rdisp/wp_no_dia`;
  the e2e server's per-request fan-out is separately capped by `ARC1_MAX_CONCURRENT` (default 10 —
  lower toward ~4 when several runs share one small system).
- **Not yet shipped** (see `docs/plans/2026-06-12-test-isolation-and-parallel-runs.md`): CI `retry: 1` paired
  with flake telemetry (H2), a parallel read-only e2e project (F2), and a cross-run flake-aggregation
  workflow (H3). The plan rates these measure-first / conditional on the F1 numbers.

### Where-used CI containment (#1057)

The required integration test reads the existing E2E pair `ZIF_ARC1_TEST` → `ZCL_ARC1_TEST`.
It requires matching active source, the `$TMP` consumer, exact package filtering and a native
method-relative snippet. SQL enrichment and writes are disabled. Missing or changed fixtures
**fail**; the test never repairs, activates or skips them.

The pair must already be provisioned through the existing E2E setup. A unit pin protects its source
and fixture-registry entries before CI can reach SAP. Editing the pair, manually rebuilding it or
running `test:e2e:fixtures:clean` requires coordinated requalification; E2E sync can recreate drifted
objects. Changes to source-read formatting or sync normalization also need requalification. Keep the
source pin unchanged until requalification is complete. Both normal CI and the manual slow workflow
check the pin before SAP access.

```bash
npm run test:integration -- tests/integration/where-used-details.integration.test.ts
npm run test:integration:where-used-diagnostic
```

The second command runs the original class-to-class create → activate → query → delete test.
CI runs it separately after required integration, within the same SAP concurrency slot, with a
five-minute limit. Only the diagnostic and its summary are non-blocking. Its JSON, log and
failure-only `where-used-diagnostics.json` remain separate files in `test-results-integration`;
required counts and skip telemetry are preserved. Inspect reported cleanup errors and any
remaining owned `ZAR1018_ROOT*` / `ZAR1018_USE*` classes manually.

This contains CI disruption from [#1057](https://github.com/arc-mcp/arc-1/issues/1057), not SAP's
indexing problem. The required fixture covers an interface/implementer relationship; the diagnostic
retains class-to-class coverage. An isolated diagnostic pass does not reproduce the original
full-suite context or close the issue. Empty results do not prove an object is unused. Resume
backend investigation when SM21/SBGRFCMON or SAP support provides new evidence.

## Dump feed filters

`feed-schema.ts` reads only the fixed dumps schema, compiles bounded flat AND conditions and
creates one filtered-call budget. `diagnostics.ts` retains cursor paging and the legacy query
encoder. `dump-filter-inputs.ts` owns schema fragments and action-specific validation. Keep the
JSON schema, Zod, handler, policy and multi-target allowlist aligned. Unfiltered calls must remain
exactly `(path, headers)` without new schema/budget options. Typed values are deliberately narrower
than legacy `user`; do not broaden them without wire evidence.

Tests: `tests/unit/{adt,handlers}/dump-filters.test.ts`, existing diagnostics and tool-surface tests.
[Evidence](research/2026-10-17-dump-filter-extraction.md) distinguishes live matching from synthetic
pagination/model checks. See [usage](../docs_page/tools.md#find-a-particular-runtime-error).

## Dump detail on SAP_BASIS 7.50

SAP_BASIS 7.50 registers only the dump feed: its ADT router `CL_SABP_RABAX_ADT_RES_APP` attaches
`/runtime/dumps`, and a feed entry's id points at SAP GUI integration
(`/sap/bc/adt/vit/runtime/dumps/{id}`, which opens ST22 — never request it). `/runtime/dump/{id}`
therefore answers 404. `dump-feed-detail.ts` answers that 404 from the dump's feed entry, whose HTML
summary (`lcl_summary_composer` in `CL_SABP_RABAX_ADT_RES_DUMPS`) carries the anchors HEADER,
WHATHAPPENED, ERROR, TERMINATION, SOURCE (ten lines around the termination point) and STACK. The
gateway error log uses the same layout, so its HTML helpers are reused. The 7.50 feed handler raises
`from` to now minus 24 hours (`compute_timestamp_from`), so older dumps are not listed and the 404
stands with a hint. Dump ids carry SAP system time while the feed bounds are UTC: the lookup queries
14 hours either way, filtered to the id's user, and compares ids by field because padding and
encoding vary. A matching entry with a modern detail link is read through that canonical id.
The fallback stops at four pages or 4 MiB. Incomplete pages, stalled paging and unreadable summaries
must not become "dump absent"; byte-limit and authorization errors propagate.
Tests: `tests/unit/{adt,handlers}/dump-feed-detail.test.ts`.

The 24-hour window was verified on 7.50; other releases of the older handler may share it. The correction
instructions of SAP Notes 2780910, 3253331 and 3781408 name the handler class per release; the
newer router `CL_RABAX_ADT_RES_APP` registers the detail resource next to the feed:

| SAP_BASIS | `/runtime/dumps` handler | Window read in the source |
|---|---|---|
| 7.31, 7.40, 7.51, 7.52 | `CL_SABP_RABAX_ADT_RES_DUMPS` | not read; same class as 7.50 |
| 7.50 | `CL_SABP_RABAX_ADT_RES_DUMPS` | 24 hours (SP02, SP23) |
| 7.53–7.57, 8.16 | `CL_RABAX_ADT_RES_DUMPS` | not read |
| 7.58 | `CL_RABAX_ADT_RES_DUMPS` | 2000 days (SP04) |

The feed shows no sign of the cut: its `self` link carries the request or the newest dump's time,
and `atom:updated` is SAP's clock. `dump-list-window.ts` therefore adds a second text block to a
list from a release below 7.53 when the request has no `from`, or one before `atom:updated`
minus 24 hours; the JSON array stays unchanged. The release is the probed one, else
single-target `SAP_ABAP_RELEASE`, else `detectAbapRelease` once as the caller: a startup probe under a restricted
technical user can miss it (seen on 7.50 and 7.58 behind principal propagation), and the read release
is cached like other lazily learned facts. If SAP reports none, there is no block. Both handler
generations answer a missing ST22 authorization with an empty feed (HTTP 200: 7.50
`assert_authority_dumpanalysis` raises `CX_RUNTIME_ERROR_EXC_AUTH`, which `get_feed` catches; 7.58
returns early). Every empty legacy list gets the authorization caveat, even inside the window.
Newer empty lists do not yet carry that caveat. Release reads retain caller cancellation/deadlines;
failed reads leave the successful dump list intact.
Tests: `tests/unit/{adt,handlers}/dump-list-window.test.ts`, `detectAbapRelease` in
`tests/unit/adt/features.test.ts`.

## Moved from AGENTS.md (2026-11-24)

Verbatim sections that left the always-loaded file when it was cut to fit Codex's 32 KiB limit.

### Deployment traps

If the task is "deploy/install ARC-1 for a team", you are an operator, not a contributor — do not
edit `src/`. Start at [docs_page/btp-overview.md](../docs_page/btp-overview.md) (pick the topology),
then follow the canonical runbook
[docs_page/btp-cloud-foundry-deployment.md](../docs_page/btp-cloud-foundry-deployment.md).
Docker/npx/stdio instead: [docs_page/deployment.md](../docs_page/deployment.md).

| Trap | Reality |
|------|---------|
| Putting BTP config in `.env` | On CF, config lives in `mta-overrides.mtaext` `properties:` (or `cf set-env`). The MTA build's `ignore:` list keeps `.env*` out of the archive (`.cfignore` is the analogous guard for a direct `cf push`, not a second MTAR filter), so values set only there never reach CF — against the target-free base that is a **healthy app with no SAP target** — see [docs_page/configuration-precedence.md](../docs_page/configuration-precedence.md) |
| Deleting an `.mtaext` line to disable a feature | An extension can add or override a property, never remove one — write the explicit off-value (`SAP_FOO: "false"`); `cf unset-env` is undone by the next deploy |
| Assuming MTA reuses pre-existing services | `arc1-destination`/`arc1-connectivity` are `managed-service` and are named after their RESOURCE, so a space with differently-named instances gets ADDITIONAL ones, not reuse. An extension cannot change a resource's `type`, only repoint it with `service-name:` — which leaves MTA owning that instance. Run `cf services` first; consequences and the reuse limits are in the [runbook preflight](../docs_page/btp-cloud-foundry-deployment.md) |
| Assuming a first deploy | The runbook is greenfield; changes, upgrades, restart-vs-restage, and rollback are [docs_page/btp-administration.md](../docs_page/btp-administration.md) |
| Raising data-result limits without resizing CF RAM | Treat `ARC1_MAX_DATAPREVIEW_RESPONSE_BYTES × ARC1_MAX_CONCURRENT_DATA_RESULTS` as one per-process admission envelope. Use the [BTP RAM sizing table](../docs_page/btp-administration.md#data-preview-ram-sizing), change `parameters.memory` and both limits together in `.mtaext`, then verify peak RSS at full configured data concurrency. `ARC1_MAX_CONCURRENT` is a separate SAP-pressure control, not a memory substitute. |
| Trying to finish it alone | Cockpit destinations, XSUAA role collections, Cloud Connector, and SAP STRUST/CERTRULE/SU01 belong to other owners (runbook §2) — hand off with a specific evidence request instead of inventing CLI equivalents |

### Configuration quick table

| Variable / Flag | Description |
|-----------------|-------------|
| `SAP_USER_AGENT` / `--user-agent` | Outbound SAP HTTP identifier (default `arc-1/<version>`); printable ASCII, max 256 chars; never put secrets or user identities here |
| `SAP_LANGUAGE` | Request language AND master language of created objects (default EN, #343) |
| `SAP_INSECURE` | Skip TLS verification (default false) |
| `SAP_GZIP_DATAPREVIEW_BODY` | Default-off WAF compatibility: gzip only non-empty POST bodies on exact `/datapreview/{freestyle,ddic}` collection paths; prefer a scoped gateway rule exclusion and require security approval |
| `ARC1_PORT` / `ARC1_HTTP_ADDR` | HTTP port (8080) / full bind address |
| `ARC1_SERVER_NAME` / `--server-name` | Server name advertised in the MCP handshake (default `arc-1`); use a unique value per direct-connect instance |
| `ARC1_SYSTEM_LABEL` / `--system-label` | Optional model-facing single-target label (one normalized line, max 160 characters); prepended to server instructions and each visible tool description for clients that hide the handshake name; ignored in multi-target mode |
| `SAP_BLOCKED_DATA_SOURCES` | Experimental exact-name data-source blocklist (default empty/off). Narrows, never enables; strict SQL subset + live CDS/replacement lineage; fails closed. Adds SAP metadata calls, no cache |
| `SAP_OIDC_ISSUER` / `SAP_OIDC_AUDIENCE` | OIDC JWT validation |
| `ARC1_OAUTH_DCR_REDIRECT_URI_PATTERNS` | Optional DCR return-address allowlist (globs); also narrows existing client_ids |
| `ARC1_OAUTH_DCR_TTL_SECONDS` | DCR client_id lifetime (default `0` = no expiry; positive opts into expiry, clamped 60s–90d) |
| `ARC1_DCR_SIGNING_SECRET` | Dedicated HMAC secret so `cf deploy` doesn't invalidate cached client_ids |
| `ARC1_ALLOWED_ORIGINS` | CORS allowlist for browser MCP clients (empty = CORS off) |
| `ARC1_ALLOWED_CLIENT_IPS` | Default-off BTP CF-routed IP/CIDR allowlist on `x-cf-true-client-ip` (never XFF); `/health` exempt; refused when `VCAP_APPLICATION` is absent, but direct C2C callers can forge the header |
| `ARC1_PUBLIC_URL` | Advertised OAuth-metadata URL when behind a reverse proxy |
| `SAP_BTP_SERVICE_KEY[_FILE]` / `SAP_BTP_OAUTH_CALLBACK_PORT` | BTP ABAP service key / OAuth callback port |
| `SAP_SYSTEM_TYPE` | `auto` (default), `btp`, `onprem` |
| `SAP_ABAP_RELEASE` | SAP_BASIS release override for abaplint (e.g. 758, 816); probe wins |
| `ARC1_IDE_LINKS` / `ARC1_IDE_SYSTEM_ID` | Eclipse links: `off` or `eclipse`; HTTP also needs per-request opt-in. Real SID comes from config (multi-target: destination `sap-sysid`). VS Code uses SAP ADT MCP; docs_page/ide-integration.md |
| `ARC1_SCHEMA_NULLABLE_OPTIONALS` | `auto`/`off`/`on` for optional `SAPWrite` schema null unions; default `auto` emits portable plain schemas, `on` is explicit OpenAI/Azure strict-mode compatibility (#360/#520) |
| `ARC1_PLUGINS` | FEAT-61 extensions: CSV of absolute LOCAL paths (`.js`/`.json`), NOT npm. Adds `Custom_*` tools (reads + gated non-ADT writes/execute) — docs_page/extensions.md |
| `SAP_ALLOW_PLUGIN_EXECUTE` | Opt-in (default false): let plugin tools execute ABAP classes/reports (`ctx.run.classRun` / `ctx.run.programRun`). ALSO needs `SAP_ALLOW_WRITES` + a `write`-scoped tool |
| `SAP_ALLOW_PLUGIN_RAW_WRITES` | Opt-in (default false): let plugin tools `ctx.http.post`/`put`/`delete` to **non-ADT** (OData/ICF) paths. ALSO needs `SAP_ALLOW_WRITES` + a `write`-scoped tool; `/sap/bc/adt/…` writes always refused |
| `SAP_ABAPLINT_CONFIG` / `SAP_LINT_BEFORE_WRITE` | Custom abaplint config / pre-write lint (default true) |
| `SAP_CHECK_BEFORE_WRITE` | SAP-side pre-write syntax check, non-blocking (default false) |
| `ARC1_CACHE[_FILE]` | Request-driven cache mode (auto/memory/sqlite/none) / SQLite file path |
| `ARC1_MAX_CONCURRENT` | Server-wide SAP request cap (default 10); size vs `rdisp/wp_no_dia` |
| `ARC1_MAX_DATAPREVIEW_RESPONSE_BYTES` / `ARC1_MAX_CONCURRENT_DATA_RESULTS` | Cumulative successful data-preview body cap per tool call (default 2 MiB, after decompression/before string conversion) / process-wide data-result cap held through parse + serialization + audit (default 2); positive integers only, `0` does not disable; on BTP use the [RAM sizing table](../docs_page/btp-administration.md#data-preview-ram-sizing) before raising either value |
| `ARC1_AUTH_RATE_LIMIT` / `ARC1_MCP_HTTP_RATE_LIMIT` / `ARC1_RATE_LIMIT` | Per-IP OAuth cap (20/min), optional shared MCP HTTP/IP override (unset derives `max(OAuth×30,600)`; 0 disables), and per-user MCP cap (default 0 = off; ADR-0004) |
| `SAP_BTP_DESTINATION` / `SAP_BTP_PP_DESTINATION` | BTP Destination names (PP = PrincipalPropagation type) |
| `ARC1_MULTI_TARGET_ENDPOINTS` | Experimental/default-off BTP CF mode: marked subaccount destinations → pinned `/<SYSTEM-OR-ALIAS>/<CLIENT>/mcp` plus mutation-free `/multi/mcp`; pinned PP writes require ADR-0011 gates; requires XSUAA, cache none, standard tools, UI/plugins off; PP targets are strict. |
| `ARC1_MULTI_TARGET_ALLOW_BASIC_AUTH` | Default false. Permits shared BasicAuthentication targets in multi mode; never PP fallback, credentials stay request-local, and v1 requires exactly one CF instance. |
| `SAP_PP_SAML_*` | Experimental single-target OIDC→SAP SAML bearer issuer; explicit trusted NameID claim, RSA key/cert, audience and issuer required. See docs_page/local-sso-experimental.md. |
| `SAP_DISABLE_SAML` | Disable SAML redirect — never on BTP ABAP / S/4 Public Cloud |
| `ARC1_MINIMAL_ERRORS` | Hide SAP diagnostic details from client-facing tool errors; keep request correlation for operators |
| `ARC1_LOG_HTTP_DEBUG` | HTTP debug fields in audit; bodies are centrally redacted before sink writes |

### Codebase structure — file level

```
src/
├── index.ts                    # MCP server entry (bin: arc1)
├── cli.ts, cli-args.ts         # CLI entry (bin: arc1-cli)
├── extract-sap-cookies.ts      # Cookie helper (arc1-cli extract-cookies)
├── server/
│   ├── server.ts               # MCP server setup, tool registration
│   ├── config.ts, types.ts     # Config parser + ServerConfig defaults
│   ├── http.ts                 # HTTP auth + single-target, pinned, and aggregate routes
│   ├── destination-discovery.ts, destination-registry.ts # Secret-safe snapshot + immutable targets
│   ├── multi-target-destination-config.ts # Shared destination-property contract
│   ├── multi-target-identity.ts # Public target IDs, route aliases, and shared HTTP matchers
│   ├── multi-target-runtime.ts, multi-target-server.ts # Selected-identity runtime + request preparation
│   ├── multi-target-tools.ts, multi-target-catalog.ts # Scoped schemas + SAPTargets result
│   ├── multi-target-feature-state.ts # Per-target feature-probe flight coordination
│   ├── multi-target-shared-auth-state.ts # Process-wide Basic generation/lockout guard
│   ├── logger.ts               # Structured logger (stderr only, never stdout)
│   ├── audit.ts, sinks/        # Audit events + stderr/file/btp-auditlog sinks
│   ├── context.ts              # MCP context helpers
│   │                           # (XSUAA JWT validation, OAuth DCR store + proxy: @arc-mcp/xsuaa-auth dep)
│   └── auth-rate-limit.ts, mcp-rate-limit.ts  # Rate-limit layers 1+2
├── handlers/                   # one module per tool (split from the former intent.ts monolith)
│   ├── dispatch.ts             # handleToolCall router + scope checks + LLM error formatting
│   ├── read.ts                 # SAPRead handler
│   ├── write.ts                # SAPWrite orchestrator → write/ package (create, update-delete, class-surgery, rap)
│   ├── search.ts, query.ts, activate.ts, navigate.ts, diagnose.ts, git.ts, transport.ts, context.ts, lint.ts, manage.ts
│   ├── object-types.ts         # type normalization, SLASH_TYPE_MAP/EVIDENCE, objectBasePath, LLM arg-stripping
│   ├── write-helpers.ts        # buildCreateXml, pre-write gates, server-driven write engine, package enforcement
│   ├── pre-write-syntax-check.ts # checkBeforeWrite: SAP check of proposed source + per-call outcome notice
│   ├── cds-hints.ts            # CDS dependency/impact hints + reserved-keyword guard
│   ├── tool-registry.ts        # SINGLE SOURCE of per-tool type tables ({type,btp} rows → derived ONPREM/BTP arrays)
│   ├── feature-cache.ts        # cached ADT discovery + features, keyed by target/destination (ALS fallback)
│   ├── cache-security.ts       # per-user cache isolation under principal propagation
│   ├── shared.ts               # ToolResult + textResult/errorResult
│   ├── tools.ts                # Tool definitions (JSON Schema the LLM sees)
│   ├── schemas.ts              # Zod v4 input schemas (runtime validation)
│   ├── zod-errors.ts           # Zod error formatting for LLM clients
│   └── hyperfocused.ts         # Hyperfocused mode (1 tool)
├── adt/                        # ADT client layer
│   ├── client.ts               # Facade (all read ops) | http.ts: transport, CSRF, cookies, sessions
│   ├── discovery.ts, features.ts, release.ts  # Endpoint MIME map, feature probes, release parsing
│   ├── errors.ts, safety.ts    # Typed errors + safety system (opt-ins, package gates, deny actions)
│   ├── crud.ts, devtools.ts    # lock/create/update/delete + syntax check/activate/publish/unit tests
│   ├── ddic-xml.ts, xml-parser.ts  # Create/update XML builders + response parsing (fast-xml-parser v5)
│   ├── gcts.ts, abapgit.ts     # Git backends | transport.ts: CTS management
│   ├── cds-impact.ts, rap-preflight.ts, rap-handlers.ts, rap-generate.ts  # CDS/RAP intelligence
│   ├── class-structure.ts      # Class-section surgery splice + diff (#303)
│   ├── server-driven.ts        # Server-driven objects (DESD/EVTB/DSFD/DTDC/… — AFF engine)
│   ├── oauth.ts, cookies.ts    # BTP OAuth (browser/PKCE) + cookie parsing (Destination Service lives in server.ts + @arc-mcp/xsuaa-auth)
│   ├── ui5-repository.ts, flp.ts    # UI5 ABAP Repository + FLP OData clients
│   └── authorization-trace.ts, diagnostics.ts, codeintel.ts # auth/ST22 traces + code intelligence
├── context/                    # deps.ts, cds-deps.ts, contract.ts, compressor.ts, method-surgery.ts, grep.ts
├── cache/                      # cache.ts, memory.ts, sqlite.ts, caching-layer.ts (ETag), inactive-list-cache.ts
├── aff/                        # validator.ts (Ajv 2020-12) + bundled AFF schemas/
├── probe/                      # ADT type-availability probe (catalog, runner, fixtures)
└── lint/                       # lint.ts (@abaplint/core), abaplint-limits.ts, config-builder.ts, pre-write-hints.ts, presets/

scripts/ci/                     # check-file-sizes (ratchet), coverage/reliability reporting
tests/                          # helpers/ unit/ integration/ e2e/ fixtures/ (tool-definitions = LLM-surface snapshots)
```

### Engineering playbook (full)

Hard-won practices from a 40-commit, behavior-preserving refactor (intent.ts 8.2K lines → per-tool
modules; write.ts 2K → write/ package) — apply to any sizeable change:

1. **Freeze the observable surface FIRST.** Snapshot what users/LLMs actually see — here the tool-definition JSON (`tests/fixtures/tool-definitions/`, locked by `tool-definitions-snapshot.test.ts`) — and require byte-identical fixtures through every commit. Changing them takes `vitest -u` + a reviewed fixture diff.
2. **Move-only refactors.** Relocate code verbatim; park every improvement as a follow-up. Verify each step with the full gate (`npm test`, `typecheck`, `lint`, `validate:policy`, `build`, `check:sizes`) and commit small.
3. **Make invariants true by construction.** Derive parallel lists from one annotated table (`tool-registry.ts` `*_TYPE_TABLE`); re-export shared constants instead of copying. A consolidation that leaves one copy alive recreates the drift it was meant to kill (schema-accepted-but-runtime-rejected).
4. **Security values ride REQUIRED parameters.** `cacheSecurity` is required through the handler chain, so a forgotten call site is a compile error — never an optional param that silently fails open.
5. **Guard the guards.** Ratchets must fail on their own staleness: `scripts/ci/check-file-sizes.mjs` fails CI on a dangling BUDGETS key (a rename would otherwise silently 18× a budget). Lower budgets in the same commit that shrinks a file.
6. **Bound automated codemods.** A scripted cleaner may only edit the region it understands (e.g. the top-of-file import block). A whole-file `name,`-line stripper once corrupted call bodies that shared a name with an unused import — typecheck caught it; the rewrite refuses to touch code bodies.
7. **Keep AGENTS.md terse.** Task→files + ≤1 gotcha per row there; full detail goes to this file (read on demand, not loaded every session).

### Code patterns

```typescript
// ADT client method — safety guard first, always
async getProgram(name: string, opts: SourceReadOptions = {}): Promise<SourceReadResult> {
  checkOperation(this.safety, OperationType.Read, 'GetProgram');
  return this.fetchSource(`/sap/bc/adt/programs/programs/${encodeURIComponent(name)}/source/main`, opts);
}

// Handler case (per-tool module, e.g. read.ts)
case 'PROG':
  return textResult((await client.getProgram(name)).source);
```

CRUD (lock → modify → unlock inside one stateful session): do not hand-write the lock block. Use
`withLockedMutation` in `src/adt/crud.ts`; `safeUpdateSource` there is the reference caller.


### History

Migrated from Go to TypeScript on 2026-03-26. Handler monolith split into per-tool modules 2026-06
(see `docs/plans/completed/2026-06-11-architecture-consolidation-progress.md`).

### Test levels and stack

| Level | Command | Needs |
|-------|---------|-------|
| Unit | `npm test` | — |
| Integration (+slow/crud) | `npm run test:integration[:slow|:crud]` | `TEST_SAP_URL` creds |
| BTP (+smoke) | `npm run test:integration:btp[:smoke]` | service key (local only) |
| E2E (+slow) | `npm run test:e2e[:slow]` | running MCP server |
| BTP IAM E2E | `npm run test:e2e:btp:iam` | Isolated test system, named-user service key and two caller-owned local development packages |

**Use an isolated test system only.** The suite publishes one catalog and deletes its catalogs at the end. Both make SAP publish every unpublished catalog of the system, also those of colleagues. Confirm the system with `TEST_BTP_IAM_ISOLATED_HOST`, the host in the service key. Run one suite at a time.

Run the IAM suite against BTP ABAP Environment SAP_BASIS 921 SP03 or SP04. Set `TEST_BTP_SERVICE_KEY_FILE`, `TEST_BTP_IAM_PACKAGE` and `TEST_BTP_IAM_OTHER_PACKAGE` to the service-key path and two distinct disposable ZLOCAL development packages with change recording disabled. The named-user browser login can also be supplied through `TEST_BTP_ACCESS_TOKEN`. Running the named npm command opts into fixture writes. For a direct Vitest invocation set `TEST_BTP_IAM_WRITE_TESTS=true`.

The suite starts a loopback Streamable HTTP MCP server, invokes the built CLI and stdio server, and uses independent native ADT reads to verify packages, XML, membership and cleanup. The local author API key uses the admin profile with a server ceiling of the two test packages. The built-in developer profile restricts writes to `$TMP`. The viewer reads the stored definitions. The tests also exercise competing writes, native parent locks and a published disposable catalog. Generated names are logged so a stopped run can be inspected. [SAP’s IAM app and catalog tutorial](https://developers.sap.com/tutorials/abap-environment-authorization)

- Stack: TypeScript 6.0, Node 22+, `@modelcontextprotocol/sdk`, `@abaplint/core`, `undici`, `fast-xml-parser` v5, `better-sqlite3`, `commander`, `ajv` (2020-12), `zod` v4, `vitest`, `biome`.
