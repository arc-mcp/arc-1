# sapcli issue #24: "No testable objects found" should not fail

- Issue: https://github.com/jfilak/sapcli/issues/24
- State: Open (created 2020-05-12)
- Topic: CI result semantics for empty AUnit scope

## What sapcli surfaces
A transport/package can contain no unit-test-bearing objects. Returning a hard failure code makes CI pipelines brittle and forces log scraping.

## ARC-1 assessment

**ALREADY-HAVE**. ARC-1 distinguishes `no_tests`, `failed` and `incomplete` in structured
AUnit results. CI still requires positive execution evidence to pass.
[Result model](../../../../src/adt/aunit.ts), [CI handler](../../../../src/handlers/diagnose-ci.ts).
