# sapcli issue #67: migrate to public ADT ATC API

- Issue: https://github.com/jfilak/sapcli/issues/67
- State: Open (created 2022-04-22)
- Topic: ATC endpoint/API compatibility

## What sapcli surfaces
The project tracks migration to SAP's public ADT ATC API. This usually indicates pressure from API availability differences across releases/cloud landscapes.

## ARC-1 assessment

**ALREADY-HAVE** for ARC-1's supported on-premise ADT and BTP public CI routes. The two
contracts have distinct endpoint and completion evidence requirements.
[ATC implementation](../../../../src/adt/atc.ts), [BTP CI implementation](../../../../src/adt/ci-quality.ts),
[BTP qualification](../../../research/2026-08-17-btp-ci-atc-aunit-communication-apis.md).
