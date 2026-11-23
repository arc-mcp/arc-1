import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  dotenv: vi.fn(),
  resolveConfig: vi.fn(() => ({ config: {}, sources: {} })),
  createAndStartServer: vi.fn(),
}));

vi.mock('dotenv', () => ({ config: mocks.dotenv }));
vi.mock('../../src/server/config.js', () => ({ resolveConfig: mocks.resolveConfig }));
vi.mock('../../src/server/server.js', () => ({ createAndStartServer: mocks.createAndStartServer }));

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

async function initializeOverStdio(entry: string): Promise<{ result?: { serverInfo?: { name?: string } } }> {
  const child = spawn(process.execPath, ['--import', 'tsx', entry], {
    cwd: repoRoot,
    env: {
      PATH: process.env.PATH,
      SAP_URL: 'http://127.0.0.1:1',
      SAP_USER: 'x',
      SAP_PASSWORD: 'x',
      SAP_TRANSPORT: 'stdio',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const exited = once(child, 'exit');
  child.stdin.write(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'entry-test', version: '0' } },
    })}\n`,
  );
  const initializeResponse = () => stdout.split('\n').find((line) => line.includes('"id":1')) ?? '';
  try {
    await vi.waitFor(() => expect(initializeResponse(), stderr).not.toBe(''), { timeout: 25_000 });
    return JSON.parse(initializeResponse());
  } finally {
    child.kill();
    await exited;
  }
}

describe('package root entry (src/index.ts)', () => {
  it('starts nothing when imported: no .env read, no argv parsing, no server', async () => {
    await import('../../src/index.js');

    expect(mocks.dotenv).not.toHaveBeenCalled();
    expect(mocks.resolveConfig).not.toHaveBeenCalled();
    expect(mocks.createAndStartServer).not.toHaveBeenCalled();
  });

  it('still serves MCP over stdio when run as a program', { timeout: 30_000 }, async () => {
    const response = await initializeOverStdio(join(repoRoot, 'src', 'index.ts'));

    expect(response.result?.serverInfo?.name).toBe('arc-1');
  });

  it('still serves MCP when the launch path goes through a symlink', { timeout: 30_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'arc1-entry-'));
    try {
      symlinkSync(join(repoRoot, 'src'), join(dir, 'src'), 'junction');

      const response = await initializeOverStdio(join(dir, 'src', 'index.ts'));

      expect(response.result?.serverInfo?.name).toBe('arc-1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
