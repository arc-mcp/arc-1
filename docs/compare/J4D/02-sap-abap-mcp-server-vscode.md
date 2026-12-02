# SAP ABAP MCP Server and ADT for VS Code

SAP distributes its ADT MCP server with ABAP Development Tools for Eclipse and with the
`SAPSE.adt-vscode` extension. Marketplace lists seven distinct VS Code extension versions,
through **1.2.1 (2026-11-12)**. Version 1.2 is the latest feature release described in SAP's
VS Code notes. The separate [Joule comparison](01-joule-for-developers.md) covers SAP's
licensed AI capabilities. [Marketplace version history][marketplace], [VS Code release notes][vscode-notes]

## Architecture and access controls

| Area | Documented behavior |
|------|---------------------|
| Host and ADT client | The server runs alongside the Eclipse or VS Code IDE and shares SAP's Java ADT client code. Eclipse supplies its ABAP projects and VS Code supplies its ABAP destinations. |
| MCP connection | Local HTTP at `http://localhost:<port>/mcp`, with generated bearer token. SAP documents default ports 2236 in VS Code and 2234 in Eclipse. SAP documents external MCP hosts and identifies Claude Code, Codex, OpenCode and GitHub Copilot CLI as supported clients. |
| SAP connection | The IDE's managed connectivity covers RFC with SSO or password and Cloud HTTP destinations. SAP describes compatibility down to NetWeaver 7.31 SP04 at the connection layer. Individual capabilities still depend on the backend, object type and license. |
| Access controls | The server and object-edit tool require opt-in. The 1.2 release documents restrictions by destination and package. Review tool availability and IDE settings for the intended host. |
| Support | SAP Help specifies a valid SAP Joule for Developers, ABAP AI capabilities license for tool support. Tools that use Joule require login to the Joule service. |
| Distribution | VS Code Marketplace and the Eclipse ADT plug-in. The MCP client connects to the IDE-hosted server. |

[SAP MCP overview][mcp-overview], [VS Code configuration][mcp-config],
[VS Code default port][mcp-tutorial], [Eclipse default port][eclipse-setup], [MCP tools and support terms][mcp-tools]

Eclipse ADT 3.60 documents enablement of the built-in server. The 3.58 guide describes it as
disabled. [Eclipse 3.60 release notes][eclipse-360], [Eclipse 3.58 guide][eclipse-358]

SAP's 1.2 VS Code release notes associate the new MCP tool group with BTP ABAP environment 2611,
S/4HANA Cloud Public Edition 2702, and S/4HANA and S/4HANA Cloud Private Edition 2027. SAP also
lists the group in its Eclipse ADT 3.62 notes and gives 2026-11-13 as its BTP availability date.
The matrix reports documented capabilities and qualifies the new group by release. The general
7.31 SP04 connection floor does not establish a per-tool feature floor. [VS Code release notes][vscode-notes],
[Eclipse 3.62 release notes][eclipse-notes], [BTP AI release notes][ai-notes]

## Tool families and ARC-1 coverage

SAP's October overview lists **34 tool IDs**. The VS Code release notes also list documentation
chat and object explanation tools. The count from the overview is a public inventory, and the
live list for a particular destination was not re-checked. The October names below supersede the
v1.0 labels used in the June analysis. [October tool inventory][mcp-overview],
[VS Code release notes][vscode-notes]

| Public SAP capability | Classification against ARC-1 main `a7e35186f` |
|-----------------------|-------------------------------------------------|
| Destination selection and write restrictions | **ALREADY-HAVE** for package controls and opt-in target access. ARC-1 additionally enforces an administrator safety ceiling and scopes, routing pinned mutations through exact target grants. [Authorization](../../../docs_page/authorization.md), [multi-target writes](../../../docs_page/multi-target-writes.md) |
| Generic repository create, validation, activation and generators | **PARTIAL**. `SAPWrite` and `SAPActivate` cover explicit object families. ARC-1 runs the native table-based RAP generator with bounded inputs and read-back. Additional generator discovery and use are tracked under [FEAT-102](../../../docs_page/roadmap.md#feat-102). [Native generator handler](../../../src/handlers/write/generate.ts), [activation](../../../src/handlers/activate.ts) |
| Repository search and source read | **ALREADY-HAVE** at the workflow level. SAP searches repository names and reads repository files. ARC-1 searches by name/type and reads named objects, versions, methods and line ranges through the relevant object handlers. [Search](../../../src/handlers/search.ts), [read](../../../src/handlers/read.ts) |
| Exact replacement by repository file | **PARTIAL**. ARC-1 offers exact preconditioned edits for programs, includes and tables on-premises, and member/include editing on supported classes. SAP's file-based workflow has a different type and editor identity contract. [Write schema](../../../src/handlers/schemas.ts), [class editing](../../../src/handlers/write/class-edit.ts), [COMPAT-20](../../../docs_page/roadmap.md#compat-20) |
| AFF schema and file URI lookup | **PARTIAL**. ARC-1 validates selected headers and checks native JSON schemas on selected server-driven writes. For opening native VS Code objects it delegates the canonical editor lookup to SAP's ADT MCP. See the [AFF comparison](03-abap-file-formats-opportunity.md) and [IDE integration](../../../docs_page/ide-integration.md). |
| Class and interface include outline | **PARTIAL**. SAP returns document symbols for a class or interface include. ARC-1 can return class structure and focused source with named methods, grep and line ranges. [Class reads](../../../src/handlers/read.ts), [bounded overview research](../../../docs_page/roadmap.md#feat-96) |
| ABAP Unit, syntax checks, ATC and deterministic quick fixes | **ALREADY-HAVE** for the public task categories. ARC-1 can report ABAP Unit coverage, bind an ATC variant and preview or apply verified deterministic fixes through its diagnostic actions. [Diagnostics handler](../../../src/handlers/diagnose.ts), [syntax checks](../../../src/handlers/syntax.ts), [tool reference](../../../docs_page/tools.md#sapdiagnose) |
| ATC exemption approver listing and request | **PARTIAL**. ARC-1 ships read-only exemption proposal preparation for a finding from a verified local ATC run. Submission and approver selection are tracked in [#990](https://github.com/arc-mcp/arc-1/issues/990). [ARC-1 action](../../../src/handlers/diagnose.ts), [live contract research](../../research/issues/990-atc-exemption-request.md) |
| Transport request lookup, create and source diff | **ALREADY-HAVE**. ARC-1 supports bounded review with explicit evidence and status-sensitive source selection. SAP's separate IDE Transport Organizer includes release and assignment. [ARC-1 transport](../../../src/handlers/transport.ts), [review workflows](../../../docs_page/review-workflows.md) |
| Business service info and service-binding actions | **ALREADY-HAVE** for reading OData service info and supported binding publish/unpublish actions. SAP documents the service binding as the supported object-specific action example in October. [ARC-1 OData service info](../../../src/adt/service-info.ts), [write tool reference](../../../docs_page/tools.md#sapwrite) |
| Feed queries and schema lookup | **PARTIAL**. SAP exposes an FQL feed query and schema discovery and names short dumps, gateway errors and system messages. ARC-1 uses typed diagnostic actions and discovery for dump filter fields. Generic feed-query parity and complete feed availability are not established. [Diagnostics](../../../src/handlers/diagnose.ts), [feed schema](../../../src/adt/feed-schema.ts) |
| SAP-hosted documentation, explanations and AI ATC fixes | **PARTIAL**. ARC-1 provides source, context and diagnostics to the calling agent. Its [explanation](../../../skills/explain-abap-code/SKILL.md) and [migration](../../../skills/migrate-custom-code/SKILL.md) skills orchestrate that work. |
| Debugger and RFC connectivity | **NOT-PLANNED** in ARC-1 core. SAP documents RFC as an ADT connection and debugging as an IDE capability. The public MCP inventory does not establish an MCP debugger. [ADR-0009](../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md), [Marketplace IDE capabilities][marketplace] |

## Release and relevance tracker

Marketplace dates use the earliest UTC timestamp for each version across platform variants.
SAP's release announcement dates can be later than Marketplace availability.

| Date | Release or source | Change and ARC-1 relevance |
|------|-------------------|----------------------------|
| 2026-11-13 | [BTP 2611 AI release notes][ai-notes] | Records GA availability of the file, search, syntax, feed, ATC exemption, documentation, and explanation tool families. Scope and classification follow the table above. |
| 2026-11-12 | [VS Code extension 1.2.1][marketplace] | Current Marketplace patch. Separate behavior changes were not established from the public notes. |
| 2026-10-19 | [SAP's 1.2 MCP announcement][mcp-overview] | New read/edit, AFF URI and schema, object check/search/outline, feed and ATC exemption tools. IDE-hosted server documented for external coding agents. See the **PARTIAL** scopes above. |
| 2026-10-16 | [VS Code extension 1.2.0][marketplace] | Artifact availability. SAP adds IDE views for transports, feeds and source versions, plus the SQL Notebook and more object types. These IDE views are distinct from the MCP inventory. [1.2 release notes][vscode-notes] |
| 2026-08-14 | [VS Code extension 1.1.2][marketplace] | Marketplace patch. Separate behavior changes were not established from public notes. |
| 2026-07-24 | [VS Code extension 1.1.1][marketplace] | Marketplace patch. Separate behavior changes were not established from public notes. |
| 2026-07-16 | [VS Code extension 1.1.0][marketplace] | The [July 21 release announcement][vscode-july] documents ATC and transport diff MCP tools, plus IDE support for programs, includes, function groups and modules, tables and additional RAP objects. **ALREADY-HAVE** for ATC runs and transport review. [Diagnostics](../../../src/handlers/diagnose.ts), [transport review](../../../src/handlers/transport-review.ts) |
| 2026-06-11 | [VS Code extension 1.0.1][marketplace] | SAP's [July announcement][vscode-july] identifies RFC with password as the patch addition. **NOT-PLANNED** for direct RFC in ARC-1 core. [ADR-0009](../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| 2026-05-29 | [VS Code extension 1.0.0][marketplace] | Initial Marketplace entry, available before this scan window. |

## Verification limits

The public record covers the documented tool surface, release dates, transport and safety
preferences. The current internal dependency list, live tool count per destination, full
backend/tool compatibility matrix, post-login identity pin and build-time security controls
could not be re-checked from the closed implementation.

_Last updated: 2026-12-01. Public release and documentation scan: 2026-06-02 through 2026-12-01._

[marketplace]: https://marketplace.visualstudio.com/items?itemName=SAPSE.adt-vscode&ssr=false#version-history
[vscode-notes]: https://help.sap.com/docs/abap-cloud/abap-development-tools-for-visual-studio-code/what-s-new
[vscode-july]: https://community.sap.com/t5/technology-blog-posts-by-sap/abap-development-tools-for-visual-studio-code-version-1-1-released/bc-p/14491217/highlight/true
[mcp-overview]: https://community.sap.com/t5/technology-blog-posts-by-sap/abap-development-tools-mcp-server-major-update-available/bc-p/14508044/highlight/true
[mcp-config]: https://help.sap.com/docs/abap-cloud/abap-development-tools-for-visual-studio-code/configuring-adt-mcp-server-ed94320814734d97801f51a5b6deb802
[mcp-tutorial]: https://developers.sap.com/tutorials/abap-dev-adt-mcp-server-tools
[mcp-tools]: https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/model-context-protocol-tools?locale=en-US
[eclipse-setup]: https://community.sap.com/t5/technology-blog-posts-by-sap/s-4hana-custom-code-migration-agent-accelerating-ecc-to-sap-s-4hana/bc-p/14490392/highlight/true
[eclipse-360]: https://help.sap.com/docs/ABAP_Cloud/bbcee501b99848bdadecd4e290db3ae4/cbe6ee73bce04073a5271ad0de401208.html?locale=en-US
[eclipse-358]: https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/situation-objects
[eclipse-notes]: https://help.sap.com/docs/ABAP_Cloud/bbcee501b99848bdadecd4e290db3ae4/fb7e9c2d1cbb4766bac7d0d03217979a.html
[ai-notes]: https://help.sap.com/docs/ABAP_AI/562bdee12d2c4effbbd2bd852d85bd1e/bfbab3f3e8a84fa29b2b6e798c8fd1e7.html
