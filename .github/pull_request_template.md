<!-- Use a conventional title (fix:, feat:, docs:, chore:, …) and keep the PR to one coherent
change. Keep it a draft until it is ready for review. Small PRs need the least rework: the ones
that merged almost unchanged added about 170 lines (median). Fill the relevant fields; use N/A with a reason for the rest. Redact credentials,
tokens, cookies, private keys, and customer data from all examples and test evidence. -->

## Change

- Problem and resulting behavior:
- Related issue(s), dependent PRs, or required package versions: <!-- A feature (new tool action, object
  type, config option, auth path) needs an issue where the scope was agreed first: see CONTRIBUTING.md. -->
- Reproducer or example (before → after):

<!-- For SAP API changes, add supporting documentation or a sanitized discovery/response
excerpt alongside the ARC-1 run below. Never post raw traces, private URLs or customer code. -->

## Compatibility and scope

<!-- Mention relevant release/client limitations, configuration or default changes, and safety
or authorization impact. For tool changes, keep the public JSON schema, runtime schema, handler,
examples/docs, and applicable CLI behavior in sync; check batch inputs too when affected. -->

- Compatibility, user-facing updates, and remaining limitations:

## Validation

### Automated checks

- Commands and results (include failed, skipped, or not-run checks):

<!-- For bug fixes, add a regression test that fails before the fix and passes afterward where
practical. Exercise the relevant failure path as well as success; do not count skipped tests as
live coverage. Explain known unrelated failures rather than reporting an unqualified pass. -->

### Real-system testing

Before opening an external PR, even a draft, [test the changed path](https://github.com/arc-mcp/arc-1/blob/main/CONTRIBUTING.md#real-system-evidence).
For SAP changes, use your ARC-1 build on a real, authorized SAP test system. Without access,
start with an issue and arrange a co-tester. Retest after changes affecting the scenario.
Trusted same-repository drafts may use SAP CI. Link the run and specific passing case before review.

<!-- Replace the comments below. For changes independent of a live system (docs, CI, offline
tooling), write "N/A — <reason>" on the Status line and remove the remaining live fields.
Keep the automated checks above. Lack of access, mocks and skipped checks do not qualify. -->

- Status: <!-- Tested, N/A with reason, or pending SAP CI for an internal draft only -->
- Tested commit: <!-- git rev-parse HEAD from the build that ran -->
- Environment: <!-- SAP product, SAP_BASIS release/SP or cloud release, deployment/auth route,
  relevant flags and client/version. For other runtime changes, give the affected environment. -->
- Setup and steps: <!-- Minimal fixtures, permissions and exact sanitized tool + JSON or commands.
  Link a co-tester's evidence if applicable. Give the failing build/result for fixes above. -->
- Expected and observed result: <!-- Concrete values or redacted output. Check the right object,
  rows or target. Include a relevant negative case. HTTP 200 alone is insufficient. -->
- Cleanup and limits: <!-- For disposable writes, verify fresh read-back, active/inactive state,
  untouched data and lock release where relevant. Report leftovers, untested routes/releases
  and any changes since the tested commit. Never repeat a risky operation for evidence. -->

## Roadmap

<!-- Check docs_page/roadmap.md for every change, including fixes, docs, refactors, and research.
Add useful deferred work, narrow partially completed ideas, and remove completed items from both
the overview and details in this PR. Preserve links to closed PRs for unfinished ideas.
List the affected IDs and changes below, or write "No roadmap impact" after checking. -->

- [ ] Checked the [idea roadmap](https://github.com/arc-mcp/arc-1/blob/main/docs_page/roadmap.md) and updated it where needed.

## Before requesting review

<!-- Points not covered by the sections above that maintainers often had to change on contributed PRs
(AGENTS.md, "Contributing a Change"). Tick what applies; documentation-only PRs can skip the last one. -->

- [ ] No option, environment variable, retry, hint or release workaround beyond what the issue needs.
- [ ] `docs_page/tools.md` and related pages are updated where documented behavior changed.
- [ ] `npm run check:sizes` and the tool-definition snapshot test pass.
