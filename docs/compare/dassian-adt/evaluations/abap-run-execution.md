# Evaluation: abap_run

**Priority** Outside core scope

**Source** [Dassian RunHandlers at `9da9e31b`](https://github.com/DassianInc/dassian-adt/blob/9da9e31b/src/handlers/RunHandlers.ts)

**ARC-1 component** [ADR-0009](../../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md)

## What they did

Dassian accepts ABAP source, runs it in a temporary backend class, returns output and attempts
cleanup. Its helper also supports portions of the transport and DDIC workflows. Its May 2
[`5632a0f`](https://github.com/DassianInc/dassian-adt/commit/5632a0f) adds paging for execution
output. Its September 4 [technical debt note](https://github.com/DassianInc/dassian-adt/commit/2a75da5)
identifies verification limits for generated ABAP.

## Assessment and decision

**NOT-PLANNED.** Generic report/class execution, RFC and installed or temporary helper ABAP remain
outside ARC-1 core. Existing native ADT workflows and separately authorized extension surfaces are
described in [ADR-0009](../../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md).
