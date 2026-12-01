# Syntax-check caller-supplied snippets

- **Priority**: Medium
- **Sources**: [`38876f2`](https://github.com/oisee/vibing-steampunk/commit/38876f2)
- **ARC-1 component**: SAPDiagnose syntax and SAPWrite preflight

## Upstream behavior

v2.59.0 adds a syntax-only route for caller-supplied code without running a program.

## ARC-1 on main

[SAPDiagnose syntax](../../../../src/handlers/syntax.ts) accepts stored object targets and bounded batches. [SAPWrite surgery](../../../../src/handlers/write/class-surgery.ts) checks candidate source under an existing object’s edit flow.

## Assessment and decision

GAP. Retain the current stored-object surface unless a concrete caller workflow justifies a new target-bound request contract. [FEAT-69](../../../../docs_page/roadmap.md#feat-69) concerns stored-object batches and does not promise snippet support.
