# Program package lookup after a cached 404 on SAP_BASIS 7.50

> Superseded by [#1553](https://github.com/arc-mcp/arc-1/pull/1553): the package check now repeats the metadata read
> at a new URL for every object type. It no longer uses the repository search and inactive metadata described here.

## Native contract

The SAP ADT extension for VS Code 1.2.1 registers `/sap/bc/adt/programs/programs` in
`com.sap.adt.programs_3.62.1` and models the active and inactive versions in
`com.sap.adt.tools.core.base_3.62.1`. The 7.50 backend interface
`IF_ADT_URI_QUERY_PARAMETERS` defines `version` and `inactive`. The successful responses
below show that this selector works on program root metadata as well as on source.

SAP documents negative caching when an error response lacks `sap-cache-control` and the
60-second default expiry. [ICM server cache](https://help.sap.com/docs/ABAP_PLATFORM_NEW/bd78479f4da741a59f5e2a418bd37908/481ef7f8c26a4e73e10000a42189c.html),
[ICM parameter reference](https://help.sap.com/docs/SAP_NETWEAVER_AS_ABAP_752/077f95b579a0474fbef5d520be10b680/264e0677f391432fb0af513731bbf58d.html).
The prior ARC-1 investigation established the ICM cause across releases. [#1266](https://github.com/arc-mcp/arc-1/pull/1266).

## Verification

Used fresh, owned `$TMP` reports over direct HTTPS Basic auth and a new `arc1-cli call`
process per tool invocation, with ARC-1's cache disabled. On 7.50 SP02, the baseline
(`034184f397347a192cf08d8ab8266020428ea3b6`) reproduced a cached 404 after a genuine
program-root miss. A later `Cache-Control: no-cache` GET still returned 404. The explicit
inactive metadata returned 200, identified the program as `PROG/P` and named `$TMP`.
The explicit inactive source matched the supplied bytes after normalizing line endings.
Update and activation stopped at the baseline package check. A control without the prior miss
updated and activated. The primed report activated after the cached answer expired.

The changed build used `SAPWrite delete` on an absent report to prime the default URL. The
repository search returned no exact match, so the inactive URL was left unqueried. After
creation, the search found the exact `PROG/P` and its own inactive metadata supplied its
package. Activation with a disallowing package list was refused. With `$TMP` allowed,
`SAPWrite update`, `SAPActivate`, explicit active-source readback and `SAPWrite delete`
succeeded while the default metadata still returned 404. The alternate metadata returned
`inactive` before activation and `active` after. The fresh control succeeded. On 7.58 SP02
the initial 404 carried `sap-cache-control: +0`, and the default metadata returned 200
immediately after creation. All reports were deleted and checked by exact repository lookup.

The recovery requires the repository search to find the program. A second cached 404 at
the inactive metadata URL still stops the operation. Source-URL misses and other object
types are outside this change. 8.16 and BTP/principal propagation were not retested.
