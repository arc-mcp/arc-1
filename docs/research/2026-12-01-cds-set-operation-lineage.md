# CDS set-operation lineage (COMPAT-10)

Before this change the guard rejected `TYPE=SELECT` in the SAP dependency graph before it could
inspect any operand. This is separate from caller SQL parsing and from the replacement catalog.

## Live ADT evidence

The active DDLS sources and SQL Dependency Analyzer graphs were read on SAP_BASIS **758 SP02** and
**816 SP01** over direct HTTPS Basic authentication and ABAP Environment **921 SP03** over direct
developer OAuth. The installed SAP VS Code ADT extension 1.2.1 bundles separate v1, v2 and v3 content handlers
in `SQLDependencyAnalyzerService`. SAP documents the analyzer as a view of SQL dependencies.
[SAP Dependency Analyzer](https://help.sap.com/docs/ABAP_PLATFORM_NEW/c238d694b825421f940829321ffa326a/bedc1723e35244e188c5a44a5f4f8340.html)

`GET /sap/bc/adt/ddic/ddl/dependencies/graphdata?ddlsourceName=<DDLS>&addMetrics=false` returned
HTTP 200 with `application/vnd.sap.adt.ddl.SQLDependencyModel.v3+xml` for these SAP demos on all
three systems. Comparing the active DDLS with the graph gave the same operand tree and source
identities. Repository URI positions varied by release.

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
with exact repository lookup and an active-source read returning HTTP 404. The standard UNION
fixtures are from 758, and the standalone EXCEPT and INTERSECT fixtures are from 921.

On **750 SP02**, the newer demo definitions listed above were absent. A disposable classic CDS view over
`SCARR`, `SPFLI` and `SFLIGHT` supplied the legacy capture. The v3 request returned HTTP 406.
The same graph endpoint without `addMetrics` returned HTTP 200 with
`application/vnd.sap.adt.elementinfo+xml`. It showed flat `SELECT`, `UNION` and `UNION_ALL`
operands with all three source tables. Its anonymous operands omit `AC_STATE`. The legacy fixture
uses the placeholders `ZARC1_SET_LEGACY_DEMO` and `ZARC1SETLEGACY`. The DDLS and generated SQL view
were confirmed absent by exact repository lookup after deletion, and the active-source read returned
HTTP 404.

On the same 750 release, the independent review also checked SAP's shipped classic UNION ALL,
`ACMTST_DDL_SO_UNION_BPA`. SAP advertised element-info in its 406 response to the v3 request.
The HTTP client retried on the same URL with `addMetrics=false` and received a legacy graph
with both source tables. The policy therefore cannot infer the format from the media type it
requested, so it validates each operand by its own shape.

The shipped entity `ACMTST_CDSV_UN` also exposed a separate source-resolution limit. On 750 SP02,
exact repository search returned an `STOB/DO` hit with a legacy `vit/wb` URI.
`resolveDirectSource` could not establish its differently named active DDLS,
`ACMTST_DDL_SO_UNION_BPA`. The guarded read returned `DATA_LINEAGE_UNRESOLVED` before requesting
the graph. `SAPQuery`, `TABLE_QUERY` and `TABLE_CONTENTS` share this identity check. The direct
DDLS graph read above confirmed both expected sources. A general legacy mapper needs separate
qualification against SAP metadata that proves a unique, active entity-to-DDLS relationship.

The inspected 758 backend class `CL_DDLS_DEPENDENCY_VISITOR` corroborates both layouts. Its SELECT
visitor builds the classic UNION list. The set-operation visitor and its left/right handlers
build view-entity operand pairs, including grouped operands. The captured wrapper has no ADT
attributes, an empty `ENTITY_NAME` and `AC_STATE=NA`. Its `TYPE` and `RELATION` agree.
`NODE_NAME` is the display label, so `UNION_ALL` appears there as `UNION ALL`. The legacy wrapper
has the same four properties without `AC_STATE`. Either shape is accepted, and every operand's
sources are traversed in both.

## Guard behavior

The parser checks each complete operand group and recurses into every operand. Only real source
nodes enter the lineage tree, so paths and alias matching continue to use repository, entity and
SQL view names. Structural nodes still consume the normal graph depth and node budgets. Unknown
kinds, empty operands and unrecognized layouts fail closed. Existing source checks handle the
resulting tree, including terminal-table replacement checks.

On 750 and on ABAP Environment 921 the replacement-catalog read is unavailable on the tested
routes, so the guard parses these graphs and then denies before the application query. Principal
propagation remains unverified.

## Remaining unsupported shape

One other anonymous wrapper exists and stays denied ([COMPAT-26](../../docs_page/roadmap.md#compat-26)).
On 758 SP02 and 816 SP01 the shipped classic view `/SSB/CORE_DD_TILE` left-outer-joins a view and
reads through that view's associations. SAP's graph groups the joined view and the association
targets under one node with `TYPE=RESULT`, `RELATION=LEFT_OUTER_JOIN`, `NODE_NAME=RESULT`, an empty
`ENTITY_NAME` and `AC_STATE=NA`. The guard reports `unsupported kind RESULT`. It was the only such
graph among 57 shipped 758 views whose source mentions a set operator.
