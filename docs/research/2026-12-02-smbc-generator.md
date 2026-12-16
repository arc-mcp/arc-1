# smbc generator over ADT

Wire contract behind `SAPWrite(action="generate", generator="smbc")`. The request sequence, the checks before the run and the read-back are those of the RAP service generators ([2026-11-22-rap-service-generators.md](2026-11-22-rap-service-generators.md)); this note records what differs for `smbc`.

Evidence: ADT communication logs from SAP_BASIS 8.16 (a full `smbc` run on a customizing table with a text table, 2026-10-28) and the BTP 920 generator list, both from [#1122](https://github.com/arc-mcp/arc-1/pull/1122); a run through the #1122 engine on 8.16 (24 objects); the 7.58 feed captured for #1279; two runs of this version on 8.16 (2026-12-02, see "Runs of this version"). The fixtures `tests/fixtures/service-generators/816-smbc-*` are the 8.16 bodies with object, package, user and transport names anonymized.

The 8.16 preview fixture keeps the object references, operations and group structure. Generated source inside code snippets is omitted.

## Why the generator

`SAPWrite create type=SMBC` posts the maintenance object only. Its source names a transport object (`businessConfManagement.transportObject` in the generator input), but `create` does not write it. Without the transport object (`TOBJ`), entries maintained in the app cannot be recorded on a customizing request. The generator creates SMBC, transport object and the RAP stack in one run.

## Endpoints

| Release | Feed id | Root |
|---|---|---|
| 8.16 | `smbc` | `/sap/bc/adt/bct/generators/ui/smbc` |
| BTP 920 | `smbc` | `/sap/bc/adt/bct/generators/ui/smbc` (list only, never run) |
| 7.58 | `smbc` | `/sap/bc/adt/bct/generators/smbc` (feed only, never run; ARC-1 refuses this root) |

On 8.16 the media types are those of the 8.16 service generators: content `application/vnd.sap.adt.serverdriven.content.v1+json; framework=generators.v1`, validation `validationMessages`, preview `massOperation` tree with `Operation=CREATE` per object, run answered with `adtcore:objectReferences` naming the SMBC only. The validation link carries `checks=package,referencedobject,authorization`, the same as the service generators.

## Input

SAP's proposal (8.16), keys in SAP's order:

- `metadata` (set by ARC-1)
- `businessConfManagement`: `maintenanceObjectId`, `transportObject`
- `options`: `overwriteExistingObjects` (`false`, hidden in the wizard), `addCopyAction`, `addDeprecateAction`, `addInputCheck`, `createProjectionLayer`, `description`, `copyAbstractEntityName` and wizard-only flags
- `businessObject.dataModel`: `basisTableName`, `singleton` (draft table, entity and view names), `tables[]` and `text_tables[]` (one entry per table: `name`, entity, draft table and view names)
- `businessObject.behaviorImplementation`: behavior pool names
- `businessService`: `serviceDefinitionName`, `serviceBindingName`

Unlike the service generators the input contains lists. ARC-1 merges an override list entry by entry; only `tables` and `text_tables` may grow (see "Table variants and options"). `basisTableName` and `name` inside `tables[]` and `text_tables[]` name tables and are refused like `referencedObjectName`. `overwriteExistingObjects=true` would let SAP replace objects whose package ARC-1 never checked, so ARC-1 refuses it in the final input, whether the caller or SAP's proposal set it.

## Observed on 8.16

- The run created 24 objects in 34 s of server time: SMBC, TOBJ, three draft tables, seven DDLS, two DDLX, four DCLS, two BDEF, two behavior pools, SRVD and SRVB. The preview lists 23 objects with `addCopyAction=false` and 24 with `true` (the copy-parameter DDLS).
- The run also created objects the preview does not list, in the same package and request: one `SUSH` and the binding's `G4BA`. The 2026-10-28 package listing also showed one `STOB` per DDLS; the request of the 2026-12-02 runs did not. ARC-1 reads back the planned objects only.
- The preview and the run name the transport object `<name>` with the URI `/sap/bc/adt/transportobject/objects/<name>`. That URI answers 404, also after the run; ADT serves the object under its TADIR name, `/sap/bc/adt/transportobject/objects/<name>t`, and TADIR, the package and the request show `<name>T`. ARC-1's existence check and read-back ask the TADIR URI first, then the preview URI (other releases are unverified); on the request both names count.
- The SMBC was active right after the run.
- Validation reports table prerequisites, for example "Please add a field CONFIGDEPRECATIONCODE with type CONFIG_DEPRECATION_CODE to table … to add Deprecate Action."
- Generating an existing object set again fails in SAP's validation ("Object … of type Business Configuration Maintenance Object already exists."), before ARC-1's existence check of every planned object (validation → preview → existence check).
- A run without `corrNr` placed all objects on an open request of the user that held a lock from an earlier deletion. ARC-1 therefore requires an explicit request for a recording package, as for the service generators.

## Runs of this version

On 2026-12-02 a test build (v1.11.0 plus this change) ran on a single-target write instance on BTP Cloud Foundry (principal propagation) against the 8.16 system above, on the customizing table with a text table, in a transportable package with an explicit request:

- Dry run with SAP's proposal: valid, 23 objects (`addCopyAction=false` proposed). Refusals before validation for `overwriteExistingObjects=true`, a changed `basisTableName`, a changed `text_tables[0].name` and (in this first build, before lists could grow) a `tables` list of two entries. SAP's validation error for `addDeprecateAction=true` came back as `valid: false`.
- Dry run with renamed objects (including `tables[0].entityName` and `text_tables[0].entityName`): valid, 24 objects, table names unchanged in the input.
- Run: 24 objects created in about 39 s, all active, all on the request (transport object as `<name>T`), plus `G4BA` and `SUSH`. The first run read the transport object back through its preview URI and reported it `missing`; with the TADIR URI the second run reported all 24 `found`.
- A second run on the same names and a dry run reusing only the transport object name were refused by SAP's validation ("… already exists") before ARC-1's existence check.
- `SAPActivate publish_srvb` on the generated binding was refused by SAP in that client: local publishing is not allowed in a customizing client.

## Table variants and options (8.16, 2026-12-02)

Dry runs on purpose-built tables, then one run:

| Input | Result |
|---|---|
| Delivery class `A` | `valid: false`: "Please set delivery class of database table … to C." |
| No client field | `valid: false`: "Please define database table … as client-specific. Add client key field." |
| Character-like key field without domain (built-in type or data element without domain) | `valid: false`: "Table …, Field …: use domain for character-like key fields" |
| Table without text table | valid, 12 objects (no projection layer proposed) |
| Text table as referenced table | valid, treated as a plain table, 12 objects |
| Table with one text table | valid, 23 objects; on one table SAP's own proposal gave root and text entity the same name ("Entity name … is used more than once"), fixed by renaming through `source` |
| Second text table for the same table | not possible in DDIC ("text foreign key … already defined") |
| Child table added to `tables` (key foreign key to the root) | valid, +12 objects (2 DDLS, 1 DDLX, 2 DCLS, draft table for the child and its text table) |
| Grandchild with a foreign key only to its parent | `valid: false`: "Please define foreign key in table … for check table <root>." |
| Grandchild with foreign keys to the root and to its parent | valid; run with child, grandchild and two text tables: 41 objects, all found and active |
| Unrelated table added | `valid: false`: foreign key to the root required |
| Added entry with only `name` | `valid: false`: SAP fills no names ("Der Objektname fehlt") |
| `createProjectionLayer=false` | 16 objects; metadata extensions move to the interface views |
| `addCopyAction=true` | +1 DDLS (copy parameter entity) |
| `addDeprecateAction`, `addInputCheck`, `addIbnToExportApp`, `transportSelectionType`, `showTransportSelectionStrip` | no change to the object list; `addDeprecateAction` is proposed `true` when the table has `CONFIGDEPRECATIONCODE` |
| `transportSelectionType="invalidValue"`, a 57-character description, a 17-character draft table name, a maintenance object ID outside the customer namespace | validation answered OK; not run |
| Service binding name longer than 26 characters | HTTP 400 from SAP's JSON parser on the validation POST, before any validation message |

SAP derives no child tables from foreign keys: the proposal lists only the referenced table and its text table, and ADT's wizard shows both lists as editable tables with a value help on database tables (`sap.adt.types: DTAB` in the UI configuration). ARC-1 therefore lets these two lists grow to 20 entries; added entries are flat, use the keys of the first entry (an empty `text_tables` those of `tables` plus `textFieldName`: a text table entry without it fails validation with "Enter a different name in section Data Model - Text Tables, field Text Field") in SAP's order, and name tables that must exist and have been activated, as the referenced table must.

## Maintainer dry runs on 2026-12-16

Local build `080023047`, single-target tool dispatch with Basic authentication. On SAP_BASIS 816 SP01,
a disposable client-specific delivery class C table in `$TMP` produced a 12-object preview, both for
`$TMP` and for a recording package with a modifiable Workbench request. The organizer returned
`type="K"` and `status="D"` before and after the latter call. Only validation and preview were
posted to the generator. The request was unchanged and the temporary tables were deleted.
SAP_BASIS 750 SP02 lacked the generator and 758 SP02 offered the unsupported older path.
Neither reached validation.

## Local generation and partial failure on 2026-12-16

Build `09e5f0688`, single-target Basic authentication, SAP_BASIS 816 SP01. Both runs used the
same disposable class C table without a text table in a new local package. CTS reported local,
recording off. ARC-1 refused a transport or `overwriteExistingObjects=true` before validation.

- The preview listed 12 objects. One run created all 12, each active in the package, including
  the transport object under `<name>T`. A second preview of the same names failed validation.
- A package-filtered TADIR read also showed the binding's `G4BA`, a `SUSH` and two `STOB` entries.
  Indexed package search omitted `G4BA`. The ADT package tree showed only eight of the 12 planned
  objects. We removed the generated set via ADT and confirmed only the input table remained.
- Changing only `businessObject.dataModel.singleton.keyFieldAlias` to `LastChangedAtMax` passed
  validation. The preview assigned that alias to both the key and the last-change timestamp.
  During the run, successive TADIR reads showed draft tables, views, the service binding and
  other objects appearing and disappearing. SAP returned HTTP 422 (`PUT operation failed.`).
  ARC-1 sent one generator POST, issued no deletes and reported all 12 objects as `missing`.
  Both transport object URIs returned 404. Only the input table remained in TADIR.
- We removed the input table and package. Both returned 404, the package had no remaining TADIR
  entries and the test user's modifiable request list was unchanged. No service was published.

## Not verified

- Any run on BTP ABAP Environment or 7.58.
