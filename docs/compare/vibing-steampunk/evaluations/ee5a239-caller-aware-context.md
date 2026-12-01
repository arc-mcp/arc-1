# Callers, load graph and smaller dependency contracts

- **Priority**: Medium
- **Sources**: [`ee5a239`](https://github.com/oisee/vibing-steampunk/commit/ee5a239), [`533eb51`](https://github.com/oisee/vibing-steampunk/commit/533eb51), [`d710ceb`](https://github.com/oisee/vibing-steampunk/commit/d710ceb), [`4203ca9`](https://github.com/oisee/vibing-steampunk/commit/4203ca9), [`370b478`](https://github.com/oisee/vibing-steampunk/commit/370b478)
- **ARC-1 component**: SAPContext and SAPNavigate

## Upstream behavior

v2.47.0 adds load graph and inactive reference selection. v2.50.0 annotates the compressed read with caller evidence and narrows dependency contracts to actually referenced members.

## ARC-1 on main

[ARC-1 relations](../../../../src/adt/repository-relations.ts) use native relation evidence where the endpoint is available. [SAPContext](../../../../src/context/compressor.ts) builds budgeted source and dependency summaries. [FEAT-79](../../../../docs_page/roadmap.md#feat-79) already tracks additional context evidence.

## Assessment and decision

PARTIAL. Assess compact call examples in specific dependency work. VSP uses separate ADT and SQL evidence sources, so static relationships and observed calls have different coverage.
