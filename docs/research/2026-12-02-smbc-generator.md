# smbc generator over ADT

Wire contract behind `SAPWrite(action="generate", generator="smbc")`. The request sequence, the checks before the run and the read-back are those of the RAP service generators ([2026-11-22-rap-service-generators.md](2026-11-22-rap-service-generators.md)); this note records what differs for `smbc`.

Evidence: ADT communication logs from SAP_BASIS 8.16 (a full `smbc` run on a customizing table with a text table, 2026-10-28) and the BTP 920 generator list, both from [#1122](https://github.com/arc-mcp/arc-1/pull/1122); a run through the #1122 engine on 8.16 (24 objects); the 7.58 feed captured for #1279; two runs of this version on 8.16 (2026-12-02, see "Runs of this version"). The fixtures `tests/fixtures/service-generators/816-smbc-*` are the 8.16 bodies with object, package, user and transport names anonymized.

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

Unlike the service generators the input contains lists. ARC-1 merges an override list entry by entry and only at the length SAP proposed. `basisTableName` and `name` inside `tables[]` and `text_tables[]` name tables and are refused like `referencedObjectName`. `overwriteExistingObjects=true` would let SAP replace objects whose package ARC-1 never checked, so ARC-1 refuses it.

## Observed on 8.16

- The run created 24 objects in 34 s of server time: SMBC, TOBJ, three draft tables, seven DDLS, two DDLX, four DCLS, two BDEF, two behavior pools, SRVD and SRVB. The preview lists 23 objects with `addCopyAction=false` and 24 with `true` (the copy-parameter DDLS).
- The run also created objects the preview does not list, in the same package and request: one `SUSH` and the binding's `G4BA`. The 2026-10-28 package listing also showed one `STOB` per DDLS; the request of the 2026-12-02 runs did not. ARC-1 reads back the planned objects only.
- The preview and the run name the transport object `<name>` with the URI `/sap/bc/adt/transportobject/objects/<name>`. That URI answers 404, also after the run; ADT serves the object under its TADIR name, `/sap/bc/adt/transportobject/objects/<name>t`, and TADIR, the package and the request show `<name>T`. ARC-1's existence check and read-back use the TADIR URI; on the request both names count.
- The SMBC was active right after the run.
- Validation reports table prerequisites, for example "Please add a field CONFIGDEPRECATIONCODE with type CONFIG_DEPRECATION_CODE to table … to add Deprecate Action."
- Generating an existing object set again fails in SAP's validation ("Object … of type Business Configuration Maintenance Object already exists."); ARC-1's existence check of every planned object refuses it before that.
- A run without `corrNr` placed all objects on an open request of the user that held a lock from an earlier deletion. ARC-1 therefore requires an explicit request for a recording package, as for the service generators.

## Runs of this version

On 2026-12-02 a test build (v1.11.0 plus this change) ran on a single-target write instance on BTP Cloud Foundry (principal propagation) against the 8.16 system above, on the customizing table with a text table, in a transportable package with an explicit request:

- Dry run with SAP's proposal: valid, 23 objects (`addCopyAction=false` proposed). Refusals before validation for `overwriteExistingObjects=true`, a changed `basisTableName`, a changed `text_tables[0].name` and a `tables` list of two entries. SAP's validation error for `addDeprecateAction=true` came back as `valid: false`.
- Dry run with renamed objects (including `tables[0].entityName` and `text_tables[0].entityName`): valid, 24 objects, table names unchanged in the input.
- Run: 24 objects created in about 39 s, all active, all on the request (transport object as `<name>T`), plus `G4BA` and `SUSH`. The first run read the transport object back through its preview URI and reported it `missing`; with the TADIR URI the second run reported all 24 `found`.
- A second run on the same names and a dry run reusing only the transport object name were refused by SAP's validation ("… already exists") before ARC-1's existence check.
- `SAPActivate publish_srvb` on the generated binding was refused by SAP in that client: local publishing is not allowed in a customizing client.

## Not verified

- Any run on BTP or 7.58.
- A run that fails after SAP created part of the app. The roadmap notes that SAP's error path (`CL_MBC_GENERATOR`) deletes the generated app before failing; the read-back would then report the objects as `missing`.
