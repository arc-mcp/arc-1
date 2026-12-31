import { afterEach, expect, it, vi } from 'vitest';
import { getToolDefinitions } from '../../../src/handlers/tools.js';
import { API_KEY_PROFILES } from '../../../src/server/config.js';
import { filterToolsByAuthScope } from '../../../src/server/tool-auth.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(['onprem', 'btp'] as const)(
  'checks the four %s API-key manifests against the HTTP smoke test',
  async (systemType) => {
    vi.resetModules();
    vi.stubEnv('SAP_SYSTEM_TYPE', systemType);
    vi.stubEnv('ARC1_AUTHZ_VIEWER_KEY', 'viewer');
    vi.stubEnv('ARC1_AUTHZ_SQL_KEY', 'viewer-sql');
    vi.stubEnv('ARC1_AUTHZ_DEV_KEY', 'developer');
    vi.stubEnv('ARC1_AUTHZ_ADMIN_KEY', 'admin');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const definitions = getToolDefinitions({
      ...DEFAULT_CONFIG,
      systemType,
      allowWrites: true,
      allowTransportWrites: true,
      allowDataPreview: true,
      allowFreeSQL: true,
    });
    const listTools = vi.fn(async (_url: string, init: RequestInit) => {
      const profile = new Headers(init.headers).get('authorization')?.slice('Bearer '.length);
      if (!profile) throw new Error('Missing API key');
      const tools = filterToolsByAuthScope(definitions, API_KEY_PROFILES[profile].scopes);
      return Response.json({ result: { tools } });
    });
    vi.stubGlobal('fetch', listTools);
    await import('../../../scripts/check-authz-http-profiles.mjs');
    expect(listTools).toHaveBeenCalledTimes(4);
  },
);
