# Issue #990 — ATC exemption requests: live wire contract and decisions

**Status (2026-12-22):** The read-only proposal step shipped in
[#1341](https://github.com/arc-mcp/arc-1/pull/1341) (`SAPDiagnose action=atc_exemption_proposal`).
Submission is not built. [#990](https://github.com/arc-mcp/arc-1/issues/990) was closed as not planned
because the reporter's landscape could not be tested; the idea is parked as
[FEAT-110](../../../docs_page/roadmap.md#feat-110). This note records the submit contract observed on
the wire, what SAP's code adds, and the authorization decision.

**Tested:** raw ADT calls (Basic auth, one developer user with full authorizations), no ARC-1 code.

| System | Local ATC customizing | Covered |
|---|---|---|
| SAP_BASIS 758 SP02 (S/4HANA 2023, on-premise) | `isCCSTunnelEnabled=false`, `isTransportableExemptionTypeUsed=false` | Proposal, refusals, one successful request, duplicate handling |
| SAP_BASIS 816 SP01 (ABAP Platform 2025, on-premise) | same | Proposal and refusals only (no approver maintained) |

Setup on 758: two approvers maintained in transaction `ATC` (Exemptions > Maintain Approvers), the
requesting user and a second user. One request now exists there for the disposable class
`ZCL_ARC1_XMPT_PROBE` (`$TMP`), finding `READ_IDX_1`, state open. A second finding on that class
(BREAK-POINT) is still unrequested.

## Observed contract

| Step | Request | Observed |
|---|---|---|
| Approver list | `GET /sap/bc/adt/atc/approvers?name=<pattern>&maxItemCount=<n>`, `Accept: application/vnd.sap.adt.nameditems.v1+xml` | `nameditem:namedItemList`. **Empty unless both `name` and `maxItemCount` are sent.** Never lists the calling user |
| Proposal | `GET /sap/bc/adt/atc/exemptions/apply?markerId=<quickfixInfo>`, `Accept: application/atc.xmptapp.v1+xml` | 200, `atcexmpt:exemptionApply` > `exemptionProposal`, or > `status` |
| Submit | `POST` same URL, body = the `atcexmpt:exemptionProposal` element with `approver`, `reason`, `justification` filled | 200, `application/atc.xmpt.v1+xml`, `atcexmpt:status` with `message` and `type` |
| Reasons | `GET /sap/bc/adt/atc/customizing` | `FPOS` and `OTHR`, both `justificationMandatory="true"`; validities `U` and `D` |

### Submit

Every business answer is **HTTP 200**; only `<atcexmpt:type>` tells success from refusal.

| Case | `type` | `message` |
|---|---|---|
| Valid request | `S` | Exemption requested successfully |
| No approver | `E` | Specify an approver for the exemption |
| Approver not on the list, or unknown user | `E` | Invalid approver. Selected approver has not sufficient authority |
| Approver is the requester | `E` | Four-eye principle violated: Requester and approver of an exemption must not be identical |
| No reason | `E` | Specify a reason for the exemption |
| Reason not in customizing | `E` | The specified reason is outdated and is no longer accepted |
| Empty justification | `E` | The specified reason requires a justification |
| Same finding requested again | `E` | Exemption already requested |

- Validation order: approver, then reason, then justification.
- The body must be the complete proposal. The `exemptionApply` envelope, a junk body, or a body
  without the echoed elements gives 400 `ExceptionInvalidData` ("System expected the element …").
- SAP does not validate the request `Content-Type` and ignores `Accept`.
- The four-eyes refusal happened at request time on 758 with no Global User ID maintenance.

### After a successful request

- The finding stays in the worklist with `exemptionApproval="U"` and `exemptionKind="A"`, and
  **loses its `quickfixInfo`**. A fresh run therefore offers no marker for it.
- A proposal GET with any earlier marker of that finding returns status `I` "Exemption already
  requested" and no proposal.
- `includeExemptedFindings=true` made no difference for an open request.
- `GET /sap/bc/adt/atc/checkexemptionsview` still reports zero for every counter and filter. It does
  not cover classic requests, so it cannot serve as read-back. The worklist attributes can.

### Markers

- Unknown or malformed marker: HTTP 200, status `E` "Check is not found in the system". Missing
  `markerId`: 400 `ExceptionParameterValueInvalid`.
- The marker is `atc:<item id>,<index>`; the index grows with every run. An older index of the same
  item still returns a proposal after newer runs, so SAP does not limit a marker to the latest run.

### Proposal media types and release differences

- GET accepts `application/atc.xmptapp.v1+xml` and `application/atc.xmptprop.v1+xml`;
  `application/atc.xmpt.v1+xml` and `application/xml` give 406.
- 816 vs 758: the marker has a trailing comma; an unexempted finding carries
  `exemptionApproval="-"` instead of `""`; the proposal adds `restrictByValidity` and filled
  `release`/`softwareComponent`/`supportPackage`; the finding adds `remarkText`/`remarkLink`.
- Element order on 758: `finding`, `package`, `subObject`, `subObjectType`, `subObjectTypeDescr`,
  `objectTypeDescr`, `restriction`, `approver`, `apprIsArea`, `reason`, `validity`, `release`,
  `softwareComponent`, `softwareComponentDescription`, `justification`, `notify`, `checkClass`,
  `validUntil`.

## Read from SAP's code (2026-12-22, not exercised live)

Active source on 758 SP02. The first three points and the per-check decision are the same on 816 SP01.

- **Requester authorization:** proposal and submit both need `S_DEVELOP` activity 02 for object type
  `PROG`, or `S_Q_GOVERN` activity 01 for exemptions.
- **Marker wins over the body:** SAP takes check, object and package from `markerId`. The body only
  supplies approver, reason, justification, notification, validity and scope.
- **Scope.** SAP applies the exemption to one finding only when `thisFinding` is both enabled and
  selected. Otherwise SAP falls back to a wider scope.
- **Central checks use the same URL:** SAP decides per check whether it is a remote one and then
  forwards state, policy and the request to the reference check system by RFC.
- **Requester in the central system:** taken from the calling user of the checked system, not from the
  RFC user. A shared ARC-1 user would therefore appear as requester there as well.
- **`isCCSTunnelEnabled` is a separate setting** (an ADT tunnel with its own RFC destination). SAP's
  [developer scenario setup](https://help.sap.com/docs/BTP/65de2977205c403bbc107264b8eccf4b/3943c74328df43ad9a1fd22c39882aae.html)
  does not mention it, so it does not show whether checks run centrally.

## Still not verified

- A successful request on 816, and any request under principal propagation.
- Finding attributes after approval and after rejection (needs the second user to act in SAP GUI).
- The requester authorization with a restricted user (known from SAP's code only).
- `rangeOfFindings` requests and the `apprIsArea` element.
- The reporter's landscape: on-premise checked system with a BTP central check system. None of the
  customizing values the proposal action checks marks this setup, so the action may work there.

## Consequences for an implementation

- Parse `atcexmpt:status`; report success only for `type="S"`, and confirm it by re-reading the
  worklist (`exemptionApproval="U"`, marker gone).
- Fetch a fresh proposal for the marker in the same call. Even with `available=true`, SAP can
  disable `thisFinding`. If it is missing or disabled, stop before the POST. Never override SAP's
  `enabled` flag or fall back to `rangeOfFindings`.
- When SAP enables `thisFinding`, select it and build the request body from that proposal.
  Reject caller-supplied bodies.
- Offer approvers from `/atc/approvers?name=*&maxItemCount=<n>`. A system without a second approver
  cannot accept any request.
- SAP already refuses duplicates and self-approval on 758, so those need no ARC-1 state.
- #1341's validation cites "ten zero native exemption counters" before and after the proposal. If
  those are the ten `checkexemptionsview` counters, they stay zero after a real request too, so they
  prove nothing for classic exemptions.

## Decision: authorization (2026-12-22)

A request is a mutation: it creates a record, notifies approvers and, once approved, hides the finding
for every developer. If it is built, it uses the existing `write` scope and `SAP_ALLOW_WRITES`, like
`trace_start`. SAP asks for change authorization too, so it is not a read action there either.

A separate flag and scope would require a new operation class and an `xs-security.json` change for
every BTP deployment. To limit writes to exemption requests, an administrator would need to block
every other write action with [`SAP_DENY_ACTIONS`](../../../docs_page/authorization.md#advanced-deny-actions)
and review the list after upgrades or plugin changes.

The three rules tested locally on 1.13.1 are **examples only**. They blocked `SAPWrite`,
`SAPActivate` and `SAPDiagnose.apply_quickfix`. Other writes such as `SAPDiagnose.trace_start`
and `SAPLint.set_formatter_settings` remained permitted by the deny list.

An extension cannot provide the request: extension POSTs to `/sap/bc/adt/` are always refused.

Unchanged: request only (no approve, reject, withdraw), one finding per call, refuse shared SAP
identities over HTTP, package allowlist against the object's real package, a non-empty justification,
an audit event per request. Pinned and aggregate multi-target routes stay excluded (ADR-0011).

## SAP-side facts (documentation, not tested here)

- Requesting needs `S_DEVELOP` 02/03 or role `SAP_SATC_XMPT_APPLICANT`; approving needs `SAP_SATC_QE`
  and an approver-list entry
  ([SAP Help](https://help.sap.com/docs/ABAP_PLATFORM_NEW/ba879a6e2ea04d9bb94c7ccd7cdac446/a64f255dc72c4f719ed0098b9975a563.html)).
- SAP documents the four-eyes check as a Global User ID comparison; with BTP as central check system
  it needs BTP release 2602 and [SAP Note 3605916](https://me.sap.com/notes/3605916) on premise
  (758: SP06). Without the note SAP compares user names only, and these can differ between the systems
  ([SAP blog](https://community.sap.com/t5/technology-blog-posts-by-sap/how-to-work-with-exemptions-using-abap-test-cockpit-atc-in-the-cloud-during/ba-p/13574027)).
- In the hybrid scenario approval happens only in the *Approve ATC Exemptions* app, which does not
  handle `CHKE` exemptions
  ([SAP Help](https://help.sap.com/docs/BTP/65de2977205c403bbc107264b8eccf4b/8c6696cf2e0f4c3090c27a206ae6da2a.html)).
- SAP's own MCP server lists an exemption request tool and an approver list tool, and no approve or
  reject tool
  ([SAP Help](https://help.sap.com/docs/ABAP_Cloud/bbcee501b99848bdadecd4e290db3ae4/243d050c1be846e788f38f8c23c45d3a.html)).
