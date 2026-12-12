# Embedding API (`arc-1/embed`): rollout and test plan

**Status:** Approved direction, implementation starting (2026-12-04).
**Issue:** [#1321](https://github.com/arc-mcp/arc-1/issues/1321), roadmap FEAT-59, related SEC-30.
**Prototype:** `alexfecke/arc-1@feature/embed-api` at `f9d74087e` (two commits, 379 added lines).
**Evidence level:** code reading and greps on `main` at `d82a28b92`. No code was run and no SAP
system was contacted while planning. Items marked *to verify* are suspicions until a test shows them.

## Problem

Neptune DXP Open Edition wants to run ARC-1's tools inside its own Node.js process: one host per
configured SAP system, with Neptune supplying each signed-in user's SAP authentication. ARC-1 has
no supported in-process API today. The first use case is read-only source search and inspection.
More requirements are expected (client certificates, shared read-only accounts, writes, table
preview), so the first version must be extendable without repeated changes to the shared call path.

## Decisions

| # | Decision |
|---|---|
| D1 | Ship as the experimental subpath export `arc-1/embed` in this package. No separate package. |
| D2 | Do not refactor `createServer`. The only core changes are two hooks that do nothing unless the embed sets them. |
| D3 | We open the PRs ourselves, built on Alex's two commits (cherry-picked, so his authorship stays). |
| D4 | Read access includes ABAP Unit and ATC runs, as in every other ARC-1 deployment (`docs_page/authorization.md`). The documented concern is running code the agent authored, which a host without writes cannot do. State it in the embed docs. |
| D5 | Audit events go to the process logger (stderr) in v1. An audit callback follows when asked for. |
| D6 | The client-certificate hook is the second PR, embed-only. |

## Why the core risk is small

| Core file | Change | Runs for existing deployments? |
|---|---|---|
| `src/adt/http.ts` (`doFetch`) | If `requestHeadersProvider` is set, merge its headers into the outbound request | No. One `if` on an option nothing else sets |
| `src/adt/config.ts`, `src/adt/client.ts` | Pass the option through | No |
| `src/server/server.ts` (`CallTool` handler) | If `options.callerClient` is set, use the client it returns | No. One `if` on an option nothing else sets |
| `src/server/server.ts` (`probeClientFeatures`) | New last parameter whose default is the old expression | Yes, but the default keeps the old value |

The embed reaches the tools through a real MCP `Server` plus an in-memory MCP `Client`, the same
path stdio uses, so embed behaviour equals MCP behaviour by construction. Follow-ups fit without
another `createServer` change: a client certificate is a property of the client the embed builds;
writes and table preview are config flags plus scopes the embed sets.

Read-only is enforced three times: the config ceiling is hard-coded off in `embeddedConfig`, every
call carries `scopes: ['read']`, and tool listing follows the config.

## Findings and what to do about each

| # | Finding | Action in PR 1 |
|---|---|---|
| F1 | Each call builds a new `AdtClient`, so each call logs on to SAP and nothing logs off. ADR-0011 measured one security session per call on 758 for the SAML path and added logoff | Measured on a4h 758: one session per call. Logoff after each call ended them on 758, but not in Neptune's principal-propagation header mode (756), so each call keeps its own `AdtClient` over one reused SAP login per user and host, as the PP pool does (#1085): ten minutes, 500 entries, logged off when a later call finds it expired and on `close()`. Record the numbers |
| F2 | `close()` leaves the feature cache for that `id` (`src/handlers/feature-cache.ts:31` is a module-level map), so a host recreated with the same `id` inherits the old probe result | Key the cache per host instance (`<id>#<n>`); `close()` removes the entry |
| F3 | `callerClient` is checked after the principal-propagation branches, so precedence depends on config | Check it first and return; no other branch can then run for an embed host |
| F4 | With `insecure: true` every call creates an undici `Agent` that is never closed (`src/adt/http.ts:235`) | Probe locally under load; fix only if sockets or memory grow |
| F5 | 60 handler call sites read the feature cache without a key and rely on the request context's `destination` (the host's `<id>#<n>` key, `dispatch.ts:1205-1211`) | Two-system test (T5) |

Checked and dropped:

- **Host headers in debug logs.** Debug logging reads the header set before `doFetch` merges the
  host's headers, so host values are not logged. One assertion in T1 keeps it that way.
- **A deny-list for host headers.** The host is trusted in-process code and its headers are meant
  to override ARC-1's. Documented, not enforced.
- **#1317 as a prerequisite.** `arc-1/embed` does not import the package root.

Already safe: the source cache is bypassed for per-user clients (`src/handlers/cache-security.ts`),
ATC proposal runs are keyed by URL, client, destination and caller, and each host has its own
caching layer and semaphores.

## PR 1: embed v1

Scope: `createAdtToolHost`, `listTools`, `callTool`, `close`, `requestHeaders`, `insecure`,
`EMBED_API_VERSION = 1`, read-only. Alex's two commits plus F1-F3, the tests below, and docs
(`docs_page/deployment.md` section, roadmap FEAT-59, a short `docs/security-model.md` note that
the host is trusted for caller identity).

### Tests

Alex's commits already cover: the package export, header override, a read with the caller's
headers, no write tools listed, two callers without session crossover, `insecure` per host, and a
call without a user. Add only what is missing (mocked SAP, in `npm test`):

| ID | Test | Guards |
|---|---|---|
| T1 | Exported names and `EMBED_API_VERSION` match a frozen list; a host header value never appears in debug output | API break, log leak |
| T2 | A direct `callTool` for a write, a table preview and free SQL is refused with zero SAP requests | Read-only |
| T3 | A `requestHeaders` that rejects fails the call before any SAP request | Fail closed |
| T4 | Two hosts and two users, interleaved calls: every SAP request carries that caller's headers and that host's URL | Identity and system isolation |
| T5 | Two hosts whose systems report different features: each follows its own system | F5 |
| T6 | Close a host and recreate the same `id` against a system with different features: it probes again | F2 |
| T7 | With `callerClient` set, the default client is never used | F3 |
| T8 | An aborted `signal` cancels the SAP request | Wiring of `context.signal` |
| T9 | Parallel and later calls of one user share one SAP login; another user gets their own | F1 reuse, isolation |
| T10 | An expired login is replaced and logged off; `close()` logs off every login, never with the host's headers | F1 lifetime |

Regression for existing deployments: the full unit suite passes with no existing test edited
(35 unit test files with 457 cases call `createServer`), tool-definition snapshots are unchanged,
and `npm run check:sizes`, `validate:policy` and `typecheck` pass.

Live on a4h 758 (`tests/integration/embed.integration.test.ts`, `requireOrSkip` without
credentials): a host whose `requestHeaders` returns the test user's Basic header reads a class and
runs a search; two hosts on the same system run parallel reads.

Probes recorded in the PR, not in CI: SAP session count after 50 sequential and 10 parallel reads
and after `close()`, plus a read after SAP has ended the reused login (F1), and sockets and memory
after 500 calls with `insecure: true` (F4).

Not covered: real SAML, OIDC and certificate sign-in. That evidence comes from Neptune's system
(SAP_BASIS 756 SP01). Releases other than 758 are untested; nothing in the embed is release-specific.

## PR 2: client certificate per call

Embed-only option, stacked on PR 1: the host returns a certificate and key for the caller, used
for that call's connection only. Tests: a local mutual-TLS server with two concurrent callers, the
connection never reused across callers, server verification still on, the key never logged. Merge
gate: a capture from Neptune showing two callers map to two SAP users and an expired certificate
is refused.

As built: `clientCertificate: ({ user }) => Promise<{ cert, key }>`, resolved once per SAP login of
PR 1 and stored before any await, so parallel first calls of one user resolve it once.
`requestHeaders` became optional; a host must supply at least one of the two. The certificate lives
in an undici `Agent` that belongs to the login's client, so stateful sessions, long operations and
logoff use it and no other user does. The logoff presents the certificate, because ICM may require
one on every TLS connection (`icm/HTTPS/verify_client = 2`). A login ends after ten minutes or at
the certificate's expiry, whichever comes first; its agent is closed after the logoff, so no
connection or key outlives the login.

## Later, one PR per use case

| Follow-up | Gate |
|---|---|
| Audit callback | Events for host A never reach host B's callback |
| Shared read-only account | ADR-0007 rules; each read attributed to the signed-in user |
| Table preview | Bounded output |
| Writes | Separate security review; lock lifecycle stays inside one call |

## Risk and rollback

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The hooks change behaviour for existing users | Low | High | Unchanged unit suite, snapshots |
| One caller's identity reaches another caller's request | Low | High | New client per call, one login per user and host, T4, T9 |
| A user whose access the host withdraws keeps the SAP session | Medium | Medium | Ten-minute reuse bound (R21); a throwing `requestHeaders` stops the user's calls; `close()` |
| One system's feature state reaches another host | Medium | Medium | T5, T6 |
| SAP session exhaustion under load | Medium | Medium | F1 probe; one login per user and host |
| Neptune depends on behaviour we later change | Medium | Low | `EMBED_API_VERSION`, T1, experimental label |

Rollback: the API is experimental and additive. Reverting the PR removes the export and the two
hooks; no stored data, config or released behaviour depends on them.

## Deferred, with triggers

| Item | Do it when |
|---|---|
| Pull a shared dispatch function out of `createServer` | A follow-up cannot be expressed through `callerClient`, or a second adapter appears |
| CI check on import direction between engine and server folders | A package split is actually planned |
| Separate npm package | A second embedder, a need for a lean install, or semver on the engine |

## Roadmap impact

FEAT-59 moves to "Implementing (#1321)" in PR 1. PR 2 narrows SEC-30 to the standalone server.
