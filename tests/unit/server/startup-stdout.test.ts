import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

it('keeps stdout empty when stdio startup fails on an unparsable proxy value', () => {
  // A directory without .env, so only the environment below configures the server.
  const cwd = mkdtempSync(join(tmpdir(), 'arc1-startup-'));
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href,
        fileURLToPath(new URL('../../../src/index.ts', import.meta.url)),
      ],
      {
        cwd,
        env: {
          PATH: process.env.PATH,
          SAP_URL: 'https://sap.invalid',
          SAP_USER: 'x',
          SAP_PASSWORD: 'x',
          HTTPS_PROXY: 'user:secret@proxy.corp:8080',
        },
        input: '',
        encoding: 'utf8',
        timeout: 60_000,
      },
    );
    expect(result.stdout).toBe('');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid HTTP_PROXY or HTTPS_PROXY value');
    expect(result.stderr).not.toContain('secret');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 70_000);
