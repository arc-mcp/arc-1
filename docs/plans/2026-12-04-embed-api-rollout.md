# Embedding API (`arc-1/embed`): rollout and test plan

**Status:** Proposal for review (2026-12-04). Nothing here is implemented or agreed yet.
**Issue:** [#1321](https://github.com/arc-mcp/arc-1/issues/1321), roadmap FEAT-59, related SEC-30.
**Prototype read:** `alexfecke/arc-1@feature/embed-api` at `f9d74087e` (379 added lines).
**Evidence level:** code reading and greps on `main` at `d82a28b92`. No code was run and no SAP
system was contacted. Every item marked *to verify* is a suspicion until a test shows it.

## Problem

Neptune DXP Open Edition wants to run ARC-1's tools inside its own Node.js process: one host per
configured SAP system, with Neptune supplying each signed-in user's SAP authentication. ARC-1 has
no supported in-process API today. The first use case is read-only source search and inspection.
More requirements are expected (client certificates, shared read-only accounts, writes, table
preview), so the first version must be extendable without repeated changes to the shared call path.

The concern this plan answers: the change touches code every deployment runs. How much, how risky,
and how do we prove it is stable.

## What the research found

### 1. The shared call path needs about 18 changed lines, all inert unless the embed is used

| Core file | Change in the prototype | Runs for existing deployments? |
|---|---|---|
| `src/adt/http.ts` (`doFetch`) | If `requestHeadersProvider` is set, merge its headers into the outbound request | No. One `if` on an option nothing else sets |
| `src/adt/config.ts`, `src/adt/client.ts` | Pass the option through | No |
| `src/server/server.ts` (`CallTool` handler) | If `options.callerClient` is set, use the client it returns and mark it per-user | No. One `if` on an option nothing else sets |
| `src/server/server.ts` (`probeClientFeatures`) | New last parameter whose default is the old expression | Yes, but the default keeps the old value |

Everything else is new code in `src/embed/index.ts` (144 lines) and tests.

### 2. A refactor of `createServer` is not needed, and I no longer recommend it now

Earlier in the discussion I proposed pulling a shared dispatch function out of `createServer`.
After reading the handler (`src/server/server.ts:814-1057`) I withdraw that for now:

- The only thing an embedder varies is **which SAP client a call uses**. The `callerClient` option
  is exactly that, in five lines.
- The prototype reaches the tools through a real MCP `Server` plus an in-memory MCP `Client`. That
  is the same path stdio uses, so embed behaviour equals MCP behaviour by construction. A separate
  dispatch function would create a second path that has to be kept equal.
- The expected follow-ups fit without touching `createServer` again: a client certificate is a
  property of the client the embed builds; writes and table preview are config flags plus scopes
  the embed sets; a shared account is a different client from the same hook.

The extraction, an import-direction check and a package split stay available later (see
"Deferred").

### 3. Read-only is enforced three times

1. Config ceiling: `allowWrites`, `allowTransportWrites`, `allowGitWrites`, `allowDataPreview`,
   `allowFreeSQL` are hard-coded `false` in `embeddedConfig`.
2. Scopes: every call carries `scopes: ['read']`, checked in `handleToolCall` and applied to the
   client's safety in `dispatchWithClient` (`server.ts:902-904`).
3. Tool listing follows the config.

### 4. Things to settle or fix (from reading the code)

| # | Finding | Evidence | Status |
|---|---|---|---|
| F1 | Each call builds a new `AdtClient`, so each call logs on to SAP and nothing logs off | `src/embed/index.ts` `callerClient`; ADR-0011 measured 20 reads = 20 security sessions on 758 for the SAML path and added logoff for that reason | *to verify* live |
| F2 | `close()` leaves the feature cache for that `id` in place; a host recreated with the same `id` for another system skips the probe and inherits the old result | `src/handlers/feature-cache.ts:31` is a module-level map; `hasCompletedFeatureProbe(options.id)` | Confirmed by reading |
| F3 | "Read" scope includes running ABAP Unit tests and ATC, and reading dumps and traces | `src/authz/policy.ts:154-163` | Decision D2 |
| F4 | Headers from the host override anything ARC-1 set, including `Cookie` and `X-CSRF-Token`, and are sent on every request including CSRF fetches | `Object.assign(outbound, …)` in `doFetch` | Review item |
| F5 | Debug logging redacts a fixed header list; a host header such as `SSL_CLIENT_CERT` is not on it | `src/adt/http.ts:59-68` | Review item |
| F6 | With `insecure: true` every call creates an undici `Agent` that is never closed | `src/adt/http.ts:235` | *to verify* under load |
| F7 | 60 handler call sites read the feature cache without a key and rely on the request context's `destination` (set to the host `id` in `dispatch.ts:1205-1211`). A read outside that context would hit a key shared by all hosts | grep for `getCachedFeatures()` | *to verify* with a two-system test |
| F8 | Audit events go through the process-wide logger to the host's stderr; the host cannot receive them programmatically | `src/server/logger.ts:199`; `initLogger` is only called from `createAndStartServer` | Decision D3 |
| F9 | `callerClient` can be combined with multi-target, principal propagation or the SAML issuer by a future caller; nothing rejects that | `CreateServerOptions` | Review item |
| F10 | `src/server/server.ts` is exactly at its size cap (1,497); the prototype raises the cap | `scripts/ci/check-file-sizes.mjs:98` | Accept |

State that is already safe: the source cache is bypassed for per-user clients
(`src/handlers/cache-security.ts`), ATC proposal runs are keyed by URL, client, destination and
caller, and each host has its own caching layer and semaphores.

## Decisions needed before work starts

| # | Decision | Recommendation |
|---|---|---|
| D1 | Refactor `createServer` now? | No. Keep the two inert hooks. Revisit on the triggers under "Deferred" |
| D2 | May the read-only embed run ABAP Unit tests? They execute existing test code as the calling user | Allow, as in every other ARC-1 deployment: the `read` scope includes unit runs (`docs_page/authorization.md`), and the documented concern is running code the agent *authored* (`docs/security-model.md` R23), which a host without writes cannot do. Say so in the embed docs. Revisit when writes are added to the embed |
| D3 | Is stderr enough for the audit trail in v1? | Yes for v1, documented. Add an audit callback when Neptune asks for it |
| D4 | Client-certificate hook | Second PR directly after the first, embed-only, with the gate in Phase 3 |
| D5 | Who writes the contract tests? | We do, pushed to Alex's PR branch or as a follow-up PR the same week, so the contract is ours |

## Plan

### Phase 1: first embed PR (Alex)

Scope as agreed on the issue: `createAdtToolHost`, `listTools`, `callTool`, `close`,
`requestHeaders`, `insecure`, `EMBED_API_VERSION = 1`. Review requirements on top of the prototype:

1. **F2:** `close()` clears the host's feature cache and probe state.
2. **F9:** `createServer` throws when `callerClient` is combined with `multiTarget`,
   `samlBearerIdp` or `ppEnabled`.
3. **F4:** refuse host headers that ARC-1 manages itself (`cookie`, `x-csrf-token`, `host`,
   `content-length`, `content-type`, `accept`); document the allowed ones.
4. **F5:** redact every host-supplied header value in debug logs.
5. **D2:** the embed docs state that read access includes ABAP Unit and ATC runs.
6. Depends on #1317 (importing the package root must not start a server). #1406 and #1407 are
   independent.

Gate G1 (merge): tests T1-T12 pass, the existing suite is unchanged and green, `npm run
check:sizes`, `validate:policy`, `typecheck`, and the tool-definition snapshots are untouched.

### Phase 2: contract tests and live qualification (us)

1. Add the contract suite `tests/unit/embed/embed-contract.test.ts` (T1-T12).
2. Add `tests/integration/embed.integration.test.ts` (L1-L3) against a4h 758.
3. Run the two manual probes P1 and P2 and record results in the PR.
4. If P1 shows session build-up: add logoff after each call, or reuse a per-user transport as
   principal propagation does (`src/server/per-user-transport.ts`). Choose after measuring.

Gate G2 (document as usable): L1-L3 green, P1 and P2 recorded, docs page updated.

### Phase 3: follow-ups, one PR each, each needs a use case issue

| Follow-up | Lands in | Gate |
|---|---|---|
| Client certificate per call | `src/embed` plus one option on the per-call client | Local mutual-TLS test with two concurrent callers; per-call agent closed; key never logged; Neptune capture showing two callers map to two SAP users and an expired certificate is refused |
| Audit callback | Logger sink per host | Events for host A never reach host B's callback |
| Shared read-only account | `src/embed`, ADR-0007 rules | Attribution of each read to the signed-in user in the audit event; no writes |
| Table preview | Config flag plus `data` scope in the embed | Bounded output test |
| Writes | Config flags plus `write` scope, package allowlist required | Separate security review; lock lifecycle stays inside one call |

## Test plan

### Contract suite (mocked SAP, runs in `npm test`)

Uses the existing `vi.mock('undici')` and `mockResponse` helpers.

| ID | Test | Guards |
|---|---|---|
| T1 | Importing `arc-1/embed` from the built package starts no server and opens no handles | #1317 regression |
| T2 | Exported names and `EMBED_API_VERSION` match a frozen list | Accidental API break |
| T3 | Tool list of a default host equals a snapshot; contains no write, table-preview or free-SQL action | Surface drift |
| T4 | `callTool('SAPWrite', …)`, table preview and free SQL are refused with zero SAP requests | Read-only, layer 1 and 2 |
| T5 | Same as T4 with the config ceiling opened in a test-only server: scopes alone still refuse | Read-only, layer 2 alone |
| T6 | Two hosts, two users, 20 interleaved calls: every SAP request carries that caller's headers and that host's URL; no cookie from one caller appears on another's request | Identity and system isolation |
| T7 | Two hosts whose mocked systems report different releases and features: each tool list and each release-dependent read follows its own system | F7 |
| T8 | Close a host, recreate the same `id` against a system with different features: the new host probes again | F2 |
| T9 | A call without `user`, and a `requestHeaders` that rejects, fail before any SAP request and name no credential | Fail closed |
| T10 | Host headers ARC-1 manages are refused; host header values never appear in debug or audit output | F4, F5 |
| T11 | An aborted `signal` cancels the SAP request and frees the semaphore slot | Resource leak |
| T12 | `createServer` with `callerClient` plus multi-target, SAML issuer or PP throws | F9 |

### Regression for existing deployments

| ID | Check | Why it is enough |
|---|---|---|
| R1 | Full unit suite green with no test edited | 35 unit test files (457 cases) call `createServer`; 169 files call `handleToolCall` |
| R2 | Tool-definition snapshot tests unchanged | The LLM-visible surface did not move |
| R3 | New unit test: with no `requestHeadersProvider`, outbound headers are byte-identical to before for Basic, cookie and bearer auth | The `doFetch` hook is inert |
| R4 | Existing `probeClientFeatures` tests green; one new test pins the default of the new parameter | Probe caching unchanged for PP and non-PP |
| R5 | `npm run test:integration` on a4h and the npx smoke test, before and after | Live confirmation that stdio and HTTP paths are unaffected |

### Live (a4h 758, `TEST_SAP_URL`, skipped with `requireOrSkip` when absent)

| ID | Test |
|---|---|
| L1 | A host with `requestHeaders` returning the test user's Basic header reads a class and runs a search |
| L2 | A write call is refused and SAP shows no change |
| L3 | Two hosts against the same system with different `id`s run 10 parallel reads each |

### Manual probes (recorded in the PR, not in CI)

| ID | Probe | Decides |
|---|---|---|
| P1 | 50 sequential and 10 parallel reads through one host, then count the user's security sessions as ADR-0011 did | F1: whether logoff or transport reuse is required |
| P2 | 500 calls with `insecure: true`, watching open sockets and memory | F6 |

### What these tests cannot show

- Real SAML, OIDC and certificate sign-in. Our CI has no such identity provider for an embed host.
  That evidence must come from Neptune's system (SAP_BASIS 756 SP01) and is their part of each gate.
- Releases other than 758. Nothing in the embed is release-specific, but that is an argument, not
  a measurement.

## Risk and rollback

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The inert hooks change behaviour for existing users | Low | High | R1-R5 |
| One caller's identity reaches another caller's request | Low | High | New client per call, T6, T10 |
| One system's feature state reaches another host | Medium | Medium | T7, T8, F2 fix |
| SAP session exhaustion under load | Medium | Medium | P1, then logoff or reuse |
| Neptune depends on behaviour we later change | Medium | Low | `EMBED_API_VERSION`, T2, experimental label |
| "Read-only" surprises a customer (unit tests run) | Low | Low | Documented (D2); existing tests only, under the user's own SAP authorizations |

Rollback: the API is experimental and additive. Reverting the embed PR removes the export and the
two hooks; no stored data, config or released behaviour depends on them.

## Deferred, with triggers

| Item | Do it when |
|---|---|
| Pull a shared dispatch function out of `createServer` | A follow-up cannot be expressed through `callerClient`, or a second adapter appears |
| CI check on import direction between engine and server folders | A package split is actually planned |
| Separate npm package | A second embedder, a need for a lean install, or semver on the engine |

## Roadmap impact

FEAT-59 moves to "Implementing (#1321)" in the embed PR (the prototype already edits it). SEC-30
stays until the certificate PR. This plan itself changes no roadmap entry.
