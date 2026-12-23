#!/usr/bin/env node
/**
 * File-size ratchet — a regrowth brake for the handler refactor
 * (docs/plans/completed/2026-06-11-architecture-consolidation-plan.md).
 *
 * The codebase doubled in 8 weeks and the growth concentrated in a few monoliths (intent.ts,
 * intent.test.ts). This guard fails CI when a tracked source/test file crosses its line budget,
 * so the next big file can't sneak in unnoticed. To fix a failure: split the file, or — if the
 * size is genuinely justified — consciously raise its budget in BUDGETS below (a reviewed act,
 * visible in the diff). As the refactor shrinks the seeded files, LOWER their budgets here in the
 * same commit that shrinks them.
 *
 * Run: npm run check:sizes   (also wired into .github/workflows/test.yml)
 */

import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

/**
 * Explicit per-file budgets. Seeded at "current size + headroom" for files that are legitimately
 * large today, so the ratchet blocks GROWTH without forcing an immediate split. Lower these as
 * the refactor lands. There is intentionally no blanket exemption for `fixtures/` directories —
 * golden data is non-.ts/.mjs and never enters the scan, and a generated CODE fixture must earn
 * an explicit budget here like everything else (a silent infinite budget is the exact regrowth
 * hole this script exists to close).
 */
const BUDGETS = {
  // write.ts is now a thin SAPWrite orchestrator (prologue + ctx + action dispatch) after the
  // Stage D split into src/handlers/write/{create,update-delete,class-surgery,rap}.ts. The action
  // submodules ride the default src budget; keep this tight so the dispatcher can't reabsorb them.
  // +3: per-call pre-write check state; the logic lives in src/handlers/pre-write-syntax-check.ts.
  'src/handlers/write.ts': 311, // Includes dispatch to the SOD1/SOD2 catalog writer and the generate action.
  // tools.ts holds every tool's JSON schema. The #520 description trim (write-mode tools/list
  // 87→66 KB to clear the Copilot-for-Eclipse gateway limit) shrank it; lowered to match. The
  // CLIENT-SAFETY size guard is scripts/ci/check-tool-schema-budget.ts — trim there before raising this.
  // +text-pool SAPWrite actions/description (edit_text_symbols/edit_selection_texts).
  // +per-action SAPWrite description (one line per action, incl. the destructive/refusing ones).
  // +3 for SAPTransport action="diff" (action list + offset/limit properties).
  // +30 for the inline shortTexts object schema and retained refObjectDescription guidance. Keeping
  // this public schema beside SAPWrite avoids a one-constant module whose only purpose was the ratchet.
  // +5 for the optional relations projection hook; its implementation stays in relation-tool.ts.
  // +30 for SAPDiagnose ATC objects[]; keep its small item schema with the tool (no new module).
  // Combined #769/#772: 1791 lines, retaining 4 lines of headroom.
  // +4: parent function group for SAPTransport check/history.
  // SAPQuery action-dependent schemas now live in query-tool.ts; lower the ratchet after extraction.
  // +references packages/detail: keep two small parameter definitions beside SAPNavigate.
  'src/handlers/tools.ts': 1781,
  // SAPTransport checks live in transport-input.ts.
  'src/handlers/schemas.ts': 1637, // MSAG fields and checks live in message-class-input.ts.
  // +shared parseNamedItems relocated here from transport.ts (now used by ATC variants too) +
  // parseAtcSystemCheckVariant (FEAT-68 ATC variant listing) + parseFunctionModuleProperties and
  // the pre-7.52 projectexplorer function-group parser.
  // +38 for revisionTransportId: the versions feed carries the CTS id in adtcore:name on a
  // .../transport/request link, not in the link title. The extra lines over the first estimate
  // are the CTS-id shape guard and the safe percent-decode — an unvalidated href tail returned
  // "reference" as a transport id, and a malformed escape threw away the whole feed
  // (docs/plans/2026-08-03-transport-diff.md).
  // -25: parseXml decodes entities itself, so the per-parser decodes went away.
  'src/adt/xml-parser.ts': 1504, // Revision feed split; includes 12 lines from upstream #1007 name normalization.
  // diagnostics.ts gained the ABAP trace-request engine (#508) + the OData perf probe + CDS Show-SQL (#509)
  // + ST05 SQL-trace control (#510) + clientWait split. Split out a perf/trace module if it grows much further.
  // +88 for dump paging: SAP caps the dumps feed at 100 entries and ignores $skip, so listDumps walks
  // the inclusive `to` bound, refuses to guess when a second holds a full page, and rejects bounds
  // SAP would silently discard or roll over to another day.
  // +5: bounded typed dump query hook; schema/compiler/budget setup live in feed-schema.ts.
  'src/adt/diagnostics.ts': 1938,
  // The ADT client facade aggregates every read/write op; set_api_state (#506) + runQueryWithMetrics
  // (SAPQuery metrics) + getEffectiveUser (BTP JWT-derived user, G-5) + getSourceAtObjectUrl
  // (post-activation cache promotion) + get/writeClassTextElements (class text pool) pushed it past
  // the default. Keep tight headroom.
  // + getFunctionModuleProperties and the getFunctionGroup pre-7.52 objectstructure fallback.
  // + the #739 data-result scope/budget plumbing (main raised this to 1730 for it).
  // +10 on top of that for runQueryBatch, the single freestyle-SQL entry point that authorizes a
  // whole logical request once and then executes its statements inside one response-memory scope.
  // Authorization and the POSTs must stay inside one private client operation, so this genuinely
  // belongs on the facade; the two parts that did not were extracted first (lineage evaluation to
  // data-source-policy.ts, the statement-execution loop to table-query.ts).
  // -5 after removing the forwarding-only guard factory and its extra import/configuration lines.
  // TABL write-route cache removed (never cache subtype routes for mutations); +9 for refusing TABL
  // mutations whose subtype cannot be verified on 7.50/7.51 (the resolver's error text).
  // +1: forward the arc-1/embed requestHeadersProvider. +1: forward its clientCertificate.
  'src/adt/client.ts': 1606, // Shared FUGR/URI/package modules, SQL work bounds and budgeted active DDLS reads.
  // The single live ADT integration suite covers every read/write surface against a real system;
  // it passed the 3000-line default test budget with the ATC check-variant binding cases
  // (docs/research/2026-08-19-atc-default-check-variant.md). Split by domain before raising again.
  'tests/integration/adt.integration.test.ts': 2936, // API-release and package-content lifecycles moved to focused live suites.
  'tests/unit/adt/client.test.ts': 2848,
  // Typed attempt accounting, scoped response ownership, and stateful-context teardown must stay at
  // the transport choke point. Relation parsing/traversal and feature algorithms live elsewhere.
  // +3: classify caller cancellation before generic network wrapping (#1045).
  // +50: bounded same-cookie local-SAML security-session logoff stays beside the owning cookie jar
  // and stateful clone lifecycle; no separate transport or cross-user session pool is introduced.
  // +28: ADR-0011 pinned write barrier (no transient retry, CSRF-only 403 resend, dual request ceiling on corrNr).
  // +5: arc-1/embed requestHeadersProvider, applied at the doFetch choke point.
  // +1: the same-cookie logoff also ends arc-1/embed logins, without the host's headers.
  // +13: arc-1/embed clientCertificate (only cert and key) in the login's own Agent, used by its logoff, then closed.
  'src/adt/http.ts': 1677, // Safe diagnostic path and wire-debug handling for sensitive ADT GETs (#990).
  'tests/unit/adt/http.test.ts': 3013, // Same-cookie logoff must omit SAML Authorization.
  // #817: reject absent CTS documents at the existing list/get parser boundary.
  // +22: release answers SAP's "release anyway?" for a Transport of Copies inside the convergence loop
  // (request type from the initial CTS read, one non-replayed relwithignlock POST, the question kept).
  'src/adt/transport.ts': 1496, // Task and request objects share one parser.
  // Target-authorization helpers are extracted; retain shared transport renewal and fail-closed
  // XSUAA startup from main.
  // PP pool wiring and secret-free reuse audit status; logic lives in per-user-transport.ts (#1085).
  // +8: arc-1/embed per-caller client hook and its per-user probe flag.
  // +3: the hook runs before every other identity branch.
  // +38: background retry of an incomplete startup probe, next to the startup probe (#1482).
  // +3: one login before the startup probe with principal propagation or a cookie file.
  'src/server/server.ts': 1545,
};

const DEFAULT_SRC = 1500;
const DEFAULT_TEST = 3000;

function budgetFor(path) {
  if (path in BUDGETS) return BUDGETS[path];
  if (path.endsWith('.test.ts') || path.startsWith('tests/')) return DEFAULT_TEST;
  return DEFAULT_SRC;
}

function countLines(path) {
  const text = readFileSync(path, 'utf8');
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0); // match `wc -l`
}

// NUL-delimited so paths with spaces/non-ASCII are never quoted-and-mangled (git's default
// core.quotePath would wrap "tests/.../zäh.ts" in quotes, and a naive .endsWith('.ts') would
// then silently skip it — voiding the ratchet for that file).
// Include the maintained relation-validation entry points, not unrelated research scripts.
const files = execSync('git ls-files -z src tests bin scripts/smoke-live-relations.ts scripts/bench-context-parsing.ts scripts/spikes/pr677-target-authorization scripts/ci/check-target-authorization-mta.mjs', {
  encoding: 'utf8',
})
  .split('\0')
  .filter((f) => f.endsWith('.ts') || f.endsWith('.mjs'));

// A BUDGETS key that no longer names a tracked file is a silent loosening: the renamed/deleted
// file's successor falls back to the (much larger) default budget while the tight entry sits dead.
// Fail loudly so a rename must move its budget in the same change.
const tracked = new Set(files);
const danglingBudgets = Object.keys(BUDGETS).filter((p) => !tracked.has(p));
if (danglingBudgets.length > 0) {
  console.error('✗ file-size ratchet: these BUDGETS keys no longer match a tracked file (rename/delete?):\n');
  for (const p of danglingBudgets) console.error(`  ${p}`);
  console.error('\nUpdate the key in scripts/ci/check-file-sizes.mjs to the new path, or remove it.');
  process.exit(1);
}

const offenders = [];
for (const f of files) {
  // A file tracked in the index but missing from the worktree (e.g. deleted-not-committed) is not
  // a size concern — skip it instead of crashing the whole report with a raw ENOENT.
  if (!existsSync(f)) continue;
  const lines = countLines(f);
  const budget = budgetFor(f);
  if (lines > budget) offenders.push({ f, lines, budget });
}

if (offenders.length > 0) {
  console.error('✗ file-size ratchet failed — these files exceed their line budget:\n');
  for (const o of offenders) {
    console.error(`  ${o.f}: ${o.lines} lines (budget ${o.budget})`);
  }
  console.error(
    '\nSplit the file (see docs/plans/completed/2026-06-11-architecture-consolidation-plan.md), or — if justified —\n' +
      'raise its budget in scripts/ci/check-file-sizes.mjs (a deliberate, reviewed change).',
  );
  process.exit(1);
}

// AGENTS.md is loaded into every agent session and Codex reads only its first 32 KiB (discussion #1206).
// Move detail to docs/dev-guide.md instead of raising this; lower it in the commit that shrinks the file.
// How a cut was checked for agent quality: docs/research/2026-11-24-agents-md-eval-process.md.
const AGENTS_MD_MAX_BYTES = 26_000;
const agentsBytes = readFileSync('AGENTS.md').length;
if (agentsBytes > AGENTS_MD_MAX_BYTES) {
  console.error(`✗ AGENTS.md is ${agentsBytes} bytes (budget ${AGENTS_MD_MAX_BYTES}); move detail to docs/dev-guide.md.`);
  process.exit(1);
}

console.log(`✓ file-size ratchet: all ${files.length} tracked source/test files within budget.`);
