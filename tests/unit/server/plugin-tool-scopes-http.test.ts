import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createXsuaaTokenVerifier } from '@arc-mcp/xsuaa-auth';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { expect, it, vi } from 'vitest';
import { startHttpServer } from '../../../src/server/http.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

vi.mock('@arc-mcp/xsuaa-auth', async (importOriginal) => {
  const original = await importOriginal<typeof import('@arc-mcp/xsuaa-auth')>();
  return { ...original, createXsuaaTokenVerifier: vi.fn(original.createXsuaaTokenVerifier) };
});

it('advertises the plugin tool scopes and reads them from the token', async () => {
  const config = {
    ...DEFAULT_CONFIG,
    httpAddr: '127.0.0.1:0',
    xsuaaAuth: true,
    pluginToolScopes: { Custom_A: 'tool_support', Custom_B: 'tool_support', Custom_C: 'tool_sales' },
  };
  const httpServer = await startHttpServer(
    () => new Server({ name: 'plugin-scope-test', version: '1' }, { capabilities: {} }),
    config,
    {
      url: 'https://tenant.authentication.example.test',
      clientid: 'test-client',
      clientsecret: 'test-only-client-secret',
      xsappname: 'test!t1',
      uaadomain: 'authentication.example.test',
    },
  );
  try {
    if (!httpServer.listening) await once(httpServer, 'listening');
    const { port } = httpServer.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/.well-known/oauth-protected-resource/mcp`);
    const { scopes_supported: supported } = (await response.json()) as { scopes_supported: string[] };
    expect(supported).toEqual(expect.arrayContaining(['read', 'admin']));
    expect(supported.slice(-2)).toEqual(['tool_support', 'tool_sales']);
    expect(vi.mocked(createXsuaaTokenVerifier).mock.calls[0]![1]!.acceptedScopes).toEqual(supported);
  } finally {
    httpServer.close();
    httpServer.closeAllConnections();
  }
});
