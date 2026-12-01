import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

describe('package root', () => {
  it('is not exported, so importing it cannot start the MCP server in the host process', () => {
    expect(pkg.exports['.']).toBeUndefined();
    expect(pkg.types).toBeUndefined();
    // `node .` and the launchers still run the entry as a program.
    expect(pkg.main).toBe('./dist/index.js');
    // The extension API stays importable.
    expect(pkg.exports).toHaveProperty(['./public', 'default'], './dist/public/index.js');
    expect(pkg.exports).toHaveProperty(['./public/testing', 'default'], './dist/public/testing.js');
  });
});
