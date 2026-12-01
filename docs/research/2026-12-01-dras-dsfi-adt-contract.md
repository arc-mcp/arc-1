# ADT qualification for CDS aspects and scalar function implementation references

The SAP ADT for VS Code 1.2.1 distribution registers CDS aspects as `DRAS/RAS` in
`com.sap.adt.cds.common` 3.62.1 and scalar function implementation references as
`DSFI/SFI` in `com.sap.adt.genericobjecttypes` 3.62.1. Both plug-ins register native content
providers. SAP documents CDS aspect authoring from S/4HANA 2025 FPS00 and describes the scalar
function implementation reference as a separate repository object linked to a scalar function
definition. [Creating CDS aspects](https://help.sap.com/docs/ABAP_PLATFORM_NEW/c238d694b825421f940829321ffa326a/f1d88232f31d4603bf941106fdab6dae.html)
· [CDS scalar functions](https://help.sap.com/docs/ABAP_PLATFORM_NEW/4726775c8bfc483abb210252604515b2/8a109ffd0c9947bf841a7a951dc34d4a.html)

## Live discovery and reads, 2026-12-01

On-premise probes used direct HTTPS and Basic authentication. The BTP ABAP Environment probe
used direct OAuth bearer authentication.

| SAP_BASIS | DRAS | DSFI |
|---|---|---|
| 750 SP02 | Collection absent | Collection absent |
| 758 SP02 | Collection advertises blues v1. A type-filtered repository search found no instance. The SAP-delivered aspect visible on 816 returned HTTP 404. | Collection advertises blues v1. A SAP-delivered SQL implementation reference returned blues-v1 metadata and AFF JSON source. Requesting blues v2 returned HTTP 406. |
| 816 SP01 | Collection advertises blues v1. Both a SAP-delivered aspect and a disposable local aspect returned blues-v1 metadata and CDS DDL text. | Collection advertises blues v2. The same SQL implementation reference returned blues-v2 metadata and AFF JSON source. Requesting blues v1 returned HTTP 406. |
| BTP 921 SP03 | Collection advertises blues v1. One instance returned blues-v1 metadata and CDS DDL text. | Collection advertises blues v2. One instance returned blues-v2 metadata and AFF format 1 JSON. |

On BTP, the two type-filtered ADT quick searches returned HTTP 200 with a limit of eight results
per type. All four parsed DRAS references and all eight parsed DSFI references matched the requested
subtype and expected collection URI. For one instance of each type, explicit active reads returned
HTTP 200 for metadata and source. An explicit inactive read returned active metadata and the same
source body in both cases. The BTP probe used only reads. Distinct drafts and activation were not
verified there.

Collection paths are relative to `/sap/bc/adt`. Blues v1 and v2 refer to
`application/vnd.sap.adt.blues.v1+xml` and `application/vnd.sap.adt.blues.v2+xml`, respectively.

| Type | Collection | Metadata GET `/{name}` | Source GET `/{name}/source/main` |
|---|---|---|---|
| DRAS | `/ddic/dras/sources` | `blue:blueSource`, with `adtcore:type="DRAS/RAS"`, package reference and version | `text/plain; charset=utf-8`, containing `define aspect` DDL |
| DSFI | `/ddic/dsfi` | `blue:blueSource`, with `adtcore:type="DSFI/SFI"`, package reference and version | `application/json; charset=utf-8`, with `formatVersion`, `header`, `scalarFunctionName`, `engine` and implementation properties |

The same DSFI object reported AFF `formatVersion: "1"` on both on-premise systems. Its 758 source supplied an
`amdpName` property, and its 816 source supplied `sqlProperties`. Accept the
metadata media type advertised by that connection when qualifying DSFI. The samples do
not establish a release-wide rule for the JSON members. In both tests, requesting
`version=inactive` for the active DSFI instance returned active metadata and the active
body. No DSFI object was changed, and a distinct DSFI draft and activation remain unverified.

## DRAS version semantics and native activation on 816

An owned `$TMP` DRAS fixture used the lower-case ADT URI. Blues-v1 metadata creation returned
HTTP 201. Two distinct DDL bodies saved with HTTP 200 via `LOCK`, a stateful `PUT` to
`source/main` using `text/plain`, and `UNLOCK`. Between saves, the ADT activation endpoint
accepted the aspect URI in the standard `adtcore:objectReferences` body, with preaudit
requested. The next metadata and source reads confirmed the first body active.

The table gives the metadata version and the body that SAP returned. The explicit selector
was sent to both GETs.

| Fixture state | Omitted version | `version=active` | `version=inactive` |
|---|---|---|---|
| First draft before activation | inactive, first body | inactive, first body | inactive, first body |
| First body activated | active, first body | active, first body | active, first body |
| Second body saved as a draft | inactive, second body | active, first body | inactive, second body |

Explicit reads need to reject a version substituted by SAP. An omitted version selects
the developer view. The metadata and source GETs were sequential, so this does not
establish an atomic snapshot if activation races a read.

An ADT deletion check authorized removal of the single disposable aspect. The locked
DELETE returned 200, and a fresh metadata GET returned 404. This probe establishes native
activation and cleanup for a standalone local aspect on 816. Transport recording, aspect
dependencies, other releases and mutation admission through ARC-1 were outside the probe.
