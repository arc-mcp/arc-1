import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const entry = vi.hoisted(() => ({ loaded: false }));
vi.mock('../../src/index.js', () => {
  entry.loaded = true;
  return {};
});

describe('package root', () => {
  it('does not load the server entry when imported', async () => {
    await import('../../src/package-root.js');
    await new Promise((resolve) => setImmediate(resolve));
    expect(entry.loaded).toBe(false);
  });

  it('is the root export, while main still runs the server for `node .`', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(pkg.exports['.'].default).toBe('./dist/package-root.js');
    expect(pkg.main).toBe('./dist/index.js');
  });
});
