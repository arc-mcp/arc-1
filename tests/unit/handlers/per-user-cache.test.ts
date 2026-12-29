import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  const client = {
    getProgram,
    getInactiveObjects: async () => [],
    resolveFunctionGroup: async () => `ZGROUP_${user}`,
    getFunction: async (group: string) => ({ source: group }),
  } as unknown as AdtClient;
  return {
    getProgram,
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
    expect(await reader('A').read(cache, 'FUNC')).toBe('ZGROUP_A');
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
});

it('keeps persisted shared source away from per-user callers after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arc1-cache-isolation-'));
  const path = join(dir, 'cache.db');
  try {
    const first = new SqliteCache(path);
    first.putSource('PROG', 'ZTEST', 'shared source', { etag: 'etag-SHARED' });
    first.close();
    const reopened = new SqliteCache(path);
    try {
      expect(await reader('A').read(new CachingLayer(reopened))).toBe('source for A');
      expect(reopened.getSource('PROG', 'ZTEST')?.source).toBe('shared source');
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
