/**
 * SAPRead type=FUGR with grep: the pattern is applied to each include of the expanded
 * function group instead of being ignored (the whole include tree used to come back in full).
 * Kept apart from read.test.ts, which is at its file-size budget.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures, setCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const { resolveConfig } = await import('../../../src/server/config.js');
const { validateDenyActions } = await import('../../../src/server/deny-actions.js');

// main → TOP + UXX; UXX → U01 + U02. The function module bodies live in U01/U02, which
// only the recursive walk reaches.
const SOURCES: Record<string, string> = {
  main: 'FUNCTION-POOL zdemo.\nINCLUDE lzdemotop.\nINCLUDE lzdemouxx.',
  lzdemotop: 'DATA gv_count TYPE i.',
  lzdemouxx: 'INCLUDE lzdemou01.\nINCLUDE lzdemou02.',
  lzdemou01: "FUNCTION z_demo_a.\n  CALL FUNCTION 'ENQUEUE_EZDEMO'.\n  lo_model->read_entities( ).\nENDFUNCTION.",
  lzdemou02: "FUNCTION z_demo_b.\n  CALL FUNCTION 'ENQUEUE_EZDEMO'.\n  CALL FUNCTION 'ENQUEUE_EZDEMO'.\nENDFUNCTION.",
};

function sourceFor(url: string): string | undefined {
  if (url.includes('/functions/groups/') && url.includes('/source/main')) return SOURCES.main;
  const include = /\/includes\/([^/]+)\/source\/main/.exec(url)?.[1];
  return include ? SOURCES[include] : undefined;
}

function serve(fail: string[] = []): void {
  mockFetch.mockImplementation((url: string) => {
    const include = /\/includes\/([^/]+)\//.exec(url)?.[1];
    if (include && fail.includes(include)) {
      return Promise.reject(new AdtApiError('Not found', 404, `/includes/${include}`));
    }
    const body = sourceFor(url);
    return Promise.resolve(body === undefined ? mockResponse(404, 'not found') : mockResponse(200, body));
  });
}

async function readFugr(
  args: Record<string, unknown>,
  denyActions: string[] = [],
  systemType = DEFAULT_CONFIG.systemType,
) {
  const client = createClient();
  const result = await handleToolCall(
    client.withSafety({ ...client.safety, denyActions }),
    { ...DEFAULT_CONFIG, denyActions, systemType },
    'SAPRead',
    { type: 'FUGR', name: 'ZDEMO', ...args },
  );
  return { isError: result.isError, text: result.content[0]?.text ?? '' };
}

describe('SAPRead FUGR grep', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    serve();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetCachedFeatures();
  });

  describe.each(['SAPRead.INCL', 'SAPRead.IN*'])('include deny policy %s', (denial) => {
    it.each([
      { label: 'explicit expansion', args: { expand_includes: true } },
      { label: 'grep alone', args: { grep: 'ENQUEUE_EZDEMO' } },
      { label: 'grep with expansion disabled', args: { expand_includes: false, grep: 'ENQUEUE_EZDEMO' } },
      { label: 'expansion with grep', args: { expand_includes: true, grep: 'ENQUEUE_EZDEMO' } },
      { label: 'normalized type and boolean', args: { type: 'fugr', expand_includes: 'true' } },
      {
        label: 'slash type and inactive version',
        args: { type: 'FUGR/F', expand_includes: true, version: 'inactive' },
      },
    ])('refuses $label before any SAP request', async ({ args }) => {
      validateDenyActions([denial]);
      mockFetch.mockReset();
      const { isError, text } = await readFugr(args, [denial]);

      expect(isError).toBe(true);
      expect(text).toContain('SAP_DENY_ACTIONS denies');
      expect(text).toContain('SAPRead(type="INCL")');
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  it.each(['env', 'cli'])('enforces include denial parsed from %s configuration', async (source) => {
    vi.stubEnv('SAP_DENY_ACTIONS', source === 'env' ? 'SAPRead.INCL' : undefined);
    const { config, sources } = resolveConfig(source === 'cli' ? ['--deny-actions', 'SAPRead.INCL'] : []);
    expect(config.denyActions).toEqual(['SAPRead.INCL']);
    expect(sources.denyActions).toEqual(source === 'env' ? { env: 'SAP_DENY_ACTIONS' } : { flag: '--deny-actions' });
    const client = createClient();
    const restricted = client.withSafety({ ...client.safety, denyActions: config.denyActions });
    mockFetch.mockReset();

    for (const args of [
      { type: 'INCL', name: 'LZDEMOU01' },
      { type: 'FUGR', name: 'ZDEMO', expand_includes: true },
      { type: 'FUGR', name: 'ZDEMO', grep: 'ENQUEUE_EZDEMO' },
    ]) {
      const result = await handleToolCall(restricted, config, 'SAPRead', args);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('SAP_DENY_ACTIONS');
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('enforces the effective client include denial through the hyperfocused wrapper', async () => {
    mockFetch.mockReset();
    const client = createClient();
    const result = await handleToolCall(
      client.withSafety({ ...client.safety, denyActions: ['SAPRead.INCL'] }),
      { ...DEFAULT_CONFIG, toolMode: 'hyperfocused' },
      'SAP',
      { action: 'read', type: 'FUGR/F', name: 'ZDEMO', params: { grep: 'ENQUEUE_EZDEMO' } },
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('SAP_DENY_ACTIONS denies');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([{}, { expand_includes: false }, { expand_includes: 'false' }])(
    'keeps metadata reads allowed when includes are denied: %j',
    async (args) => {
      const metadata = readFileSync(new URL('../../fixtures/xml/function-group.xml', import.meta.url), 'utf8');
      mockFetch.mockResolvedValue(mockResponse(200, metadata));
      const { isError, text } = await readFugr({ name: 'ZABAPGIT_PARALLEL', ...args }, ['SAPRead.INCL']);

      expect(isError).toBeUndefined();
      expect(JSON.parse(text)).toMatchObject({
        name: 'ZABAPGIT_PARALLEL',
        functions: ['Z_ABAPGIT_SERIALIZE_PACKAGE', 'Z_ABAPGIT_SERIALIZE_PARALLEL'],
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls.some((c) => String(c[0]).includes('/programs/includes/'))).toBe(false);
      expect(String(mockFetch.mock.calls[0]?.[0])).toContain('/functions/groups/ZABAPGIT_PARALLEL/objectstructure');
    },
  );

  it.each([{}, { expand_includes: true }, { grep: 'ENQUEUE_EZDEMO' }])(
    'keeps the direct FUGR denial effective: %j',
    async (args) => {
      mockFetch.mockReset();
      const { isError, text } = await readFugr(args, ['SAPRead.FUGR']);

      expect(isError).toBe(true);
      expect(text).toContain('denied by server policy');
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it('greps each include of the expanded group and returns only the matches', async () => {
    const { isError, text } = await readFugr({ expand_includes: true, grep: 'ENQUEUE_EZDEMO' });

    expect(isError).toBeUndefined();
    expect(text).toMatch(/^3 match\(es\) for \/ENQUEUE_EZDEMO\/i in 2 of 5 source\(s\):/);
    expect(text).toContain('=== lzdemou01 (lzdemouxx line 1) ===\n1 match(es)');
    expect(text).toContain('=== lzdemou02 (lzdemouxx line 2) ===\n2 match(es)');
    // Line numbers count within the include, so the hit can be read with SAPRead type=INCL.
    expect(text).toContain(">    2:   CALL FUNCTION 'ENQUEUE_EZDEMO'.");
    // No full source: an include without a match is not in the answer at all.
    expect(text).not.toContain('lzdemotop');
    expect(text).not.toContain('gv_count');
  });

  it('implies the expansion when grep comes without expand_includes', async () => {
    const { isError, text } = await readFugr({ grep: 'ENQUEUE_EZDEMO' });

    expect(isError).toBeUndefined();
    expect(text).toContain('=== lzdemou01 (lzdemouxx line 1) ===');
    // Not the metadata listing, which cannot be searched.
    expect(text).not.toContain('"functions"');
  });

  it('reports no match across the includes', async () => {
    const { isError, text } = await readFugr({ expand_includes: true, grep: 'NOWHERE_TOKEN' });

    expect(isError).toBeUndefined();
    expect(text).toBe('No matches found for /NOWHERE_TOKEN/i in 5 source(s).');
  });

  it('finds a non-regex pattern literally in one include although the others lack it', async () => {
    // `read_entities(` is no valid regex. grepSource searches it literally and flags it
    // invalid in every include that lacks the text; that must not hide the one that has it.
    const { isError, text } = await readFugr({ expand_includes: true, grep: 'read_entities(' });

    expect(isError).toBeUndefined();
    expect(text).toMatch(/^1 match\(es\) for \/read_entities\(\/i in 1 of 5 source\(s\):/);
    expect(text).toContain('=== lzdemou01 (lzdemouxx line 1) ===');
  });

  it('is an error when a non-regex pattern occurs in no include', async () => {
    const { isError, text } = await readFugr({ expand_includes: true, grep: 'nowhere(' });

    expect(isError).toBe(true);
    expect(text).toContain('Invalid regex pattern: "nowhere("');
  });

  it('refuses an unsafe pattern', async () => {
    const { isError, text } = await readFugr({ expand_includes: true, grep: '(?=x)' });

    expect(isError).toBe(true);
    expect(text).toContain('Unsupported grep pattern');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('names an include that could not be read as not searched', async () => {
    serve(['lzdemou02']);
    const { isError, text } = await readFugr({ expand_includes: true, grep: 'ENQUEUE_EZDEMO' });

    expect(isError).toBeUndefined();
    expect(text).toMatch(/^1 match\(es\) .* in 1 of 4 source\(s\):/);
    expect(text).toContain('Could not be read: lzdemou02 (lzdemouxx line 2, HTTP 404).');
    expect(text).not.toContain('[Could not read include');
  });

  it('keeps unreadable-source warnings when a literal fallback has no match', async () => {
    serve(['lzdemou02']);
    const { isError, text } = await readFugr({ grep: 'nowhere(' });

    expect(isError).toBe(true);
    expect(text).toContain('Invalid regex pattern: "nowhere("');
    expect(text).toContain('Could not be read: lzdemou02 (lzdemouxx line 2, HTTP 404).');
  });

  it('says so when the include cap left includes unsearched', async () => {
    const many = Array.from({ length: 100 }, (_, i) => `INCLUDE lzinc${String(i).padStart(3, '0')}.`).join('\n');
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(mockResponse(200, url.includes('/functions/groups/') ? many : "CALL FUNCTION 'ENQUEUE_EZDEMO'.")),
    );
    const { isError, text } = await readFugr({ expand_includes: true, grep: 'ENQUEUE_EZDEMO' });

    expect(isError).toBeUndefined();
    expect(text).toContain('=== [include expansion] ===');
    expect(text).toContain('Limit reached (80 sources). Not searched: lzinc079 (SAPLZDEMO line 80)');

    const invalid = await readFugr({ grep: 'nowhere(' });
    expect(invalid.isError).toBe(true);
    expect(invalid.text).toContain('Invalid regex pattern: "nowhere("');
    expect(invalid.text).toContain('Limit reached (80 sources). Not searched:');

    const expanded = await readFugr({ expand_includes: true });
    expect(expanded.isError).toBeUndefined();
    expect(expanded.text).toContain('Limit reached (80 sources). Not expanded:');
  });

  it('keeps the full expansion when no grep is given', async () => {
    const { isError, text } = await readFugr({ expand_includes: true });

    expect(isError).toBeUndefined();
    expect(text).toBe(
      [
        `=== FUGR ZDEMO (main) ===\n${SOURCES.main}`,
        `=== lzdemotop (SAPLZDEMO line 2) ===\n${SOURCES.lzdemotop}`,
        `=== lzdemouxx (SAPLZDEMO line 3) ===\n${SOURCES.lzdemouxx}`,
        `=== lzdemou01 (lzdemouxx line 1) ===\n${SOURCES.lzdemou01}`,
        `=== lzdemou02 (lzdemouxx line 2) ===\n${SOURCES.lzdemou02}`,
      ].join('\n\n'),
    );
  });

  it('uses the ABAP include parser and the customer pool ownership rule', async () => {
    mockFetch
      .mockResolvedValueOnce(
        mockResponse(
          200,
          [
            'INCLUDE: lzdemotop, lzdemouxx.',
            'INCLUDE lzoptional IF FOUND.',
            '" INCLUDE lzcomment.',
            "DATA(text) = 'INCLUDE lzliteralfake.'.",
            'INCLUDE lsvimtdt.',
          ].join('\n'),
        ),
      )
      .mockResolvedValueOnce(mockResponse(200, SOURCES.lzdemotop))
      .mockResolvedValueOnce(mockResponse(200, 'INCLUDE lzdemou01.'))
      .mockResolvedValueOnce(mockResponse(404, 'not found', { 'sap-cache-control': '+0' }))
      .mockResolvedValueOnce(mockResponse(200, 'INCLUDE saplzdemo.'));
    const { isError, text } = await readFugr({ expand_includes: true });

    expect(isError).toBeUndefined();
    expect(text).toContain('Not present (INCLUDE ... IF FOUND): lzoptional (SAPLZDEMO line 2)');
    expect(text).toContain('Not expanded (SAP include): lsvimtdt (SAPLZDEMO line 5)');
    expect(text).toContain('Cycle (includes an enclosing include again; read once): saplzdemo (lzdemou01 line 1)');
    const sourcePaths = mockFetch.mock.calls
      .map(([url]) => new URL(String(url)).pathname)
      .filter((path) => path.endsWith('/source/main'));
    expect(sourcePaths).toEqual([
      '/sap/bc/adt/functions/groups/ZDEMO/source/main',
      '/sap/bc/adt/programs/includes/lzdemotop/source/main',
      '/sap/bc/adt/programs/includes/lzdemouxx/source/main',
      '/sap/bc/adt/programs/includes/lzoptional/source/main',
      '/sap/bc/adt/programs/includes/lzdemou01/source/main',
    ]);
  });

  it('shortens displayed FUGR text while grep can still reach matches past the text budget', async () => {
    const source = `${'WRITE 1.\n'.repeat(5_000)}WRITE 'FEAT92_NEEDLE'.`;
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(mockResponse(200, url.includes('/functions/groups/') ? 'INCLUDE lzdemotop.' : source)),
    );
    const expanded = await readFugr({ expand_includes: true });
    expect(expanded.isError).toBeUndefined();
    expect(expanded.text).toContain('Limit reached (40,000 characters)');
    expect(expanded.text).not.toContain('FEAT92_NEEDLE');

    const searched = await readFugr({ grep: 'FEAT92_NEEDLE' });
    expect(searched.isError).toBeUndefined();
    expect(searched.text).toContain("> 5001: WRITE 'FEAT92_NEEDLE'.");
    expect(searched.text).not.toContain('Limit reached');
  });

  it('passes the requested version to every source read', async () => {
    await readFugr({ grep: 'ENQUEUE_EZDEMO', version: 'inactive' });
    expect(mockFetch.mock.calls).toHaveLength(5);
    for (const [url] of mockFetch.mock.calls) expect(new URL(String(url)).searchParams.get('version')).toBe('inactive');
  });

  it('accepts nested FUGR grep in BTP mode and rejects the explicit expansion field before I/O', async () => {
    const searched = await readFugr({ grep: 'ENQUEUE_EZDEMO' }, [], 'btp');
    expect(searched.isError).toBeUndefined();
    expect(searched.text).toContain('=== lzdemou01 (lzdemouxx line 1) ===');

    mockFetch.mockClear();
    const expanded = await readFugr({ expand_includes: true }, [], 'btp');
    expect(expanded.isError).toBe(true);
    expect(expanded.text).toContain('expand_includes');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    { systemType: 'btp', detected: false },
    { systemType: 'auto', detected: true },
    { systemType: 'onprem', detected: false },
  ] as const)(
    'suggests a supported follow-up for partial FUGR grep in $systemType mode',
    async ({ systemType, detected }) => {
      if (detected) setCachedFeatures({ systemType: 'btp' });
      mockFetch.mockResolvedValueOnce(mockResponse(200, 'INCLUDE lsvimtdt.'));

      const result = await readFugr({ grep: 'NEEDLE' }, [], systemType);

      expect(result.isError).toBeUndefined();
      expect(result.text).toContain('Not searched (SAP include): lsvimtdt');
      if (systemType === 'onprem') {
        expect(result.text).toContain('SAPRead(type="INCL", name="...", grep="...")');
      } else {
        expect(result.text).toContain('SAPRead(type="FUNC", group="ZDEMO", name="...", grep="...")');
        expect(result.text).not.toContain('SAPRead(type="INCL"');
      }
    },
  );

  it.each(['zbody', 'z5'])('follows the shorter SAP path through %s after the customer path', async (shortPath) => {
    const sources: Record<string, string> = {
      main: 'INCLUDE z1.\nINCLUDE lsaptop.',
      z1: 'INCLUDE z2.',
      z2: 'INCLUDE z3.',
      z3: 'INCLUDE z4.',
      z4: 'INCLUDE z5.',
      z5: 'INCLUDE zbody.',
      lsaptop: `INCLUDE ${shortPath}.`,
      zbody: 'FUNCTION needle.\nENDFUNCTION.',
    };
    const reads: string[] = [];
    mockFetch.mockImplementation((url: string) => {
      if (!url.includes('/source/main')) return Promise.resolve(mockResponse(404, 'not found'));
      const source = /\/includes\/([^/]+)\//.exec(url)?.[1] ?? 'main';
      reads.push(source);
      return Promise.resolve(mockResponse(200, sources[source]!));
    });

    const { isError, text } = await readFugr({ name: 'FPOOL', grep: 'NEEDLE' });

    expect(isError).toBeUndefined();
    expect(text).toContain('1 match(es) for /NEEDLE/i in 1 of 8 source(s):');
    expect(text).toMatch(/^>\s+1: FUNCTION needle\.$/m);
    expect(text).not.toContain('Limit reached');
    expect(reads).toEqual(['main', 'z1', 'z2', 'z3', 'z4', 'z5', 'lsaptop', 'zbody']);
  });

  it.each([
    { tail: 'INCLUDE lzdepth6.', incomplete: true },
    { tail: 'WRITE 1.', incomplete: false },
    { tail: 'INCLUDE lzdepth1.', incomplete: false },
  ])('reports depth-limited coverage only when an unseen include remains: $tail', async ({ tail, incomplete }) => {
    mockFetch.mockImplementation((url: string) => {
      const depth = Number(/\/includes\/lzdepth(\d)\//.exec(url)?.[1] ?? 0);
      return Promise.resolve(mockResponse(200, depth < 5 ? `INCLUDE lzdepth${depth + 1}.` : tail));
    });
    const { isError, text } = await readFugr({ grep: 'NEEDLE' });

    expect(isError).toBeUndefined();
    expect(text).toContain('No matches found for /NEEDLE/i in 6 source(s).');
    expect(text.includes('Limit reached (5 levels). Not searched:')).toBe(incomplete);
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/lzdepth6/'))).toBe(false);
  });
});
