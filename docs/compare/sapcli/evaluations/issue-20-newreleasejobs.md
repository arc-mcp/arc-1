# sapcli issue #20: CTS release via `newreleasejobs`

- Issue: https://github.com/jfilak/sapcli/issues/20
- State: Closed (2019-12-19)
- Topic: Transport release endpoint compatibility

## What sapcli implemented
Release flow aligned to ADT release job semantics for task/request release.

## ARC-1 assessment

**ALREADY-HAVE**. ARC-1 submits the native `newreleasejobs` request, parses the returned
reports, and checks the final request or task state.
[Transport implementation](../../../../src/adt/transport.ts),
[Transport release guide](../../../dev-guide.md#surface-saptransport-release-check-report-433).
