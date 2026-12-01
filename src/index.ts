/**
 * ARC-1 — ABAP Relay Connector
 *
 * MCP (Model Context Protocol) server for SAP ABAP systems.
 * Provides 12 intent-based tools for AI agents to interact with SAP ADT.
 *
 * Entry point: starts the MCP server on stdio (default) or HTTP Streamable transport
 * when run as a program (`node dist/index.js`, `npm start`, Docker, the MCP bundle).
 */

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { config } from 'dotenv';
import { resolveConfig } from './server/config.js';
import { createAndStartServer } from './server/server.js';

// Importing the package root (generic module loaders, embedding hosts) must not read `.env`, parse
// the host's argv or take over its stdin/stdout. Node sets `import.meta.main`; tsx does not, so fall
// back to argv[1], resolved with realpath because the module URL is resolved through symlinks.
function isRunAsProgram(): boolean {
  if (typeof import.meta.main === 'boolean') return import.meta.main;
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isRunAsProgram()) {
  // Load .env file (if present) before anything else.
  // Keep stdout clean for stdio MCP JSON-RPC.
  config({ quiet: true });

  const { config: serverConfig, sources } = resolveConfig(process.argv.slice(2));
  await createAndStartServer(serverConfig, sources);
}
