# Direct package browser qualification

COMPAT-17 follow-up to [#1065](https://github.com/arc-mcp/arc-1/issues/1065)
and [#1081](https://github.com/arc-mcp/arc-1/pull/1081). Tested ARC-1 1.11.0
at `034184f397347a192cf08d8ab8266020428ea3b6` on 1 December 2026.

## Native contract

Eclipse ADT 3.60.3's installed `RepositoryTreeService` uses the discovered
`nodestructure` collection and POSTs a node-ID array with scoped parent
parameters. The installed client's node-ID model maps the array to
`TV_NODEKEY`. SAP Help documents direct package nodes, their subpackages, and
the empty-package indicator in Eclipse. The source for the wire observations
below is live ADT. [SAP Help — ABAP Packages](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/abap-packages)

The capture used `POST /sap/bc/adt/repository/nodestructure`, with
`parent_type=DEVC/K`, both parent names set to the exact package, and
`withShortDescriptions=false`. The two reads used the SAP AS XML media type.
The first sent `TV_NODEKEY=000000`; the second sent only IDs advertised by that
root, omitting the subpackage folder. Each populated tree response was HTTP 200
with media type `application/vnd.sap.as+xml`. SAP_BASIS and SP came from native
component metadata.

| Backend and authentication | Populated control | Root folders / rows | Expanded rows | Root / expansion bytes |
|---|---|---:|---:|---:|
| 750 SP02, direct Basic | Standard ABAP Unit core | 14 / 0 | 105 | 3,782 / 44,652 |
| 758 SP02, direct Basic | Standard ABAP Unit core runtime | 15 / 0 | 152 | 4,121 / 110,970 |
| 816 SP01, direct Basic | Standard ABAP Unit core runtime | 15 / 0 | 153 | 4,123 / 111,168 |
| BTP ABAP Environment 921 SP03, direct named-user OAuth | Standard ABAP Unit core runtime | 16 / 0 | 156 | 4,329 / 113,309 |
| BTP ABAP Environment 921 SP03, direct named-user OAuth | Standard ABAP Unit parent | 2 / 7 | 2 | 5,473 / 1,928 |

The 921 parent returned seven `DEVC/K` rows in the root. Expanding the single
`PINF/KI` folder added two package interfaces. Its expansion response advertised
a different ID from the root, so replay asserts that only the root ID drives the
second request. [Sanitized fixture projections](../../tests/fixtures/xml/package-browser-fixtures.md)

## Empty, missing and denied

On 758 and 921, a unique local package was created through `SAPManage` and left
empty. An exact native `GET /sap/bc/adt/packages/{name}` returned HTTP 200 with
matching `DEVC/K` metadata. On 921, the disposable fixture's local parent also
listed it as an immediate subpackage through `SAPRead`. Each fresh package's
native root was HTTP 200 with zero bytes, identical to the root for a missing
name. Exact package metadata for the missing names returned 404. After deleting
each fixture, its exact metadata returned 404 and its root again returned 200
with zero bytes.

On 750, both a populated and a missing name returned 404 from the metadata URL,
and ADT discovery did not advertise package metadata. The 750 and 816 missing
controls also returned a 200 zero-byte root.

The existing ambiguous-result error correctly covers both known empty and
missing packages. Exact package metadata can corroborate existence on 758 and
921. The available evidence leaves the meaning of an empty native response for a
package-restricted user open. Existing alternate Basic users on 750 and 758 could
read the populated controls. Explicit 403 on either tree request is covered by
synthetic HTTP replay through `SAPRead`. A 403 that persists after the shared
transport's single CSRF refresh yields a single error.
Native package-specific denial and 740 SP04 remain unverified. These runs
qualified direct Basic and named-user OAuth.

## Public tool behavior

The MCP SDK client negotiated the production `SAPRead` schema and called the tool
through ARC-1's server with linked in-process transports on 750, 758 and 921.
The 816 check called the production dispatcher directly. Calls used
`type=DEVC`, `packageScope=direct` and `format=structured`.

- All rows observed in the requested root and expansion fit under the default
  cap. `possiblyTruncated=false` described these client limits.
  `completeness=unknown` and `total=null` preserved uncertainty about SAP's
  coverage of the package.
- `maxResults=1` returned one row with `limitReached=true` and
  `possiblyTruncated=true`. The exact `CLAS/OC` selector on the runtime package
  returned only that folder and reported omitted folders.
- Missing and independently known empty roots returned the same explicit
  ambiguity error. Exact metadata was a separate research control.

Resume with native 740 root/expansion evidence or a same-identity native signal
that establishes empty-package visibility under restricted permissions. The
[original reporter recipe](2026-10-22-legacy-package-browser.md#tests-and-resume-criteria)
can collect the 740 evidence.
