# Extensions (Custom Tools)

ARC-1 is **extensible**: you can add your own `Custom_*` tools to an ARC-1 instance **without
forking** — they reuse ARC-1's authenticated SAP client, its safety ceiling, scope policy, audit,
and per-user principal propagation. This is the FEAT-61 extension framework.

!!! info "Experimental"
    The extension API (`arc-1/public`) is **`@experimental`** — it may break in any release. A plugin
    declares a single `apiVersion` integer as the compatibility fuse. No semver guarantee yet.

- **Worked sample:** [`arc-mcp/arc-1-extension-sample`](https://github.com/arc-mcp/arc-1-extension-sample) — ADT + OData reads, a manifest tool, gated class/report execution, an OData write, and a full LISA custom-ICF integration, **all live-verified against S/4HANA**.
- **Guided setup:** the **`create-arc1-extension`** skill (`.claude/skills/create-arc1-extension/`) walks you through the decisions, scaffolds the plugin, and points out the security implications for your use case.
- **Design:** `docs/research/2026-06-17-extension-framework-spec.md` (spec) + `extension-framework-deep-research.md` (rationale).

---

## What you can build

Each row links to a worked, live-verified tool in the [sample repo](https://github.com/arc-mcp/arc-1-extension-sample):

| Use case | How | Sample tool |
|---|---|---|
| **Token-efficient read wrapper** — expose one SAP read as a focused tool | manifest tier (no code) or `ctx.http.get` | `Custom_ReadProgram` (manifest), `Custom_ProgramLineCount` |
| **Custom diagnostics** — SM37 jobs, SLG1 / application logs, gateway logs, ST22 dumps | wrap the relevant ADT/OData/ICF read | (pattern of `Custom_ProgramLineCount`) |
| **Business-data read/write** — query or create entities in an OData service | `ctx.http.get` / `ctx.http.post` | `Custom_QuerySalesOrders`, `Custom_CreateSalesOrder` |
| **Drive a custom ABAP HTTP service** — e.g. translation management with [LISA](https://github.com/ClementRingot/LISA) | gated `ctx.http.post` to `/sap/bc/http/sap/<service>` | `Custom_ListLanguages` / `GetTranslation` / `SetTranslation` |
| **Run ad-hoc ABAP** — execute a console class or classic report and return its output | `ctx.run.classRun` / `ctx.run.programRun` | `Custom_RunClass` / `Custom_RunReport` |

Writes and execution are **off by default** and opt-in per deployment (see [Security & roles](#security-roles-by-use-case)); ADT **object** writes (CLAS/DDLS/…) stay a v2 item.

---

## Extension, or a separate server?

The first decision. An extension runs **in-process** and talks to the **same SAP system** ARC-1 is
connected to, over **HTTP**.

| Your tool talks to… | Build a… |
|---|---|
| the **same SAP system** over HTTP — ADT, OData, or a custom ICF/REST service | **Extension** (this page) |
| a **different SAP product** (Cloud ALM, BTP services, BW, HANA, Datasphere, SuccessFactors) | **separate MCP server** (on the BTP-auth module) |
| a **non-HTTP protocol** (native RFC, SAP GUI scripting) | **separate MCP server** |

Extensions never ship ABAP — any custom endpoint they call must already exist on the SAP system.

---

## The two tiers

| Tier | What you write | Use when |
|---|---|---|
| **Code** (`defineTool`, TypeScript) | a handler function | you need logic, response shaping, or multiple reads |
| **Manifest** (`*.tool.json`, no code) | one JSON file declaring `input → one GET` | you just wrap a single **read** endpoint |

Both produce a `Custom_*` tool, gated identically.

!!! warning "Reads are open; writes are gated and opt-in"
    `ctx.http` always allows **`GET`/`HEAD`**. **Writes** (`POST`/`PUT`/`DELETE`) are allowed **only to
    non-ADT paths** (OData/ICF) and **only** behind the default-off opt-in `SAP_ALLOW_PLUGIN_RAW_WRITES`
    (see [Writing](#writing-non-adt-odataicf)). Writes to **`/sap/bc/adt/…` object endpoints are always
    refused** — they need `SAP_ALLOWED_PACKAGES` enforcement that a raw path can't provide; those wait
    for the v2 package-aware `ctx.write` vocabulary. The other privileged surface is **executing an
    ABAP class or report** (`ctx.run`, below). Manifest tools stay GET-only.

---

## Quickstart

Clone the sample and adapt it:

```sh
git clone https://github.com/arc-mcp/arc-1-extension-sample
cd arc-1-extension-sample

# Build against the published ARC-1 peer dependency
npm install
npm run build

# load into an ARC-1 instance…
ARC1_PLUGINS="$PWD/dist/index.js" npx arc-1@latest  # stdio; uses your SAP connection settings
# …or drive one call (args are --json, never positional):
ARC1_PLUGINS="$PWD/dist/index.js" npx --package=arc-1@latest arc1-cli call Custom_ProgramLineCount --json '{"name":"RSPARAM"}'
```

`ARC1_PLUGINS` is a CSV of **absolute paths**. An entry is either a `.js` code plugin (point at the
built module, e.g. `dist/index.js`) or a bare `*.tool.json` manifest. Loading is **fail-fast** — a
malformed plugin or a name collision refuses server start.

---

## The plugin contract

### Code tier

```ts
import { z } from 'zod';
import { defineTool, OperationType } from 'arc-1/public';

export default defineTool({
  name: 'Custom_ProgramLineCount',          // MUST start with Custom_ (reserved namespace)
  description: 'Report the line count of an ABAP program.',
  schema: z.object({ name: z.string().min(1).max(40) }),
  policy: { scope: 'read', opType: OperationType.Read },   // declared capability — see Security below
  async handler(args, ctx) {
    const res = await ctx.http.get(`/sap/bc/adt/programs/programs/${encodeURIComponent((args as { name: string }).name)}/source/main`,
      { Accept: 'text/plain' });
    return { content: [{ type: 'text', text: `${res.body.split('\n').length} lines` }] };
  },
});
```

A `Plugin` default export collects tools + manifests:

```ts
export default { name: 'my-ext', version: '0.1.0', apiVersion: 1, tools: [...], manifests: ['manifests/Custom_X.tool.json'] } satisfies Plugin;
```

### Manifest tier

```json
{
  "name": "Custom_ReadProgram",
  "description": "Read an ABAP program's source.",
  "scope": "read",
  "inputSchema": { "type": "object", "additionalProperties": false,
    "required": ["name"], "properties": { "name": { "type": "string", "pattern": "^[A-Za-z0-9_/]{1,40}$" } } },
  "request": { "method": "GET", "path": "/sap/bc/adt/programs/programs/{name}/source/main",
    "pathParams": { "name": "$.name" }, "accept": "text/plain" },
  "response": { "maxBytes": 50000 }
}
```

v1 manifests are **read-only GET**: `additionalProperties:false` is required, `path` is a template with
**no host**, and path params are percent-encoded (traversal-safe).

---

## Calling SAP APIs

Everything goes through **`ctx.http`** — a **gated** wrapper over ARC-1's authenticated client
(`GET`/`HEAD` always; `POST`/`PUT`/`DELETE` to **non-ADT** paths behind the raw-write opt-in — see
[Writing](#writing-non-adt-odataicf)). It can reach **any SAP path** on the connected system, with
auth, CSRF, cookies, per-user PP, and sessions handled for you:

| API | Example |
|---|---|
| ADT | `ctx.http.get('/sap/bc/adt/programs/programs/ZFOO/source/main')` |
| OData | `ctx.http.get('/sap/opu/odata/sap/ZSVC/EntitySet?$filter=…')` (caller `Accept: application/json`) |
| custom ICF/REST | `ctx.http.get('/sap/bc/http/sap/zmyservice')` (endpoint must already exist) |

The raw client is **never** exposed — `ctx.client` offers high-level reads only; its `.http`/`.safety`
escape hatches are blocked **at runtime** (a `(ctx.client as any).http` cast yields `undefined`), not
just hidden by types.

!!! warning "OData/ICF specifics"
    A service must be **activated in `/IWFND`** even if it appears in the catalog (a 403 *"No service
    found"* means it is registered but not activated).

---

## Writing (non-ADT, OData/ICF)

A code-tier tool can **write** to a SAP **OData service** or a **custom ICF endpoint** with
`ctx.http.post` / `put` / `delete` — the same gated client, with CSRF fetched + attached
automatically. This is exactly how you'd wrap a custom write service (e.g. a translation setter that
POSTs to `/sap/bc/http/sap/your_service`):

```ts
export default defineTool({
  name: 'Custom_SetSomething',
  description: 'Write via a custom OData/ICF service.',
  schema: z.object({ id: z.string(), value: z.string() }),
  policy: { scope: 'write', opType: OperationType.Update },   // a write verb needs write scope
  async handler(args, ctx) {
    const a = args as { id: string; value: string };
    const res = await ctx.http.post('/sap/bc/http/sap/your_service', JSON.stringify(a), 'application/json',
      { Accept: 'application/json' });
    return { content: [{ type: 'text', text: `HTTP ${res.statusCode}\n${res.body}` }] };
  },
});
```

Refused with an `AdtSafetyError` unless **all** hold:

| Gate | Why |
|---|---|
| `SAP_ALLOW_PLUGIN_RAW_WRITES=true` | dedicated opt-in (default off) — raw writes aren't constrained by `SAP_ALLOWED_PACKAGES` (no ABAP package in an OData/ICF path), so the admin opts in explicitly |
| `SAP_ALLOW_WRITES=true` | the server write ceiling (`checkOperation`) |
| tool declares `scope: 'write'` | POST→Create / PUT→Update / DELETE→Delete all require `write` |
| path is **not** under `/sap/bc/adt/` | ADT object writes need package enforcement → always refused; use the (v2) `ctx.write` vocabulary for those |

!!! note "What `SAP_ALLOWED_PACKAGES` does and doesn't cover here"
    The package allowlist gates **ADT object** writes. It does **not** apply to OData/ICF paths (there
    is no ABAP package in them) — those writes are gated by the opt-in + `allowWrites` + scope +
    the service's own SAP-side auth (+ Cloud Connector resource allowlist on BTP). The
    custom service's ABAP handler owns its locking/transport.

`ctx.http.post`, `ctx.run.classRun` and `ctx.run.programRun` do not automatically repeat a request
after a transient 429/503 or database connection error. A network failure or 429/5xx leaves
completion **unconfirmed**: inspect the service's result or business state before retrying the tool.
Authentication, any **403** (treated as possible CSRF expiry), and content negotiation can still
resend a request; this is not an exactly-once guarantee. GET, PUT and DELETE retain their existing
retry behavior. If your plugin catches errors, rethrow the original error so ARC-1 can render this
guidance, or handle `error.pluginPostOutcome === 'unknown'` explicitly; returning only `error.message`
loses the completion warning.

### Parameterized services and read-only POSTs

For reads, prefer a supported [OData function](https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part1-protocol.html#sec_Functions)
or an SAP-owner-reviewed read-only ICF GET endpoint. These work today with `ctx.http.get` without
enabling writes; a service exposed only through POST would need a backend change. Business-data
tools should declare `data` scope; raw GET does not enforce the data-preview/SQL flags (see
[runtime gates](#security-roles-by-use-case)).

There is no `ctx.run.callFunction` or `ctx.http.postRead`. All raw POSTs require the write gates
above, including dedicated read endpoints such as the sample's LISA translation reads. Do not
enable writes on a read-only deployment just to make them work. A URL exception cannot distinguish
read/write bodies on shared SOAP or `$batch` endpoints; a dedicated read endpoint is a candidate
for [FEAT-77](roadmap.md#feat-77) once its semantics and request contract are verified.

For SOAP, use an SAP-owner-approved service and its configured **binding WSDL**, with fixed
operations and endpoint in reviewed plugin code. Do not introduce the deprecated generic SOAP
6.20 dispatcher as a new integration. See [SAP lifecycle guidance](https://help.sap.com/docs/SAP_NETWEAVER_740/f1cccec432514a3181f2852f2b91d306/c84cb8db0b3b43908ae4e987f3a3ade5.html)
and [binding WSDL guidance](https://help.sap.com/docs/SUPPORT_CONTENT/abapconn/3354079866.html).

ADT **object** create/update/delete (CLAS, DDLS, …) stay on the roadmap as the package-aware v2
`ctx.write` vocabulary — see `docs/research/2026-06-17-extension-framework-v2-spec.md`.

---

## Executing ABAP (classes and reports)

Report/class execution and direct RFC integrations belong in extensions, as defined by
[ADR-0009](https://github.com/arc-mcp/arc-1/blob/main/docs/adr/0009-abap-execution-and-rfc-belong-in-extensions.md).

`ctx.run` exposes two named execution operations:

- **`classRun(name)`** runs a class implementing `IF_OO_ADT_CLASSRUN` and returns its
  `out->write( … )` console output. This is the modern, cloud-compatible option.
- **`programRun(name)`** runs an active classic executable report (`PROG`) and returns its list output
  as plain text. It uses SAP's native ADT program-run endpoint, so no custom ICF service is needed.

Class example:

```ts
export default defineTool({
  name: 'Custom_RunClass',
  description: 'Execute an ABAP console class and return its console output.',
  schema: z.object({ className: z.string().min(1).max(40) }),
  policy: { scope: 'write', opType: OperationType.Workflow },   // execute ⇒ write-class op
  async handler(args, ctx) {
    const out = await ctx.run.classRun((args as { className: string }).className);
    return { content: [{ type: 'text', text: out }] };
  },
});
```

Classic report example (on-premise systems):

```ts
export default defineTool({
  name: 'Custom_RunReport',
  description: 'Execute an active classic ABAP report and return SAP list or error text.',
  schema: z.object({ reportName: z.string().min(1).max(40) }),
  policy: { scope: 'write', opType: OperationType.Workflow },
  availableOn: 'onprem',
  async handler(args, ctx) {
    const out = await ctx.run.programRun((args as { reportName: string }).reportName);
    return { content: [{ type: 'text', text: out }] };
  },
});
```

`programRun` is intentionally name-in/text-out. SAP's endpoint does not accept selection-screen
parameters or a variant, and ARC-1 does not emulate them. Reports that need runtime input should use a
small purpose-built class implementing `IF_OO_ADT_CLASSRUN` instead. As with `classRun`, SAP can also
report conditions such as a missing object in the returned text while responding HTTP 200, so ARC-1
returns that text verbatim for the extension to display.

Executing arbitrary ABAP can mutate anything, so this is the **strictest-gated** capability in the
framework — **all** of the following must hold, or the call is refused with an `AdtSafetyError`:

| Gate | Why |
|---|---|
| `SAP_ALLOW_PLUGIN_EXECUTE=true` | a **dedicated** opt-in (default off) — enabling built-in writes never silently grants plugins code execution |
| `SAP_ALLOW_WRITES=true` | execution is a mutation vector; keeps the `allowWrites=false ⇒ no mutation` guarantee |
| tool declares `scope: 'write'` | a `read`-scoped tool can never execute |
| user has the `write` scope + SAP-side execute auth | the usual `scope ∧ SAP-auth` |

`classRun` and `programRun` are **named** ops (not raw POSTs), so a plugin can only run a class or
report **by name** (validated, no path injection) — it cannot reach arbitrary endpoints. That is why
they have their own dedicated gate, distinct from the raw `ctx.http` write surface; ADT **object**
writes still wait for the v2 `ctx.write`. Both operations use the [POST retry policy](#writing-non-adt-odataicf)
above: ambiguous failures require inspection before another execution.

---

## Security & roles (by use case)

!!! danger "A plugin is trusted code, not a sandbox"
    A code plugin is `import()`-ed into the ARC-1 process and runs with the **full privileges of the
    server**: it can read `process.env` (SAP credentials, the XSUAA `clientsecret`, the DCR signing
    secret), read/write the local filesystem, open outbound network connections, and spawn processes.
    The gated `ctx` (GET/HEAD + opt-in non-ADT writes on `ctx.http`, the blocked `ctx.client`, the
    named `ctx.run` + raw-write gates) is a **clean API surface** that protects against a *buggy or
    over-eager* plugin and honours the admin's posture
    — it is **not** a containment boundary against a *hostile* one (a malicious plugin doesn't need
    `ctx`; it has `child_process`). **Loading a plugin is exactly as much a trust decision as adding a
    dependency to ARC-1 itself.** Only load plugins you have reviewed, and:

    - **Vet the supply chain.** A code plugin's transitive `node_modules` run in-process — a compromised
      dependency is a full ARC-1 compromise. Commit a lockfile, keep dependencies minimal, `npm audit`,
      and prefer the **manifest tier** (no code, no deps) when one GET suffices.
    - **Bake into an immutable artifact.** Ship plugins inside the reviewed deploy image / app bits,
      under the same change control as the rest of the server (see [Deploying](#deploying-extensions-btp-cloud-foundry-docker)).

An extension tool must pass the **user's scope** check (their MCP role/profile) and the server's
`SAP_DENY_ACTIONS` check. Calls through the provided `ctx` APIs enforce the applicable server
opt-ins and use the selected SAP identity, including per-user identity for PP calls. The package
allowlist does not cover raw OData/ICF writes. SAP still enforces the selected user's authorizations.

`ctx.client` exposes an explicit set of plain-read methods. Internal session factories,
metadata/text writers, SQL methods and client internals are absent at runtime and in the public
type. New ARC-1 client methods are not automatically added to this surface. Existing plugins
that used these unintended methods must use a supported, gated operation instead.

Declare `policy: { scope, opType }` to match the operation your tool performs. The user's scope must
**cover** it (a `read` user never sees a `write`-scoped tool), and the server ceiling must allow it.

| Use case | `scope` | `opType` | Server flag the admin must set | The user needs (XSUAA role / OIDC scope / API-key profile) |
|---|---|---|---|---|
| Read-only diagnostic (ADT/OData/ICF) | `read` | `R` | — | `read` |
| **Write to an OData/ICF service** (`ctx.http.post`/`put`/`delete`) | `write` | `C`/`U`/`D` | `SAP_ALLOW_PLUGIN_RAW_WRITES=true` **+** `SAP_ALLOW_WRITES=true` | `write` |
| Run a class/report (`ctx.run.classRun` / `programRun`) | `write` | `W` | `SAP_ALLOW_PLUGIN_EXECUTE=true` **+** `SAP_ALLOW_WRITES=true` | `write` |
| Create / update / delete an **ADT object** *(v2)* | `write` | `C`/`U`/`D` | `SAP_ALLOW_WRITES=true` **+** target package in `SAP_ALLOWED_PACKAGES` | `write` |
| Table-content preview *(v2)* | `data` | `Q` | `SAP_ALLOW_DATA_PREVIEW=true` | `data` |
| Free-style SQL *(v2)* | `sql` | `F` | `SAP_ALLOW_FREE_SQL=true` | `sql` |

Live today: reads, the gated **OData/ICF write**, and named class/report execution. The *(v2)* rows — ADT **object**
writes, data preview, SQL — wait for the package-aware `ctx.write` surface and scoped `ctx.data`/`ctx.sql`.

Key points:

- **A plugin declares one of the 7 built-in scopes**, which map to the existing roles. See
  [Authorization & Roles](authorization.md). A deployment can ask for one more scope per tool:
  see [Give a tool to one group](#give-a-tool-to-one-group).
- **Disable a plugin tool by name.** Add its exact name, such as `Custom_LaunchReport`, to
  `SAP_DENY_ACTIONS` to hide it from tool listings and block direct calls. Use the whole,
  case-sensitive name. After `Custom_`, deny rules accept one or more ASCII letters, digits,
  underscores, or hyphens. ARC-1 checks each rule after loading plugins and refuses startup if the
  tool is missing. For an existing tool with other characters in its name, rename the tool to use
  this rule or unload its plugin. To unload a plugin, remove its path from
  `ARC1_PLUGINS` and remove any deny rules for its tools before restarting.
- **Code execution is opt-in + default off.** `ctx.run.classRun` and `ctx.run.programRun` require
  `SAP_ALLOW_PLUGIN_EXECUTE=true` **and** `SAP_ALLOW_WRITES=true` **and** a `write`-scoped tool (see
  [Executing ABAP](#executing-abap-classes-and-reports)).
- **System-type visibility.** A tool may declare `availableOn: 'onprem' | 'btp'` (default `all`); it is
  hidden from `tools/list` when the resolved system type is known and differs.
- **Trust model:** plugins are **trusted in-process code** (see the danger callout above), loaded
  only from local `ARC1_PLUGINS` paths an admin opts into — no marketplace, no runtime upload, no
  sandbox by design. The `ctx` gates bound a buggy plugin and the server's posture, not a hostile one.
- **`policy.opType` is checked at registration, not per HTTP call.** The declared `scope` must cover
  the `opType`'s required scope (a tool can't claim `read` while declaring a write op, else it
  fails-fast at load). In v1 the *runtime* gates are `ctx.http`'s method + raw-write-opt-in checks and
  `ctx.run`'s own checks; `opType` is reused for v2's write gating.

### Give a tool to one group

With XSUAA sign-in, `ARC1_PLUGIN_TOOL_SCOPES` asks for one more scope per tool:

```bash
ARC1_PLUGIN_TOOL_SCOPES="Custom_AppLogRead=tool_support;Custom_SalesRead=tool_sales"
```

Add each scope and a role template for it to `xs-security.json`, then put the role into a role
collection and assign that to users or map it to an identity-provider group:

```json
{ "name": "$XSAPPNAME.tool_support", "description": "Use Custom_AppLogRead" }
{ "name": "MCPToolSupport", "description": "Support tools", "scope-references": ["$XSAPPNAME.tool_support"] }
```

- A caller needs the scope the tool declares **and** the extra one. Without both, the tool is missing
  from `tools/list` and a direct call is refused and audited as `auth_scope_denied`.
- `admin` does not imply the extra scope. API keys and OIDC tokens never carry it, so they cannot use
  a mapped tool. Tools that are not mapped stay as they are.
- ARC-1 refuses startup when a mapped tool is not loaded. It cannot see which scopes the XSUAA
  instance defines: with a misspelled scope nobody gets the tool.
- Users sign in again after a role change, because the token holds the scopes.

---

## Interactive capabilities

When the MCP client supports them, `ctx` also offers (capability-detected — `undefined` otherwise):

- `ctx.elicit(message, schema?)` — ask the user for input mid-tool.
- `ctx.notify(level, message)` — send a client-visible progress line.
- `ctx.sampling(systemPrompt, userMessage)` — ask the LLM a sub-question.

---

## Testing

Unit-test a handler with **no live SAP** using `createMockToolContext` from `arc-1/public/testing` — it
records `ctx.http`, `ctx.run.classRun`, and `ctx.run.programRun` calls and returns configured output:

```ts
import { createMockToolContext } from 'arc-1/public/testing';
const ctx = createMockToolContext({ responseBody: 'REPORT ZX.\nWRITE 1.' });
const res = await myTool.handler({ name: 'ZX' }, ctx);
expect(ctx.httpCalls[0].path).toContain('/programs/ZX/');
```

For a report tool:

```ts
const ctx = createMockToolContext({ programRunOutput: 'Report output' });
const res = await myReportTool.handler({ reportName: 'ZREPORT' }, ctx);
expect(ctx.programRunCalls).toEqual(['ZREPORT']);
```

---

## Deploying extensions (BTP Cloud Foundry / Docker)

A plugin is a **local file** the server loads at startup from an **absolute** `ARC1_PLUGINS` path
(it's a literal CSV — **no `$HOME`/shell expansion**). On a managed deployment the container
filesystem comes from the deploy artifact, so "getting the plugin onto a stable absolute path" is the
whole problem. Three ways, with trade-offs:

| Strategy | How | Upside | Downside |
|---|---|---|---|
| **Derived Docker image** *(recommended)* | `FROM ghcr.io/arc-mcp/arc-1`, `COPY --chown` the plugin's `dist/`, set `ENV ARC1_PLUGINS=…` | self-contained + version-pinned with ARC-1; one immutable artifact through your image review/supply chain; identical local / CF‑Docker / k8s | rebuild + repush to change a plugin; needs a registry; **must `--chown`** (see gotcha) |
| **Buildpack co-deploy** *(matches the committed `mta.yaml`, `nodejs_buildpack`)* | put the plugin's built `dist/` in the pushed app bits (e.g. `plugins/<name>/`), set `ARC1_PLUGINS=/home/vcap/app/plugins/<name>/dist/index.js` | no image build; plain `cf push` / `mta build`; bits are `vcap`-owned so the POSIX owner check passes | the plugin rides ARC-1's deploy bits (coupled); rebuild the bits to change it |
| **Volume service (NFS)** | mount a CF volume, point `ARC1_PLUGINS` at it | swap a plugin without rebuilding the image/bits | plugin lives **outside** the audited artifact (trust gap); on POSIX, the mount's uid/permissions must satisfy the loader's owner + not‑world‑writable checks; still needs a restart |

### Derived Docker image — the recipe

```dockerfile
FROM ghcr.io/arc-mcp/arc-1:latest
# ARC-1 runs as the non-root user `arc1`. A plain COPY lands files as root → the loader rejects them.
COPY --chown=arc1:arc1 dist/      /home/arc1/plugins/myext/dist/
COPY --chown=arc1:arc1 manifests/ /home/arc1/plugins/myext/manifests/
ENV ARC1_PLUGINS=/home/arc1/plugins/myext/dist/index.js
```
Then `cf push my-arc1 --docker-image <registry>/my-arc1:<tag>` (or k8s / local `docker run`).

### The POSIX owner / permission gotcha (bites on Docker)

On POSIX, the loader **refuses** a plugin file that is **not owned by the server process user** or is
**world-writable** — defense-in-depth against a tampered drop-in. ARC-1's image runs as `arc1`, but a
plain `COPY` lands files as **root** → `"Plugin … is not owned by the server user — refusing to load"`.
Fix: **`COPY --chown=arc1:arc1`**, and never `chmod 777` a plugin. On the buildpack the bits are already
`vcap`-owned, so this is a non-issue there. Windows does not expose POSIX owner/group/other semantics to
Node, so ARC-1 relies on Windows ACLs; allow only the service identity and trusted administrators to modify
the plugin path.

### Cross-cutting

- **No hot-reload.** Plugins load once at startup; changing one means a redeploy / `cf restage`. The
  `apiVersion` integer is the compatibility fuse across ARC-1 upgrades.
- **Adding a plugin needs NO XSUAA change.** Plugin tools reuse the 7 built-in scopes, so you do
  **not** touch `xs-security.json` or role collections to ship a new `Custom_*` tool — a real
  operational win on BTP. Only a tool in `ARC1_PLUGIN_TOOL_SCOPES` needs a scope of its own.
- **Per-user principal propagation still applies** — a plugin's `ctx` carries the per-user (PP) SAP
  client, so its calls run as the calling SAP user, same as built-in tools.
- **Execution is per-deployment opt-in.** `SAP_ALLOW_PLUGIN_EXECUTE` / `SAP_ALLOW_WRITES` are server
  env (`cf set-env` / MTA) — set them only where you intend plugins to run classes or reports.
- **Trust = supply chain.** Plugins are baked into the deploy artifact and reviewed with it; there is
  no runtime upload. Keep `ARC1_PLUGINS` under the same change control as the rest of the app.

---

## Roadmap (v2)

v1 ships **reads**, gated **non-ADT (OData/ICF) writes**, and named **class/report execution**. The biggest remaining v2
item is the **package-aware ADT *object* write surface** — a `ctx.write` vocabulary that routes
CLAS/DDLS/… writes through the same package-allowlist gate built-in `SAPWrite` uses (so a plugin still
can't write outside `SAP_ALLOWED_PACKAGES`). Also planned: a safe per-user `ctx.cache`, directory +
npm-package loading, `package.json#arc1.requires` capability intersection, per-handler timeouts, and
graduating the API from `@experimental` to semver-stable. Full design:
`docs/research/2026-06-17-extension-framework-v2-spec.md`.

---

## Reference

- **Sample repo:** <https://github.com/arc-mcp/arc-1-extension-sample>
- **Guided skill:** `create-arc1-extension` (`.claude/skills/create-arc1-extension/`)
- **Spec & research:** `docs/research/2026-06-17-extension-framework-spec.md`, `extension-framework-deep-research.md`
- **Related:** [Authorization & Roles](authorization.md) · [Tools Reference](tools.md) · [CLI Guide](cli-guide.md)
