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
  additions: 2,
  deletions: 1,
  commits: 1,
};

function fixture() {
  const pulls = {
    get: vi.fn().mockResolvedValue({ data: pr }),
    listFiles: vi.fn(),
    listReviews: vi.fn(),
    listCommits: vi.fn(),
  };
  const getTree = vi.fn().mockImplementation(({ tree_sha }) => ({
    data: {
      tree:
        tree_sha === 'dir'
          ? [{ path: 'copilot-instructions.md', mode: '100644', sha: 'guide' }]
          : [{ path: '.github', type: 'tree', sha: 'dir' }],
    },
  }));
  const getCommit = vi.fn();
  const request = vi.fn().mockResolvedValue({ status: 201 });
  const paginate = vi.fn().mockResolvedValue([]);
  const core = {
    setFailed: vi.fn(),
    notice: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    summary: { addRaw: vi.fn().mockReturnThis(), write: vi.fn() },
  };
  const context = {
    repo: { owner: 'arc-mcp', repo: 'arc-1' },
    sha: 'trusted',
    payload: { pull_request: { ...pr }, before: 'b'.repeat(40) },
  };
  const env = { REQUEST_COPILOT: 'false' };
  const run = (job: typeof inventory) =>
    runInNewContext(`(async () => { ${job.steps[0].with.script} })()`, {
      context,
      github: { rest: { pulls, git: { getTree }, repos: { getCommit } }, request, paginate },
      process: { env },
      core,
      setTimeout: (resolve: () => void) => resolve(),
    });
  return { pulls, request, paginate, core, run, getTree, getCommit, context, env };
}

describe('external PR review', () => {
  it('only uses pinned inline API steps from the base, with write access confined to the gated job', () => {
    expect(workflow.on).toEqual({
      pull_request_target: { branches: ['main'], types: ['opened', 'reopened', 'synchronize', 'ready_for_review'] },
    });
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual(['inventory', 'copilot']);
    expect(inventory.permissions).toEqual({ 'pull-requests': 'read', contents: 'read' });
    expect(inventory.outputs).toEqual({ request_copilot: `\${{ steps.preflight.outputs.result }}` });
    expect(inventory.steps[0].id).toBe('preflight');
    expect(copilot.needs).toBe('inventory');
    expect(copilot.if).toBe("needs.inventory.outputs.request_copilot == 'true'");
    expect(copilot.permissions).toEqual({ 'pull-requests': 'write' });
    for (const job of [inventory, copilot]) {
      expect(job.steps).toHaveLength(1);
      expect(job.steps[0].uses).toMatch(/^actions\/github-script@[a-f0-9]{40}$/);
      expect(Object.keys(job.steps[0]).sort()).toEqual(
        job === inventory ? ['id', 'name', 'uses', 'with'] : ['name', 'uses', 'with'],
      );
      expect(Object.keys(job.steps[0].with)).toEqual(['script']);
      expect(job.steps[0].with.script).not.toMatch(
        /\$\{\{|secrets\.|require\s*\(|import\s*\(|downloadArtifact|checkout@/i,
      );
    }
  });

  it('filters fork authors across pushes, including drafts and repeat contributors (simulated expressions)', () => {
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
    expect(eligible({ author_association: 'NONE' })).toBe(true);
    expect(eligible({ author_association: 'COLLABORATOR' })).toBe(false);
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
      `/compare/${'b'.repeat(40)}..current`,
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

  it.each([
    ['', true],
    ['true', true],
    ['false', false],
    ['typo', false],
  ])('respects the repository pause switch %j and requires a positive result', async (value, enabled) => {
    const { paginate, env, run } = fixture();
    const expression = inventory.env.REQUEST_COPILOT.slice(3, -2);
    env.REQUEST_COPILOT = String(runInNewContext(expression, { vars: { ARC1_EXTERNAL_COPILOT_REVIEW: value } }));
    paginate.mockImplementation(async (_endpoint, _options, map) =>
      map({ data: [{ filename: 'readme.md', patch: '+text' }] }),
    );
    const result = await run(inventory);
    expect(result).toBe(enabled);
    const allowed = (output: string) =>
      runInNewContext(copilot.if, { needs: { inventory: { outputs: { request_copilot: output } } } });
    expect(allowed(JSON.stringify(result))).toBe(enabled);
    expect(allowed('')).toBe(false);
  });

  it('withholds public requests when other review controls are changed or renamed', async () => {
    const { paginate, env, run, core } = fixture();
    env.REQUEST_COPILOT = 'true';
    for (const filename of [
      'src/AGENTS.md',
      '.github/instructions/review.instructions.md',
      '.github/skills/feedback/SKILL.md',
      '.github/workflows/copilot-setup-steps.yml',
      'CLAUDE.md',
      'REVIEW.md',
      'GEMINI.md',
    ]) {
      for (const file of [{ filename }, { filename: 'notes.md', previous_filename: filename }]) {
        paginate.mockImplementation(async (_endpoint, _options, map) => map({ data: [{ ...file, patch: '+text' }] }));
        expect(await run(inventory)).toBe(false);
        expect(core.summary.addRaw.mock.lastCall?.[0]).toContain('Review instructions or skills changed');
      }
    }
  });

  it('links trusted guidance and distinguishes an absent, replaced or symlinked head file from a matching blob', async () => {
    const { getTree, getCommit, paginate, core, run, env } = fixture();
    env.REQUEST_COPILOT = 'true';
    paginate.mockImplementation(async (_endpoint, _options, map) =>
      map({ data: [{ filename: 'src/adt/http.ts', patch: '+change' }] }),
    );
    for (const [mode, sha] of [
      ['100644', 'guide'],
      ['100644', 'other'],
      ['120000', 'guide'],
      ['', ''],
    ]) {
      getTree
        .mockResolvedValueOnce({ data: { tree: [{ path: '.github', type: 'tree', sha: 'trusted-dir' }] } })
        .mockResolvedValueOnce({ data: { tree: [{ path: 'copilot-instructions.md', mode: '100644', sha: 'guide' }] } })
        .mockResolvedValueOnce({ data: { tree: [{ path: '.github', type: 'tree', sha: 'fork-dir' }] } })
        .mockResolvedValueOnce({ data: { tree: mode ? [{ path: 'copilot-instructions.md', mode, sha }] : [] } });
      const expected = mode === '100644' && sha === 'guide';
      expect(await run(inventory)).toBe(expected);
      const summary = core.summary.addRaw.mock.lastCall?.[0];
      expect(summary).toContain('/blob/trusted/.github/copilot-instructions.md');
      expect(summary).toContain(expected ? 'Same instructions file' : 'Head instructions missing');
      expect(summary).toContain(expected ? 'request enabled' : 'request off');
      expect(summary).toContain('per-user state');
    }
    expect(getTree).toHaveBeenCalledWith({ owner: 'arc-mcp', repo: 'arc-1', tree_sha: 'current' });
    expect(getCommit).not.toHaveBeenCalled();
  });

  it('separates changed test files from test results and flags partial patches and focused checks', async () => {
    const { pulls, paginate, core, run } = fixture();
    const data = [
      'src/handlers/write/create.ts',
      'src/handlers/schemas.ts',
      'tests/unit/create.test.ts',
      'tests/fixtures/example.json',
      'scripts/ci/check-file-sizes.mjs',
      'src/adt/atc.ts',
      'src/authz/policy.ts',
    ].map((filename) => ({ filename, patch: '+test', additions: 1, deletions: 0 }));
    data[2]!.deletions = 1;
    pulls.get.mockResolvedValue({ data: { ...pr, changed_files: data.length } });
    paginate.mockImplementation(async (_endpoint, _options, map) => map({ data }));
    await run(inventory);
    const summary = core.summary.addRaw.mock.calls[0][0];
    for (const hint of [
      'Unit 1 · Integration/E2E 0 · Fixtures 1',
      'real packages',
      'public schema',
      'CI limits',
      'incomplete results',
      'target restrictions',
    ])
      expect(summary).toContain(hint);
    expect(summary).toMatch(/missing patches.+create\.test\.ts/);
  });

  it.each([
    ['src/authz/policy.ts', 'refused operation'],
    ['src/handlers/write/create.ts', 'first write'],
    ['src/handlers/write/class-surgery.ts', 'adjacent source'],
    ['src/adt/http.ts', 'Omit headers'],
    ['src/handlers/extension-input.ts', 'accepted input'],
    ['src/adt/atc.ts', 'incomplete evidence'],
    ['.github/workflows/test.yml', 'should still fail'],
    ['docs/example.md', 'before-and-after'],
  ])('offers one optional, trusted suggestion for %s without publishing a finding', async (path, suggestion) => {
    const { getTree, pulls, paginate, core, request, run } = fixture();
    getTree.mockResolvedValue({ data: { tree: [] } });
    const data = [
      { filename: 'renamed.txt', previous_filename: path, patch: '+privateText' },
      { filename: 'untrusted::error::[link]', patch: '+eval(privateText)' },
    ];
    if (path.startsWith('src/')) data.push({ filename: 'scripts/ci/check-file-sizes.mjs', patch: '+privateText' });
    pulls.get.mockResolvedValue({ data: { ...pr, changed_files: data.length } });
    paginate.mockImplementation(async (_endpoint, _options, map) => map({ data }));
    await run(inventory);
    const [opening, maintainer] = core.summary.addRaw.mock.calls[0][0].split('### Maintainer preflight');
    expect(opening).toContain('### For the contributor');
    expect(opening).toContain(suggestion);
    expect(opening).toContain('no reply is needed');
    expect(opening).not.toMatch(/privateText|::error::|Please fix|dynamic code|Head instructions/);
    if (path.startsWith('src/')) expect(opening).not.toContain('should still fail');
    expect(maintainer).toContain('Head instructions missing');
    expect(maintainer).toContain('dynamic code');
    expect(request).not.toHaveBeenCalled();
  });

  it('surfaces a reverted hook and merge-only files with partial history and per-commit limits visible', async () => {
    const { context, pulls, getCommit, paginate, run, core } = fixture();
    context.payload.pull_request.commits = 11;
    pulls.get.mockResolvedValue({ data: context.payload.pull_request });
    const commits = Array.from({ length: 10 }, (_, i) => ({ sha: `previous${i}` })).concat({ sha: 'current' });
    paginate.mockImplementation(async (endpoint, _options, map) =>
      map({ data: endpoint === pulls.listCommits ? commits : [{ filename: 'src/handlers/write.ts', patch: '+fix' }] }),
    );
    getCommit.mockImplementation(({ ref }) => ({
      headers: ref === 'previous1' ? { link: 'another page' } : {},
      data: {
        parents: ref === 'current' ? [{}, {}] : [{}],
        files:
          ref === 'current'
            ? [{ filename: 'app/package-lock.json' }]
            : [
                { filename: 'example.txt', patch: ref === 'previous1' ? '+eval(privateText)' : '+change' },
                { filename: '::error::[bad]', patch: '+process.env.PRIVATE' },
              ],
      },
    }));
    await run(inventory);
    const summary = core.summary.addRaw.mock.calls[0][0];
    expect(getCommit).toHaveBeenCalledTimes(10);
    expect(summary).toContain('10 of 11 sampled');
    expect(summary).toContain('Partial history');
    expect(summary).toContain('Incomplete commit diff');
    expect(summary).toMatch(/Commit previous1 .+example\.txt/);
    expect(summary).toMatch(/Merge current .+package-lock\.json/);
    expect(summary).not.toMatch(/PRIVATE|privateText|::error::/);
  });

  it('reports invisible characters in otherwise ordinary paths, rename sources and intermediate commits', async () => {
    const { pulls, context, paginate, getCommit, core, run } = fixture();
    const data = [
      { filename: 'notes/re\u200bview.txt', patch: '+ordinary' },
      { filename: 'readme.txt', previous_filename: 'notes/\u202eold.txt', patch: '+ordinary' },
      { filename: 'normal.txt', patch: '+ordinary' },
    ];
    context.payload.pull_request.commits = 2;
    pulls.get.mockResolvedValue({ data: { ...context.payload.pull_request, changed_files: data.length } });
    paginate.mockImplementation(async (endpoint, _options, map) =>
      map({ data: endpoint === pulls.listCommits ? [{ sha: 'first' }, { sha: 'current' }] : data }),
    );
    getCommit.mockImplementation(({ ref }) => ({
      headers: {},
      data: {
        parents: [{}],
        files:
          ref === 'first' ? [{ filename: 'prior.txt', previous_filename: 'x\u2060.txt', patch: '+ordinary' }] : data,
      },
    }));
    await run(inventory);
    const summary = core.summary.addRaw.mock.calls[0][0];
    expect(summary).toMatch(
      /Invisible or control characters in current or previous paths.+\(2\).+inspect path in GitHub.+readme\.txt/,
    );
    expect(summary).toMatch(/Commit first .+prior\.txt/);
    expect(summary).not.toMatch(/normal\.txt|ordinary|\u200b|\u202e|\u2060/u);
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

  it('flags added invisible text and direct process calls without printing source', async () => {
    const { paginate, core, run } = fixture();
    paginate.mockImplementation(async (_endpoint, _options, map) =>
      map({ data: [{ filename: 'changes.txt', patch: '+a\u2060b\n+spawn(privateArgument)' }] }),
    );
    await run(inventory);
    const summary = core.summary.addRaw.mock.calls[0][0];
    expect(summary).toContain('bidirectional');
    expect(summary).toContain('dynamic code');
    expect(summary).not.toMatch(/privateArgument|\u2060/u);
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
    expect(core.setFailed).toHaveBeenCalledWith(
      expect.stringMatching(/Incomplete.*Maintainers.*No action needed from the author/),
    );
    expect(core.summary.write).not.toHaveBeenCalled();
  });

  it('refuses to publish an inventory or request a review for a changed base or closed PR', async () => {
    for (const change of [{ base: { ref: 'main', sha: 'different' } }, { state: 'closed' }]) {
      const { pulls, core, run, request } = fixture();
      pulls.get.mockResolvedValue({ data: { ...pr, ...change } });
      await run(inventory);
      await run(copilot);
      expect(core.setFailed).toHaveBeenCalledTimes(2);
      for (const [message] of core.setFailed.mock.calls)
        expect(message).toMatch(/changed.*Maintainers.*No action needed from the author/);
      expect(core.summary.write).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    }
  });

  it('stops a superseded inventory without publishing it or enabling the request job', async () => {
    const { pulls, core, run, env } = fixture();
    env.REQUEST_COPILOT = 'true';
    pulls.get.mockResolvedValue({ data: { ...pr, head: { sha: 'new' } } });
    expect(await run(inventory)).toBe(false);
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(core.notice).toHaveBeenCalledWith(expect.stringContaining('Superseded'));
    expect(core.summary.write).not.toHaveBeenCalled();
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
    expect(core.summary.addRaw).toHaveBeenCalledWith(expect.stringContaining('does not prove which instructions ran'));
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

  it('stops without blaming the author if a push supersedes a pending review', async () => {
    const { pulls, request, run, core } = fixture();
    pulls.get.mockResolvedValueOnce({ data: pr }).mockResolvedValue({ data: { ...pr, head: { sha: 'new' } } });
    request.mockRejectedValueOnce({ status: 409 });
    await run(copilot);
    expect(request).toHaveBeenCalledOnce();
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(core.notice).toHaveBeenCalledWith(expect.stringContaining('Superseded'));
    expect(core.summary.write).not.toHaveBeenCalled();
  });

  it.each([403, 422])('directs access problems (%i) to maintainers without leaking a response', async (status) => {
    const { request, core, run } = fixture();
    request.mockRejectedValueOnce({ status, response: { data: { failure_reason: 'private information' } } });
    await run(copilot);
    expect(request).toHaveBeenCalledOnce();
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('No Copilot review confirmed'));
    const summary = core.summary.addRaw.mock.calls[0][0];
    expect(summary).toContain('Maintainers');
    expect(summary).toContain('No action needed from the author');
    expect(summary).not.toContain('private information');
    expect(core.notice).not.toHaveBeenCalled();
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('fails visibly on unexpected errors or a pending review that never arrives', async () => {
    for (const status of [404, 500, 201]) {
      const { request, core, run } = fixture();
      if (status !== 201) request.mockRejectedValueOnce({ status });
      await run(copilot);
      expect(request).toHaveBeenCalledOnce();
      expect(core.setFailed).toHaveBeenCalledOnce();
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringMatching(/Maintainers.*No action needed from the author/),
      );
      expect(core.notice).not.toHaveBeenCalled();
    }
  });
});
