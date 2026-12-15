# MSAG — Message Class

## TL;DR
`MSAG` is a real TADIR R3TR type. ADT slash subtype is `MSAG/N`. URL `/sap/bc/adt/messageclass/`. ARC-1's mapping is correct. ARC-1 only exposes `MSAG` for **Write** (not Read in `SAPREAD_TYPES_*`) — that's a coverage gap, not a typing bug.

## TADIR ground truth
- **R3TR type**: `MSAG`
- **LIMU sub-objects**: `MESS` (individual message in a class).
- **abap-file-formats support**: ✅ [`file-formats/msag`](https://github.com/SAP/abap-file-formats/tree/main/file-formats/msag).

## ADT slash subtypes
| Slash code | Meaning | URL prefix | Verified on |
|---|---|---|---|
| `MSAG/N` | Message class | `/sap/bc/adt/messageclass/<NAME>` | a4h ✅ |

Live evidence: `objectType=MSAG` and `objectType=MSAG/N` both return `adtcore:type="MSAG/N"` with URLs `/sap/bc/adt/messageclass/...`.

## SAP docs & notes
- ADT plugin `com.sap.adt.messageclass_3.56.1` registers `/sap/bc/adt/messageclass`.
- AFF `msag` schema documents the cloud-released form.

## Other MCP servers / cross-reference
- mcp-abap-abap-adt-api: `MSAG/N`.

## Live verification
### a4h (S/4HANA 2023)
- `GET /repository/informationsystem/search?query=*&objectType=MSAG/N` → 200, `MSAG/N` references.
- `GET /sap/bc/adt/messageclass/SY` → 200.

### 7.50 (NW 7.50)
- Not verified live; same scheme.

## ARC-1 current surface
| Location | Line(s) | Form used | Correct? |
|---|---|---|---|
| `src/handlers/intent.ts` `SLASH_TYPE_MAP` | 2586 | `MSAG/N → MSAG` | ✅ |
| `src/handlers/intent.ts` `objectBasePath` | 2702-2703 | `/sap/bc/adt/messageclass/` | ✅ |
| `src/handlers/schemas.ts` SAPREAD enums | (absent) | n/a | ⚠ MSAG is in WRITE enums (233, 248) but **not** in READ enums (~lines 18-34, 218-234). Coverage gap. |
| `src/handlers/schemas.ts` SAPWRITE enums | 233, 248 | `MSAG` | ✅ |
| `src/probe/catalog.ts` | — | `MSAG` collection `/messageclass`, knownObjects `00`,`SY` | ✅ |
| `src/adt/ddic-xml.ts` | — | MSAG XML builder | ✅ |

## Verdict
- **Status**: correct (typing); **incomplete** (SAPRead doesn't list MSAG even though the read URL works).
- **Evidence**: verified-on-live-system
- **Issue**: typing bug none. Surface coverage gap: callers can't `SAPRead --type MSAG --name SY` because `MSAG` isn't in `SAPREAD_TYPES_*`.

## Recommendation
- Keep slash alias and URL as-is.
- **Add `MSAG`** to `SAPREAD_TYPES_ONPREM` and `SAPREAD_TYPES_BTP` in `src/handlers/schemas.ts` (and to the read switch in `handleSAPRead` in `intent.ts` if not already wired). Reading message classes is non-mutating and useful for translation/lookup workflows.
- **Breaking change**: no — additive.
- **Test gap to close**:
  - Unit: `normalizeObjectType('MSAG/N') === 'MSAG'`.
  - Integration: read `SY` and assert message-class XML root.


## Relation Explorer identity evidence — SAP_BASIS 758 (2026-09-10)

This dated section concerns read-only relationship roots, not new SAPRead operations, writes, or a global slash alias. The metadata root and `adtcore:type` attribute below were retained from an actual metadata **GET**, not a create template. Namespace prefixes are preserved. Authors, descriptions and unrelated fields were removed; identity values were not invented or rewritten.

### MSAG/N

- Observed object: `/BOBF/COM_GEN_MODEL`; GET `/sap/bc/adt/messageclass/%2fbobf%2fcom_gen_model`.
- Recorded: 2026-09-09T22:28:49.655Z; metadata QName: `mc:messageClass`.
- [Sanitized wire fixture](../../../../tests/fixtures/relations/msag-n.json) also preserves one observed WUL edge and original-body SHA-256 values. It is a projection, not a complete network.

```xml
<mc:messageClass adtcore:name="/BOBF/COM_GEN_MODEL" adtcore:type="MSAG/N" adtcore:version="active" xmlns:mc="http://www.sap.com/adt/MessageClass" xmlns:adtcore="http://www.sap.com/adt/core">
<adtcore:packageRef adtcore:uri="/sap/bc/adt/packages/%2fbobf%2fconfiguration" adtcore:type="DEVC/K" adtcore:name="/BOBF/CONFIGURATION"/>
</mc:messageClass>
```

Qualification and limitations: [per-type research](../../2026-09-10-live-relations-types.md). CI binds every qualified native identity to this document and replays the independent recorded fixtures. This proves the observed 758 shapes, not support on other releases or relationship completeness.

## Individual message deletion (2026-11-20, #1248)

Built CLI tests on SAP_BASIS 7.50 SP02, 7.58 SP02 and 8.16 SP01 verified single deletions
and mixed add/change/delete updates. On 7.58 they also passed in a transportable test package.
Under the class lock, send `<mc:deletedmessages mc:msgno="002"/>` after all `<mc:messages>` elements.
The maintainer’s wire probes found that SAP ignores message elements following a deletion,
accepts a missing deletion target with HTTP 200 and gives a deletion precedence over a
change to the same number. The CLI normalizes short numbers, refuses missing or overlapping
numbers before the PUT and confirms their absence after saving.

The CLI stored an empty short text on 7.58 and 8.16. On 7.50 SP02, both a mixed update and
a standalone empty-text edit returned HTTP 500 (`Message short text is missing for message
number 001`). Read-back after the standalone edit confirmed the original text was intact.

## Preserving `selfexplainatory` and `documented` flags on update (2026-12-13)

Live-verified on on-prem S/4HANA 1909 (`SAP_BASIS 754 SP00`, `S4CORE 104 SP00`) using disposable
`$TMP` message classes (deleted after each check and confirmed absent in `T100A`/`T100`/`T100U`):

- `GET /sap/bc/adt/messageclass/{name}` serializes `mc:selfexplainatory="false" mc:documented="true"`
  for non-self-explanatory/documented messages (`T100U-SELFDEF = ''`) and
  `mc:selfexplainatory="true" mc:documented="false"` for self-explanatory messages (`T100U-SELFDEF = '3'`).
- In `CL_ADT_MC_RES_CONTROLLER=>DO_UPDATE`, sending `mc:selfexplainatory="true"` for an existing
  message enters `CL_ADT_MESSAGE_CLASS_API=>UPDATE_SELF_DEF` (and `DELETE_LONG_TEXT` when
  `mc:documented="true"`), which deletes `DOKIL`/`DOKHL` entries for `ID='NA'` and overwrites
  `T100U-SELFDEF` with `'3'`. Prior to this fix, `buildMessageClassXml` hardcoded
  `mc:selfexplainatory="true" mc:documented="false"`, reliably reproducing the overwrite on `754 SP00`.
- Merging stored flags by zero-padded message number (and omitting unknown attributes on update
  when absent on `GET`, while defaulting newly added messages to `true`/`false`) preserved
  `T100U-SELFDEF = ''`, kept `DOKIL` untouched, and passed post-save read-back verification for:
  1. editing a non-self-explanatory message via an unpadded input number (`"4"` → `"004"`) alongside
     adding a new message (`"005"`),
  2. editing with both `mc:selfexplainatory` and `mc:documented` omitted from the PUT payload, and
  3. a description-only update in the original implementation, which sent the stored rows.

On 758 SP02 and 816 SP01, a description-only PUT with no message nodes preserved the rows.
The handler therefore sends only changed entries and explicit deletions. A second control PUT
without either flag kept a non-self-explanatory entry unchanged on both systems. An unpadded edit,
an addition and a combined edit/deletion also retained the flags on read-back. These tests used
disposable local classes and verified the ADT flags. The check of actual long-text records was
on 754 SP00 only. The 750 and BTP update paths remain unverified.
