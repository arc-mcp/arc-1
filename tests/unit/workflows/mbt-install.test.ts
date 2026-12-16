import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const installer = new URL('../../../scripts/ci/install-mbt.sh', import.meta.url);

describe('verified MBT installation', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mbt-install-'));
    mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
    writeFileSync(join(dir, 'mbt'), '#!/bin/sh\necho "MBT fixture"\n', { mode: 0o755 });
    execFileSync('tar', ['-czf', 'fixture.tar.gz', 'mbt'], { cwd: dir });
    rmSync(join(dir, 'mbt'));
    // The test only substitutes curl. Real checksum, extraction and local npx resolution still run.
    writeFileSync(
      join(dir, 'curl'),
      `#!/bin/sh
case "$*" in
  *api.github.com/*) echo api >> requests ;;
  *github.com/*/releases/download/*) echo direct >> requests
    if [ "$SCENARIO" = fallback ]; then
      while [ "$1" != "--dump-header" ]; do shift; done
      printf 'HTTP/2 504\\nLocation: signed-url\\nx-github-request-id: test\\n' > "$2"
      printf partial
      exit 22
    fi ;;
  *) exit 2 ;;
esac
if [ "$SCENARIO" = unavailable ]; then exit 22; fi
cat fixture.tar.gz
`,
      { mode: 0o755 },
    );
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function install(scenario: string) {
    // Change the pin only in this test copy. Production has no digest override.
    const hash = createHash('sha256')
      .update(readFileSync(join(dir, 'fixture.tar.gz')))
      .digest('hex');
    // Keep the tarball executable even on mismatch so only the digest check can stop it.
    const script = readFileSync(installer, 'utf8').replace(
      /[0-9a-f]{64}/,
      scenario === 'corrupt' ? '0'.repeat(64) : hash,
    );
    const result = spawnSync('bash', ['-c', script], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        SCENARIO: scenario,
        npm_config_offline: 'true',
        npm_config_cache: join(dir, '.npm'),
      },
    });
    const requests = readFileSync(join(dir, 'requests'), 'utf8').trim().split('\n');
    return { result, requests, installed: existsSync(join(dir, 'node_modules/.bin/mbt')) };
  }

  it.each(['direct', 'fallback'])('installs via %s and executes the verified binary', (scenario) => {
    const { result, requests, installed } = install(scenario);
    expect(result.status, result.stderr).toBe(0);
    expect(requests).toEqual(scenario === 'direct' ? ['direct'] : ['direct', 'api']);
    expect(installed).toBe(true);
    expect(result.stdout).toContain('MBT fixture');
    if (scenario === 'fallback') {
      expect(result.stderr).toContain('HTTP/2 504');
      expect(result.stderr).toContain('x-github-request-id: test');
      expect(result.stderr).not.toContain('signed-url');
    }
  });

  it.each(['unavailable', 'corrupt'])('fails closed on %s bytes', (scenario) => {
    const { result, requests, installed } = install(scenario);
    expect(result.status).not.toBe(0);
    if (scenario === 'corrupt') expect(result.stderr).toContain('MBT checksum mismatch');
    expect(requests).toEqual(scenario === 'corrupt' ? ['direct'] : ['direct', 'api']);
    expect(installed).toBe(false);
    expect(result.stdout).not.toContain('MBT fixture');
  });
});
