/**
 * In-memory cache implementation.
 *
 * Default cache backend for every transport — fast, ephemeral.
 * Data is lost when the process exits.
 * Thread-safe by default in Node.js (single-threaded event loop).
 */

import type {
  Cache,
  CacheApi,
  CachedSource,
  CacheListSourcesQuery,
  CacheListSourcesResult,
  CacheSourceSummary,
  CacheStats,
} from './cache.js';
import { FUNC_GROUP_TTL_MS, hashSource, sourceKey } from './cache.js';

export class MemoryCache implements Cache {
  private apis = new Map<string, CacheApi>();
  private sources = new Map<string, CachedSource>();
  private funcGroups = new Map<string, { group: string; expiresAt: number }>();

  // ─── API Operations ───────────────────────────────────────────────

  putApi(api: CacheApi): void {
    this.apis.set(`${api.type}:${api.name}`, { ...api });
  }

  getApi(name: string, type: string): CacheApi | null {
    return this.apis.get(`${type}:${name}`) ?? null;
  }

  // ─── Source Code Cache ────────────────────────────────────────────

  putSource(
    objectType: string,
    objectName: string,
    source: string,
    opts: { version?: 'active' | 'inactive'; etag?: string } = {},
  ): void {
    const version = opts.version ?? 'active';
    const key = sourceKey(objectType, objectName, version);
    this.sources.set(key, {
      objectType: objectType.toUpperCase(),
      objectName: objectName.toUpperCase(),
      version,
      source,
      hash: hashSource(source),
      etag: opts.etag,
      cachedAt: new Date().toISOString(),
    });
  }

  getSource(objectType: string, objectName: string, version: 'active' | 'inactive' = 'active'): CachedSource | null {
    return this.sources.get(sourceKey(objectType, objectName, version)) ?? null;
  }

  listSources(query: CacheListSourcesQuery = {}): CacheListSourcesResult {
    const limit = clampLimit(query.limit);
    const offset = clampOffset(query.offset);
    const objectType = query.objectType?.trim().toUpperCase();
    const nameQuery = query.query?.trim().toUpperCase();

    const filtered = Array.from(this.sources.values())
      .filter((entry) => !objectType || entry.objectType === objectType)
      .filter((entry) => !query.version || entry.version === query.version)
      .filter((entry) => !nameQuery || entry.objectName.includes(nameQuery))
      .sort((a, b) => {
        const typeCompare = a.objectType.localeCompare(b.objectType);
        if (typeCompare !== 0) return typeCompare;
        const nameCompare = a.objectName.localeCompare(b.objectName);
        if (nameCompare !== 0) return nameCompare;
        return a.version.localeCompare(b.version);
      });

    return {
      total: filtered.length,
      limit,
      offset,
      items: filtered.slice(offset, offset + limit).map(toSourceSummary),
    };
  }

  invalidateSource(objectType: string, objectName: string, version: 'active' | 'inactive' | 'all' = 'active'): void {
    if (version === 'all') {
      this.sources.delete(sourceKey(objectType, objectName, 'active'));
      this.sources.delete(sourceKey(objectType, objectName, 'inactive'));
      return;
    }
    this.sources.delete(sourceKey(objectType, objectName, version));
  }

  // ─── Function Group Resolution ────────────────────────────────────

  putFuncGroup(funcName: string, groupName: string): void {
    this.funcGroups.set(funcName.toUpperCase(), {
      group: groupName.toUpperCase(),
      expiresAt: Date.now() + FUNC_GROUP_TTL_MS,
    });
  }

  getFuncGroup(funcName: string): string | null {
    const entry = this.funcGroups.get(funcName.toUpperCase());
    return entry && entry.expiresAt > Date.now() ? entry.group : null;
  }

  // ─── Management ───────────────────────────────────────────────────

  clear(): void {
    this.apis.clear();
    this.sources.clear();
    this.funcGroups.clear();
  }

  stats(): CacheStats {
    return {
      apiCount: this.apis.size,
      sourceCount: this.sources.size,
      contractCount: 0,
    };
  }

  close(): void {
    this.clear();
  }
}

function toSourceSummary(entry: CachedSource): CacheSourceSummary {
  return {
    objectType: entry.objectType,
    objectName: entry.objectName,
    version: entry.version,
    hash: entry.hash,
    etagPresent: !!entry.etag,
    cachedAt: entry.cachedAt,
    sourceLength: entry.source.length,
  };
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return 50;
  return Math.max(1, Math.min(200, Math.trunc(limit)));
}

function clampOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset)) return 0;
  return Math.max(0, Math.trunc(offset));
}
