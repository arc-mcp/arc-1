# ADT ABAP F1 documentation qualification

FEAT-21 was probed on 2026-12-01 from ARC-1 1.11.0 at `034184f397347a192cf08d8ab8266020428ea3b6`.
The tested F1 routes supply browser HTML. A machine-readable result that distinguishes a documented
keyword from an unmatched term or an empty source position is still needed before exposing an action.

## Native client and registration

- Installed Eclipse plug-in `com.sap.adt.docu.ui` 3.60.3 binds F1 in text editors to
  `showABAPLanguageHelp`. Its provider selects the `adtlanguagehelp` collection in the
  `http://www.sap.com/adt/categories/documentation/abap` scheme. The backend documentation is for
  supported ABAP keywords. [SAP's Eclipse getting-started guide](https://help.sap.com/docs/ABAP_PLATFORM_NEW/c238d694b825421f940829321ffa326a/4ec20e296e391014adc9fffe4e204223.html)
- For an editor selection, Eclipse uses the `http://www.sap.com/adt/relations/docu/abap/langu/docu`
  relation. It sends a POST with the editor buffer as `text/plain` and carries the cursor inside
  `uri`, for example `#start=2,1` before query encoding. For a search field query, Eclipse uses GET
  with the separate `http://www.sap.com/adt/relations/docu/abap/langu/docu/query` relation when
  discovery advertises it.
  Both relations advertise the same path, `/sap/bc/adt/docu/abap/langu`, with different templates.
  The `/docu` and `/docu/query` suffixes belong to relation names. When the ADT search relation is
  absent, as on 7.50, Eclipse falls back to the browser query template in the separate `languagehelp`
  collection at `/sap/public/bc/abap/docu`.
- Eclipse's content provider accepts `application/vnd.sap.adt.docu.v1+html` and `text/html`.
  On 7.58, SAP backend classes `CL_DOCU_ADT_ABAP_LANGU_RES_APP`, `CL_DOCU_ADT_RES_ABAP_LANGU`
  and `CL_DOCU_ADT_REST` confirm the registration and HTML content handlers. On 7.50,
  `CL_DOCU_ADT_RES_ABAP_LANGU` uses the HTML response handler for the editor POST.
- Eclipse uses F2 for code-element information about identifiers. The installed SAP VS Code ADT
  extension 1.2.1 registers `ABAP: Open Documentation` with Ctrl/Cmd+Shift+D, which opens the
  SAP Help Portal. Its manifest has no equivalent F1 binding.
  [SAP's Eclipse element information guide](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/displaying-code-element-information-in-source-code-editors),
  [SAP's VS Code documentation command](https://help.sap.com/docs/abap-cloud/abap-development-tools-for-visual-studio-code/opening-documentation-in-vs-code)

## Live wire results

The probe used direct HTTPS ADT with Basic authentication on SAP NetWeaver 7.50 and ABAP Platform
7.58 and 8.16. The BTP check used direct HTTPS ADT with an interactive user OAuth bearer token.
The HTTP calls bypassed ARC-1 transport. The editor POST parsed a synthetic buffer in memory,
using the URI of a readable SAP standard program as context. The buffer declared a local variable
with `DATA`, assigned it on a separate line and included a blank line. The probe left zero SAP
objects to clean up.

The ADT editor and search checks used `format=eclipse`, `language=EN` and the SAP HTML media type in
`Accept`. Discovery was fetched as `application/atomsvc+xml`. The byte counts below are complete
response bodies from the focused repeat and describe the observed pages.

```text
POST /sap/bc/adt/docu/abap/langu?format=eclipse&language=EN&uri=<encoded-source-uri-with-cursor>
GET  /sap/bc/adt/docu/abap/langu?format=eclipse&language=EN&query=DATA
```

| SAP backend | ADT discovery | Keyword in editor | Local identifier and blank line | Search field |
| --- | --- | --- | --- | --- |
| SAP_BASIS 7.50 SP02 | ADT editor relation and separate legacy browser collection | HTTP 200 `text/html`, 20,517 bytes | Both HTTP 200. Identifier yields the no-documentation page. Blank line yields the ABAP Help search page. | The ADT GET returned HTTP 405. A `DATA` GET to the legacy browser path via the HTTPS lab proxy yielded an HTTP 200 HTML result list. |
| SAP_BASIS 7.58 SP02 | Editor and search relations | HTTP 200 SAP vendor HTML, 127,644 bytes | Both HTTP 200. Identifier yields the zero-results page. Blank line yields the documentation home page. | Both HTTP 200. `DATA` yields an HTML result list at 137,694 bytes. An unmatched term yields an HTML zero-results page at 113,792 bytes. |
| SAP_BASIS 8.16 SP01 | Editor and search relations, each also advertises optional `version` | HTTP 200 SAP vendor HTML, 177,192 bytes | Both HTTP 200. Identifier yields the not-found page. Blank line yields the documentation home page. | Both HTTP 200. `DATA` yields an HTML result list at 196,434 bytes. An unmatched term yields an HTML not-found page at 159,103 bytes. |

Placing the cursor on the declaration's identifier in `DATA` instead of its use on the assignment
line yielded the `DATA` topic on the three on-premises releases. The selected statement affects
keyword help, and an identifier in a declaration can lead to the statement's documentation.
The SAP BTP ABAP environment (SAP_BASIS 9.21 SP03) advertised both relations and optional
`version`. The editor and search requests timed out at both 8 and 35 seconds. BTP response
behavior remains unverified. Principal propagation and destinations were outside the probe.

## Absence and bounds

JSON and XML `Accept` controls on 7.58 and 8.16 got HTTP 406 from both GET and POST. On 7.50,
the editor POST answered XML and JSON `Accept` controls with HTML. All successful responses for
unmatched queries, a local identifier on its own assignment line and blank positions were HTML
pages. The no-result wording and layout vary by release even in English.

The 64 KiB abort control stopped streaming the successful `DATA` search on 7.58 and 8.16. The probe
downloaded the measured pages with a separate 256 KiB cap and applied a request timeout. Timed-out
calls in the initial 8-second run succeeded in the focused 35-second repeat on 8.16. The byte counts
are sample sizes. A SAP-side maximum and a portable way to extract a bounded excerpt from these
pages remain unverified.

Revisit when ADT advertises a structured keyword response with an explicit no-result state. Test
both the download bound and the size of the excerpt returned to the caller. For repository
identifiers, `SAPNavigate(action="definition")` already resolves the declaration. Eclipse
element information is a separate contract to qualify if documentation for that declaration is
needed.
