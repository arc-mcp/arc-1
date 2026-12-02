# abapGit package loop and cloud overwrite selection

- **Priority**: Medium for comparison.
- **Source**: [fa1a694](https://github.com/fr0ster/mcp-abap-adt/commit/fa1a694), authored 2026-11-23; [PR #374](https://github.com/fr0ster/mcp-abap-adt/pull/374), released in [v24.2.0](https://github.com/fr0ster/mcp-abap-adt/releases/tag/v24.2.0) on 2026-11-26 UTC.
- **ARC-1 component**: [SAPGit](../../../../src/handlers/git.ts), [ADT abapGit](../../../../src/adt/abapgit.ts).

The upstream flow covers repository reads, linking, unlinking, checking, staging, pulling and pushing as supported on each backend. Cloud pull has a separately validated overwrite selection and on-premises link/pull/push support background execution. Its documented policy refuses import when package or request allowlists are active. [Workflow and deployment evidence](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/README.md#abapgit-the-git-loop-on-a-package) · [Restrictions](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/docs/user-guide/ACCESS_RESTRICTIONS.md#abapgit).

ARC-1 already performs conservative list, check, stage, clone, pull, push and unlink with package and Git authorization. Its `push` selects staging objects and deliberately reports that remote commit confirmation is incomplete. An overwrite selector for cloud pull and background abapGit job handles are separate capabilities. Existing [FEAT-22](../../../../docs_page/roadmap.md#feat-22) is scoped to safe gCTS mutations.

**Decision**: PARTIAL. Keep existing admission checks and verified result semantics. Revisit selective cloud import only with a caller need, a verified native contract and clear package/transport postconditions.
