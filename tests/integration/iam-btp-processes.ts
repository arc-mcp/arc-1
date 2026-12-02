/** Run the shipped CLI and stdio server from an empty directory using the same named SAP login. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const bin = (name: string) => fileURLToPath(new URL(`../../dist/${name}.js`, import.meta.url));
export async function withIamProcesses(
  url: string,
  clientNumber: string,
  bearer: string,
  packages: string[],
  run: (
    stdio: Client,
    cli: (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
  ) => Promise<void>,
) {
  const discovery = new URL('/sap/bc/adt/discovery', url);
  assert.equal(discovery.protocol, 'https:');
  discovery.searchParams.set('sap-client', clientNumber);
  const session = await fetch(discovery, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${bearer}`,
      Accept: 'application/atomsvc+xml',
      'X-sap-security-session': 'create',
    },
  });
  await session.body?.cancel();
  assert.equal(session.status, 200, 'Expected authenticated SAP discovery');
  const cookies = session.headers
    .getSetCookie()
    .map((s) => s.split(';', 1)[0]!)
    .filter((s) => /^SAP_SESSIONID_[A-Z0-9_]+=/.test(s));
  assert.equal(cookies.length, 1, 'Expected a named-user SAP session cookie');
  const cwd = await mkdtemp(join(tmpdir(), 'arc1-iam-e2e-'));
  const env = {
    PATH: process.env.PATH ?? '',
    SAP_URL: url,
    SAP_CLIENT: clientNumber,
    SAP_SYSTEM_TYPE: 'btp',
    SAP_COOKIE_STRING: cookies[0]!,
    SAP_TRANSPORT: 'stdio',
    SAP_ALLOW_WRITES: 'true',
    SAP_ALLOWED_PACKAGES: packages.join(','),
    ARC1_CACHE: 'none',
    ARC1_LOG_LEVEL: 'error',
  };
  const sdk = new Client({ name: 'iam-packaged-stdio', version: '1' });
  try {
    await sdk.connect(
      new StdioClientTransport({ command: process.execPath, args: [bin('index')], cwd, env, stderr: 'ignore' }),
    );
    await run(sdk, async (tool, args) => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [bin('cli'), 'call', tool, '--json', JSON.stringify(args)],
        { cwd, env, timeout: 150_000, maxBuffer: 2 * 1024 * 1024 },
      );
      return JSON.parse(stdout);
    });
  } finally {
    try {
      await sdk.close();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
}
