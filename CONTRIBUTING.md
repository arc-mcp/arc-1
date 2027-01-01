# Contributing to ARC-1

**Test the change before opening an external PR, including a draft.** If it affects SAP behavior, show
what your build did on a real SAP test system. You own the first run, corrections and retests,
including for AI-assisted contributions. The [same rules apply to coding agents](AGENTS.md#contributing-a-change).

- **Have a bug or idea?** Use the [issue forms](https://github.com/arc-mcp/arc-1/issues/new/choose).
  Describe one problem, what you observed and how to reproduce it. Mark unknowns and hypotheses.
  You can report an issue without SAP access or a fix. Never repeat a risky operation to file a report.
- **Adding a tool action, object type, config option or auth path?** Wait for explicit maintainer
  agreement on scope in the issue before coding. A reproduced bug fix can go straight to a tested PR.
- **No suitable system?** Describe the scenario in an issue and find an authorized co-tester.
  Share a pinned commit with them for independent review before they build and test in their
  own environment. Include that commit and their redacted observations in your PR. Never share
  credentials. Project maintainers review external code only through a PR. They do not follow
  fork branch links in issues.
- Report suspected vulnerabilities privately through [SECURITY.md](SECURITY.md).

## Real-system evidence

Keep each PR to one behavior. Add regression tests and update the affected docs. In the
[PR template](.github/pull_request_template.md), give another developer enough to repeat the
smallest meaningful test on their own system.

| What changed? | Evidence to include |
| --- | --- |
| SAP requests, response handling, reads, writes, permissions, cache or routing | Run the changed path through ARC-1 on at least one authorized non-production SAP system where the scenario applies. A release workaround needs the affected release. |
| Other runtime behavior, such as a startup failure before SAP is reached | Exercise the actual build in the affected environment and show the result at that boundary. |
| No live system dependency, such as docs, CI or offline tooling | Give a reason for `N/A` and the local checks you ran. Lack of access does not qualify. |

**Internal drafts only.** A trusted branch in this repository may open a draft to run
[SAP CI](.github/workflows/test.yml). Before requesting review, link the run for the current
revision, name the specific integration or E2E case and document its result below. If the
job or case skipped, failed or missed the changed path, the author still owes a successful run.
This exception never applies to fork submissions.

1. **Identify the build.** Record the commit you built and ran, SAP product and SAP_BASIS
   release/SP (or cloud release), deployment, auth route and relevant settings. Include client
   and version if they matter. Rebuild and restart after changes. Check which server the client uses.
2. **Make the case repeatable.** Describe the starting state, minimal synthetic data, permissions
   and exact tool name plus JSON or commands in order. For a fix, include the failing version and
   previous result from a safe comparison or an existing report. For a feature, give the expected
   outcome. Use the affected client or HTTP route for client, identity or multi-target behavior.
3. **Show what happened.** Compare expected and actual output with a short redacted excerpt or
   concrete values. Confirm the right object, rows or target. Check a meaningful refusal or
   negative case where relevant. A passing mock, skipped suite, isolated ADT call or HTTP 200
   alone cannot show that ARC-1 produced the right result.
4. **For writes**, use disposable objects in a permitted test package. Read back fresh state
   and check the intended version and untouched content. If activation is part of the change,
   run `SAPActivate` on the test object and confirm the active version. Check lock release on
   relevant failures and report cleanup or leftovers. Never repeat a risky operation or release
   a transport just to collect evidence.
5. **State limits.** One representative system is enough. List untested releases and routes.
   If a push changes the behavior, rebuild, retest and update the PR. For unrelated edits,
   keep the tested commit and explain what changed since.

See the [read-only example](docs_page/local-development.md#reproduce-a-change-from-source).
Use consistent placeholders for private values. Omit hosts, identities, credentials, cookies,
tokens, service keys, customer source and business data. Never post raw traces or environment dumps.

## What to expect on a fork PR

The [review workflow](docs/external-pr-review.md#what-runs-on-github) inventories changes without
running fork code. Maintainers may use a private AI-assisted review and verify findings before
sharing feedback. CI approval and independent verification stay with maintainers. After review,
maintainers independently reproduce SAP changes on a separately cleared build.

Missing, failed or outdated evidence pauses review. Update the same PR with fixes and results.
An unverified PR may be returned to draft or closed until there is a reproducible case.
If you disagree with a finding, a short explanation or a test helps us check it.
