# ABAP keyword documentation via native ADT

- **Priority**: Medium for evidence review. ARC-1 roadmap priority stays P3.
- **Source**: [4ce2af4](https://github.com/fr0ster/mcp-abap-adt/commit/4ce2af4), authored 2026-11-30; [PR #404](https://github.com/fr0ster/mcp-abap-adt/pull/404), released in [v25.0.0](https://github.com/fr0ster/mcp-abap-adt/releases/tag/v25.0.0).
- **ARC-1 component**: [FEAT-21](../../../../docs_page/roadmap.md#feat-21).

`GetAbapKeywordDocumentation` calls the ABAP system's discovery-advertised `/sap/bc/adt/docu/abap/langu` form. It parses the HTML into title, text, version choices and links. Keyword queries and topic links are distinct forms. A topic can carry a version and language. The upstream live tests cover an ordinary query, following a topic, and a miss. The last still produces HTTP 200 and a `Not found` page. The current tool excludes the `uri` position form, for which a probe returned the start page. The implementation documents first-page latency near 100 seconds on its cloud target. [Handler](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/src/handlers/system/readonly/handleGetAbapKeywordDocumentation.ts) · [Live tests](https://github.com/fr0ster/mcp-abap-adt/blob/v26.0.0/src/__tests__/integration/coverage/keywordDocumentation.live.test.ts).

ARC-1's live research found native HTML and broadly successful HTTP responses for misses, including on SAP_BASIS 7.50, 7.58 and 8.16. This implementation supplies evidence for the query/topic parsing approach. It leaves the contextual symbol contract and reliable size and failure behavior open. [ARC-1 probe](../../../research/2026-12-01-abap-f1-documentation.md).

**Decision**: GAP, covered by FEAT-21. Keep the two-release probe, structured no-result detection and output bounds as the resume criteria.
