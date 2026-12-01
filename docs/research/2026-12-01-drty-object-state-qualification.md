# CDS type source-state qualification

On SAP_BASIS 758 SP02 and 816 SP01, the DRTY metadata resource identified which version SAP
selected. A source GET alone could not distinguish a missing version from an available one. A
concurrent activation also changed which version the source endpoint selected after metadata had
confirmed the request.

## Native contract

The SAP ADT extension for VS Code 1.2.1 ships `com.sap.adt.blues.core` 3.62.1. Its `BlueObjectLoader`
extends the simple ABAP source object loader and its `IBlueSource` extends the ABAP source main
object model. SAP documents the initially inactive CDS type and its activation in
[Creating CDS Types](https://help.sap.com/docs/ABAP_PLATFORM_NEW/c238d694b825421f940829321ffa326a/4e362e5ffdbf41049002419743ffb386.html).
The fallback and ETag observations below come from the SAP endpoints.

ARC-1 1.11.0 at `034184f397347a192cf08d8ab8266020428ea3b6` created, activated, updated and deleted
disposable CDS types in `$TMP` through public tool dispatch on both releases over HTTPS with Basic
authentication. A separate read-only client compared `GET /sap/bc/adt/ddic/drty/sources/<name>`
(`application/vnd.sap.adt.blues.v1+xml`) and `GET …/<name>/source/main` (`text/plain` response)
with `?version=active` and `?version=inactive`. All metadata and source GETs in the table returned
HTTP 200. Cleanup metadata GETs returned 404.

| Repository state | Metadata for active request | Metadata for inactive request | Source ETags / SHA-256 | Explicit SAPRead |
|---|---|---|---|---|
| Inactive only | `inactive` | `inactive` | Both equal across the two GETs | Inactive succeeds, active refuses |
| Active only | `active` | `active` | Both equal across the two GETs | Active succeeds, inactive refuses |
| Active and different saved draft | `active` | `inactive` | Both differ across the two GETs | Both succeed with the corresponding source |

Saving the active source unchanged also created an inactive DRTY on both releases. Metadata
selected each requested version and the source ETags differed, while the SHA-256 hashes were equal.
In that state a diagnostic can report both versions available and no source-content divergence.

Metadata and source carried different ETags, even when they described the same selected version.
Source responses carried no version header or `Content-Location`. The metadata links to the main
source had no `version` selector.

## Activation between reads

On both releases, a metadata GET selected `inactive` while a draft existed. A subsequent activation
made the same inactive source request return the newly active body with HTTP 200. The source hash
stayed the same because activation promoted the draft, while its source ETag changed. A second
metadata GET reported `active` and a changed metadata ETag.

SAP returned the source ETag without double quotes. Replaying the former inactive ETag verbatim in
`If-Match` after activation returned HTTP 200 and the substituted response on both releases. The
probe did not test a quoted `If-Match` entity tag as defined by
[RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1).

The activation was also reproduced during a public `SAPRead(version="inactive")` dispatch by
triggering activation from a separate client just before the actual source GET. SAPRead returned
`version: "inactive"` from its earlier metadata while the source came from the newly active
version. The draft's source bytes survived activation unchanged.

For DRTY, an opposite `adtcore:version` is evidence that the requested version was unavailable at
the metadata read. Missing or unrecognized version metadata leaves identity unresolved. A separate
live probe read both metadata selections, fetched only the confirmed source versions, then read
both metadata selections again. On both releases, the metadata versions and ETags held steady in
all three unchanged fixture states, and the source ETags, UTF-8 byte lengths and hashes matched
the direct GETs. Inserting activation after the first metadata pair changed the second pair and
made the probe reject the observation. This used five GETs with one available version and six
when both were available.

Matching observations before and after a source GET still leave gaps between requests. The tests
establish no atomic snapshot across the two versions and no documented way to bind the metadata
ETag to the source response. Scope is limited to DRTY on these two releases and this authentication
route.
