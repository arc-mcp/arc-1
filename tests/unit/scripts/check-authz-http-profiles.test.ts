import { execFile } from 'node:child_process';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { parseApiKeys } from '../../../src/server/config.js';
import { startHttpServer } from '../../../src/server/http.js';
import { createServer } from '../../../src/server/server.js';
import { DEFAULT_CONFIG, type ServerConfig } from '../../../src/server/types.js';

// The script is run by hand only, so its expected actions fell behind the server. Run it here over real HTTP.
it.each(['auto', 'onprem', 'btp'] as const)('test:authz:http passes with SAP_SYSTEM_TYPE=%s', async (systemType) => {
  const config: ServerConfig = {
    ...DEFAULT_CONFIG,
    systemType,
    transport: 'http-streamable',
    httpAddr: '127.0.0.1:0',
    allowWrites: true,
    allowTransportWrites: true,
    allowDataPreview: true,
    allowFreeSQL: true,
    apiKeys: parseApiKeys(
      'viewer-key-local:viewer,sql-key-local:viewer-sql,dev-key-local:developer,admin-key-local:admin',
    ),
  };
  const server = await startHttpServer(() => createServer(config), config);
  try {
    if (!server.listening) await once(server, 'listening');
    const ARC1_AUTHZ_MCP_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    const env = { ...process.env, ARC1_AUTHZ_MCP_URL, SAP_SYSTEM_TYPE: systemType };
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/check-authz-http-profiles.mjs'], { env });
    expect(stdout.match(/^PASS [\w-]+:/gm)).toHaveLength(4);
  } finally {
    server.close();
  }
});
