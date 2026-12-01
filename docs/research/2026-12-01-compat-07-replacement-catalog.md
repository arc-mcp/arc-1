# COMPAT-07: CDS view-entity replacement catalog evidence

Read-only checks on 2026-12-01 used ARC-1 1.11.0 at
`034184f397347a192cf08d8ab8266020428ea3b6`. The catalog was readable through direct HTTPS ADT
with Basic authentication on SAP_BASIS 758 SP02 and 816 SP01.

## What SAP stores

An inventory of active rows with a nonblank replacement reference returned two rows on each
system. Both had `TABCLASS=TRANSP` and an empty `VIEWREF_ERR`.

```sql
SELECT TABNAME, TABCLASS, VIEWREF, VIEWREF_ERR
  FROM DD02L
  WHERE AS4LOCAL = 'A' AND TABCLASS = 'TRANSP' AND VIEWREF <> ' '
  ORDER BY TABNAME
```

| Transparent table | `DD02L.VIEWREF` | Active `DDLDEPENDENCY` match by `OBJECTNAME` | `DDLNAME` |
| --- | --- | --- | --- |
| `DEMO_SUMDIST` | `DEMO_CDS_SUDI` | `VIEW` | `DEMO_CDS_SUMDIST` |
| `SADL_V_PROXY` | `SADL_V_SFLIGHT` | `VIEW` | `SADL_V_CDS_SFLIGHT` |

Both systems returned the following active rows when inspected by `DDLNAME`.

| `DDLNAME` | `OBJECTTYPE` | `OBJECTNAME` |
| --- | --- | --- |
| `DEMO_CDS_SUMDIST` | `VIEW` | `DEMO_CDS_SUDI` |
| `DEMO_CDS_SUMDIST` | `STOB` | `DEMO_CDS_SUMDIST` |
| `DEMO_CDS_SPFLI_ENTITY` | `STOB` | `DEMO_CDS_SPFLI_ENTITY` |

Both CDS forms have a `STOB` row. A view-entity mapping needs independent proof of the target kind.
The classic table's ADT source annotation
names the entity `DEMO_CDS_SUMDIST`, while the persisted `VIEWREF` names its generated SQL view.
The live ADT dependency graph identifies both as root aliases and expands to `SCARR` and `SPFLI`.
The direct view-entity control has graph kind `CDS_VIEW_ENTITY`, the single root alias
`DEMO_CDS_SPFLI_ENTITY`, and the leaf `SPFLI`. That entity had no active table reference in the census.

SAP's `CL_DD_PREP_VIEWREF_USAGE_ACT->_GET_VIEW_NAMES` on both releases uses the `STOB` name
when the DDLS has no `VIEW` name and uses the SQL view name when present. On 816 SP01,
`CL_DD_MA_POST_PROC_REPLACD_OBJ->_GET_REPLACED_OBJECTS` matches replacement names against
active `DD02L.VIEWREF`. These internal activation paths corroborate the two naming forms.
The installed SAP ADT for VS Code 1.2.1 query service exposes the freestyle data-preview operation
used for the catalog checks. [SAP Help describes replacement-object read redirection and the customer-system restrictions on assigning replacements.](https://help.sap.com/docs/ABAP_PLATFORM_NEW/ec1c9c8191b74de98feb94001a95dd76/1201f8d4b3e54e6abe111f9f96f19c99.html)

## Baseline and remaining proof

On 758 SP02 and 816 SP01 the current `VIEW` join resolves the classic replacements. Adding
`STOB` to an exploratory join still returned the classic `VIEW` match for `DEMO_SUMDIST`.
Through the built CLI's `SAPQuery` with `maxRows=1`, reading `CARRNAME` from `DEMO_SUMDIST`
and `CARRID` from `DEMO_CDS_SPFLI_ENTITY` succeeded with an unrelated blocklist entry.
The classic table query returned `DATA_SOURCE_BLOCKED` when its `VIEWREF`, DDLS or `SPFLI`
leaf was blocked individually. The direct view-entity query was also blocked on `SPFLI`.

The 750 SP02 direct HTTPS Basic route returned HTTP 404 for the freestyle catalog request. The
ABAP Environment route (921 SP03, named-user OAuth bearer) returned HTTP 400 for the join
and for individual freestyle reads of `DD02L` and `DDLDEPENDENCY`. Fixture availability on
these two routes and behavior under principal propagation remain unverified.

Before expanding the mapper, capture a transparent table with an active nonblank `VIEWREF`
that identifies a CDS view entity. Correlate that reference with its active `STOB` row and
the graph's root identity and kind. Regression coverage should deny missing or ambiguous
catalog identities and graph mismatches, and exercise the reference, DDLS alias and terminal-table
blocks through the existing query entry point.
