/**
 * Package root (`arc-1`). Importing it does nothing, so a host that loads the package does not get
 * an MCP server on its own stdio. Run as a program it starts the server, like `index.js`.
 */
import { isRunAsProgram } from './run-as-program.js';

if (isRunAsProgram(import.meta)) import('./index.js');
