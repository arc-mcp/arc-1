import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdtClient, SourceReadOptions } from '../../../src/adt/client.js';
import { AdtApiError } from '../../../src/adt/errors.js';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { SqliteCache } from '../../../src/cache/sqlite.js';
import { handleSAPActivate } from '../../../src/handlers/activate.js';
import { buildCacheSecurityContext } from '../../../src/handlers/cache-security.js';
import { handleSAPRead } from '../../../src/handlers/read.js';
import { handleSAPWrite } from '../../../src/handlers/write.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

function reader(user?: string, perUser = true) {
  const security = buildCacheSecurityContext(
    user
      ? { token: '', clientId: 'test', scopes: ['read'], extra: { iss: 'issuer', userName: user, sub: user } }
      : undefined,
    perUser,
  );
  const getProgram = vi.fn(async (_name: string, opts: SourceReadOptions) =>
    opts.ifNoneMatch ? { source: '', notModified: true } : { source: `source for ${user}`, etag: `etag-${user}` },
  );
  const resolveFunctionGroup = vi.fn(async () => `ZGROUP_${user}`);
  const client = {
    getProgram,
    getInactiveObjects: async () => [],
    resolveFunctionGroup,
    getFunction: async (group: string) => ({ source: group }),
  } as unknown as AdtClient;
  return {
    getProgram,
    resolveFunctionGroup,
    async read(cache: CachingLayer, type = 'PROG') {
      const result = await handleSAPRead(client, { type, name: 'ZTEST', extensions: 'none' }, cache, security, false);
      return result.content[0]?.text;
    },
  };
}

describe.each(['memory', 'sqlite'])('caller cache isolation (%s)', (backend) => {
  let cache: CachingLayer;
  beforeEach(() => {
    cache = new CachingLayer(backend === 'memory' ? new MemoryCache() : new SqliteCache(':memory:'));
  });
  afterEach(() => {
    cache.cache.close();
    vi.useRealTimers();
  });

  it('never sends another identity’s ETag or returns its body on 304', async () => {
    const a = reader('A');
    const b = reader('B');
    expect(await a.read(cache)).toBe('source for A');
    expect(await b.read(cache)).toBe('source for B');
    expect(b.getProgram.mock.calls[0]?.[1].ifNoneMatch).toBeUndefined();
  });

  it('does not use a promoted shared body for a per-user caller without an identity key', async () => {
    cache.markActivated('PROG', 'ZTEST', 'promoted source');
    const caller = reader();
    expect(await caller.read(cache)).not.toContain('promoted source');
    expect(caller.getProgram).toHaveBeenCalledOnce();
  });

  it('never falls back to a shared body on an unexpected 304', async () => {
    await reader('SHARED', false).read(cache);
    const caller = reader('B');
    caller.getProgram.mockResolvedValueOnce({ source: '', notModified: true });
    expect(await caller.read(cache)).not.toContain('source for SHARED');
  });

  it.each([403, 404, 410])('propagates HTTP %i with a warm cache', async (statusCode) => {
    const shared = reader('SHARED', false);
    await shared.read(cache);
    for (const caller of [reader('B'), shared]) {
      caller.getProgram.mockRejectedValueOnce(new AdtApiError('Denied', statusCode, '/source'));
      await expect(caller.read(cache)).rejects.toMatchObject({ statusCode });
    }
    expect(cache.getCachedSource('PROG', 'ZTEST')?.source).toBe(statusCode === 403 ? 'source for SHARED' : undefined);
  });

  it('resolves a function group under each caller’s identity', async () => {
    expect(await reader('A').read(cache, 'FUNC')).toBe('ZGROUP_A');
    expect(await reader('B').read(cache, 'FUNC')).toBe('ZGROUP_B');
  });

  it('checks caller access to the group before a write or activation', async () => {
    cache.cache.putFuncGroup('ZTEST', 'ZSHARED');
    const denied = new AdtApiError('Denied', 403, '/search');
    const client = { resolveFunctionGroup: vi.fn().mockRejectedValue(denied) } as unknown as AdtClient;
    const security = { isPerUserClient: true };
    const args = { type: 'FUNC', name: 'ZTEST' };
    await expect(handleSAPWrite(client, { ...args, action: 'delete' }, DEFAULT_CONFIG, cache, security)).rejects.toBe(
      denied,
    );
    for (const input of [args, { objects: [args] }]) {
      await expect(handleSAPActivate(client, input, cache, security, true)).rejects.toBe(denied);
    }
  });

  it('revalidates with the same shared SAP identity', async () => {
    const shared = reader('SHARED', false);
    await shared.read(cache);
    expect(await shared.read(cache)).toBe('[cached:revalidated]\nsource for SHARED');
    expect(shared.getProgram.mock.calls[1]?.[1].ifNoneMatch).toBe('etag-SHARED');
  });

  it('expires a shared function-group mapping after five minutes', async () => {
    vi.useFakeTimers();
    const shared = reader('SHARED', false);
    await shared.read(cache, 'FUNC');
    await shared.read(cache, 'FUNC');
    expect(shared.resolveFunctionGroup).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(5 * 60_000);
    shared.resolveFunctionGroup.mockResolvedValue('ZMOVED');
    expect(await shared.read(cache, 'FUNC')).toBe('ZMOVED');
  });
});

it.each(['auto', 'node:sqlite'] as const)('isolates SQLite rows after upgrade and reopen (%s)', async (driver) => {
  const dir = mkdtempSync(join(tmpdir(), 'arc1-cache-isolation-'));
  const path = join(dir, 'cache.db');
  vi.useFakeTimers();
  try {
    const legacy = new DatabaseSync(path);
    legacy.exec(`CREATE TABLE func_groups (func_name TEXT PRIMARY KEY, group_name TEXT NOT NULL);
                 INSERT INTO func_groups VALUES ('ZTEST', 'ZLEGACY');`);
    legacy.close();
    const first = new SqliteCache(path, driver);
    try {
      expect(first.getFuncGroup('ZTEST')).toBeNull();
      first.putFuncGroup('ZTEST', 'ZSHARED');
      first.putSource('PROG', 'ZTEST', 'shared source', { etag: 'etag-SHARED' });
    } finally {
      first.close();
    }

    vi.advanceTimersByTime(4 * 60_000);
    const reopened = new SqliteCache(path, driver);
    try {
      const cache = new CachingLayer(reopened);
      const caller = reader('A');
      expect(await caller.read(cache)).toBe('source for A');
      expect(await caller.read(cache, 'FUNC')).toBe('ZGROUP_A');
      expect(reopened.getSource('PROG', 'ZTEST')?.source).toBe('shared source');
      expect(reopened.getFuncGroup('ZTEST')).toBe('ZSHARED');
      vi.advanceTimersByTime(60_000);
      expect(reopened.getFuncGroup('ZTEST')).toBeNull();
    } finally {
      reopened.close();
    }
  } finally {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});
