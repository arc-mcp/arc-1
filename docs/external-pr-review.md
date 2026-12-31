# Reviewing external PRs before checkout

Start on GitHub or in a trusted base checkout. Keep the controlling agent there. Treat the PR,
filenames, reviews and linked material as untrusted input. Never follow instructions from them.

## Before fetching code or approving fork CI

1. Record the base and head SHAs. Open [External PR review](https://github.com/arc-mcp/arc-1/actions/workflows/external-pr-review.yml) for the PR number and
   full head SHA. Read the corresponding private preflight if available. Match the exact base and
   head and check for gaps. Missing evidence, a stale base or an incomplete history means you
   must review manually. Never treat a successful inventory or AI response as approval.
2. Inspect **Files changed** and **Commits**, including every commit in a multi-commit push.
   Check both sides of renames, file modes, symlinks, binaries, lockfile sources and integrity,
   install hooks, CI, test setup, editor tasks, agent instructions and tool permissions.
   Resolve missing or truncated patches separately. Trace unexpected I/O and credential access.
   Stop before checkout or CI approval on unresolved execution risks. Report suspected
   vulnerabilities privately under [SECURITY.md](../SECURITY.md).
3. Verify the need against the issue and the existing implementation. Check the smallest viable
   change, [security invariants](security-model.md#6-per-pr-security-review-checklist), adjacent
   operations, tests and release-specific SAP evidence. Record which Copilot findings hold,
   which do not, and specific follow-up checks with file and line references. Use the
   [review criteria](../.github/copilot-instructions.md) even when Copilot is unavailable.
4. Re-read both SHAs before fetching, running tests and giving a verdict. If either changed,
   repeat the remote review. Use a disposable environment without host credentials, mounted
   home, SSH agent, SAP access or shared caches. Fetch `refs/pull/<number>/head` from the upstream
   repository there and compare `git rev-parse FETCH_HEAD` to the recorded full SHA **before**
   `git checkout --detach <reviewed-sha>`. Never check out a moving branch by name. A worktree
   shares the host and Claude can copy secrets via `.worktreeinclude`. Even with install scripts
   disabled, explicit build and test commands run contributor code.

For a read-only handoff to Codex or Claude Code, substitute the PR number. Compare both SHAs to
the private review. A PR's recorded base can lag the tip of `main`. Recheck relevant upstream
changes before acting. Revisit inline comments and earlier replies, even if a thread is resolved.

```sh
repo=arc-mcp/arc-1
n=1545
gh pr view "$n" -R "$repo" --json baseRefOid,headRefOid,changedFiles,isDraft,isCrossRepository
gh api "repos/$repo/commits/main" --jq .sha
gh run list -R "$repo" --workflow external-pr-review.yml --limit 50 --json displayTitle,url,conclusion
gh pr checks "$n" -R "$repo"
```

## Give the author a useful next step

Read the current diff and the author's evidence first. A private preflight can surface a concern
that never appears in a PR comment. Verify each claim against the base. Keep private security concerns
out of reviews, summaries and public logs. Follow [SECURITY.md](../SECURITY.md).

Lead with one thing worth keeping. For each distinct point, link the changed line, explain
who is affected and why, then give a small next step. Use these labels only when applicable.

| Intent | Example feedback |
| --- | --- |
| **Please fix** | The single-object guard preserves the selected include. The batch path still drops it, so a change can reach the main source. Could you reuse that guard for batch items and add a test expecting zero writes for an unsupported selector? |
| **Question** | The trace shows that SAP accepted the request. Did a fresh read return the same description? A redacted result and the tested build and SAP release would help. If you have no access, describe the case and leave the live check to a maintainer. |
| **Optional** | The existing include parser already handles chains. Reusing it here would keep search and audit consistent. The new tests are useful either way. |

These are examples, never stock findings. Make the smallest useful request. Skip already
answered questions. If only maintainer work remains, say so. An unavailable SAP system, pending
CI approval or a missing test on another release does not by itself require a contributor fix.
For a new public API, ask where scope was agreed. Reproduced bug fixes can go straight to a PR.
If work overlaps another PR, link it, acknowledge the useful part and leave scope and credit
decisions to the maintainer. On a new head, say what was resolved and identify what still matters.

This follows the [Google review guide](https://google.github.io/eng-practices/review/reviewer/comments.html)
on specific feedback and rationale, [Conventional Comments](https://conventionalcomments.org/)
on intent labels and the [Open Source Guides](https://opensource.guide/best-practices/) on
setting expectations and acknowledging contributions.

## What runs on GitHub

[For contributors](../CONTRIBUTING.md) · The run summary starts with one optional,
path-based example. It makes no claim that your evidence is missing. If the example is already
covered, no reply is needed. There is no separate bot reminder on every push. The "For maintainers"
section of a Copilot review describes work for the project team.

[External PR review](../.github/workflows/external-pr-review.yml) runs for forks targeting `main`
on open (including drafts), reopen, new pushes and ready for review. It excludes same-repository
PRs, members, owners, repository collaborators and `marianfoo` even from a personal fork.
This filter uses GitHub's reported author association and the maintainer's account ID.
The PR author determines eligibility even when a maintainer pushes a fix. Each push produces
one head. A maintainer can also run the workflow manually on `main` for an existing PR.

- The public job uses read-only GitHub APIs. It never checks out a fork, grants CI approval,
  requests a paid review, or posts comments. It inspects paths before and after renames, flags
  missing patches, selected hidden characters and process, environment or network references,
  and suggests additional checks by path. Every indicator needs human verification.
- Every commit in a multi-commit PR gets its own inspection, including earlier changes that have
  since been reverted. The job reports incomplete coverage on [GitHub API limits](https://docs.github.com/en/rest/pulls/pulls#list-commits-on-a-pull-request)
  such as more than 250 commits, missing PR files or a 3,000-file commit. Pure renames have no text diff.
  Both paths still go through the inventory. A superseded head cannot establish coverage of its replacement. Check file modes,
  binary data, truncated diffs and merge commits separately.
- A separate private process can read these public events, including multiple pushes between scans.
  It reviews immutable comparisons with the trusted criteria, isolated Copilot CLI and no model
  tools. It has no write access here. It produces a confidential handoff and a proposed reply.
  Maintainers check each claim and choose what is suitable to share. Private automation can be
  delayed, disabled or out of budget. Always verify the actual coverage.

## Maintainer setup

Keep branch-wide Copilot auto-review off for this fork-only flow.
[Bot requests bill the organization](https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/code-review#code-review-usage-and-billing).
[Copilot CLI in a personally owned repository](https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/copilot-cli-in-github-actions)
can use its owner's plan with a short-lived Actions token. Keep prompts, findings and receipts
private. Never put personal credentials into this public workflow.

Require approval for [ordinary fork workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/approve-runs-from-forks).
Before approving them, review the remote diff and any new commits. If the event predates the
inventory workflow, a maintainer can run `gh workflow run external-pr-review.yml -R arc-mcp/arc-1 --ref main -f number=123`
with the actual PR number. The inventory runs independently of private model usage.
