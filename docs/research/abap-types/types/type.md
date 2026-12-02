# TYPE — qualified native relationship identity


## Relation Explorer identity evidence — SAP_BASIS 758 (2026-09-10)

This dated section concerns read-only relationship roots, not new SAPRead operations, writes, or a global slash alias. The metadata root and `adtcore:type` attribute below were retained from an actual metadata **GET**, not a create template. Namespace prefixes are preserved. Authors, descriptions and unrelated fields were removed; identity values were not invented or rewritten.

### TYPE/DG

- Observed object: `A4API`; GET `/sap/bc/adt/ddic/typegroups/a4api`.
- Recorded: 2026-09-09T23:02:36.586Z; metadata QName: `atypgr:abapTypeGroup`.
- [Sanitized wire fixture](../../../../tests/fixtures/relations/type-dg.json) also preserves one observed ENV edge and original-body SHA-256 values. It is a projection, not a complete network.

```xml
<atypgr:abapTypeGroup adtcore:name="A4API" adtcore:type="TYPE/DG" adtcore:version="active" xmlns:atypgr="http://www.sap.com/adt/ddic/typegroups" xmlns:abapsource="http://www.sap.com/adt/abapsource" xmlns:adtcore="http://www.sap.com/adt/core">
<adtcore:packageRef adtcore:uri="/sap/bc/adt/packages/stu4" adtcore:type="DEVC/K" adtcore:name="STU4"/>
</atypgr:abapTypeGroup>
```

Qualification and limitations: [per-type research](../../2026-09-10-live-relations-types.md). CI binds every qualified native identity to this document and replays the independent recorded fixtures. This proves the observed 758 shapes, not support on other releases or relationship completeness.

## Source of a classic type group (2026-12-01)

A read of the delivered `ABAP` type group returned the following wire properties. The object request used the v3 and v2 type-group media types in that order. Both source links on the metadata shared the same relative path.

```xml
<!-- Selected attributes and links from the named resource -->
<atypgr:abapTypeGroup adtcore:name="ABAP" adtcore:type="TYPE/DG" adtcore:version="active" abapsource:sourceUri="source/main">
  <atom:link href="source/main" rel="http://www.sap.com/adt/relations/source" type="text/plain"/>
  <atom:link href="source/main" rel="http://www.sap.com/adt/relations/source" type="text/html"/>
</atypgr:abapTypeGroup>
```

| SAP_BASIS | Test route | Metadata media type suffix | Active plain-text source size |
|---|---|---|---:|
| 750 SP02 | On-premises, HTTPS Basic | `ddic.typegroups.v2+xml` | 12,968 bytes |
| 758 SP02 | On-premises, HTTPS Basic | `ddic.typegroups.v3+xml` | 13,383 bytes |
| 816 SP01 | On-premises, HTTPS Basic | `ddic.typegroups.v3+xml` | 13,228 bytes |
| 921 SP03 | ABAP Environment, developer OAuth bearer | `ddic.typegroups.v3+xml` | 13,228 bytes |

`GET /sap/bc/adt/ddic/typegroups/abap/source/main?version=active` with `Accept: text/plain` returned HTTP 200 and the ABAP type-pool declaration on each release. The text link’s `etag` matched the source response’s `ETag` on all four releases. The 750 repository search also returned a delivered group whose complete name was its namespace, including the trailing slash. Encoding both slashes in one URI segment returned matching metadata and 11,995 source bytes. On all three on-premises systems, `?version=inactive` for delivered `ABAP` returned active metadata and the active body. A missing test object with a name of up to five characters returned 404 for both resources. On 750, 758 and 816 a missing unqualified name of six or more characters returned HTTP 500 (`SADT_RESOURCE/028`, `Resource PROGRAM %_C<name> could not be successfully read`) for the metadata request, so the reader refuses such a name before calling SAP. The [ABAP keyword documentation](https://help.sap.com/doc/abapdocu_latest_index_htm/latest/en-US/ABAPTYPE-POOL.html) limits a type pool name to five characters, and all 1,210 `R3TR TYPE` entries on the 758 system comply. These observations qualify the source read. Historical revision links were outside the live sample.

On 758 SP02 a temporary `$TMP` type group covered the draft states (2026-12-02). After activation and a further saved change, `version=active` returned the active source and `version=inactive` and the unversioned developer view returned the draft. With no draft, `version=inactive` reported active metadata. The object was deleted afterwards and its metadata request returned 404.

A read-only replay on 758 SP02 isolated the disappearing-draft case using the delivered `ABAP` group. Only the version in the first metadata response was changed locally to `inactive`. SAP answered the subsequent inactive source GET with the same 13,383 bytes as the native active read. The original handler returned those bytes. The revised handler issued a second inactive metadata GET, observed SAP's actual `active` version and returned an error. When both metadata responses report a draft, the reader also compares the ETag on the plain-text source link when available. These separate requests detect an observed change and do not provide an atomic snapshot. The test did not activate or discard an SAP object.
