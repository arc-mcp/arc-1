# jfilak/sapcli

> **Repository** · [jfilak/sapcli](https://github.com/jfilak/sapcli) · Apache-2.0 · 115 stars and 37 forks on 2026-12-01
>
> **Current build** · `1.0.dev967+87e7701`, uploaded 2026-11-29 to the single rolling [`latest` prerelease](https://github.com/jfilak/sapcli/releases/tag/latest)
>
> **Type** · Python 3.12+ command-line client for SAP ADT, gCTS, OData and optional RFC

## Architecture and distribution

sapcli registers **43 top-level argparse command groups** in `sap/cli/__init__.py`. The ADT
implementation lives in `sap/adt/`, with shared HTTP, credential selection and session handling in
`sap/http/`. gCTS uses its REST client, BSP and FLP use OData, and the optional PyRFC integration
supports conventional and SNC connections. A YAML configuration selects named connections,
users and contexts. Each CLI invocation operates against its selected destination.
[Command registry](https://github.com/jfilak/sapcli/blob/87e7701/sap/cli/__init__.py),
[configuration](https://github.com/jfilak/sapcli/blob/87e7701/doc/configuration.md).

The wheel declares Python 3.12+, requests ≥2.34.2, pyodata ≥1.12.1, PyYAML ≥6.0.3,
platformdirs ≥4.11.1 and truststore ≥0.10.4. PyRFC is a separate install for RFC commands.
The README describes installing from Git with pipx. The Windows `sapcli.exe` is a pipx launcher
that still needs Python. The repository has a Python 3.15 Alpine Dockerfile for local builds.
The public release workflow publishes wheels to a rolling GitHub prerelease. The GitHub tag
itself remains at `37eed15`, so compare builds using the commit in the release body and wheel name.
[Package metadata](https://github.com/jfilak/sapcli/blob/87e7701/pyproject.toml),
[installation](https://github.com/jfilak/sapcli/blob/87e7701/README.md#installation),
[Dockerfile](https://github.com/jfilak/sapcli/blob/87e7701/Dockerfile),
[release workflow](https://github.com/jfilak/sapcli/blob/87e7701/.github/workflows/python-package.yml).

## Authentication, safety and CI

| Area | Observed behavior |
|---|---|
| SAP HTTP authentication | Basic, BTP OAuth (password and refresh grants), or TLS client certificate. The configurable auth-plugin path can supply headers, cookies, or credential references and cache results for a named context. [Configuration](https://github.com/jfilak/sapcli/blob/87e7701/doc/configuration.md) |
| Target identity | `abap systeminfo` merges the native system-information feed and JSON resource and maps `systemID` to SID. The CLI has no post-login check of an expected SID/client/user tuple. [System information](https://github.com/jfilak/sapcli/blob/87e7701/sap/adt/system.py), [connection setup](https://github.com/jfilak/sapcli/blob/87e7701/sap/cli/__init__.py) |
| Safety | The CLI relies on SAP authorization and specific command safeguards. The local-file check-in now checks an existing object's package before replacing content. gCTS object commit validates repository membership by default and has a dry run. There is no general ARC-1-style policy for action, package, transport and SQL access. [Check-in](https://github.com/jfilak/sapcli/commit/dca061b), [gCTS command](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/gcts.md) |
| Build and tests | Public workflow runs lint and tests on Python 3.13, sends coverage to Codecov, and grants the wheel publication job `contents: write`. There are 158 `test/unit/test_*.py` modules and separate shell system tests. No parser fuzz job, secret scanner, or release SBOM was found in the public workflow. Repository-level settings are outside this evidence. [Workflow](https://github.com/jfilak/sapcli/blob/87e7701/.github/workflows/python-package.yml), [unit tests](https://github.com/jfilak/sapcli/tree/87e7701/test/unit), [system tests](https://github.com/jfilak/sapcli/tree/87e7701/test/system) |
| Dependency updates | Weekly Dependabot for pip, Actions and Docker. Third-party release and Codecov actions use major-version tags. [Dependabot](https://github.com/jfilak/sapcli/blob/87e7701/.github/dependabot.yml), [workflow](https://github.com/jfilak/sapcli/blob/87e7701/.github/workflows/python-package.yml) |

## Command coverage

| Area | Capabilities |
|---|---|
| Object CRUD and navigation | Programs, includes, classes (including local, test and macros includes), interfaces, function groups and modules, CDS definitions, metadata extensions, access controls, behavior definitions, service definitions and bindings. The commands expose native package/search, where-used and activation operations according to object type. [Command reference](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands.md) |
| Dictionary and enhancement objects | Domain and data-element reads, structures, database tables, table types, authorization fields, feature toggles and BAdI metadata. The domain mapper now supports check-in writes. The standalone `domain` CLI still rejects create/write/delete. `enhs` lists BAdI definitions and implementations. `enho` and `badi` create containers and implementation entries. [Domain CLI](https://github.com/jfilak/sapcli/blob/87e7701/sap/cli/domain.py), [enhancement CLI](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/enho.md) |
| RAP and OData | Service definitions and extensions, service binding lifecycle with V2/V4 publish/unpublish, metadata, sample entity fetch and browser preview. DDL and SRVD expose API-state read/write. [Binding commands](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/srvb.md), [definition commands](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/srvd.md) |
| Quality and diagnostics | Native syntax checks, ATC with Checkstyle/Code Climate, ABAP Unit with JUnit4/Sonar test results and JaCoCo coverage, formatted short dumps, and generic Atom-feed listing. [ATC](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/atc.md), [AUnit](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/aunit.md), [feeds and dumps](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/abap.md) |
| CTS and Git | CTS request/task types K/W/T/S/R, detail levels through object lists, recursive release/delete/reassign, gCTS branch/configuration and commit operations, local abapGit-format checkout/check-in, and ABAP-side abapGit routes with separate backend requirements. [CTS](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/cts.md), [gCTS](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/gcts.md), [abapGit](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/abapgit.md), [local round-trip](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/checkout.md) |

## Differences relevant to ARC-1

| Capability | Classification and disposition |
|---|---|
| Syntax-check several unsaved class parts together | **PARTIAL**. ARC-1's bounded native syntax batch checks stored CLAS/INTF/PROG/DDLS objects. sapcli sends candidate class source artifacts together to check references between parts. Keep the new shape as evidence for [FEAT-69](../../docs_page/roadmap.md#feat-69) if a multi-part editing workflow needs it. [sapcli change](https://github.com/jfilak/sapcli/commit/7e9940f), [ARC-1 syntax guide](../dev-guide.md#explicit-syntax-batches-sapdiagnose-syntax-objects) |
| gCTS selective commit and preflight | **PARTIAL**. ARC-1 reads gCTS state and has separate gated abapGit writes. sapcli adds ordered, deduplicated gCTS commit-by-object with membership validation and dry-run preview. This is reference evidence for [FEAT-22](../../docs_page/roadmap.md#feat-22). Successful gCTS acceptance does not prove a remote commit contains the exact objects. [sapcli preflight](https://github.com/jfilak/sapcli/commit/1f113ad), [ARC-1 Git handler](../../src/handlers/git.ts) |
| Local abapGit checkout/check-in | **GAP** for local serializers and repository-shaped file round-trip. ARC-1 supports repository operations through SAP's ADT abapGit bridge and native object reads/writes. The upstream implementation now has path and package validation and an in-place class update. Its optional classrun/RFC bridge is **NOT-PLANNED** in ARC-1 core. [sapcli local workflow](https://github.com/jfilak/sapcli/blob/87e7701/doc/commands/checkout.md), [ARC-1 Git handler](../../src/handlers/git.ts), [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| TTYP update and table technical settings | **PARTIAL**. ARC-1 has TTYP reads/writes and a bounded `TABL/DTT` update. sapcli's mapper covers more native TTYP metadata, but local files omit secondary-key information. Its table-settings file mapping does not prove storage or load-unit transitions. See [FEAT-78](../../docs_page/roadmap.md#feat-78) and [FEAT-70](../../docs_page/roadmap.md#feat-70). [TTYP mapper](https://github.com/jfilak/sapcli/commit/d84b275), [table settings](https://github.com/jfilak/sapcli/commit/897e0d0), [ARC-1 native TTYP contract](../dev-guide.md#ttyp-table-type-readwrite-feat-65) |
| SRVD extension create and SRVB preview | **PARTIAL**. ARC-1 publishes/unpublishes bindings and reads bounded service information. SRVD creation sends source type `S`; sapcli can also select an extension. Its OData entity fetch and browser preview are separate CLI workflows. [sapcli SRVD](https://github.com/jfilak/sapcli/commit/7926904), [ARC-1 source creation](../../src/handlers/write-helpers.ts), [ARC-1 service metadata](../../src/adt/service-info.ts) |
| Direct HTTP client certificate | **GAP** for a configured client certificate in direct ARC-1 SAP connections. ARC-1 uses configured trust roots for server verification and supports managed Destination/Cloud Connector principal propagation. Client-certificate authentication is separate from fingerprint pinning in SEC-24. [sapcli mTLS](https://github.com/jfilak/sapcli/commit/858d6a6), [ARC-1 HTTP client](../../src/adt/http.ts), [ARC-1 enterprise auth](../../docs_page/enterprise-auth.md) |
| Transaction authoring | **PARTIAL**. ARC-1 qualifies native dialog-definition reads on BTP under the supported contract. Creation of any variant remains [FEAT-62](../../docs_page/roadmap.md#feat-62). [sapcli mapper](https://github.com/jfilak/sapcli/commit/d7a6f2d), [ARC-1 transaction definitions](../../docs_page/tools.md#native-transaction-definitions) |
| CI output and AUnit object scope | **PARTIAL**. ARC-1 provides Checkstyle and JUnit results, structured no-test/incomplete evidence, statement/branch/procedure coverage and FUGR tests. sapcli also maps Sonar and JaCoCo results to local files and accepts individual FUNC AUnit targets. Extra formatters remain workload-driven under [FEAT-42](../../docs_page/roadmap.md#feat-42). [sapcli AUnit](https://github.com/jfilak/sapcli/blob/87e7701/sap/cli/aunit.py), [ARC-1 result handler](../../src/handlers/diagnose.ts), [ARC-1 schemas](../../src/handlers/schemas.ts) |
| Direct execution and RFC | **NOT-PLANNED** in ARC-1 core. sapcli can run classrun/report code or connect with PyRFC. Dedicated AUnit and ATC calls remain within ARC-1's scoped development operations. [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |

### Closed comparisons

- ARC-1 already covers ADT discovery and compatible MIME negotiation, inactive-object lists, typed
  SAP error classification and function-module group auto-resolution. The latter is a read path.
  An explicit group is still necessary when creating a function module.
  [HTTP](../../src/adt/http.ts), [discovery](../../src/adt/discovery.ts), [ADT client](../../src/adt/client.ts),
  [errors](../../src/adt/errors.ts), [create handler](../../src/handlers/write/create.ts).
- ARC-1 supports CTS owner changes, recursive release, request/task contents and Workbench K plus
  discovery-gated Customizing W creation. sapcli exposes additional request categories.
  [ARC-1 transport](../../src/adt/transport.ts), [dev guide](../dev-guide.md#transport-history--create--tr_target).
- ARC-1 already supports BDEF extension creation, CDS API-state write, authorization-field reads,
  BAdI enhancement spot reads and implementation CRUD, and qualified class include and text-symbol
  updates. Native metadata and write capabilities vary by release and object family.
  [RAP writes](../../src/handlers/write/rap.ts), [API state](../../src/adt/api-release.ts),
  [object reads](../../src/handlers/read.ts), [BAdI implementation](../../src/adt/enhancement-impl.ts),
  [class source update](../../src/handlers/write/update-delete.ts), [text pools](../../src/adt/text-elements.ts).

### Capabilities ARC-1 adds

ARC-1 provides MCP tools over stdio or Streamable HTTP, admin policy and per-user tool scopes,
principal propagation, audit events, bounded source and data reads, cached active sources,
model-oriented context compression, source surgery and ABAP-aware input contracts. sapcli has a
local CLI and per-connection configuration, with independently useful CI and file workflows.
[ARC-1 tools](../../docs_page/tools.md), [authorization](../../docs_page/authorization.md),
[enterprise authentication](../../docs_page/enterprise-auth.md).

## Changelog & relevance tracker

Dates below are upstream commit timestamps in UTC. The wheel is a rolling build, so hashes identify
changes. The [commit tracker](sapcli/commits.json) gives the full backfill after the previous cursor.
The rows below group features by their latest cited commit.

| Date | Upstream evidence | Classification and ARC-1 evidence |
|---|---|---|
| 2026-11-29 | [`87e7701`](https://github.com/jfilak/sapcli/commit/87e7701) prints the start position of check findings without an end. [`07e9d1f`](https://github.com/jfilak/sapcli/commit/07e9d1f) adds CLI macros include reads/writes. | **ALREADY-HAVE**. ARC-1 parses start-only fragments and reads/writes class macros by include. [Checks](../../src/adt/devtools.ts), [include writes](../../src/handlers/write/update-delete.ts) |
| 2026-11-28 | [`b5de2ac`](https://github.com/jfilak/sapcli/commit/b5de2ac) adds an object-structure model. [`351c7d8`](https://github.com/jfilak/sapcli/commit/351c7d8) URL-encodes namespaced function groups for modules and includes. | **ALREADY-HAVE** for structured class metadata and encoded group names. [Class structure](../../src/adt/class-structure.ts), [object paths](../../src/handlers/object-types.ts) |
| 2026-11-22 | [`8c5b345`](https://github.com/jfilak/sapcli/commit/8c5b345), [`7e9940f`](https://github.com/jfilak/sapcli/commit/7e9940f) check unsaved class parts in a single request. [`b595ec6`](https://github.com/jfilak/sapcli/commit/b595ec6) updates existing classes in place with include and description changes. | **PARTIAL**. ARC-1 supports existing class content edits and stored syntax batches. Candidate-part checking is richer. [Evaluation](sapcli/evaluations/7e9940f-class-part-checking.md) |
| 2026-11-21 | [`5b99644`](https://github.com/jfilak/sapcli/commit/5b99644) builds source paths before adding include context. [`dca061b`](https://github.com/jfilak/sapcli/commit/dca061b) guards check-in against foreign-package overwrites. | **ALREADY-HAVE** for context-aware include syntax and target package authorization. [Syntax](../../src/handlers/syntax.ts), [package enforcement](../../src/handlers/write-helpers.ts), [FEAT-105](../../docs_page/roadmap.md#feat-105) for the separate multiple-main-program case |
| 2026-11-19 | [`4aa9da9`](https://github.com/jfilak/sapcli/commit/4aa9da9), [`1f113ad`](https://github.com/jfilak/sapcli/commit/1f113ad) add gCTS object-list commit, membership checks and preview. | **PARTIAL**. The gCTS mutation stays under [FEAT-22](../../docs_page/roadmap.md#feat-22). [Evaluation](sapcli/evaluations/1f113ad-gcts-selective-commit.md) |
| 2026-11-18 | [`533caeb`](https://github.com/jfilak/sapcli/commit/533caeb), [`d622029`](https://github.com/jfilak/sapcli/commit/d622029) adopt repository layout and object handlers. [`ca9f88d`](https://github.com/jfilak/sapcli/commit/ca9f88d) can skip unsupported content. [`0bb43eb`](https://github.com/jfilak/sapcli/commit/0bb43eb), [`c2fa325`](https://github.com/jfilak/sapcli/commit/c2fa325) derive local CI coverage paths and quote JaCoCo XML. [`d38e86d`](https://github.com/jfilak/sapcli/commit/d38e86d) preserves the save error if diagnosis fails. | **GAP** for local file round-trip, **PARTIAL** for extra CI serializers and **ALREADY-HAVE** for preserving the primary save error. [Git handler](../../src/handlers/git.ts), [CI formats](../../docs_page/roadmap.md#feat-42), [write helpers](../../src/handlers/write-helpers.ts) |
| 2026-11-15 | [`7f1402e`](https://github.com/jfilak/sapcli/commit/7f1402e) checks local files before writes. [`c4c2d70`](https://github.com/jfilak/sapcli/commit/c4c2d70), [`5f4855e`](https://github.com/jfilak/sapcli/commit/5f4855e) add enhancement implementation and BAdI creation. | **PARTIAL** for local batch preflight. **ALREADY-HAVE** for native XHB implementation CRUD. [ARC-1 create](../../src/handlers/write/create.ts), [enhancements](../dev-guide.md#enhoxhb-badi-implementation-write) |
| 2026-11-03 | [`897e0d0`](https://github.com/jfilak/sapcli/commit/897e0d0), [`ee50aff`](https://github.com/jfilak/sapcli/commit/ee50aff) map technical settings and round-trip tables. [`c8db505`](https://github.com/jfilak/sapcli/commit/c8db505) enables domain writes in check-in. The same series adds structures, DTEL, DDLS, DCLS, DDLX and BDEF to the file workflow. | **PARTIAL** for object coverage versus file round-trip. Table storage/load-unit changes still require native qualification. [ARC-1 table settings evidence](../research/2026-10-12-table-technical-settings.md), [ARC-1 DDIC metadata](../../src/handlers/write/metadata-update.ts) |
| 2026-10-22 | [`fcf8297`](https://github.com/jfilak/sapcli/commit/fcf8297), [`d412ee5`](https://github.com/jfilak/sapcli/commit/d412ee5) add gCTS clone remote credentials and token sourcing. | **PARTIAL**. ARC-1 supports gated abapGit credentials and keeps gCTS writes under [FEAT-22](../../docs_page/roadmap.md#feat-22). [ARC-1 Git handler](../../src/handlers/git.ts) |
| 2026-10-18 | [`d84b275`](https://github.com/jfilak/sapcli/commit/d84b275), [`8fc24aa`](https://github.com/jfilak/sapcli/commit/8fc24aa) add table types to the CLI and checkout/check-in. [`c8f6017`](https://github.com/jfilak/sapcli/commit/c8f6017), [`114209f`](https://github.com/jfilak/sapcli/commit/114209f) add program and class text elements. [`379fab8`](https://github.com/jfilak/sapcli/commit/379fab8), [`c9c8773`](https://github.com/jfilak/sapcli/commit/c9c8773) add program execution and classrun-backed abapGit commit. | **PARTIAL** for TTYP replacement, **ALREADY-HAVE** for native text pools, **NOT-PLANNED** for execution. [TTYP evaluation](sapcli/evaluations/d84b275-table-type-round-trip.md), [text pools](../../src/adt/text-elements.ts), [ADR-0009](../adr/0009-abap-execution-and-rfc-belong-in-extensions.md) |
| 2026-10-05 | [Issue #217](https://github.com/jfilak/sapcli/issues/217) proposes adding EPP IDs to the dump reader introduced in [`f895ac6`](https://github.com/jfilak/sapcli/commit/f895ac6). | **PARTIAL**. ARC-1 already reads structured and formatted dumps. The additional correlation fields remain a proposal. [Evaluation](sapcli/evaluations/issue-217-epp-dump-correlation.md) |
| 2026-10-01 | [`f895ac6`](https://github.com/jfilak/sapcli/commit/f895ac6), [`9f6073a`](https://github.com/jfilak/sapcli/commit/9f6073a) add ST22 list/detail and reuse the Atom parser for system information. | **ALREADY-HAVE** for ST22 and ADT feeds. **PARTIAL** for merged identity reporting under [SEC-25](../../docs_page/roadmap.md#sec-25). [ARC-1 diagnostics](../../src/adt/diagnostics.ts), [identity helper](../../src/adt/system-information.ts) |
| 2026-09-24 | [`914177d`](https://github.com/jfilak/sapcli/commit/914177d) maps enhancement spots. [`2f472f4`](https://github.com/jfilak/sapcli/commit/2f472f4) fixes SRVB binding and service names for V2/V4. [`e292081`](https://github.com/jfilak/sapcli/commit/e292081) adds sapcli version/platform to outbound User-Agent. | **ALREADY-HAVE** for ENHS reads, distinct binding/service identities and ARC-1 request attribution through configured tracing. The User-Agent policy differs. [Enhancement spot](../../src/adt/enhancement-spot.ts), [SRVB info](../../src/adt/service-info.ts), [trace context](../dev-guide.md#trace-context--agent-attribution) |
| 2026-07-28 | [`4a28fa0`](https://github.com/jfilak/sapcli/commit/4a28fa0) enables weekly Dependabot checks. | **ALREADY-HAVE**. [ARC-1 Dependabot](../../.github/dependabot.yml) |
| 2026-07-23 | [`5fbfb36`](https://github.com/jfilak/sapcli/commit/5fbfb36) omits objects with no surviving priority-filtered findings. | **ALREADY-HAVE** for finding-level filtering and thresholds in ARC-1 CI reports. [CI checks](../../src/adt/ci-quality.ts) |
| 2026-07-17 | [`858d6a6`](https://github.com/jfilak/sapcli/commit/858d6a6) adds direct TLS client authentication for ADT, gCTS and OData. | **GAP** for direct ARC-1 mTLS. [Evaluation](sapcli/evaluations/858d6a6-client-certificate-auth.md) |
| 2026-07-16 | [`e730910`](https://github.com/jfilak/sapcli/commit/e730910) adds DDLX CRUD. [`7926904`](https://github.com/jfilak/sapcli/commit/7926904) adds SRVD extensions. [`8d0d61b`](https://github.com/jfilak/sapcli/commit/8d0d61b), [`04ede67`](https://github.com/jfilak/sapcli/commit/04ede67) add SRVD API-state and SRVB unpublish commands. [`9e02092`](https://github.com/jfilak/sapcli/commit/9e02092) adds a locked local-editor workflow. | **ALREADY-HAVE** for DDLX, API state and SRVB unpublish. **PARTIAL** for SRVD extension metadata and interactive editing. Extension creation is tracked in [FEAT-108](../../docs_page/roadmap.md#feat-108). [ARC-1 RAP writes](../../src/handlers/write/rap.ts), [ARC-1 manage](../../src/handlers/manage.ts), [locked source updates](../../src/adt/crud.ts) |
| 2026-07-06 | [`9c0c291`](https://github.com/jfilak/sapcli/commit/9c0c291), [`891bc93`](https://github.com/jfilak/sapcli/commit/891bc93), [`19e525a`](https://github.com/jfilak/sapcli/commit/19e525a) add browser preview, entity-set output and V4 group parsing. | **PARTIAL**. ARC-1 exposes binding publication and bounded entity-set metadata. [Service info](../../src/adt/service-info.ts) |
| 2026-06-26 | [`ce79be1`](https://github.com/jfilak/sapcli/commit/ce79be1) adds FUGR and FUNC targets to AUnit. | **PARTIAL**. ARC-1 supports FUGR. Explicit FUNC selection needs a separate native test contract. [ARC-1 AUnit schemas](../../src/handlers/schemas.ts) |
| 2026-06-24 | [Issue #179](https://github.com/jfilak/sapcli/issues/179) asks for PyPI distribution. | **NOT-PLANNED** as an ARC-1 change. The rolling [wheel](https://github.com/jfilak/sapcli/releases/tag/latest) now supplies a Git-free artifact, and ARC-1 already publishes to npm. [ARC-1 deployment](../../docs_page/deployment.md) |
| 2026-06-23 | [`f01e26a`](https://github.com/jfilak/sapcli/commit/f01e26a), [`73cc15e`](https://github.com/jfilak/sapcli/commit/73cc15e), [`3c6a4b0`](https://github.com/jfilak/sapcli/commit/3c6a4b0) established SRVB/SRVD commands and metadata preview before this scan window. | **ALREADY-HAVE** for native SRVD/SRVB reads, writes and publish. [ARC-1 SAPRead](../../src/handlers/read.ts), [ARC-1 SAPManage](../../src/handlers/manage.ts) |
| 2026-05-15 | [`874c3b3`](https://github.com/jfilak/sapcli/commit/874c3b3) adds DDL API release options. [`343b425`](https://github.com/jfilak/sapcli/commit/343b425) reverts ATC priority remapping, which was cited when closing [#108](https://github.com/jfilak/sapcli/issues/108) on 2026-05-20. | **ALREADY-HAVE**. ARC-1 implements native release writes and retains SAP findings with explicit severity filtering for CI. [API state](../../src/adt/api-release.ts), [CI checks](../../src/adt/ci-quality.ts) |
| 2026-05-12 | [`2337844`](https://github.com/jfilak/sapcli/commit/2337844) adds behavior-extension create. [`2e1c979`](https://github.com/jfilak/sapcli/commit/2e1c979) lists behavior interfaces. | **ALREADY-HAVE** for extension creation with the BDEF base reference. **PARTIAL** for interface enumeration. [ARC-1 BDEF extension validation](../../src/handlers/write/create.ts) |
| 2026-04-28 | [`d7a6f2d`](https://github.com/jfilak/sapcli/commit/d7a6f2d), [`df954a3`](https://github.com/jfilak/sapcli/commit/df954a3) add the TRAN mapper and variant-specific create. | **PARTIAL** for read versus authoring. [FEAT-62](../../docs_page/roadmap.md#feat-62) records the current BTP qualification and remaining lifecycle. |
| 2026-04-24 | [`942d70b`](https://github.com/jfilak/sapcli/commit/942d70b) prints branch and procedure coverage. | **ALREADY-HAVE**. [ARC-1 AUnit](../../src/adt/aunit.ts) |

_Last updated: 2026-12-01 (2026-06-24–2026-12-01, through `87e7701`. The tracker backfills the earlier 2026-04-12 cursor. Comparison baseline is ARC-1 `main` at `a7e35186f`.)_
