# INCL — ABAP Include

## TL;DR
`INCL` is ARC-1's short form for includes, not a TADIR R3TR type. ADT returns standalone
includes as `PROG/I` and function-group includes as `FUGR/I`. Object search accepts either
specific subtype; `INCL` searches both. See the native search qualification below.

## TADIR ground truth
- **R3TR type**: does not exist as `R3TR INCL`. Standalone includes live in TADIR as `R3TR PROG` with `TRDIR-SUBC = 'I'`.
- **LIMU sub-objects**: `REPS` (the include's source).
- **abap-file-formats support**: ❌ — no `incl/` directory in [SAP/abap-file-formats](https://github.com/SAP/abap-file-formats/tree/main/file-formats). Includes are not a separate cloud-released type; they are an attribute of `prog`.

## ADT slash subtypes
| Slash code | Meaning | URL prefix | Verified on |
|---|---|---|---|
| `PROG/I` | Standalone include | `/sap/bc/adt/programs/includes/<NAME>` | a4h ✅ |
| `FUGR/I` | Function-group include | `/sap/bc/adt/functions/groups/<GROUP>/includes/<NAME>`; U01-style includes can use `/fmodules/<FUNCTION>` | a4h 758 ✅ |
| `INCL/I` | **Does not exist** as ADT objectType | n/a | a4h ❌ — search with this filter returns empty |

Live evidence: `GET /repository/informationsystem/search?objectType=INCL/I` → empty result set; `objectType=PROG/I` → returns includes correctly. ADT never emits a slash code starting with `INCL/`.

## SAP docs & notes
- ADT plugin `com.sap.adt.programs_3.56.1` exposes both `programs/programs` and `programs/includes` collections.
- abapGit serializes includes inside the parent program / FUGR.

## Other MCP servers / cross-reference
- mcp-abap-abap-adt-api: uses `PROG/I` directly; doesn't introduce a separate `INCL` short form.
- Eclipse `WBObjectType`: registers includes under `PROG/I`.

## Live verification
### a4h (S/4HANA 2023)
- `GET /repository/informationsystem/search?query=*&objectType=PROG/I` → 200 with `adtcore:type="PROG/I"`.
- `GET /sap/bc/adt/programs/includes/<NAME>/source/main` → 200.

### 2026-11-06: include-search qualification (#1205)

Native 758 SP02, direct HTTPS Basic, client 001: `LSVIMTOP` and `LSVIMU01` are `FUGR/I`
hits without a filter; `INCL` and `FUGR/I` server filters return none. `FUGR/I` on `ICON`
instead returns the `FUGR/F` container, so the server filter is not a reliable subtype selector.
`ENH_PROG_INCL_IMPLICIT_OPT` is found as `PROG/I` by the `PROG/I` server filter.
ARC-1 therefore locally filters bounded candidates only for `INCL` and `FUGR/I` searches.
The U01 hit retains SAP's function-module URI; this search fix does not change write routing.

### 2026-12-01 repository URI qualification

Bounded, unfiltered ADT quick search over direct HTTPS Basic in client 001 returned these
host-relative forms on SAP_BASIS 750 SP02, 758 SP02 and 816 SP01. Examples use SAP-delivered
objects and abbreviated paths under `/sap/bc/adt/`.

| Quick-search query | Raw ADT type | URI below the ADT root |
|---|---|---|
| `LSPO1F01` | `FUGR/I` | `functions/groups/spo1/includes/lspo1f01` |
| `LSPO1U01` | `FUGR/I` | `functions/groups/spo1/fmodules/popup_to_confirm_step` |
| `POPUP_TO_CONFIRM` | `FUGR/FF` | `functions/groups/spo1/fmodules/popup_to_confirm` |
| `MSSY2MON` | `PROG/I` | `programs/includes/mssy2mon` |

On 750, SAP returned the generated alias with the display name `LSPO1U01 (Include)`. ARC-1
retained the label because the URI leaf is `popup_to_confirm_step`, so exact lookup for `LSPO1U01`
returned zero matches. Include history asks for an explicit group on an empty result. The mutation
owner lookup returned no group, leaving the existing standalone fallback available subject to the
normal package and SAP checks. The probe stopped at owner resolution. On 758 and 816, SAP returned
the exact name `LSPO1U01`. The function-module URI reached both owner lookups, which asked for an
explicit group.

The 750 run also found `/IWBEP/LEPM_RETAIL_SCENARIOTOP` with a structural URI. On 758 and 816
that search returned no hit, while `/AIF/LADV_MSG_SUM_UITOP` returned a structural URI. In both
forms SAP encoded the namespace slashes as `%2f` in the group and include path segments.

The grouped include and function-module metadata named the group in `adtcore:containerRef`.
Reading `programs/includes/lspo1u01` named the group's main source in `include:contextRef`.
The installed Eclipse ADT bundles `com.sap.adt.functions` 3.60.3 and `com.sap.adt.programs`
3.58.1 register `FUGR/I`, `FUGR/FF` and `PROG/I` against the three respective collections.
ARC-1 uses the URI's collection to distinguish the resource, and include mutation owner lookup
requires exact, unambiguous structural-include evidence when it resolves a group automatically.

## ARC-1 current surface
| Location | Line(s) | Form used | Correct? |
|---|---|---|---|
| `src/handlers/intent.ts` `SLASH_TYPE_MAP` | 2560 | `PROG/I → INCL` | ✅ |
| `src/handlers/intent.ts` `objectBasePath` | 2677 | `INCL → /sap/bc/adt/programs/includes/` | ✅ |
| `src/handlers/schemas.ts` enums | 23, 222 | `INCL` | ✅ (canonical short ARC-1 made up — fine, internal-only) |
| `src/probe/catalog.ts` | — | `INCL` collection `/programs/includes` | ✅ |

## Verdict
- **Status**: legacy-tolerable. `INCL` is ARC-1-internal pseudo-canonical; it is not a TADIR or AFF type but does map cleanly onto a real ADT subtype (`PROG/I`).
- **Evidence**: verified-on-live-system
- **Issue**: only the conceptual one that `INCL` invites callers to ask for an `R3TR INCL` that doesn't exist. Low risk.

## Recommendation
- Keep `INCL` as the canonical short form (changing now is breaking and adds no value — ADT itself splits `programs/programs` from `programs/includes` so a separate ARC-1 short form is justified).
- **Do not** add an `INCL/I` alias — it would teach LLM clients a fake slash code.
- Document in the tool description for `SAPRead`/`SAPWrite` that `INCL` is shorthand for `PROG/I`.
- **Breaking change**: none.
- **Test gap to close**: assert `normalizeObjectType('PROG/I') === 'INCL'` and that `objectBasePath('INCL') === '/sap/bc/adt/programs/includes/'`.


## Relation Explorer identity evidence — SAP_BASIS 758 (2026-09-10)

This dated section concerns read-only relationship roots, not new SAPRead operations, writes, or a global slash alias. The metadata root and `adtcore:type` attribute below were retained from an actual metadata **GET**, not a create template. Namespace prefixes are preserved. Authors, descriptions and unrelated fields were removed; identity values were not invented or rewritten.

### PROG/I

- Observed object: `ZABAPGIT_FORMS`; GET `/sap/bc/adt/programs/includes/zabapgit_forms`.
- Recorded: 2026-09-09T22:07:49.315Z; metadata QName: `include:abapInclude`.
- [Sanitized wire fixture](../../../../tests/fixtures/relations/prog-i.json) also preserves one observed ENV edge and original-body SHA-256 values. It is a projection, not a complete network.

```xml
<include:abapInclude adtcore:name="ZABAPGIT_FORMS" adtcore:type="PROG/I" adtcore:version="active" xmlns:include="http://www.sap.com/adt/programs/includes" xmlns:abapsource="http://www.sap.com/adt/abapsource" xmlns:adtcore="http://www.sap.com/adt/core">
<adtcore:packageRef adtcore:uri="/sap/bc/adt/packages/%24abapgit" adtcore:type="DEVC/K" adtcore:name="$ABAPGIT"/>
</include:abapInclude>
```

Qualification and limitations: [per-type research](../../2026-09-10-live-relations-types.md). CI binds every qualified native identity to this document and replays the independent recorded fixtures. This proves the observed 758 shapes, not support on other releases or relationship completeness.

## Syntax-check main program — SAP_BASIS 7.50, 7.58, 8.16 (2026-11-29, #1305)

Read-only probes, direct HTTPS Basic, client 001. All three releases answer alike unless noted.

- Without a main program SAP checks nothing: `adtcore:uri="/sap/bc/adt/programs/includes/ms38mf00"` →
  `chkrun:status="notProcessed" chkrun:statusText="Select a master program for include MS38MF00 in the
  properties view"`; an unknown or unused include gets "No main program for include … found". The text is
  localized (DE: "Wählen Sie ein Rahmenprogramm für Include … aus") and the report has no T100 key.
- `adtcore:uri="/sap/bc/adt/programs/includes/ms38mf00?context=%2Fsap%2Fbc%2Fadt%2Fprograms%2Fprograms%2Fsapms38m"`
  → `processed`, "Object SAPMS38M … MS38MF00 has been checked", for `active`, `inactive` and unsaved text
  (artifact `chkrun:uri="/sap/bc/adt/programs/includes/ms38mf00/source/main"`). Messages come back as
  `…/ms38mf00/source/main?context=%2fsap…#start=336,2`. A function group works the same way
  (`context=/sap/bc/adt/functions/groups/spo1/source/main`); its messages carry the structural include URI.
- SAP validates the context against its own main-program list: `context=…/programs/programs/rshowtim` →
  "Master program RSHOWTIM is invalid for include MS38MF00". On 8.16 `SAPMS38M` contains `INCLUDE MS38MF00`
  but is not listed (never generated), so it is rejected too; checking `SAPMS38M` as `PROG` works.
- The include metadata names that list (`include:abapInclude`; `contextRef` and `contextRefCount` are in
  Eclipse's `includes.xsd`): `MS38MF00` → `include:contextRefCount="1"` and
  `<include:contextRef adtcore:uri="/sap/bc/adt/programs/programs/sapms38m" adtcore:type="PROG/P"/>`
  (8.16: count 0); `LSPO1F01` → `uri="/sap/bc/adt/functions/groups/spo1/source/main" type="FUGR/I"`;
  `/IWBEP/LEPM_RETAIL_SCENARIOTOP` → `uri="/sap/bc/adt/functions/groups/%2fiwbep%2fepm_retail_scenario/source/main"`;
  `<ICON>` → count 1531/1786/148, no `contextRef`, and
  `<atom:link href="/mainprograms" rel="http://www.sap.com/adt/relations/mainprograms"/>`;
  `ZBADICHECK_INC` → count 0.
- `GET <include>/mainprograms` is not in discovery. It returns
  `application/vnd.sap.adt.programs.includes.mainprograms+xml` with `adtcore:objectReference` entries
  (`PROG/P`, `FUGR/F`, `CLAS/OC`), capped at 999 on 7.50 and 7.58. A class context is accepted too.
- `version="inactive"` without a draft: the structural URI `/functions/groups/spo1/includes/lspo1f01`
  reports false errors (34 on 7.58 and 8.16, 1 on 7.50: "FORM APPEND_ICON_TO_BUTTON does not exist" in
  `POPUP_TO_CONFIRM`); the `?context=` form returns the active result.
- With a stored inactive draft (2026-12-01, all three releases, `$TMP` include in a one-include report),
  the `?context=` check reports the draft's error for `version="active"`, `"inactive"` and omitted; the
  main program's own `active` check reports it too, so SAP checks the user's working state either way.
- The include metadata names the group for `/IWBEP/LEPM_RETAIL_SCENARIOTOP` and `LSPO1U01`. The
  raw search hits and exact lookup results are recorded in the
  [later URI qualification](#2026-12-01-repository-uri-qualification).

`src/handlers/syntax.ts` passes the main program named in the metadata and otherwise returns `checked:false`.
