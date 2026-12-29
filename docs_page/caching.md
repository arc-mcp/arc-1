# Caching System

ARC-1 uses a request-driven cache to reduce repeated SAP ADT work while keeping SAP authoritative for source freshness. It does not scan or preload the repository at startup.

## Backends

| Mode | Backend | Lifetime | Source stored at rest |
|---|---|---|---|
| `auto` | Memory | Current process | No |
| `memory` | Memory | Current process | No |
| `sqlite` | SQLite | Across restarts | Yes |
| `none` | Disabled | — | No |

`auto` uses memory for both stdio and HTTP deployments. Select SQLite only when persistence across restarts is worth storing source bodies on disk.

SQLite uses the native `better-sqlite3` addon. It is an optional dependency: where it cannot be installed (no build tools), the install still succeeds and `ARC1_CACHE=sqlite` uses Node's built-in `node:sqlite` instead, which prints an `ExperimentalWarning` on stderr.

```bash
# Default: request-driven, process-local cache
ARC1_CACHE=auto npx arc-1

# Persistent cache
ARC1_CACHE=sqlite ARC1_CACHE_FILE=/var/lib/arc-1/cache.db npx arc-1

# No cache
ARC1_CACHE=none npx arc-1
```

## Cached data

ARC-1 stores four kinds of request-derived data.

| Data | Key | Freshness |
|---|---|---|
| Source | Object type, name, and `active`/`inactive` version | Normally revalidated with SAP `ETag` when available; see the post-activation exception below |
| Parsed ABAP contracts/dependencies (memory only) | Source content hash, object identity and parser language version | Consulted after source retrieval under the normal cache/auth policy; no aggregate reuse |
| Released API metadata | Object name and type | Populated on demand |
| Function-group mapping | Function module name | Refreshed on demand after five minutes, including across SQLite restarts |

Per-user SAP clients (principal propagation and embedded hosts) bypass the shared source, function-group and dependency caches. They fetch each object and resolve each group directly with the caller’s SAP credentials. A shared `ETag` cannot establish that two callers see the same source.

The per-user inactive-object list is a separate memory-only cache with a 60-second lifetime. It is never written to SQLite.

Repository-wide node and dependency-edge indexes are not part of the normal cache. `SAPContext(action="usages")` and `SAPNavigate(action="references")` query SAP's live where-used index instead.

## Source freshness

Source entries include the body, a content hash, the SAP `ETag`, and a cache timestamp. On a hit with an `ETag`, ARC-1 sends:

```http
If-None-Match: <etag>
```

| SAP response | ARC-1 behavior |
|---|---|
| `304 Not Modified` | Return the cached source with `[cached:revalidated]` (SRVB JSON: a `"cached": "revalidated"` field) |
| `200 OK` | Replace the body and `ETag`, then return the fresh source |
| `200 OK` without `ETag` | Store the body; the next read performs a normal GET |
| `403` | Surface the denial without returning a cached body |
| `404` or `410` | Evict the entry and surface the ADT error |

There is no general source TTL. Normally SAP validates each cached source read. After successful activation on an instance without principal propagation, ARC-1 can serve the captured draft as active for up to 120 seconds without a GET to avoid SAP read-after-activation lag. With `SAP_PP_ENABLED=true`, every activation invalidates instead of promoting a draft, including API-key calls through the shared client, so mixed PP/API-key instances never enter the window. `force_refresh=true` bypasses it for an individual read.

### Active and inactive source

Source-bearing `SAPRead` operations accept `version`:

| Value | Behavior |
|---|---|
| `active` | Read the activated source; this is the default |
| `inactive` | Request the current draft |
| `auto` | Consult the caller's inactive-object list and select the appropriate version |

`force_refresh=true` evicts both versions for the object and refreshes the inactive-object list before reading.

## Dependency context

`SAPContext(action="deps")` rebuilds its dependency context on each call. An unchanged root
does not prove that its dependencies or their public contracts stayed unchanged, and different
`depth`/`maxDeps` options must not reuse an earlier aggregate.

Normal dependency-source caching remains: conditional GETs reuse unchanged bodies after SAP
returns `304`. Per-user clients bypass the cache for the root, attached documentation and dependencies.
The retired aggregate read/write APIs and in-memory graph store have been removed. Existing SQLite
aggregate rows/schema remain untouched for compatibility and cache statistics; they never enter
context results. No manual migration is required.
`SAPRead` uses `[cached:revalidated]` for a source body revalidated by SAP; SRVB JSON carries
`"cached": "revalidated"` instead.

Unchanged ABAP source does not need repeated CPU-heavy parsing. ARC-1 memoizes public contract
extraction and dependency-name extraction by source content hash, object name/type and ABAP parser
language version. Each source-cache owner has a memory-only LRU capped at 128 entries and 4 MiB of
serialized keys/results (not an exact process-memory bound). Oversized results bypass it. The
installed parser library version is fixed for the process, and nothing is persisted to SQLite.
Returned contracts are independent copies; the separate full-source working field and ASTs are not
retained. Public interface contracts can themselves contain the complete interface declaration.

This saves parsing, **not SAP authorization or freshness checks**. Existing source-cache behavior,
including the short post-activation consistency window, is unchanged. Principal-propagation
dependency calls and `ARC1_CACHE=none` bypass this memoization. Changed content, object identity or
parser language version uses a new key. No additional setup or flag is required.

[Experimental live relations](live-relations.md) are independent: they query metadata on demand,
retain no shared relationship results, and require no cache or graph database.

## Live usage lookup

`SAPContext(action="usages", type="CLAS", name="ZCL_ORDER")` performs a live SAP where-used lookup. It works with memory, SQLite, or no cache, and it runs with the current caller's SAP identity.

When `type` is omitted, ARC-1 first resolves the exact object name. The lookup continues only if exactly one object matches; ambiguous results return a bounded candidate list. Supplying `type` avoids that extra round-trip.

For CDS blast-radius analysis, prefer `SAPContext(action="impact", type="DDLS", ...)` because it adds upstream dependencies and RAP-aware classification.

## Invalidation

`SAPWrite` and `SAPActivate` invalidate active and inactive source entries for affected objects and refresh the inactive-object state. Edits made outside ARC-1 are detected by the next conditional GET; during the post-activation window, use `force_refresh=true` to check immediately.

## Security

`ARC1_CACHE=sqlite` stores full SAP source in cleartext. ARC-1 creates the database with owner-only permissions (`0600`), but that is not encryption. Use memory/none for sensitive landscapes, or put SQLite on an encrypted volume with restricted backup access.

Shared-identity clients revalidate ordinary source cache hits with SAP. Per-user clients never use
the source cache. The post-activation window has no revalidation: it has no per-reader identity check, so ARC-1 never opens
it while `SAP_PP_ENABLED=true`, including on mixed PP/API-key instances. Live usage lookup uses the
current caller rather than a shared prebuilt index.

## Statistics and UI

`SAPManage(action="cache_stats")` returns request-driven cache counts:

```json
{
  "enabled": true,
  "apiCount": 0,
  "sourceCount": 42,
  "contractCount": 18,
  "inactiveListCache": {
    "userCount": 1,
    "totalEntries": 3
  }
}
```

The read-only web UI adds backend mode, persistence, source inventory summaries, and bounded sanitized activity counters. It never returns cached source bodies.
`contractCount` counts retained legacy aggregate rows, not the new memory-only parse memoization.
Fresh caches normally report zero; current dependency calls do not populate that legacy table.

## Migration from startup warmup

Startup repository warmup has been removed. ARC-1 drops the retired `nodes` and `edges` tables when it opens an existing SQLite cache.

Stop older ARC-1 processes that share the SQLite file before upgrading. An older process can still write per-user source to the shared table. On first open after an upgrade, ARC-1 detects the legacy `func_groups` table, drops it and clears cached source and group mappings. It rebuilds both caches on demand. Opening the file with an older release recreates `func_groups`, so the next upgrade repeats this cleanup.

Remove these retired settings before upgrading:

- `ARC1_CACHE_WARMUP`
- `ARC1_CACHE_WARMUP_PACKAGES`
- `--cache-warmup`
- `--cache-warmup-packages`

ARC-1 fails at startup with migration guidance if any retired setting is still present, even when it is set to `false`.

## Troubleshooting

### Repeated reads do not show a cache marker

Per-user SAP clients always retrieve source directly. For shared clients, the SAP endpoint may not return an `ETag`, or `ARC1_CACHE=none` may be active. Check `SAPManage(action="cache_stats")` and the cache activity view.

### SQLite cache does not survive restart

Use an absolute `ARC1_CACHE_FILE`, mount a persistent volume in containers, and ensure the service user can create and update the file.

### Usage lookup is slow

Usage lookup is live SAP work and can be slower for broadly used objects. Provide the object `type`, prefer CDS `impact` for CDS entities, and keep server-wide SAP concurrency sized below the available dialog work processes.

### Clear the cache

Stop ARC-1 and remove the SQLite file, or restart when using memory mode. Cache data is derived and rebuilds from normal requests.
