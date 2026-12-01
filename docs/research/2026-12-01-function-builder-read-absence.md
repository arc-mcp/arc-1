# Missing repository objects in Function Builder and related reads

Read-only qualification on 1 December 2026, from ARC-1 baseline `034184f397`. Three on-premise
lab systems identified themselves through `/sap/bc/adt/system/components` as SAP_BASIS 750 SP02,
758 SP02 and 816 SP01. Each request used direct HTTPS and HTTP Basic with the same SAP identity
for source, metadata and quick search on that system. Exact searches returned zero hits for the
five reserved absent names on each system. The checks created and deleted no objects.

| Family | 750 SP02 | 758 SP02 and 816 SP01 |
| --- | --- | --- |
| FUGR | The dedicated structure route returned 404 for both the absent name and an existing group. The generic project explorer returned an empty tree for the absent name and a populated tree for the existing group. Expanded source already returned a native 404 for the absent name. | The dedicated structure returned 422 `ExceptionUnprocessableEntity`, T100 `00/001`, with V1 `Function group  not found` for the absent name. An existing group returned 200. An existing function module used as the group name returned the same 422 and was identified by quick search. In German, V1 was `Function Group  not found`. |
| FUNC | The absent module gave source HTTP 500 `ExceptionInternalServerError` without structured details, and metadata HTTP 404 `ExceptionResourceNotFound` with a localized absence message and no T100 properties. | The absent module gave source HTTP 500 with exception type `FUNCTION` and T100 `SY/530`. Metadata returned HTTP 404 `ExceptionResourceNotFound`, `FL/110` and the requested module name in V1 in both tested languages. The active and inactive source reads of an existing module both returned 200. |
| DDLX | Discovery did not advertise the collection. A name from the newer-release controls and the absent name both gave route-level 404, and typed search found no local example. | Source and metadata for the absent extension returned 404 `ExceptionResourceNotFound`, `SWB_TOOL/027` (object database read failure). Existing metadata and source both returned 200. |
| SKTD | Discovery did not advertise the collection. A name from the newer-release controls and the absent name both gave route-level 404, and typed search found no local example. | The absent document returned 404 `ExceptionResourceNotFound`, `SWB_TOOL/025` (object database import failure). The document control returned 200. |
| ENHO | An existing BAdI resolved to the advertised legacy XH route and read successfully. The XHB route returned a route-level 404 for the absent name. | The existing BAdI resolved to XHB and read successfully on both systems. On 758, absent-name subtype search found no hit, so the public read made no subtype request. On 816, the XHB route returned 404 with `SEU_MANAGER/092` (missing object-directory entry). |

SAP's installed VS Code ADT extension 1.2.1 includes the Function Builder client plug-in
`com.sap.adt.functions` 3.62.1. On 758 SP02, the backend's `CL_FB_ADT_RES_APP` registered the
dedicated structure route against `CL_FB_ADT_RES_OBJ_STRUCTURE`. Its GET uses the missing-group
text when its main program is absent from TRDIR. It uses the same exception type and T100 message
for other errors, with different V1 text. The FUNC metadata resource uses
`CL_FB_ADT_RES_FUNC_BASE` to resolve the module and serialize the Function Builder error.
The installed system's long text for `FL/110` names a nonexistent function module.
[SAP's ADT documentation describes the generated main program and includes](https://help.sap.com/saphelp_snc700_ehp01/helpdata/en/9f/db992335c111d1829f0000e829fbfe/content.htm?no_cache=true).

ARC-1 uses the ordinary SAPRead not-found error for the proven FUGR structure response and for
FUNC when the original source exception is corroborated by the same module's metadata. A failed
or inconclusive metadata read leaves the original source error in place. The successful source
path makes no extra request. A matching error can trigger bounded release detection if the
startup probe is still pending. The scope is ordinary FUGR and FUNC reads on the qualified releases.
The separate editable snapshot and group resolution without an explicit group remain outside
the qualification. Other release/language combinations, restricted SAP roles and principal
propagation were not tested. No SAP state changed.
