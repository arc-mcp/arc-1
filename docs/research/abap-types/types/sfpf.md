# SFPF — Adobe Form (ADT form object)

Verified 2026-12-01 on S/4HANA 2025 on-premise (SAP_BASIS 816, S4CORE 109), read and write.

| Contract | Observed value |
|---|---|
| ADT type | `SFPF/5F` |
| Collection | `/sap/bc/adt/formobjects/sfpf5f` (discovery title "Formular", accepts `application/vnd.sap.adt.blues.v1+xml`) |
| Metadata | `application/vnd.sap.adt.blues.v1+xml`, `blue:blueSource`, `adtcore:abapLanguageVersion` honoured on create |
| Object URI | Collection + name; upper- and lower-case names both resolve |
| Source | `/source/main`, `application/json` (AFF `IF_AFF_SFPF_V1`: `generalInformation.dataprovider` = service definition, `fontEmbed`, `reduceDataVolume`) |
| Layout | Not in the source. Server-driven simple actions `upload`, `download`, `downloadxsd` on `<object>/actions/<id>` |

Only ADT forms (XFA3, data provider = service definition) are ADT objects; classic SFP forms
(SFPI interface) are mapped to SAP GUI by `CL_SFPF_ADT_URI_MAPPER_FORM`.

## Actions

`POST <object>/actions/<id>`, Content-Type `application/vnd.sap.adt.serverdriven.actions.simple.input.v1+xml`,
Accept `…simple.result.v1+xml` (ST `SADT_SD_ACTION_INPUT` / `SADT_SD_ACTION_RESULT`):

- Body: `actions:actionInput` with optional `actions:parameter` (base64 JSON), `genericui:modelInstance`
  (the object's AFF JSON, base64) and `genericui:context` entries `objectUri`, `OBJECT_NAME`, `model_version`.
- Without the context entries `CL_SFPF_ACTION_HANDLER_SIMPLE` returns `status="OK"` and no content.
- `download` / `downloadxsd` return `genericui:uiInfo/genericui:content` = base64 of JSON `{"file":"<base64>"}`;
  `upload` takes `{"file":"<base64 XDP>"}` as parameter.
- `downloadxsd` uses the deprecated `IF_FP_FDP_API->get_xsd` (v1, UPPER-CASE element names).

## Writes

- Create: blueSource POST → lock / PUT source / unlock → `upload` into `model_version=inactive` → activate.
  The uploaded XDP reads back byte-identical.
- Update of the layout of an active form (ADT 3.x communication log): stateless `upload` into the
  active version, then activation; no lock and no source save.
- Update of the properties of an active form (ADT 3.x communication log): lock → PUT source → GET
  `?version=inactive` → PUT the `blue:blueSource` metadata as read from the active version (still
  `adtcore:version="active"`) → unlock → activate. The metadata PUT gives the new inactive version the
  layout. SAP takes the description only from `adtcore:description` in that metadata; `header.description`
  of the AFF source alone does not reach the active form (A4H 816 SP01). ARC-1 does the same: under the
  modify lock it reads the active metadata, PUTs the source, then PUTs the metadata with the source's
  `header.description`. Verified on 816 SP01 (`fontEmbed`, `reduceDataVolume`, description) and
  through `SAPWrite` on 816 SP00 (`fontEmbed`, description `A & B`): layout and schema unchanged, no
  inactive version left.
- A source save without the metadata PUT creates only an inactive `FPCONTEXT` row; activation then fails
  with "Please upload layout and click Save/Check" (`SWB_TOOL(004)`), and an upload into that inactive
  version is stored in `FPLAYOUTT` under an empty name (`CL_SFPF_ACTION_HANDLER_SIMPLE`,
  `CL_SFPF_AFF_PERSISTENCE`). ARC-1 refuses a source save and an upload while an active form has such a
  pending inactive version.
- On A4H 816 an explicit metadata GET for a missing version returns HTTP 200 with the available version. Only a response identifying the expected form, type, and version can select an upload target. A failed lookup stops the operation.
- The MCP layout interface takes UTF-8 text. It preserves a UTF-8 BOM and rejects incompatible encodings.
- Activation does not validate the XDP (a non-well-formed layout activated).
- Activation does check the data provider against the form's ABAP language version. A `cloudDevelopment` form
  whose service definition sits in another software component and is not released fails with
  "Language Version/Release_Contract does not match" (live 816, 2026-12-09).
