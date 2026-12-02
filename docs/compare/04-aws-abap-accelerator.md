# AWS ABAP Accelerator for Amazon Q Developer

The public repository was deprecated on **2026-10-13**. Its [deprecation commit][deprecation]
removed the application and container recipe from the default branch and pointed readers to
[Modernization Agents for SAP ABAP on AWS][successor]. The comparison below describes the last
public implementation, [`e8cd4413`][snapshot] (2026-08-11). On 2026-12-01, the legacy repository
had 58 stars and no GitHub releases or tags. The legacy Dockerfile labels the image `1.0.0`.

## Last public implementation

The Accelerator is a Python ADT MCP server for ABAP development and migration assessments. The
[local entry point][local] and [enterprise entry point][enterprise] select Streamable HTTP. The
local server class also has a [stdio branch][server], which the shipped local entry point does
not select. The code can pass SSE to FastMCP, but both published launch paths choose Streamable
HTTP. The [deployment guide][legacy-readme] places external HTTPS at the AWS load balancer for
central deployment.

The [Dockerfile][dockerfile] targets Python 3.12 and runs the enterprise entry point as a non-root
user. It refers to an `.env.example` file absent from that source tree, so the
recipe requires that file to be supplied before a stock build. The project lists FastMCP, FastAPI,
Uvicorn, aiohttp, Pydantic, defusedxml, cryptography and boto3 among its dependencies. The source
tree contains no test suite or public CI workflow. [Dependency manifest][requirements],
[repository tree][snapshot]

### Tool surface

Both local and enterprise registrations define 15 tools under the `aws_abap_cb_` prefix.
The enterprise path adds a configured SAP target selector to tool calls.
[Local registrations][server], [enterprise registrations][tools]

| Area | Tools | Scope |
|---|---|---|
| Connection | `connection_status` | Status from the server's connection state |
| Object discovery and source | `get_objects`, `get_source`, `search_object` | Package and repository reads. Reads cover classes, programs and RAP objects, with type-specific routing limits |
| Development | `create_object`, `update_source`, `activate_object`, `activate_objects_batch` | RAP-focused create and update. Create accepts a transport request and class template fields. Activation can handle a batch and retry selected dependency failures |
| Quality and tests | `check_syntax`, `run_atc_check`, `run_unit_tests`, `get_test_classes`, `create_or_update_test_class` | ATC summary, ABAP Unit coverage option and test-include generation. See the verification limitations below |
| Migration and CTS | `get_migration_analysis`, `get_transport_requests` | Single-object migration advisory and transport listing. Migration can return a demonstration result after a failed ADT request |

### Authentication and deployment controls

- The SAP client includes Basic, X.509, cookie, reentrance-ticket and SAML paths. Enterprise mode
  supports a FastMCP OAuth proxy with an upstream identity provider and can issue short-lived
  X.509 certificates for SAP principal propagation. Configured host, client and username are
  connection inputs. The inspected code does not pin them to values independently observed from
  SAP after logon. [Client][client], [OAuth proxy][oauth], [enterprise deployment guide][legacy-readme]
- A local setup uses its configured SAP system. Enterprise mode can select targets configured in
  a multi-system YAML file. Documented credential sources include environment, keychain, an
  interactive setup and AWS Secrets Manager. [Multi-system manager][targets],
  [deployment guide][legacy-readme]
- The client uses defusedxml and input sanitizers, and source updates include a lock lifecycle.
  SAP authorizations are the write boundary. The deployment guide recommends ALB host rules,
  WAF rate limiting, CloudWatch logging, container scanning and image SBOMs. The repository
  includes usage tracking and search throttling. Its public tree has no CI evidence for secret
  scanning, image scanning, SBOM production or parser fuzzing. [Client][client],
  [deployment guide][legacy-readme], [repository tree][snapshot]

## Comparison with ARC-1

| Capability or remaining difference | Classification | Evidence and scope |
|---|---|---|
| Per-user SAP identity and Entra-backed MCP authentication | **PARTIAL** | ARC-1 supports OIDC and per-user principal propagation through its supported SAP routes. The Accelerator's AWS-hosted X.509 issuer is a different deployment model. [Enterprise authentication](../../docs_page/enterprise-auth.md), [custom certificate changes][certificate] |
| AWS Secrets Manager credential source and customer-managed X.509 issuer | **GAP** | The Accelerator documents AWS secret sources and issuance. ARC-1's supported auth and deployment configuration is documented without those integrations. [Configuration reference](../../docs_page/configuration-reference.md), [enterprise authentication](../../docs_page/enterprise-auth.md), [legacy deployment guide][legacy-readme] |
| Multi-target selection, batch activation, transports and output bounds | **ALREADY-HAVE** for the overlapping workflows | ARC-1 has opt-in BTP multi-target routes with scoped pinned writes, guarded ADT batch activation, CTS management and bounded reads. Its batch activation follows SAP preaudit evidence and reports non-execution. [Multi-target writes](../../docs_page/multi-target-writes.md), [activation code](../../src/adt/devtools.ts), [transport handler](../../src/handlers/transport.ts), [source reads](../../docs_page/tools.md#sapread) |
| ABAP Unit coverage and ATC output | **ALREADY-HAVE** | ARC-1 exposes ABAP Unit coverage, structured ATC findings, and CI-oriented results with completeness checks. [Diagnostics handler](../../src/handlers/diagnose.ts), [CI ATC/AUnit](../dev-guide.md#ci-atcaunit) |
| Class creation and test-class authoring | **PARTIAL** | Accelerator tools accept class template fields and generate local test-class source from method inputs. ARC-1 accepts ABAP source and supports explicit test-include writes and source preconditions. [Accelerator registrations][tools], [ARC-1 class definition edits](../../docs_page/tools.md#class-section-surgery), [ARC-1 skills](../../docs_page/skills.md) |
| Migration analysis | **PARTIAL** | The Accelerator attempts a dedicated ADT request and falls back to demonstration output on failure. Native endpoint availability was not verified. ARC-1 offers migration skills based on inventory, usage, ATC and Clean Core evidence. [Accelerator client][client], [ARC-1 skills](../../docs_page/skills.md) |
| SAP readiness probe | **PARTIAL** | The legacy tool reports cached connection state. An unmerged proposal added an authenticated discovery probe. ARC-1's own HTTP liveness check is distinct from the pending readiness use case. [Proposal][pr18], [OPS-02](../../docs_page/roadmap.md#ops-02) |

ARC-1 also exposes code navigation, gated SQL and table preview, package and operation allowlists,
surgical source edits, abaplint, and a broader object surface. Its scope and safety ceiling are
documented in the [tool reference](../../docs_page/tools.md) and
[authorization guide](../../docs_page/authorization.md).

## Successor

AWS describes Modernization Agents for SAP as sample workflows for Kiro. The public overview
describes a suite combining an MCP server with Kiro Powers for ABAP, BW and PI/PO. The ABAP agent
is intended for ECC-to-S/4HANA conversion, Clean Core remediation, documentation and testing.
That scope is broader than an ADT MCP server. [AWS announcement][announcement],
[public project overview][overview]

The public overview repository contains documentation, a license and an architecture diagram.
The exact ABAP implementation repository named by the deprecation notice returned HTTP 404
to the authenticated GitHub API on 2026-12-01. AWS's registration page says it grants repository
access after registration. The public material establishes the MCP component and describes SAP
connectivity, with Basic and hosted principal-propagation deployment options. It does not expose
the ABAP implementation, tool inventory or ADT wire contract. The legacy server's ADT-based
implementation cannot establish what the successor uses. [Deprecation commit][deprecation],
[public project overview][overview], [registration page][registration]

A separate feature-matrix column or comparison is premature while the implementation is gated.
This page tracks the public evidence without transferring legacy tool or deployment claims to
the new offering.

## Changelog & relevance tracker

Dates below are UTC. Issues and PRs use their creation dates. This scan found no tagged release
notes. September proposals were still open when checked.

| Date | Upstream source and change | ARC-1 comparison |
|---|---|---|
| 2026-11-23 | [Issue #21][issue21] reports a pending invitation after registration for the successor. | **NOT-PLANNED**. Access is an AWS distribution matter. The published registration requirement and API 404 define the evidence boundary for this scan. |
| 2026-10-13 | [`e53bca9e`][deprecation] removed 66 code/configuration files and replaced the README with the deprecation notice and successor links. | **NOT-PLANNED**. Retain the last public implementation as historical evidence. |
| 2026-09-18 | [Issue #20][issue20] reports unencoded namespace names in ADT object paths and a misleading ATC result after the failed request. | **ALREADY-HAVE** for the corresponding controls. ARC-1 percent-encodes object path segments and checks ATC completeness. [ADT client](../../src/adt/client.ts), [namespace tests](../../tests/unit/adt/client.test.ts), [ATC implementation](../../src/adt/atc.ts) |
| 2026-09-09 | [Issues #12][issue12] and [#14][issue14], with [PR #15][pr15] and [PR #16][pr16], report a DDIC structure misroute and propose consuming search-returned URIs and adding table data preview. | **ALREADY-HAVE** for TABL table/structure routing and gated ADT data preview. General discovery-first routing is already tracked in [ARCH-01](../../docs_page/roadmap.md#arch-01). [ADT client](../../src/adt/client.ts), [query handler](../../src/handlers/query.ts) |
| 2026-09-09 | [Issue #13][issue13] reports full replacement of the test include and a misleading synthetic name. | **ALREADY-HAVE** for explicit class-local write targeting and guarded editable-source updates. Whole-include replacement in ARC-1 is an explicit choice. [Source preconditions](../dev-guide.md#guard-source-writes-across-tool-calls-850), [class edit implementation](../../src/handlers/write/class-edit.ts) |
| 2026-09-09 | [Issue #11][issue11] and [PR #17][pr17] cover session failures masked as no matches. [PR #18][pr18] proposes checking the live session for connection status. | **ALREADY-HAVE** for controlled authentication recovery and typed request errors. **PARTIAL** for a general readiness probe. [ADT HTTP client](../../src/adt/http.ts), [OPS-02](../../docs_page/roadmap.md#ops-02) |
| 2026-09-09 | [Issue #10][issue10] reports success-shaped syntax, AUnit and ATC responses when tests failed to execute or SAP responses failed. | **ALREADY-HAVE** for explicit non-processed syntax results and completeness-aware CI ATC/AUnit. These controls have their documented release and workflow boundaries. [ADT checks](../../src/adt/devtools.ts), [CI ATC/AUnit](../dev-guide.md#ci-atcaunit) |
| 2026-09-09 | [Issue #9][issue9] reports truncated reads and failures writing large objects. [PR #19][pr19] separately proposes durable launch documentation. | **ALREADY-HAVE** for explicit focused source reads and write preconditions. ARC-1 documents the remaining default large-read policy in [FEAT-96](../../docs_page/roadmap.md#feat-96). **NOT-PLANNED** for the Accelerator-specific launch change. [ARC-1 source reads](../../docs_page/tools.md#sapread) |
| 2026-08-11 | [`e8cd4413`][snapshot] treats generation without activation and without syntax errors as an already-active no-op. It also tolerates missing activation properties. | **PARTIAL**. ARC-1 reports explicit non-execution and asks the caller to verify object state, so the skipped response is not proof of activation. [Activation response parser](../../src/adt/devtools.ts) |
| 2026-07-20 | [`ff31e158`][sanitize] changes class-name logging to use the compiled control-character expression correctly. | **ALREADY-HAVE** for write input validation and log redaction. The patch changes logging and does not resolve the later namespace routing report. [Write schemas](../../src/handlers/schemas.ts), [error formatting](../../src/handlers/dispatch.ts) |
| 2026-07-09 | [PR #8][pr8] proposes reconnecting across authentication providers after additional session expiry responses. | **ALREADY-HAVE** for controlled recovery. ARC-1 restricts replay of mutations and requires a CSRF challenge for a pinned write retry. [ADT HTTP client](../../src/adt/http.ts) |
| 2026-05-21 | [Issue #7][issue7] reports truncation on source reads, with later follow-up pointing to the reproduction in #9. | **ALREADY-HAVE** for scoped source reads and explicit response-limit errors. Default large-source policy remains under [FEAT-96](../../docs_page/roadmap.md#feat-96). [Bounded response reader](../../src/adt/bounded-response.ts) |
| 2026-05-08 | [`ec6e6850`][certificate] inherits allowed subject fields from the CA when minting a short-lived SAP client certificate. | **PARTIAL**. ARC-1 supports per-user SAP access via its existing propagation routes. It does not adopt the AWS-hosted CA issuer from this sample. [Enterprise authentication](../../docs_page/enterprise-auth.md) |
| 2026-05-05 | [`7a88ec3b`][entra] makes the FastMCP OAuth proxy's advertised and fallback scopes configurable for Entra. | **ALREADY-HAVE** for Entra/OIDC MCP support. ARC-1 uses its own issuer, audience and scope configuration. [Enterprise authentication](../../docs_page/enterprise-auth.md), [HTTP server](../../src/server/http.ts) |

The two open follow-ups from the March baseline are closed for this comparison. ARC-1 has
[transport selection and management](../../src/handlers/transport.ts) and
[native batch activation](../../src/adt/devtools.ts). The public source and unmerged proposals
do not establish a new roadmap item.

_Last updated: 2026-12-01 (scan range 2026-03-30 to 2026-12-01)._

[deprecation]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/commit/e53bca9e
[snapshot]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/tree/e8cd4413
[legacy-readme]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/README.md
[dockerfile]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/Dockerfile.simple
[requirements]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/requirements.txt
[client]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/src/aws_abap_accelerator/sap/sap_client.py
[enterprise]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/src/aws_abap_accelerator/enterprise_main.py
[local]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/src/aws_abap_accelerator/main.py
[oauth]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/src/aws_abap_accelerator/server/fastmcp_oauth_integration.py
[server]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/src/aws_abap_accelerator/server/fastmcp_server.py
[targets]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/src/aws_abap_accelerator/auth/multi_system_manager.py
[tools]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/blob/e8cd4413/src/aws_abap_accelerator/enterprise_main_tools.py
[entra]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/commit/7a88ec3b
[certificate]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/commit/ec6e6850
[sanitize]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/commit/ff31e158
[issue7]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/7
[issue9]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/9
[issue10]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/10
[issue11]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/11
[issue12]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/12
[issue13]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/13
[issue14]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/14
[issue20]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/20
[issue21]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/issues/21
[pr8]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/pull/8
[pr15]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/pull/15
[pr16]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/pull/16
[pr17]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/pull/17
[pr18]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/pull/18
[pr19]: https://github.com/aws-solutions-library-samples/guidance-for-deploying-sap-abap-accelerator-for-amazon-q-developer/pull/19
[successor]: https://github.com/aws-for-sap/Modernization-Agents-for-SAP-ABAP-on-AWS
[overview]: https://github.com/aws-for-sap/Modernization-Agents-for-SAP-on-AWS
[registration]: https://pages.awscloud.com/Q4GLBLSAPAgentsforERP_01-Core-RegFormLP.html
[announcement]: https://aws.amazon.com/blogs/awsforsap/accelerate-your-sap-modernization-with-kiro/
