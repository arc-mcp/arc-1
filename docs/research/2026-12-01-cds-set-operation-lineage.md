# CDS set-operation lineage (COMPAT-10)

The spike used ARC-1 baseline `034184f397347a192cf08d8ab8266020428ea3b6`. The guard rejected
`TYPE=SELECT` in the SAP dependency graph before it could inspect any operand. This is separate
from caller SQL parsing and from the replacement catalog.

## Live ADT evidence

The active DDLS sources and SQL Dependency Analyzer graphs were read on SAP_BASIS **758 SP02**
over direct HTTPS Basic authentication and ABAP Environment **921 SP03** over direct developer
OAuth. The installed SAP VS Code ADT extension 1.2.1 bundles separate v1, v2 and v3 content handlers
in `SQLDependencyAnalyzerService`. SAP documents the analyzer as a view of SQL dependencies.
[SAP Dependency Analyzer](https://help.sap.com/docs/ABAP_PLATFORM_NEW/c238d694b825421f940829321ffa326a/bedc1723e35244e188c5a44a5f4f8340.html)

`GET /sap/bc/adt/ddic/ddl/dependencies/graphdata?ddlsourceName=<DDLS>&addMetrics=false` returned
HTTP 200 with `application/vnd.sap.adt.ddl.SQLDependencyModel.v3+xml` for these SAP demos on both
systems. Comparing the active DDLS with the graph gave the same operand tree and source identities
on both releases. ABAP Environment attached source positions to repository URIs.

| Demo DDLS | Operands observed in SAP's graph |
|---|---|
| `DEMO_CDS_UNION` | Flat `SELECT`, `UNION`, `UNION_ALL`; one each of `DEMO_JOIN1`, `DEMO_JOIN2`, `DEMO_JOIN3` |
| `DEMO_CDS_UNION_VE` | Nested `SELECT` and `UNION` under the left operand, then `UNION_ALL` on the right; the same three tables |
| `DEMO_CDS_UNION_NESTING_VE` | Both sides contain operand pairs; all four occurrences of `DEMO_DBTAB_CHILD` are represented |
| `DEMO_CDS_EXCEPT` | `SELECT` and `EXCEPT`, each with its own `SFLIGHT` node |
| `DEMO_CDS_INTERSECT` | `SELECT` reaches `SFLIGHT`; `INTERSECT` reaches `SPFLI` |

A disposable 758 view entity combined a left operand selecting `DEMO_CDS_SPFLI_ENTITY` and
joining `SCARR` with a right operand selecting `DEMO_CDS_INTERSECT`. The graph included the
join and the underlying sources of both nested views, including both INTERSECT operands.
The fixture uses the placeholder name `ZARC1_SET_DEMO`. The live object was deleted, then checked
with exact repository lookup and an active-source read returning HTTP 404. The other fixtures
contain only SAP demo metadata. The UNION captures are from 758, and the standalone EXCEPT and
INTERSECT captures are from 921.

The inspected 758 backend class `CL_DDLS_DEPENDENCY_VISITOR` corroborates both layouts. Its SELECT
visitor builds the classic UNION list. The set-operation visitor and its left/right handlers
build view-entity operand pairs, including grouped operands. The captured wrapper has no ADT
attributes, an empty `ENTITY_NAME` and `AC_STATE=NA`. Its `TYPE` and `RELATION` agree.
`NODE_NAME` is the display label, so `UNION_ALL` appears there as `UNION ALL`.

## Guard behavior

The parser checks each complete operand group and recurses into every operand. Only real source
nodes enter the lineage tree, so paths and alias matching continue to use repository, entity and
SQL view names. Structural nodes still consume the normal graph depth and node budgets. Unknown
kinds, empty operands and unrecognized layouts fail closed. Existing source checks handle the
resulting tree, including terminal-table replacement checks.

Local ARC-1 CLI reads on 758, with an active blocklist for an unrelated demo table, returned the
requested columns for all five demo definitions via `SAPQuery`. Both `TABLE_QUERY` and
`TABLE_CONTENTS` returned a demo row for `DEMO_CDS_INTERSECT`. Fixture replay through all three
entry points verifies denial before the application data POST when a nested source is blocked.

On ABAP Environment, the built ARC-1 handler parsed the live UNION, EXCEPT and INTERSECT
graphs. The required DDIC replacement-catalog request returned HTTP 400, so the guard denied
each read before sending the application query. The live 750 SP02 target lacked the sampled
SAP set-operation demos. The legacy element-info shape and SAP_BASIS 816 remain unverified.
