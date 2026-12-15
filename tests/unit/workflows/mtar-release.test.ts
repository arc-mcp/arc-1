import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

type Job = {
  needs: string;
  if: string;
  env: Record<string, string>;
  permissions: Record<string, string>;
  steps: Array<{ with?: Record<string, unknown>; run?: string; env?: Record<string, string> }>;
};

function job(workflow: string, name: string): Job {
  return parse(readFileSync(`.github/workflows/${workflow}.yml`, 'utf8')).jobs[name];
}

it('builds the release tag with the installer and archive gate exercised on PRs', () => {
  const release = job('release', 'build-mtar');
  const tag = '$' + '{{ needs.release-please.outputs.tag_name }}';
  expect(release.needs).toBe('release-please');
  expect(release.if).toContain("release_created == 'true'");
  expect(release.steps[0].with).toMatchObject({ ref: tag, 'persist-credentials': false });
  expect(release.env).toEqual({ RELEASE_TAG: tag, VERSION: '$' + '{{ needs.release-please.outputs.version }}' });
  for (const { steps } of [release, job('test', 'mta-validate')]) {
    const commands = steps
      .map((step) => step.run)
      .filter(Boolean)
      .join('\n');
    expect(commands).toMatch(/install-mbt\.sh[\s\S]+btp:validate[\s\S]+build-mtar\.sh/);
  }
  expect(release.permissions).toEqual({ contents: 'write' });
  expect(release.steps.slice(0, -1).every((step) => !step.env?.GH_TOKEN)).toBe(true);
  expect(release.steps.at(-2)?.run).toBe('bash scripts/ci/build-mtar.sh "$VERSION"');
  expect(release.steps.at(-1)).toMatchObject({
    env: { GH_TOKEN: '$' + '{{ secrets.GITHUB_TOKEN }}' },
    run: 'gh release upload "$RELEASE_TAG" "mta_archives/arc1-mcp_$VERSION.mtar"',
  });
});
