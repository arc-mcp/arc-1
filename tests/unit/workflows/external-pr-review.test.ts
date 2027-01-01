import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

const workflows = new URL('../../../.github/workflows/', import.meta.url);
const readWorkflow = (name: string) => parse(readFileSync(new URL(name, workflows), 'utf8'));
const workflow = readWorkflow('external-pr-review.yml');
const { inventory } = workflow.jobs;
const template = readFileSync(new URL('../pull_request_template.md', workflows), 'utf8');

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
    listCommits: vi.fn(),
  };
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
    payload: { repository: { id: 1 }, pull_request: { ...pr }, before: 'b'.repeat(40) },
  };
  const run = (job: typeof inventory) =>
    runInNewContext(`(async () => { ${job.steps[0].with.script} })()`, {
      context,
      github: { rest: { pulls, repos: { getCommit } }, request, paginate },
      core,
    });
  return { pulls, request, paginate, core, run, getCommit, context };
}

describe('external PR review', () => {
  it('reserves pull_request_target for the inventory and keeps ordinary CI off its completion event', () => {
    const targets = [];
    for (const name of readdirSync(workflows).filter((file) => /\.ya?ml$/.test(file))) {
      const on = readWorkflow(name).on;
      const events = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on);
      if (events.includes('pull_request_target')) targets.push(name);
      if (events.includes('workflow_run')) {
        expect(on.workflow_run?.workflows, name).toBeDefined();
        expect(on.workflow_run.workflows, name).not.toContain(workflow.name);
      }
    }
    expect(targets).toEqual(['external-pr-review.yml']);
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request_target', 'workflow_dispatch']);
  });

  it('only uses pinned read-only API calls from the base, without a public AI request or credentials', () => {
    expect(workflow.on.pull_request_target).toEqual({
      branches: ['main'],
      types: ['opened', 'reopened', 'synchronize', 'ready_for_review'],
    });
    expect(workflow.on.workflow_dispatch.inputs.number).toMatchObject({ type: 'number', required: true });
    expect(workflow['run-name']).toContain('github.event.pull_request.head.sha');
    expect(workflow['run-name']).toContain('github.event.pull_request.base.sha');
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual(['inventory']);
    expect(inventory.permissions).toEqual({ 'pull-requests': 'read', contents: 'read' });
    expect(inventory.steps).toHaveLength(1);
    expect(inventory.steps[0].uses).toMatch(/^actions\/github-script@[a-f0-9]{40}$/);
    expect(Object.keys(inventory.steps[0]).sort()).toEqual(['name', 'uses', 'with']);
    expect(Object.keys(inventory.steps[0].with)).toEqual(['script']);
    expect(inventory.steps[0].with.script).not.toMatch(
      /\$\{\{|secrets\.|require\s*\(|import\s*\(|downloadArtifact|checkout@|github\.request|copilot-code-review/i,
    );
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
    expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('Incomplete patches'));
  });

  it('checks the live PR on manual backfill and excludes ineligible authors', async () => {
    for (const override of [
      { user: { id: 13335743 } },
      { author_association: 'MEMBER' },
      { head: { repo: { id: 1 } } },
      { state: 'closed' },
      { base: { ref: 'dev' } },
      { head: { repo: null } },
      { author_association: '' },
      {},
    ]) {
      const { context, pulls, paginate, core, run } = fixture();
      Object.assign(context.payload, { pull_request: undefined, inputs: { number: '42' } });
      pulls.get.mockResolvedValue({ data: { ...pr, ...override } });
      paginate.mockImplementation(async (_endpoint, _options, map) =>
        map({ data: [{ filename: 'ok', patch: '+text' }] }),
      );
      await run(inventory);
      expect(pulls.get).toHaveBeenCalledWith(expect.objectContaining({ pull_number: 42 }));
      expect(core.summary.write).toHaveBeenCalledTimes(Object.keys(override).length ? 0 : 1);
    }
  });

  it('marks review control changes and renames for private inspection', async () => {
    const { paginate, run, core } = fixture();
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
        await run(inventory);
        expect(core.summary.addRaw.mock.lastCall?.[0]).toContain('Review instructions or skills changed');
      }
    }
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
    const { pulls, paginate, core, request, run } = fixture();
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
    expect(maintainer).toContain('Trusted criteria');
    expect(maintainer).toContain('dynamic code');
    expect(request).not.toHaveBeenCalled();
  });

  it('uses the latest self-report without printing PR text or changing inventory success', async () => {
    const sha = 'abcd1234'.repeat(5);
    const head = { ...pr.head, sha };
    const { context, pulls, paginate, core, request, run } = fixture();
    Object.assign(context.payload.pull_request, { head, body: '- Status: Tested\n- Tested commit: old' });
    paginate.mockImplementation(async (_endpoint, _options, map) =>
      map({ data: [{ filename: 'src/adt/client.ts', patch: '+text' }] }),
    );
    const fill = (status: string, commit = '') =>
      template
        .replace(/^- Status: .*$/m, `- Status: ${status}`)
        .replace(/^- Tested commit: .*$/m, `- Tested commit: ${commit}`);
    const privateText = 'privateText ::error:: [link](https://example.org)';
    const unclear = 'No clear real-system status';
    const cases = [
      [null, unclear],
      [template, unclear],
      [fill('Not tested (no access)'), unclear],
      [fill('N/A'), unclear],
      [fill(`N/A — ${privateText}`), 'N/A declared'],
      [fill('Tested', privateText), 'Include the build SHA'],
      [fill('Tested', 'abcd12'), 'Include the build SHA'],
      [fill('Tested', 'b'.repeat(40)), 'differs from this head'],
      [fill('Tested', sha), 'This commit is marked as tested'],
      [fill('Tested', '`ABCD1234`').replaceAll('\n', '\r\n'), 'This commit is marked as tested'],
      [`${fill('Tested', sha)}\n- Status: N/A — docs`, unclear],
    ] as const;
    for (const [body, expected] of cases) {
      pulls.get.mockResolvedValue({ data: { ...pr, head, body } });
      await run(inventory);
      const summary = core.summary.addRaw.mock.lastCall?.[0];
      expect(summary).toContain(expected);
      expect(summary).toContain('blob/trusted/CONTRIBUTING.md#real-system-evidence');
      expect(summary).toContain('real SAP test system');
      expect(summary).not.toMatch(/privateText|::error::|example.org|leave any unavailable live check/i);
    }
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('inspects all eleven commits including a reverted hook and reports incomplete commit patches', async () => {
    const { context, pulls, getCommit, paginate, run, core } = fixture();
    context.payload.pull_request.commits = 11;
    pulls.get.mockResolvedValue({ data: context.payload.pull_request });
    const commits = Array.from({ length: 10 }, (_, i) => ({ sha: `previous${i}` })).concat({ sha: 'current' });
    paginate.mockImplementation(async (endpoint, _options, map) =>
      map({ data: endpoint === pulls.listCommits ? commits : [{ filename: 'src/handlers/write.ts', patch: '+fix' }] }),
    );
    getCommit.mockImplementation(({ ref }) => ({
      headers: {},
      data: {
        parents: ref === 'current' ? [{}, {}] : [{}],
        files:
          ref === 'previous2'
            ? undefined
            : ref === 'current'
              ? [{ filename: 'app/package-lock.json' }]
              : [
                  { filename: 'example.txt', patch: ref === 'previous0' ? '+eval(privateText)' : '+change' },
                  { filename: '::error::[bad]', patch: '+process.env.PRIVATE' },
                ],
      },
    }));
    await run(inventory);
    const summary = core.summary.addRaw.mock.calls[0][0];
    expect(getCommit).toHaveBeenCalledTimes(11);
    expect(summary).toContain('11 of 11 inventoried');
    expect(summary).not.toContain('Partial history');
    expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('Incomplete patches'));
    expect(summary).toContain('Incomplete commit diff');
    expect(summary).toMatch(/Commit previous0 .+example\.txt/);
    expect(summary).toMatch(/Merge current .+package-lock\.json/);
    expect(summary).not.toMatch(/PRIVATE|privateText|::error::/);
  });

  it('follows commit pagination for merges and accepts exact renames without skipping either path', async () => {
    const { context, pulls, getCommit, paginate, run, core } = fixture();
    const rename = {
      filename: 'notes.md',
      previous_filename: '.vscode/tasks.json',
      status: 'renamed',
      changes: 0,
      additions: 0,
      deletions: 0,
    };
    context.payload.pull_request.commits = 2;
    pulls.get.mockResolvedValue({ data: context.payload.pull_request });
    paginate.mockImplementation(async (endpoint, _options, map) =>
      map({ data: endpoint === pulls.listCommits ? [{ sha: 'first' }, { sha: 'current' }] : [rename] }),
    );
    getCommit.mockImplementation(({ ref, page }) => ({
      headers: ref === 'current' && page === 1 ? { link: '<page2>; rel="next"' } : {},
      data: {
        parents: ref === 'current' ? [{}, {}] : [{}],
        files: page === 1 ? [rename] : [{ filename: 'page2.txt', patch: '+process.env.example' }],
      },
    }));
    await run(inventory);
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(getCommit).toHaveBeenCalledTimes(3);
    const summary = core.summary.addRaw.mock.calls[0][0];
    expect(summary).toContain('Review instructions and tooling');
    expect(summary).toContain('page2.txt');
    expect(summary).not.toContain('Incomplete commit diff');
  });

  it('reports a truncated commit list as incomplete even if all returned patches are present', async () => {
    const { pulls, context, getCommit, paginate, core, run } = fixture();
    context.payload.pull_request.commits = 251;
    pulls.get.mockResolvedValue({ data: context.payload.pull_request });
    paginate.mockImplementation(async (endpoint, _options, map) =>
      map({ data: endpoint === pulls.listCommits ? [{ sha: 'partial' }] : [{ filename: 'foo', patch: '+ok' }] }),
    );
    getCommit.mockResolvedValue({ headers: {}, data: { parents: [{}], files: [{ filename: 'foo', patch: '+ok' }] } });
    await run(inventory);
    expect(core.summary.addRaw.mock.calls[0][0]).toContain('Partial history');
    expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining('Incomplete patches'));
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

  it('refuses to publish an inventory for a changed base or closed PR', async () => {
    for (const change of [{ base: { ref: 'main', sha: 'different' } }, { state: 'closed' }]) {
      const { pulls, core, run, request } = fixture();
      pulls.get.mockResolvedValue({ data: { ...pr, ...change } });
      await run(inventory);
      expect(core.setFailed).toHaveBeenCalledTimes(1);
      for (const [message] of core.setFailed.mock.calls)
        expect(message).toMatch(/changed.*Maintainers.*No action needed from the author/);
      expect(core.summary.write).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    }
  });

  it('stops a superseded inventory without publishing it', async () => {
    const { pulls, core, run } = fixture();
    pulls.get.mockResolvedValue({ data: { ...pr, head: { sha: 'new' } } });
    await run(inventory);
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(core.notice).toHaveBeenCalledWith(expect.stringContaining('Superseded'));
    expect(core.summary.write).not.toHaveBeenCalled();
  });
});
