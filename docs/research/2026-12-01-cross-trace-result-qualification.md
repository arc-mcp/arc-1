# ABAP Cross Trace result qualification (FEAT-09)

SAP Cross Trace records RAP and OData request events for root-cause analysis. ARC-1's ST05 actions
control the SQL trace and return the SQL Trace Analysis deep-link. Its ABAP profiler actions read
runtime measurements and call information. SAP documents the scope of each tool separately.
[SAP troubleshooting tools](https://help.sap.com/docs/sap-btp-abap-environment/abap-environment/troubleshooting-tools)
[SAP ABAP profiling](https://help.sap.com/docs/ABAP_PLATFORM_NEW/c238d694b825421f940829321ffa326a/4ec16bf76e391014adc9fffe4e204223.html)

## Result resources

Live ADT discovery and the installed Eclipse ADT Cross Trace bundle (`com.sap.adt.crosstrace` 3.60.3,
`CrossTraceUriDiscovery`, `TracesService`, `RecordsService` and `model/traces.xsd`) agree on three
XML GET resources. The paths below are relative to `/sap/bc/adt/crosstrace`. The media types have the
prefix `application/vnd.sap.adt.crosstrace.`.

| Resource | Media type suffix | Scope |
|---|---|---|
| `/traces{?traceUser,actCreateUser,actChangeUser}` | `traces.v1+xml` | Header collection with user filters and no advertised page or time limit |
| `/traces/{traceId}` | `traces.v1+xml` | One trace header with an optional native `recordsSummary` |
| `/traces/{traceId}/records` | `records.v1+xml` | All record metadata for the ID, with no advertised pagination |

Discovery also advertises per-record content separately. 816 and BTP additionally advertise a full
JSON representation at the trace URI. Select the XML representation explicitly for a header read.
[SAP trace results overview](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/displaying-abap-cross-trace-overview)

## Lab evidence

These are direct HTTPS ADT calls, independent of an ARC-1 tool invocation. The missing-ID test used
a fresh synthetic C32 identifier on each system. Each direct header and records GET returned 404.
Discovery distinguished the systems that advertised the API.

| Lab SAP_BASIS | Auth route | Discovery | Owned trace verification |
|---|---|---|---|
| 750 SP02 | Basic | No Cross Trace templates | Missing-ID checks only |
| 758 SP02 | Basic | XML templates | Header and records read successfully |
| 816 SP01 | Basic | XML templates and separate full JSON representation | Missing-ID checks only |
| BTP 921 SP03 | Developer OAuth bearer | XML templates and separate full JSON representation | Missing-ID checks only |

On 758, the trace configuration used the exact lab user, OData V4, one Gateway component at the
essential level, a short expiry, and a one-trace limit. Both content settings were disabled. Exact
service-name matching produced no trace for the test requests. A filter restricted to the synthetic
service's name fragment produced one trace per empty entity read in two runs. Each fixture request
returned before the trace was read. Each read matched the request user and disposable configuration
ID, and the configuration had switched off after one trace. The disposable objects were deleted
after each run and read-back by exact ID returned 404.

The headers returned 2,510–2,511 bytes. Each `recordsSummary` contained `componentNames`,
`numberOfRecords`, `minRecordsTimestamp`, `maxRecordsTimestamp`, `contentSize`,
`contentSizeDatabase` and `callStackSizeDatabase`. Each reported one component and three records.
Each records response returned 5,310 bytes and confirmed three records. In the repeated read, the
summary's timestamp bounds matched the first and last record timestamps. Every record carried a
nonempty message and call stack, two per trace carried properties, and all content fields were
empty. The 758 Gateway implementation can also put a request URI in header properties. Keep those
fields outside any summary allowlist. [SAP trace record fields](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/analyzing-abap-cross-trace-result)

## Reader scope and prerequisites

- **Ownership.** The 758 backend (`CL_SXT_DB_TRACE_READER` and `CL_SXT_AUTHORITY_CHECK`) enforces
  `S_XTRACE` for the trace user, component and display activity. SAP permissions can allow displaying
  other users' traces. The collection's three user selectors are OR filters evaluated after SAP
  loads headers and aggregates. Limit a future ARC-1 reader to locally recorded requests. Take one
  explicit native ID, establish local recording provenance, then compare the header `user` to an
  independently verified ABAP session identity. ARC-1's display-only principal-propagation name and
  an HTTP route's shared technical account cannot establish a caller's ABAP identity. Reject missing
  or ambiguous identity and disable shared routes. Use the existing data scope and server
  data-preview ceiling.
- **Import provenance.** Read-only inspection on 816 SP01 showed that `CL_SXT_ADT_IMPORT` saves the
  source system, client and trace user under a new local trace ID, then sets the local header's
  user to the importing ABAP user. The single-ID reader loads that provenance and
  `SXT_ADT_TRACE_ST` maps it to `originalImportMetadata` separately from `user`. On an
  import-capable route, qualify how SAP represents local recordings before accepting any header.
  Reject imported headers even when their local `user` matches the session. Reject unresolved
  provenance, including a missing or incomplete field when the route has no verified way to
  establish local origin. [SAP Cross Trace import workflow](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/working-with-abap-cross-trace)
- **Completion.** `CL_SXT_TRACER` writes the header while tracing is active. The one-trace cap can
  disable the configuration while that request is still in flight. The inspected header schema
  has no explicit completion field. Find a reliable completion signal for the supported request
  type, or agree on an explicitly caller-confirmed completion contract before defining the action.
- **Bounds.** Start with the header summary for one validated C32 ID. A proposed initial cap is
  64 KiB of decoded response bytes before XML parsing and 4 KiB of returned JSON. Return the record
  count, number of components, and first and last record timestamps if present. Report an absent
  summary as unavailable. Reject oversized or malformed responses and keep raw XML and error
  bodies out of logs, caches and tool results.
  Leave record enumeration, content, export and activation in native SAP tooling.

Future regression fixtures should use the same local `user` in all three synthetic headers.

| Trace provenance | Expected result after identity and completion checks |
|---|---|
| Locally recorded, with provenance established for the route | Eligible for a summary |
| Imported, with populated `originalImportMetadata` for a different source user or system | Reject |
| Provenance unresolved because the import metadata is missing or incomplete on an unqualified route | Reject |

Keep FEAT-09 in research until ownership, provenance and completion can be qualified on the intended
ARC-1 route. The disposable fixture established a real summary shape on 758, including when a
separate records request can be avoided.
