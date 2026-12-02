# ABAP File Formats and ARC-1

SAP's MIT-licensed ABAP File Formats (AFF) repository defines representations for serializing
repository objects. At `2972144d` (2026-11-26) its `file-formats/` directory contains **104
object-format subdirectories**, some with multiple schema versions or sub-objects. SAP marks the
specification as subject to change. A published schema describes files. An ADT lifecycle still
requires native metadata, discovery and backend behavior. [SAP specification repository][aff],
[pinned format directory][formats], [file conventions][spec]

## Files in a serialized object

AFF assigns names, file cardinality and a versioned schema to each format. Namespace syntax and
translation files follow the specification. ADT for VS Code presents repository files, and
its [MCP tools](02-sap-abap-mcp-server-vscode.md) can return their URIs and applicable AFF
specification. The VS Code editor integration is a separate capability from an ARC-1 source read.

| Type | Files |
|------|-------|
| CLAS | Class metadata and main ABAP source, optional definitions, implementations, macros, test classes and per-language text elements. Some classes use a single local-classes include. [CLAS format][clas] |
| DDLS | Metadata plus CDS source in a separate `.acds` file. [DDLS format][ddls] |
| BDEF | Metadata plus `.abdl` source. The metadata for an extension identifies its base behavior definition. [BDEF format][bdef] |
| TABL | Metadata, `.ddic` source and optional settings JSON. Table indexes have separate format and lifecycle questions. [TABL format][tabl] |
| ENHO | Version 2 distinguishes BAdI implementations and source code plug-ins. Source code plug-ins also carry an ABAP file. [ENHO format][enho] |

## What has shipped in ARC-1

| April opportunity | Current disposition against ARC-1 main `a7e35186f` |
|-------------------|---------------------------------------------------|
| Structured metadata in reads | **PARTIAL**. `SAPRead format=structured` on classes separates metadata, methods and source parts, and object-specific readers expose native metadata. There is no general AFF export for every ADT object. [SAPRead handler](../../../src/handlers/read.ts), [structured class reads](../../../docs_page/tools.md#sapread) |
| Multi-object RAP creation | **ALREADY-HAVE**. `SAPWrite batch_create` supports preflight and optional activation, and `SAPWrite generate` runs supported native table-based RAP generators. [Write dispatch](../../../src/handlers/write.ts), [generator handler](../../../src/handlers/write/generate.ts), [RAP service skill](../../../skills/generate-rap-service/SKILL.md) |
| Structured context | **PARTIAL**. Focused source and relation reads offer structured responses. Dependency context uses compact output, and a broader bounded class overview is [FEAT-96](../../../docs_page/roadmap.md#feat-96). [Context handler](../../../src/handlers/context.ts), [live relations](../../../docs_page/live-relations.md) |
| Test-class separation | **ALREADY-HAVE**. `SAPRead` supports the class test-include and structured class source, and whole-include writes can initialize a missing test include. [Class reads](../../../src/handlers/read.ts), [include writes](../../../docs_page/tools.md#sapwrite), [unit-test skill](../../../skills/generate-abap-unit-test/SKILL.md) |
| Schema-driven writes | **PARTIAL**. ARC-1 ships seven bundled AFF v1 header schemas and validation during create. Some server-driven types additionally use native schema checks, with type-specific media, release and lifecycle qualification. [Bundled validator](../../../src/aff/validator.ts), [server-driven registry](../../../src/adt/server-driven.ts), [FEAT-99](../../../docs_page/roadmap.md#feat-99) |
| Git interoperability | **PARTIAL**. `SAPGit` already exposes SAP-side abapGit and gCTS flows. It does not provide generic local AFF import/export. [Git handler](../../../src/handlers/git.ts), [ARC-1 git reference](../../../docs_page/tools.md#sapgit) |
| Transport manifest | **ALREADY-HAVE** for structured transport content and evidence-backed source review. Open [FEAT-90](../../../docs_page/roadmap.md#feat-90) concerns historical transport scope beyond source. [Transport handler](../../../src/handlers/transport.ts), [review workflows](../../../docs_page/review-workflows.md) |

Canonical file identities are a limited integration opportunity. For VS Code navigation ARC-1
already uses SAP ADT MCP to resolve and open the development object. Editor buffer reconciliation,
save and activation belong to existing [COMPAT-20](../../../docs_page/roadmap.md#compat-20).
[ARC-1 IDE integration](../../../docs_page/ide-integration.md)

## Upstream schema changes with ARC-1 relevance

The public AFF repository published no GitHub release in this scan window. Dates below are commit
dates. Standard object groups and schema revisions are recorded where they affect the comparison.

| Date | Upstream source | ARC-1 relevance |
|------|-----------------|-----------------|
| 2026-11-26 | [`2972144d`][aff] makes the ENHO customizing field required within the applicable branch. | **PARTIAL**. The file contract is useful for source code plug-in work. The native write path still targets BAdI implementations. [FEAT-03](../../../docs_page/roadmap.md#feat-03) |
| 2026-11-24 | [`8254582a`](https://github.com/SAP/abap-file-formats/commit/8254582a) adds the AIFS format. | **GAP** for AIFS authoring in the [ARC-1 write type registry](../../../src/handlers/tool-registry.ts). The format alone does not establish a discovery or write contract. |
| 2026-11-20 | [`59dd98f0`](https://github.com/SAP/abap-file-formats/commit/59dd98f0) adds base-domain information to DOMA. | **PARTIAL**. ARC-1 supports native DOMA reads/writes. The AFF append option is not a native lifecycle qualification. [DDIC XML](../../../src/adt/ddic-xml.ts) |
| 2026-11-19 | [`4ad378d8`](https://github.com/SAP/abap-file-formats/commit/4ad378d8) adds source code plug-ins to ENHO v2. | **PARTIAL**. [FEAT-03](../../../docs_page/roadmap.md#feat-03) covers the native authoring gap. [ARC-1 BAdI write handler](../../../src/adt/enhancement-impl.ts) |
| 2026-11-13 | [`0a93b2c8`](https://github.com/SAP/abap-file-formats/commit/0a93b2c8) extends conditional-property documentation. [`47e62d8b`](https://github.com/SAP/abap-file-formats/commit/47e62d8b) introduced the annotations on 2026-10-29. | **PARTIAL**. ARC-1's selected schema checks use the schema returned by the target. Published annotations explain how a format can encode field prerequisites. [Native schema validation](../../../src/adt/object-schema.ts) |
| 2026-11-02 | [`6c21748f`](https://github.com/SAP/abap-file-formats/commit/6c21748f) makes FUNC properties conditional on function type. | **PARTIAL**. ARC-1 has native processing-type and update attributes. AFF is a separate representation. Direct RFC execution stays outside core. [Write schemas](../../../src/handlers/schemas.ts), [ADR-0009](../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| 2026-11-02 | [`1b76a691`](https://github.com/SAP/abap-file-formats/commit/1b76a691) adds SIA2. | **GAP** for this AFF object family. ARC-1 supports read-only SIA6 separately. [ARC-1 read handler](../../../src/handlers/read.ts) |
| 2026-10-15 | [`e696ab88`](https://github.com/SAP/abap-file-formats/commit/e696ab88) and [`de3af420`](https://github.com/SAP/abap-file-formats/commit/de3af420) add SUSO and VCLS. | **GAP** in the [ARC-1 object type registry](../../../src/handlers/tool-registry.ts). A format entry gives no proof of a native lifecycle. |
| 2026-10-09 | [`e42c8003`](https://github.com/SAP/abap-file-formats/commit/e42c8003) changes the TABL settings schema. [`167121b0`](https://github.com/SAP/abap-file-formats/commit/167121b0) makes the MSAG message number required. | **ALREADY-HAVE** for native table settings and message class workflows. The format does not establish field parity with ARC-1's [table settings](../../../src/adt/table-settings.ts) and [message class](../../../src/handlers/write/create.ts) paths. |
| 2026-10-08 | [`7735861d`](https://github.com/SAP/abap-file-formats/commit/7735861d) revises UIAD v2 fields. | **ALREADY-HAVE** for native UIAD create/update with a target schema and candidate validation. [UIAD handler](../../../src/handlers/write/uiad.ts) |
| 2026-09-29 | [`a7a63b57`](https://github.com/SAP/abap-file-formats/commit/a7a63b57) adds DTEL documentation. The DTEL schema introduced in [`9435d851`](https://github.com/SAP/abap-file-formats/commit/9435d851) and revised in [`884ba67b`](https://github.com/SAP/abap-file-formats/commit/884ba67b) distinguishes data type categories. | **PARTIAL**. ARC-1 supports DTEL reads/writes through ADT XML. It does not serialize the AFF documentation file. [DDIC XML](../../../src/adt/ddic-xml.ts) |
| 2026-09-28 | [`0b04f0aa`](https://github.com/SAP/abap-file-formats/commit/0b04f0aa) adds AUTH and [`368fcd94`](https://github.com/SAP/abap-file-formats/commit/368fcd94) adds SUSH. | **PARTIAL**. ARC-1 reads authorization fields as native definitions. The formats are not evidence of additional authorized write operations. [Read handler](../../../src/handlers/read.ts) |
| 2026-08-24 | [`24e6f229`](https://github.com/SAP/abap-file-formats/commit/24e6f229) updates SMBC for 2608. | **ALREADY-HAVE** for native SMBC source and target schema checks. A separate SMBC generator is [FEAT-101](../../../docs_page/roadmap.md#feat-101). [Server-driven registry](../../../src/adt/server-driven.ts) |
| 2026-08-11 | [`f513e11c`](https://github.com/SAP/abap-file-formats/commit/f513e11c) adds APIS release-state metadata. | **ALREADY-HAVE** for reading release state and the gated C1 release action. ARC-1 uses the native ADT API. [API release implementation](../../../src/adt/api-release.ts), [SAPManage handler](../../../src/handlers/manage.ts) |
| 2026-07-31 | [`552149b9`](https://github.com/SAP/abap-file-formats/commit/552149b9) adds XSLT. | **PARTIAL**. ARC-1's native transformation reads return metadata and verbatim XML. [Read handler](../../../src/handlers/read.ts) |
| 2026-07-30 | [`02cf1049`](https://github.com/SAP/abap-file-formats/commit/02cf1049) adds DEVC. | **ALREADY-HAVE** for ARC-1 package operations using the native SAP contract. [SAPManage handler](../../../src/handlers/manage.ts) |
| 2026-07-29 | [`29f70c19`](https://github.com/SAP/abap-file-formats/commit/29f70c19) adds CHKE. | **PARTIAL**. ARC-1 prepares a read-only ATC exemption proposal under its verified local contract. A schema is not a submission or approval contract. [ATC proposal handler](../../../src/handlers/diagnose.ts), [#990](https://github.com/arc-mcp/arc-1/issues/990) |
| 2026-06-22 | [`a234e696`](https://github.com/SAP/abap-file-formats/commit/a234e696) adds TRAN. | **PARTIAL**. ARC-1 reads classic and selected native transaction definitions. [FEAT-62](../../../docs_page/roadmap.md#feat-62) retains the write qualification requirement. [Read handler](../../../src/handlers/read.ts) |
| 2026-06-19 | [`7b40098b`](https://github.com/SAP/abap-file-formats/commit/7b40098b) adds TABL tables and structures. | **ALREADY-HAVE** for native table and structure reads/writes, separate from AFF serialization. [Read handler](../../../src/handlers/read.ts), [write handler](../../../src/handlers/write/create.ts) |
| 2026-06-16 | [`aa47f944`](https://github.com/SAP/abap-file-formats/commit/aa47f944) adds TYPE. | **PARTIAL**. The December 1 scan found a source-read gap. [ARC-1 #1382](https://github.com/arc-mcp/arc-1/pull/1382) merged native type-group reads on December 2. The AFF schema alone does not establish a write lifecycle. |
| 2026-04-21 | [`b92c5f9e`](https://github.com/SAP/abap-file-formats/commit/b92c5f9e) adds ENQU. | **PARTIAL**. ARC-1 reads the native lock object definition. [Read handler](../../../src/handlers/read.ts) |
| 2026-04-13 | [`65294379`](https://github.com/SAP/abap-file-formats/commit/65294379) adds DTIX. | **PARTIAL**. ARC-1 can read active DTIX DDL. Draft and lifecycle qualification remain [FEAT-72](../../../docs_page/roadmap.md#feat-72). [Read handler](../../../src/handlers/read.ts) |

[Open SAP issues][issues] still identify gaps in format metadata and schema consistency, including
machine-readable file cardinality, table indexes and class source status. These issues describe
the file specification. They do not establish ARC-1 runtime defects.

_Last updated: 2026-12-01. Public AFF scan: 2026-04-04 through 2026-12-01, through commit `2972144d`._

[aff]: https://github.com/SAP/abap-file-formats/tree/2972144db54e8e5e4d68bab63bbd8f8b6755f008
[formats]: https://github.com/SAP/abap-file-formats/tree/2972144db54e8e5e4d68bab63bbd8f8b6755f008/file-formats
[spec]: https://github.com/SAP/abap-file-formats/blob/2972144db54e8e5e4d68bab63bbd8f8b6755f008/docs/specification.md
[clas]: https://github.com/SAP/abap-file-formats/tree/2972144db54e8e5e4d68bab63bbd8f8b6755f008/file-formats/clas
[ddls]: https://github.com/SAP/abap-file-formats/tree/2972144db54e8e5e4d68bab63bbd8f8b6755f008/file-formats/ddls
[bdef]: https://github.com/SAP/abap-file-formats/tree/2972144db54e8e5e4d68bab63bbd8f8b6755f008/file-formats/bdef
[tabl]: https://github.com/SAP/abap-file-formats/tree/2972144db54e8e5e4d68bab63bbd8f8b6755f008/file-formats/tabl
[enho]: https://github.com/SAP/abap-file-formats/tree/2972144db54e8e5e4d68bab63bbd8f8b6755f008/file-formats/enho
[issues]: https://github.com/SAP/abap-file-formats/issues
