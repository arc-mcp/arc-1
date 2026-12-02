# ARC-1 Competitive Landscape

This folder contains detailed analysis documents for each SAP ADT / MCP project in the ecosystem. These documents serve as a living reference to:

1. **Track feature parity** -- understand what ARC-1 has vs. what competitors offer
2. **Identify adoption opportunities** -- bug fixes and patterns from other projects that can benefit ARC-1
3. **Evaluate placement** -- determine if a feature belongs in ARC-1 (developer tools) or [mcp-sap-docs](https://github.com/marianfoo/mcp-sap-docs) (documentation/search)

## Projects Analyzed

The [feature matrix](00-feature-matrix.md) records the 2026-12-01 scan, including dated star and
release counts. The [adoption assessment](10-adoption-priorities.md) records the two read workflows merged on December 2 and the evidence needed for the deferred ideas. Each project document gives its own scan window and upstream sources.

| # | Project | Type | Language | Status |
|---|---------|------|----------|--------|
| 1 | [oisee/vibing-steampunk](01-vibing-steampunk.md) | Upstream ADT MCP server and CLI | Go | Active, v2.62.1 |
| 2 | [mario-andreschak/mcp-abap-abap-adt-api](02-mcp-abap-abap-adt-api.md) | ADT MCP wrapper, with the underlying abap-adt-api tracked separately | TypeScript | Wrapper main refreshed in September 2026 |
| 3 | [mario-andreschak/mcp-abap-adt](03-mcp-abap-adt.md) | Read-only ADT MCP server | TypeScript | TLS, pagination and MCP SDK changes in 2026 |
| 4 | [AWS ABAP Accelerator](04-aws-abap-accelerator.md) | ADT MCP server for Amazon Q Developer | Python | Deprecated 2026-10-13. See the successor assessment |
| 5 | [fr0ster/mcp-abap-adt](05-fr0ster-mcp-abap-adt.md) | ADT MCP server with core and compact variants | TypeScript | Active, v26.0.0 |
| 6 | [lemaiwo/btp-sap-odata-to-mcp-server](06-btp-odata-mcp.md) | OData-to-MCP bridge | TypeScript | Dual destinations and V4 discovery fixes merged in May 2026 |
| 7 | [DassianInc/dassian-adt and albanleong/abap-mcpb](07-dassian-adt.md) | ADT MCP server and desktop bundle | TypeScript | Dassian changed its Entra, health and OAuth routes in October 2026 |
| 8 | [Dassian ADT Gap Analysis](08-dassian-adt-feature-gap.md) | Comparison of specific developer workflows | — | Rechecked 2026-12-01 |
| 9 | [jfilak/sapcli](09-sapcli.md) | ADT CLI for developer and CI workflows | Python | Active, rolling `latest` |
| 10 | [SAP Joule for Developers](J4D/01-joule-for-developers.md) | SAP ABAP AI capabilities for developers | — | Public SAP documentation |
| 11 | [SAP ABAP MCP Server and ADT for VS Code](J4D/02-sap-abap-mcp-server-vscode.md) | SAP's ADT MCP server bundled with Eclipse and VS Code | Java / TypeScript | VS Code extension v1.2.1 on Marketplace |
| 12 | [ABAP File Formats (AFF) Opportunity](J4D/03-abap-file-formats-opportunity.md) | AFF support and related opportunities for ARC-1 | — | See current evidence and the remaining comparisons |

## How to Update

Use the repository's [compare-projects command](../../.claude/commands/compare-projects.md) for a
fresh pass. Read the upstream releases, commits and issues since each project's last scan, apply the
[tracker update procedure](../../.claude/commands/update-competitor-tracker.md) to tracked repos, and
verify ARC-1 claims against current `main`. Record deferred ideas in the
[idea roadmap](../../docs_page/roadmap.md) when there is evidence to support them.

## Feature Placement Guide

| If the feature is about... | It belongs in... |
|----------------------------|-----------------|
| ABAP source code read/write/activate | ARC-1 |
| ADT operations such as transport and lint | ARC-1 |
| Generic ABAP execution, direct RFC and interactive debugging | Outside ARC-1 core. See [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| SAP documentation search | mcp-sap-docs |
| SAP community content | mcp-sap-docs |
| OData service discovery/execution | Separate project (not ADT) |
| BTP deployment/auth patterns | ARC-1 (server-side) |
