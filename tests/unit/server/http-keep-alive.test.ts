import { once } from 'node:events';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { describe, expect, it } from 'vitest';
import { startHttpServer } from '../../../src/server/http.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

// The Cloud Foundry Gorouter reuses an idle connection to the app for up to 90 seconds.
const PROXY_IDLE_REUSE_MS = 90_000;

describe('HTTP listener keep-alive', () => {
  it('keeps an idle connection open longer than a reverse proxy reuses it', async () => {
    const server = await startHttpServer(
      () => new Server({ name: 'keep-alive-test', version: '1' }, { capabilities: {} }),
      {
        ...DEFAULT_CONFIG,
        httpAddr: '127.0.0.1:0',
        apiKeys: [{ key: 'keep-alive-test-key', profile: 'viewer' }],
        authRateLimit: 0,
        mcpHttpRateLimit: 0,
      },
    );
    try {
      if (!server.listening) await once(server, 'listening');
      // Node's default of 5 seconds closes first: a request the proxy then sends on that
      // connection is reset and answered with a 502 the server never sees.
      expect(server.keepAliveTimeout).toBeGreaterThan(PROXY_IDLE_REUSE_MS);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
