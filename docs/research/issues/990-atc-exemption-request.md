# Issue #990 — ATC exemption requests: live wire contract and open decisions

**Status (2026-12-01):** The read-only proposal step shipped in
[#1341](https://github.com/arc-mcp/arc-1/pull/1341) (`SAPDiagnose action=atc_exemption_proposal`).
Submission is not built. This note records what was observed on the wire for the submit request and
what still blocks it. Issue: [#990](https://github.com/arc-mcp/arc-1/issues/990).

**Tested:** raw ADT calls (Basic auth, one developer user with full authorizations) against
SAP_BASIS 758 SP02 (S/4HANA 2023) and 816 SP01 (ABAP Platform 2025), both on-premise with local ATC
(`isCCSTunnelEnabled=false`, `isTransportableExemptionTypeUsed=false`). No ARC-1 code was involved.

**Result in one line:** every submit variant was refused by SAP because neither system has an ATC
approver maintained. No exemption request was created (`countTotal` stayed 0 on both systems). The
success response is therefore still unobserved.

## Observed contract

| Step | Request | Observed |
|---|---|---|
| Approver list | `GET /sap/bc/adt/atc/approvers`, `Accept: application/vnd.sap.adt.nameditems.v1+xml` (or `application/xml`) | 200, `nameditem:namedItemList` with `totalItemCount`. Empty on both systems |
| Proposal | `GET /sap/bc/adt/atc/exemptions/apply?markerId=<quickfixInfo>`, `Accept: application/atc.xmptapp.v1+xml` | 200, `atcexmpt:exemptionApply` > `exemptionProposal`. `application/atc.xmptprop.v1+xml` also works; `application/atc.xmpt.v1+xml` and `application/xml` give 406 naming only `xmptapp` |
| Submit | `POST` same URL, body root `atcexmpt:exemptionProposal` (the proposal element, not the `exemptionApply` envelope) | 200, `application/atc.xmpt.v1+xml`, body `atcexmpt:status` with `message` and `type` |
| Stored requests | `GET /sap/bc/adt/atc/checkexemptionsview{?aggregatesOnly,requestedBy,assessedBy,assessableBy,exemptionState}` | 200, `application/vnd.sap.atc.checkexemptionsview.v1+xml`: `exemptionList` plus ten counters (`countTotal`, `numOpenRequestedBy`, …) |
| Reasons | `GET /sap/bc/adt/atc/customizing` | `FPOS` and `OTHR`, both `justificationMandatory="true"`; validities `U` (no restriction) and `D` (date) |

Submit behavior:

- **A refused request is HTTP 200.** The only failure signal is `<atcexmpt:type>E</atcexmpt:type>`.
  A handler must parse the status and must not treat 200 as success.
- **The approver is validated first.** Empty approver: "Specify an approver for the exemption". Any
  user not on the approver list, including the requester and a nonexistent user: "Invalid approver.
  Selected approver has not sufficient authority". Reason and justification checks were never reached.
- **SAP does not validate the request `Content-Type`** (`application/atc.xmptprop.v1+xml`,
  `application/atc.xmptapp.v1+xml` and `application/xml` behaved the same) and ignores `Accept`.
- Sending the `exemptionApply` envelope or a junk body gives 400 `ExceptionInvalidData`
  ("System expected the element '{http://www.sap.com/adt/atc/exemption}exemptionProposal'").

Marker behavior:

- An unknown or malformed marker is HTTP 200 with status `E` "Check is not found in the system".
  A missing `markerId` is 400 `ExceptionParameterValueInvalid`.
- The marker is `atc:<item id>,<index>`. The index grows with every run of the same object. **An older
  index of the same item still returns a proposal after newer runs**, so SAP does not limit the marker
  to the latest run. ARC-1's own run binding is the only such limit.

Release differences (816 vs 758): the marker has a trailing comma (`atc:<id>,<index>,`); an
unexempted finding carries `exemptionApproval="-"` instead of `""`; the proposal adds
`restrictByValidity`, a filled `release`/`softwareComponent`/`supportPackage`, and the finding adds
`remarkText`/`remarkLink`. `includeExemptedFindings=true` changed nothing while no exemption exists.

Proposal element order as returned (758): `finding`, `package`, `subObject`, `subObjectType`,
`subObjectTypeDescr`, `objectTypeDescr`, `restriction` (`thisFinding`, `rangeOfFindings` with
`restrictByObject` and `restrictByCheck`), `approver`, `apprIsArea`, `reason`, `validity`, `release`,
`softwareComponent`, `softwareComponentDescription`, `justification`, `notify`, `checkClass`,
`validUntil`.

## Still not verified

- The success response of a submit, and whether a duplicate request is refused.
- Whether SAP checks the body's finding against `markerId`, and whether it enforces reason and
  justification.
- How a finding and its proposal look once a request is open, approved or rejected.
- Whether SAP lets a user on the approver list approve their own request on these releases.
- Which authorization SAP checks for the requester (needs a second, restricted user).
- The reporter's landscape: on-premise checked system with a BTP central check system. The shipped
  proposal action refuses any system that does not report local ATC customizing, so it most likely
  refuses there.

## What unblocks the positive test

Maintain an approver on the 758 test system (transaction `ATC`, exemption approver maintenance;
[SAP Help: approver list](https://help.sap.com/docs/ABAP_PLATFORM_NEW/ba879a6e2ea04d9bb94c7ccd7cdac446/974d4e35ca7c46629636d713cae45c17.html)).
Use a second user as approver, then also the requesting user to test self-approval. The disposable
class `ZCL_ARC1_XMPT_PROBE` (`$TMP`, two findings under variant `DEFAULT`) exists on 758 for this.

## Open decision: authorization

A request is a mutation: it creates a record, notifies approvers and, once approved, hides the finding
for every developer. Today `SAP_ALLOW_WRITES=false` blocks every mutation, and transport and Git
writes also need `SAP_ALLOW_WRITES=true` plus the `write` scope. Two options:

| Option | Cost | Serves a read-only instance |
|---|---|---|
| Under `write` + `SAP_ALLOW_WRITES`, like `trace_start` | One `ACTION_POLICY` row | No |
| Own default-off flag and a scope `write` does not imply | New flag, scope, operation class, `xs-security.json` change for every BTP deployment, ADR and security review | Yes |

Independent of the choice: request only (no approve, reject, withdraw), one finding per call
(`thisFinding`), refuse shared SAP identities over HTTP, package allowlist against the object's real
package, the approver must come from `/atc/approvers`, reason from `/atc/customizing`, a non-empty
justification, an audit event per request, and read-back through `checkexemptionsview` before
reporting success. Pinned and aggregate multi-target routes stay excluded (ADR-0011).

## SAP-side facts (documentation, not tested here)

- Requesting needs `S_DEVELOP` 02/03 or role `SAP_SATC_XMPT_APPLICANT`; approving needs `SAP_SATC_QE`
  and an approver-list entry
  ([SAP Help](https://help.sap.com/docs/ABAP_PLATFORM_NEW/ba879a6e2ea04d9bb94c7ccd7cdac446/a64f255dc72c4f719ed0098b9975a563.html)).
- SAP blocks an approval when requester and approver have the same Global User ID; with BTP as
  central check system this needs BTP release 2602 and SAP Note 3605916 on premise
  ([SAP blog](https://community.sap.com/t5/technology-blog-posts-by-sap/how-to-work-with-exemptions-using-abap-test-cockpit-atc-in-the-cloud-during/ba-p/13574027)).
- In the hybrid scenario approval happens only in the *Approve ATC Exemptions* app, which does not
  handle `CHKE` exemptions
  ([SAP Help](https://help.sap.com/docs/BTP/65de2977205c403bbc107264b8eccf4b/8c6696cf2e0f4c3090c27a206ae6da2a.html)).
- SAP's own MCP server lists an exemption request tool and an approver list tool, and no approve or
  reject tool
  ([SAP Help](https://help.sap.com/docs/ABAP_Cloud/bbcee501b99848bdadecd4e290db3ae4/243d050c1be846e788f38f8c23c45d3a.html)).
