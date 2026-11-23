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
// the host's argv or take over its stdin/stdout. realpath, because Node resolves this module's URL
// through symlinks but leaves argv[1] as launched; `import.meta.main` is not set under tsx.
function isRunAsProgram(): boolean {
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
