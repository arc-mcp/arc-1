import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

const workflow = parse(
  readFileSync(new URL('../../../.github/workflows/external-pr-review.yml', import.meta.url), 'utf8'),
);
const { inventory, copilot } = workflow.jobs;

const pr = {
  number: 42,
  state: 'open',
  base: { ref: 'main', sha: 'base' },
  head: { repo: { id: 2 }, sha: 'current' },
  user: { id: 123 },
  author_association: 'CONTRIBUTOR',
  changed_files: 1,
  commits: 2,
};

function fixture() {
  const pulls = { get: vi.fn().mockResolvedValue({ data: pr }), listFiles: vi.fn(), listReviews: vi.fn() };
  const request = vi.fn().mockResolvedValue({ status: 201 });
  const paginate = vi.fn().mockResolvedValue([]);
  const core = {
    setFailed: vi.fn(),
    notice: vi.fn(),
    info: vi.fn(),
    summary: { addRaw: vi.fn().mockReturnThis(), write: vi.fn() },
  };
  const context = { repo: { owner: 'arc-mcp', repo: 'arc-1' }, payload: { pull_request: pr, before: 'b'.repeat(40) } };
  const run = (job: typeof inventory) =>
    runInNewContext(`(async () => { ${job.steps[0].with.script} })()`, {
      context,
      github: { rest: { pulls }, request, paginate },
      core,
      setTimeout: (resolve: () => void) => resolve(),
    });
  return { pulls, request, paginate, core, run };
}

describe('external PR review', () => {
  it('only uses pinned inline API steps from the base, with write access confined to the opt-in job', () => {
    expect(workflow.on).toEqual({
      pull_request_target: { branches: ['main'], types: ['opened', 'reopened', 'synchronize', 'ready_for_review'] },
    });
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual(['inventory', 'copilot']);
    expect(inventory.permissions).toEqual({ 'pull-requests': 'read' });
    expect(copilot.needs).toBe('inventory');
    expect(copilot.if).toBe("vars.ARC1_EXTERNAL_COPILOT_REVIEW == 'true'");
    expect(copilot.permissions).toEqual({ 'pull-requests': 'write' });
    for (const job of [inventory, copilot]) {
      expect(job.steps).toHaveLength(1);
      expect(job.steps[0].uses).toMatch(/^actions\/github-script@[a-f0-9]{40}$/);
      expect(Object.keys(job.steps[0]).sort()).toEqual(['name', 'uses', 'with']);
      expect(Object.keys(job.steps[0].with)).toEqual(['script']);
      expect(job.steps[0].with.script).not.toMatch(
        /\$\{\{|secrets\.|require\s*\(|import\s*\(|downloadArtifact|checkout@/i,
      );
    }
  });

  it('follows the author and fork across pushes, including drafts and repeat contributors', () => {
    const eligible = (overrides: object) =>
      runInNewContext(inventory.if, {
        github: {
          repository: 'arc-mcp/arc-1',
          actor: 'marianfoo',
          event: { repository: { id: 1 }, pull_request: { ...pr, ...overrides } },
        },
      });
    expect(eligible({ draft: true })).toBe(true);
    expect(eligible({ author_association: 'FIRST_TIME_CONTRIBUTOR' })).toBe(true);
    expect(eligible({ head: { repo: { id: 1 } } })).toBe(false);
    expect(eligible({ user: { id: 13335743 } })).toBe(false);
    expect(eligible({ author_association: 'MEMBER' })).toBe(false);
    expect(eligible({ author_association: 'OWNER' })).toBe(false);
  });

  it('reports both sides of renames and opaque files without printing untrusted markup or patches', async () => {
    const { paginate, pulls, core, run, request } = fixture();
    const data = [
      { filename: 'package-lock.json', previous_filename: '.github/instructions/review.md', patch: 'private patch' },
      { filename: 'src/adt/hello`\n::error::[link](https://example.org)' },
    ];
    pulls.get.mockResolvedValue({ data: { ...pr, changed_files: 2 } });
    paginate.mockImplementation(async (endpoint, options, map) => {
      expect(endpoint).toBe(pulls.listFiles);
      expect(options).toMatchObject({ pull_number: 42, per_page: 100 });
      return map({ data });
    });
    await run(inventory);
    const summary = core.summary.addRaw.mock.calls[0][0];
    for (const hint of [
      'current',
      'base',
      'b'.repeat(40),
      'Review instructions',
      'Dependencies',
      'SAP access',
      'missing patches',
      'package-lock.json',
    ]) {
      expect(summary).toContain(hint);
    }
    expect(summary).not.toMatch(/private patch|::error::|example.org/);
    expect(request).not.toHaveBeenCalled();
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('flags added execution and data access markers even outside known paths without exposing source', async () => {
    const { paginate, core, run } = fixture();
    const summaryFor = async (marker: string) => {
      const patch = ['process.env.TEST_ONLY', 'preinstall', '\u202e'].map((line) => marker + line).join('\n');
      paginate.mockImplementation(async (_endpoint, _options, map) =>
        map({ data: [{ filename: 'example.txt', patch }] }),
      );
      await run(inventory);
      return core.summary.addRaw.mock.lastCall?.[0];
    };
    const added = await summaryFor('+');
    expect(added).toContain('bidirectional');
    expect(added).toContain('dynamic code');
    expect(added).toContain('network references');
    expect(added).not.toMatch(/TEST_ONLY|preinstall|\u202e/u);
    expect(await summaryFor('-')).not.toContain('example.txt');
  });

  it('distinguishes workflow secret references from prose ending with "secrets."', async () => {
    const { paginate, pulls, core, run } = fixture();
    const data = [
      { filename: 'guide.md', patch: '+Never copy secrets. Keep them private.' },
      { filename: 'dotted.yml', patch: '+env: secrets.EXAMPLE_VALUE' },
      { filename: 'indexed.yml', patch: "+env: secrets['EXAMPLE_VALUE']" },
    ];
    pulls.get.mockResolvedValue({ data: { ...pr, changed_files: data.length } });
    paginate.mockImplementation(async (_endpoint, _options, map) => map({ data }));
    await run(inventory);
    const summary = core.summary.addRaw.mock.calls[0][0];
    expect(summary).toContain('dotted.yml');
    expect(summary).toContain('indexed.yml');
    expect(summary).not.toMatch(/guide\.md|EXAMPLE_VALUE/);
  });

  it('rejects an incomplete inventory, including the GitHub file limit', async () => {
    const { pulls, core, run } = fixture();
    pulls.get.mockResolvedValue({ data: { ...pr, changed_files: 3001 } });
    await run(inventory);
    expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('Incomplete'));
    expect(core.summary.write).not.toHaveBeenCalled();
  });

  it('refuses to publish an inventory for a changed base or head', async () => {
    for (const change of [{ base: { ref: 'main', sha: 'different' } }, { head: { sha: 'different' } }]) {
      const { pulls, core, run } = fixture();
      pulls.get.mockResolvedValue({ data: { ...pr, ...change } });
      await run(inventory);
      expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('changed'));
      expect(core.summary.write).not.toHaveBeenCalled();
    }
  });

  const reviewed = { id: 123, is_copilot_code_review: true, commit_id: 'current', state: 'COMMENTED' };
  it('reuses a submitted Copilot review of this head only', async () => {
    expect(copilot.concurrency).toEqual({
      group: `external-copilot-\${{ github.event.pull_request.number }}-\${{ github.event.pull_request.head.sha }}`,
      'cancel-in-progress': false,
    });
    const { paginate, core, run, request } = fixture();
    paginate.mockResolvedValue([reviewed]);
    await run(copilot);
    expect(request).not.toHaveBeenCalled();
    expect(core.notice).toHaveBeenCalledWith(expect.stringContaining('current'));
    expect(core.summary.addRaw).toHaveBeenCalledWith(expect.stringContaining('/pull/42#pullrequestreview-123'));
  });

  it('waits out a previous review and confirms the new one without repeatedly billing', async () => {
    const { request, paginate, run, core } = fixture();
    request.mockRejectedValueOnce({ status: 409 });
    paginate
      .mockResolvedValueOnce([{ ...reviewed, commit_id: 'previous' }])
      .mockResolvedValueOnce([{ ...reviewed, is_copilot_code_review: false }])
      .mockResolvedValueOnce([{ ...reviewed, state: 'DISMISSED' }])
      .mockResolvedValue([reviewed]);
    await run(copilot);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledWith(
      'POST /repos/{owner}/{repo}/pulls/{pull_number}/copilot-code-review',
      expect.objectContaining({ owner: 'arc-mcp', repo: 'arc-1', pull_number: 42 }),
    );
    expect(core.notice).toHaveBeenCalledOnce();
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('stops if the head changes while waiting', async () => {
    const { pulls, request, run, core } = fixture();
    pulls.get.mockResolvedValueOnce({ data: pr }).mockResolvedValue({ data: { ...pr, head: { sha: 'new' } } });
    request.mockRejectedValueOnce({ status: 409 });
    await run(copilot);
    expect(request).toHaveBeenCalledOnce();
    expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('changed'));
  });

  it('fails visibly on missing entitlement or a pending review that never arrives', async () => {
    for (const status of [422, 201]) {
      const { request, core, run } = fixture();
      if (status === 422) request.mockRejectedValueOnce({ status });
      await run(copilot);
      expect(request).toHaveBeenCalledOnce();
      expect(core.setFailed).toHaveBeenCalledOnce();
      expect(core.notice).not.toHaveBeenCalled();
    }
  });
});
