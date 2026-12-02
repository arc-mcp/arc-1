# sapcli issue #41: package create with explicit transport request

- Issue: https://github.com/jfilak/sapcli/issues/41
- State: Closed (2021-02-12)
- Topic: DEVC create transport control (`corrNr`)

## What sapcli implemented
Package creation accepts an explicit transport request so automation does not spawn a fresh request per package.

## ARC-1 assessment

**ALREADY-HAVE**. `SAPManage create_package` accepts a transport and propagates it to
native package creation with package and transport controls.
[Package handler](../../../../src/handlers/manage.ts).
