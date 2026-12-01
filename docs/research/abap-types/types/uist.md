# UIST/TOP — Launchpad Space Template

Authenticated discovery advertised category `uisttop` at
`/sap/bc/adt/fiori/uisttop` on SAP_BASIS 816 SP01 and BTP ABAP Environment 2611
(SAP_BASIS and SAP_CLOUD 921 SP03). The category was absent for the tested
identities on 750 SP02 and 758 SP02. The installed SAP ADT 3.62.1 generic object
types bundle registers `UIST/TOP` with that category.

Metadata GET and create use `application/vnd.sap.adt.blues.v2+xml`.
A create POST returned 201 using `adtcore:type="UIST/TOP"` and additional
creation properties with `{"title":"Example space"}`. The wizard's
`/$new/schema` answered with `framework=newObjectTypes.v1` and required a
title of at most 100 characters. The full source schema is at `/$schema`
with `framework=objectTypes.v1`. Object names use lower case in the qualified
HTTP paths. `/source/main` reads and writes complete AFF JSON. The ordered
`pages` array contains entries such as `{"name":"ZEXAMPLE_PAGE"}`.

The create and locked source save left an inactive draft. An explicit active
GET can substitute that draft when no active version exists. Require the
requested version in the blues metadata before returning the source. After
explicit activation, a fresh active read showed the new page order.

On both targets, SAP saved a draft with a missing page but rejected activation.
The prior active definition stayed unchanged. Candidate checks distinguished
missing page (`/UI2/UIST_CHECK 108`), duplicate page (109) and a referenced
page with an inactive version (115, warning). A source PUT with an exact
duplicate also produced a backend failure on both tested targets. Read-only
candidate checks on both systems classified a name with an extra trailing
ASCII space as the same page (109) and a lowercase spelling as a different,
missing page (108). ARC-1 compares names without trailing ASCII spaces before
a write and passes the original source through unchanged.

On 816 the dedicated Workbench task contained the exact `R3TR UIST` entry.
The BTP test used a disposable local `cloudDevelopment` package without
recording. Deletion passed SAP's check and a fresh metadata GET returned 404.
The space was removed before its two disposable pages.

[Scope and acceptance evidence](https://github.com/arc-mcp/arc-1/issues/1325)
