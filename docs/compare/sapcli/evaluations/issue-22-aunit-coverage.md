# sapcli issue #22: AUnit code coverage

- Issue: https://github.com/jfilak/sapcli/issues/22
- State: Closed (2023-08-03)
- Topic: Statement-level coverage retrieval from ADT

## What sapcli implemented
Coverage retrieval through ADT runtime trace coverage endpoints, including paging behavior, and output formatting suitable for CI consumption.

## ARC-1 assessment

**ALREADY-HAVE**. `SAPDiagnose unittest` with `coverage: true` returns the statement,
branch and procedure metrics in the measurement result. Extra CI serializers are tracked
separately under [FEAT-42](../../../../docs_page/roadmap.md#feat-42).
[Coverage parser](../../../../src/adt/aunit.ts), [handler](../../../../src/handlers/diagnose.ts).
