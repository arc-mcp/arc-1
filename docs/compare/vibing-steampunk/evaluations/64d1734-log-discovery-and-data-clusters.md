# Dump-to-log discovery and typed data clusters

- **Priority**: Medium
- **Sources**: [`db863e4`](https://github.com/oisee/vibing-steampunk/commit/db863e4), [`663a1f1`](https://github.com/oisee/vibing-steampunk/commit/663a1f1), [`c2ec5cc`](https://github.com/oisee/vibing-steampunk/commit/c2ec5cc), [`64d1734`](https://github.com/oisee/vibing-steampunk/commit/64d1734), [`18ee30a`](https://github.com/oisee/vibing-steampunk/commit/18ee30a), [`5363b2b`](https://github.com/oisee/vibing-steampunk/commit/5363b2b), [`fb181bf`](https://github.com/oisee/vibing-steampunk/commit/fb181bf), [`04f3a29`](https://github.com/oisee/vibing-steampunk/commit/04f3a29)
- **ARC-1 component**: SAPDiagnose, SAPQuery and stored text

## Upstream behavior

v2.43.0 groups ST22 failures and ranks candidate application logs. v2.55–v2.57 decode BALDAT/INDX/STXL and add named layouts, extended cluster formats and more complete ST22 sections.

## ARC-1 on main

[ARC-1 diagnostics](../../../../src/adt/diagnostics.ts) read dump detail. [SAPQuery application_log](../../../../src/handlers/application-log.ts) reads by exact log number via native OData; [stored-text code](../../../../src/adt/stored-text/) decodes bounded, exact-key SAPscript text.

## Assessment and decision

PARTIAL. Use [FEAT-88](../../../../docs_page/roadmap.md#feat-88) for native discovery and [FEAT-89](../../../../docs_page/roadmap.md#feat-89) for additional typed cases. Preserve restricted-user authorization and allocation budgets.
