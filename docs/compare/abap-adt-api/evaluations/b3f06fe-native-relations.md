# Native ADT object-relations primitives

**Priority**: Medium
**Source**: [`b3f06fe`, 2026-11-21](https://github.com/marcellourbani/abap-adt-api/commit/b3f06fe), [`86bf0ad`, 2026-11-29](https://github.com/marcellourbani/abap-adt-api/commit/86bf0ad), v10.1.0
**ARC-1 component**: `src/adt/repository-relations.ts`, [experimental live relations](../../../../docs_page/live-relations.md)

## What the library added

The new client methods read relation capabilities and submit native relation-network, relation-reference and object-set requests. The library presents graph relationships, references between a pair of objects and set-comparison results as separate responses.

## ARC-1 current state

ARC-1 has native, bounded incoming and outgoing relationship traversal under experimental `SAPNavigate.relations`. It qualifies object kinds, validates the requested root and reports evidence by context. [Tool scope and coverage](../../../../docs_page/live-relations.md)

## Assessment and decision

**PARTIAL**. The library provides endpoint references for pairwise location and set comparison beyond ARC-1's published action. Keep the current network scope. Revisit individual primitives if a supported system returns stable, useful evidence that the existing relation and bounded where-used workflows cannot provide.
