/**
 * Package root (`arc-1`). Importing it does nothing, so a host that loads the package does not get
 * an MCP server on its own stdio. Run as a program it starts the server, like `index.js`.
 * That needs `import.meta.main` (Node 22.18+, 24.2+); on other versions run `index.js`.
 */
if (import.meta.main) import('./index.js');
