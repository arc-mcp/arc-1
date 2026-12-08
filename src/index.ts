/**
 * ARC-1 — ABAP Relay Connector
 *
 * MCP (Model Context Protocol) server for SAP ABAP systems.
 * Provides 12 intent-based tools for AI agents to interact with SAP ADT.
 *
 * Entry point: starts the MCP server on stdio (default) or HTTP Streamable transport.
 */

import { disableExceptionLogger } from '@sap-cloud-sdk/util';
import { config } from 'dotenv';
import { resolveConfig } from './server/config.js';
import { createAndStartServer } from './server/server.js';

// The Cloud SDK logs uncaught errors to stdout; Node's default handler uses stderr and also exits 1.
disableExceptionLogger();

// Load .env file (if present) before anything else.
// Keep stdout clean for stdio MCP JSON-RPC.
config({ quiet: true });

const { config: serverConfig, sources } = resolveConfig(process.argv.slice(2));
await createAndStartServer(serverConfig, sources);
