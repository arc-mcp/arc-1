# sapcli issue #16: activation result parsing + force activation

- Issue: https://github.com/jfilak/sapcli/issues/16
- State: Closed (2020-02-12)
- Topic: Activation diagnostics parsing

## What sapcli implemented
Activation responses are parsed into actionable messages, including whether "force" activation is supported for a finding.

## ARC-1 assessment

**PARTIAL**. ARC-1 already parses activation results and reports dependency, syntax and
transport issues. A direct equivalent of sapcli's force-supported metadata remains unverified.
[Activation](../../../../src/handlers/activate.ts), [activation parsing](../../../../src/adt/devtools.ts).
