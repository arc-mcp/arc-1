# SAP Joule for Developers, ABAP AI Capabilities

SAP made the side-by-side ABAP AI offering with agentic capabilities available in June 2026.
The service runs on SAP BTP and works with SAP Business AI Platform, ABAP environment,
S/4HANA Cloud Public Edition and S/4HANA Cloud Private Edition 2021 or later. SAP qualifies
availability for S/4HANA on-premises 2021, 2022, 2023 or 2025 under special RISE contract conditions. Eligibility,
IDE and backend support are specific to the capability. [SAP availability announcement][joule-ga],
[SAP administrator guide][joule-admin]

The earlier on-stack promotional option expired on 2026-09-30. SAP's side-by-side offering
uses AI units and is configured separately from the developer's ABAP system connection. SAP
documents Joule workflows in Eclipse and predictive code completion in VS Code. External
coding agents can also use the IDE-hosted [ADT MCP server](02-sap-abap-mcp-server-vscode.md).
Use the MCP tool documentation to distinguish tools that require a Joule login from the
general support entitlement. [ABAP AI release notes][ai-notes], [MCP tool requirements][mcp-tools]

## IDE capabilities and ARC-1 coverage

The classifications compare user workflows on ARC-1 main `a7e35186f`. For ARC-1, the calling
agent provides the language model and can use the published skills alongside the MCP tools.
[SAP ABAP AI capability guide][joule-capabilities], [ARC-1 skill inventory](../../../docs_page/skills.md)

| SAP workflow | ARC-1 classification and evidence |
|--------------|-----------------------------------|
| Joule Chat and documentation chat | **PARTIAL**. A calling agent can combine ARC-1 with a documentation MCP server for research and citations. SAP's own chat and documentation service run separately. [ARC-1 skills guide](../../../docs_page/skills.md), [SAP ABAP AI release notes][ai-notes] |
| Explain ABAP or CDS code, including function groups | **ALREADY-HAVE** for agent-led explanations with source and dependencies. ARC-1 has a function-group reader and an [explanation skill](../../../skills/explain-abap-code/SKILL.md). [Repository read handler](../../../src/handlers/read.ts), [SAP ABAP AI release notes][ai-notes] |
| ABAP Unit test generation and test doubles | **PARTIAL**. The first-party skill handles dependency discovery, test-double choices and scoped source writes. ARC-1 runs tests and reports coverage. Joule has its own IDE generation and review flow. [Unit test skill](../../../skills/generate-abap-unit-test/SKILL.md), [diagnostics handler](../../../src/handlers/diagnose.ts) |
| CDS Unit Test Generation | **PARTIAL**. The skill generates CDS tests. `SAPDiagnose action=cds_testcases` reads native suggestions on qualified backends, and an external agent generates test data and code. SAP documents its own CDS test generation wizard. [CDS Unit skill](../../../skills/generate-cds-unit-test/SKILL.md), [diagnostic handler](../../../src/handlers/diagnose.ts), [SAP CDS generation][cds-tests] |
| Predictive code completion | **NOT-PLANNED** as a core MCP IDE UI. SAP places AI ghost text in the editor. ARC-1's `SAPNavigate` exposes the separate ADT completion API. [Navigation handler](../../../src/handlers/navigate.ts), [SAP ABAP AI release notes][ai-notes] |
| OData UI service from scratch | **ALREADY-HAVE** at the workflow level. ARC-1 ships a [RAP service skill](../../../skills/generate-rap-service/SKILL.md), `SAPWrite batch_create` and support for SAP's table-based RAP service generator. [Native generator handler](../../../src/handlers/write/generate.ts), [SAP capability guide][joule-capabilities] |
| RAP Business Logic Prediction | **ALREADY-HAVE** for agent-authored determinations and validations. ARC-1 provides [RAP logic guidance](../../../skills/generate-rap-logic/SKILL.md), behavior handler scaffolding and guarded method edits. [RAP authoring](../../../src/handlers/write/rap.ts) |
| CDS annotation generation | **PARTIAL**. Joule adds an Eclipse chat command for UI annotations with a native review dialog. ARC-1 supports CDS and metadata extension reads/writes and a [Fiori Elements skill](../../../skills/convert-ui5-to-fiori-elements/SKILL.md). The calling agent supplies the proposal and review interface. [SAP ABAP AI release notes][ai-notes], [ARC-1 write handler](../../../src/handlers/write.ts) |
| Embedded analytics star schema | **ALREADY-HAVE** at the workflow level. The [star schema skill](../../../skills/generate-analytics-star-schema/SKILL.md) guides an agent through cube, dimension and text views using ARC-1 tools. SAP's capability is an IDE wizard. [SAP capability guide][joule-capabilities] |
| Custom Code Migration AI Assistant | **PARTIAL**. ARC-1 has [migration](../../../skills/migrate-custom-code/SKILL.md) and [migration dossier](../../../skills/sap-migration-dossier/SKILL.md) skills. The tools expose ATC variants, structured results, verified deterministic fixes and guarded source changes. The SAP Custom Code Migration app and its AI assistance have a separate product workflow. [ARC-1 diagnostic handler](../../../src/handlers/diagnose.ts), [SAP ABAP AI release notes][ai-notes] |
| Consume and Extensibility Assistant | **NOT-PLANNED** as parity targets for the retired on-stack features. SAP explicitly excluded both features from the current side-by-side offering. ARC-1 already reads service consumption model properties through `SAPRead SRVC`. [SAP retirement notice][ai-notes], [ARC-1 read handler](../../../src/handlers/read.ts) |
| ABAP AI SDK with ISLM | **NOT-PLANNED** in ARC-1 core. SAP documents the SDK for ABAP applications that need to call language models. ARC-1 supports developer tools. [SAP ABAP AI release notes][ai-notes], [ARC-1 architecture scope](../../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |

## Custom Code Migration Agent and October announcements

SAP's published Custom Code Migration Agent workflow covers an ECC-to-S/4HANA migration
targeting releases 2021 or later. The documented workflow uses Eclipse ADT MCP with GitHub
Copilot Pro or Amazon Q Developer Pro. SAP lists developer access and licensing among its
prerequisites. In October it also announced ABAP Clean Core Adaptation and ABAP Application
Modernization agents. Their general availability and tool contracts were not established by
that announcement. [Migration agent requirements][migration-agent], [SAP TechEd announcement][teched]

**PARTIAL**. ARC-1 already supports scoped ATC checks, validated quick fixes, transport review and
clean-core or migration workflows with first-party skills. The SAP agents have separate
commercial, orchestration and approval flows. [ARC-1 ATC handler](../../../src/handlers/diagnose.ts),
[transport review](../../../docs_page/review-workflows.md), [clean-core skill](../../../skills/sap-clean-core-atc/SKILL.md)

## Updates to the April comparison

The earlier PrettyPrint, deterministic quick-fix, unit-test skill, RAP generator and analytics
skill TODOs have shipped. The remaining guarded refactoring and keyword/position help topics
are [FEAT-05](../../../docs_page/roadmap.md#feat-05) and [FEAT-21](../../../docs_page/roadmap.md#feat-21).
SAP's documentation chat is a separate capability from native ABAP keyword documentation.
[PrettyPrint handler](../../../src/handlers/lint.ts), [diagnostic handler](../../../src/handlers/diagnose.ts),
[ARC-1 skill inventory](../../../docs_page/skills.md)

## Release and relevance tracker

| Date | Public release or announcement | Change and ARC-1 relevance |
|------|--------------------------------|----------------------------|
| 2026-11-13 | [BTP AI What's New][ai-notes] | SAP records availability of updated ADT MCP tools, including documentation chat and repository explanations. **PARTIAL** for SAP-hosted AI services. See the [MCP comparison](02-sap-abap-mcp-server-vscode.md). |
| 2026-10-28 | [SAP TechEd 2026 ABAP update][teched] | SAP describes migration, clean-core adaptation and modernization agents. **PARTIAL** at the workflow level. Individual agent release and operation contracts need separate evidence. |
| 2026-09-30 | [BTP AI What's New][ai-notes] | SAP ended the promotional on-stack option and removed Consume and Extensibility Assistant from its side-by-side documentation. **NOT-PLANNED** as Joule parity work. |
| 2026-08-14 | [BTP AI What's New][ai-notes] | Eclipse Joule adds CDS annotation generation and review. **PARTIAL** via ARC-1 CDS authoring and the calling agent. |
| 2026-08-06 | [BTP AI What's New][ai-notes] | Joule adds function-group explanation. SAP records unified diff as an MCP tool. **ALREADY-HAVE** for agent explanations with read context and bounded CTS review. |
| 2026-06-12 | [Side-by-side Joule GA announcement][joule-ga] | Availability expands to Private Edition 2021 and later. **PARTIAL** overlap with ARC-1's independent ADT connectivity and client-side agent model. |
| 2026-05-29 | [BTP AI What's New][ai-notes] | SAP documents predictive completion and the agentic ADT MCP workflow in VS Code. **NOT-PLANNED** for the embedded completion UI and **PARTIAL** overlap for developer MCP workflows. |
| 2026-05-15 | [BTP AI What's New][ai-notes] | SAP documents Eclipse side-by-side setup and side-by-side code proposals for custom-code ATC findings. **PARTIAL** via ARC-1 ATC plus external agent and skills. |

The historical [April reference PDF](ADT_AI_TOOLS.pdf) remains available. The released client,
backend and entitlement combinations are drawn from the public notes above. Exact responses,
per-system tool availability and private service internals were not re-checked.

_Last updated: 2026-12-01. Public release and documentation scan: 2026-04-14 through 2026-12-01._

[joule-ga]: https://community.sap.com/t5/artificial-intelligence-blogs-posts/sap-joule-for-developers-abap-ai-capabilities-including-agentic/ba-p/14417633
[joule-admin]: https://help.sap.com/docs/abap-ai/generative-ai-in-abap-cloud/prerequisites-and-required-authorizations?ai=true
[joule-capabilities]: https://help.sap.com/docs/abap-ai/generative-ai-in-abap-cloud/joule-for-developers-abap-ai-capabilities-5f175c94900741d6af3dbb23ce37e81a?locale=en-US
[ai-notes]: https://help.sap.com/docs/ABAP_AI/562bdee12d2c4effbbd2bd852d85bd1e/bfbab3f3e8a84fa29b2b6e798c8fd1e7.html
[mcp-tools]: https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/model-context-protocol-tools?locale=en-US
[cds-tests]: https://help.sap.com/docs/abap-ai/generative-ai-in-abap-cloud/cds-test-generation
[migration-agent]: https://help.sap.com/docs/abap-ai/generative-ai-in-abap-cloud/custom-code-migration-agent-1
[teched]: https://community.sap.com/t5/technology-blog-posts-by-sap/agentic-ai-for-abap-development-what-s-new-at-sap-teched-2026/bc-p/14513416
