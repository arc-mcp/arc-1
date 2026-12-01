# BTP package responsible user from ADT system information

On 1 December 2026, a named developer connected to SAP BTP ABAP Environment (SAP_BASIS 921 SP03)
through direct HTTPS ADT using a browser OAuth authorization-code token. Each MCP scenario started
with a new ADT client and cookie jar. The development packages were disposable children of
`ZLOCAL`, the parent SAP documents for local development.
[SAP Help](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/software-component)

The installed Eclipse ADT 3.60.3 client uses the system-information link returned during
connection preflight. Its connection-attributes handler declares
`application/vnd.sap.adt.core.http.systeminformation.v1+json`. The ADT packages plug-in declares
`application/vnd.sap.adt.packages.v2+xml`, which the lab returned for package metadata reads.

`GET /sap/bc/adt/core/http/systeminformation` with the versioned JSON media type returned HTTP
200. Its `userName` was an internal ABAP user and differed from the OAuth login. The package POST
kept ARC-1's existing `Content-Type: application/*`.

| MCP `SAPManage(action="create_package", superPackage="ZLOCAL", …)` | Identity GET | Package outcome |
|---|---|---|
| Baseline `034184f39734`, omitted `responsible` | None | Unresolved-user error before POST |
| Baseline and change, explicit internal `responsible` | None | HTTP 201 and HTTP 200 metadata read-back |
| Change, omitted `responsible` | HTTP 200 | HTTP 201 and HTTP 200 metadata read-back |
| Change, omitted `responsible`, injected identity 404 with an empty fallback cache | Simulated HTTP 404 | Unresolved-user error before POST |

Real metadata read-backs confirmed `ZLOCAL` and the internal responsible user. MCP
`SAPManage(action="delete_package")` removed the created packages and exact ADT metadata reads
returned HTTP 404 after cleanup. Unit coverage exercises the prior `createdBy` fallback.
Live coverage used direct named-user OAuth on this one BTP release. The simulated miss,
on-premises behavior, and reuse of the identity GET for transport tasks are covered by unit tests.

The checked-in BTP suite covers both the explicit ADT wire control and an omitted
`responsible` through the public tool dispatcher with a fresh client. It verifies the
stored creator, responsible user, and parent, then deletes each fixture and checks for
HTTP 404 by exact metadata URL. Both lifecycle tests passed on 921 SP03 with named-user
OAuth and only the package-write opt-in enabled. The tests default to `ZLOCAL`.
When the identity endpoint returns HTTP 404, the test that omits `responsible` records a
missing backend prerequisite. The explicit control still runs with `TEST_BTP_INTERNAL_USER`
set. Other endpoint failures and invalid identity responses fail the test.

With the BTP service key and named-user OAuth configured, run the two disposable
package lifecycles with:

```bash
TEST_BTP_PACKAGE_WRITE_TESTS=true npm run test:integration:btp -- \
  -t 'BTP package-create path.*creates, verifies and deletes'
```
