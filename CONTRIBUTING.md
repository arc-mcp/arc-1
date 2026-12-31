# Contributing to ARC-1

Thank you for helping. The rules are short and live in one place so that people and coding agents read the
same text: [AGENTS.md — Contributing a Change](AGENTS.md#contributing-a-change).

In brief:

- **New public surface** (a tool action, object type, config option or auth path): open an issue and wait for a maintainer reply before building. A fix for a reproduced bug can go straight to a PR.
- **PRs:** one behavior, small, with tests and updated docs. State which SAP releases you tested.
- **Issues:** use the forms, one problem per issue, with the tool call, the error and exact versions. Issues are public: replace credentials, host names, customer source and business data with placeholders.
- **Security reports** go through [SECURITY.md](SECURITY.md), not a public issue.

## What to expect on a fork PR

When you open a PR into `main`, even as a draft, or push an update, our
[review workflow](docs/external-pr-review.md#what-runs-on-github) checks the changed files without running your code.
Maintainers may use a private AI-assisted review and verify the findings before sharing feedback.
The example in the Actions summary is optional. If you have covered it, no reply is needed.
If you disagree with a review, a short explanation or a test helps us check the finding.
Leave “For maintainers”, CI approvals and any SAP checks you cannot run to us.
Never post raw traces, credentials or customer data.
