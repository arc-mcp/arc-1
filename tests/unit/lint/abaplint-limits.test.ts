/** Limits on abaplint's parser (security-model R28). Sizes are small enough to fail, not hang, without them. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Registry as AbaplintRegistry, MemoryFile, type Objects, Version } from '@abaplint/core';
import { describe, expect, it, vi } from 'vitest';
import { extractDependencies } from '../../../src/context/deps.js';
import { sharedMethodStartLine } from '../../../src/context/method-signature.js';
import { extractMethod, listMethods, spliceMethod } from '../../../src/context/method-surgery.js';
import { getDefaultAbaplintConfig } from '../../../src/lint/abaplint-config-cache.js';
import { AnalysisLimitError, Registry } from '../../../src/lint/abaplint-limits.js';
import { lintAbapSource, lintAndFix } from '../../../src/lint/lint.js';

function statements(source: string, registry: AbaplintRegistry = new Registry(getDefaultAbaplintConfig(Version.v758))) {
  registry.addFile(new MemoryFile('zlimits.prog.abap', source));
  registry.parse();
  return (registry.getFirstObject() as Objects.Program).getMainABAPFile()!.getStatements();
}
const types = (source: string) => statements(source).map((statement) => statement.get().constructor.name);

const nestedSql = (levels: number) =>
  `SELECT ${'coalesce( '.repeat(levels)}a${', b )'.repeat(levels)} AS x FROM t INTO TABLE @DATA(r).\n`;

/** Macro m0 calls m1, which calls m2, and so on; `calls` is the body of every level but the last. */
function nestedMacros(levels: number, calls: (next: string) => string, last: string, first: string) {
  let source = 'REPORT zlimits.\n';
  for (let i = 0; i < levels; i++) source += `DEFINE m${i}.\n${calls(`m${i + 1}`)}\nEND-OF-DEFINITION.\n`;
  return `${source}DEFINE m${levels}.\n${last}\nEND-OF-DEFINITION.\n${first}\n`;
}

/** More symbols than the limit, in a comment that ABAP ignores. */
const TOO_LARGE = `${`* ${'. '.repeat(5000)}\n`.repeat(61)}`;

describe('abaplint limits', () => {
  it('stops a statement that needs exponential work', () => {
    expect(() => statements(`REPORT zlimits.\n${nestedSql(16)}WRITE 1.\n`)).toThrow(AnalysisLimitError);
  });

  it('still recognizes nested SQL of ordinary depth', () => {
    expect(types(`REPORT zlimits.\n${nestedSql(6)}`)).toEqual(['Report', 'Select']);
  });

  it('shares one budget between the statements of a source and renews it for the next parse', () => {
    expect(types(`REPORT zlimits.\n${nestedSql(9)}`)).toEqual(['Report', 'Select']);
    expect(() => statements(`REPORT zlimits.\n${nestedSql(9).repeat(60)}`)).toThrow(/too complex to analyze/);
    expect(types(`REPORT zlimits.\n${nestedSql(9)}`)).toEqual(['Report', 'Select']);
  });

  it('stops a CDS view that needs exponential work', () => {
    const lint = (levels: number) =>
      lintAbapSource(
        `define view entity ZI_LIMITS as select from t { ${'cast( '.repeat(levels)}a${' as abap.int4 )'.repeat(levels)} as x }`,
        'zi_limits.ddls.asddls',
        getDefaultAbaplintConfig(Version.v758),
      );
    expect(lint(4).filter((issue) => issue.rule === 'cds_parser_error')).toEqual([]);
    expect(() => lint(16)).toThrow(AnalysisLimitError);
  });

  it('stops macros that double the number of statements', () => {
    const source = nestedMacros(15, (next) => `  ${next}.\n  ${next}.`, '  WRITE 1.', 'm0.');
    expect(() => statements(source)).toThrow(AnalysisLimitError);
  });

  it('stops macros that double their text', () => {
    const source = nestedMacros(20, (next) => `  ${next} &1&1.`, '  &1 = 1.', 'm0 aaaaaaaa.');
    expect(() => statements(source)).toThrow(AnalysisLimitError);
  });

  it('stops one macro call whose arguments refer to each other before it builds the text', () => {
    // The third argument would make 16 million characters, the fourth more than a string can hold.
    const args = Array.from({ length: 5 }, (_, i) => `&${i + 2}`.repeat(200)).join(' ');
    const source = `REPORT zlimits.\nDEFINE m.\n  WRITE &1.\nEND-OF-DEFINITION.\nm ${args} aaaaaaaa.\n`;
    expect(() => statements(source)).toThrow(/too complex/);
  });

  it('adds up the text of macro calls that do not contain each other', () => {
    const source = (calls: number) =>
      `REPORT zlimits.\nDEFINE m.\n* &1\n  WRITE '${'a'.repeat(10_000)}'.\nEND-OF-DEFINITION.\n${'m 1.\n'.repeat(calls)}`;
    expect(types(source(100)).filter((type) => type === 'Write')).toHaveLength(100);
    expect(() => statements(source(250))).toThrow(AnalysisLimitError);
  });

  it('uses the nine arguments ABAP allows, and no more', () => {
    const expand = (body: string, call: string) =>
      statements(`REPORT zlimits.\nDEFINE m.\n  WRITE ${body}.\nEND-OF-DEFINITION.\nm ${call}.\n`)
        .at(-1)!
        .concatTokens()
        .replace(/[ .]+$/, '');
    expect(expand('&1&9', 'a b c d e f g h i')).toBe('WRITE ai');
    // Without the cap, abaplint replaces the "&10" that the first argument brings with the tenth one.
    expect(expand('&1', '&10 b c d e f g h i k')).not.toContain('k');
  });

  it('still expands ordinary nested macros with arguments', () => {
    const source = nestedMacros(3, (next) => `  ${next} &1 &2.`, '  WRITE &1.\n  CLEAR &2.', 'm0 lv_a lv_b.');
    const result = statements(source).slice(-2);
    expect(result.map((statement) => statement.concatTokens().replace(' .', '.'))).toEqual([
      'WRITE lv_a.',
      'CLEAR lv_b.',
    ]);
  });

  it('stops copying an unrecognized statement line by line', () => {
    expect(types(`REPORT zlimits.\n${'foo\n'.repeat(100)}.\n`)).toEqual(['Report', 'Unknown']);
    expect(() => statements(`REPORT zlimits.\n${'foo\n'.repeat(4000)}.\n`)).toThrow(AnalysisLimitError);
  });

  it('stops chains that repeat a long start in every part', () => {
    const chain = (start: string, parts: number) => `REPORT zlimits.\n${start}: ${'a,'.repeat(parts)}a.\n`;
    expect(types(chain('DATA', 500))).toHaveLength(502);
    expect(() => statements(chain('a '.repeat(5000), 100))).toThrow(AnalysisLimitError);
    expect(() => statements(chain('x'.repeat(5000), 500))).toThrow(AnalysisLimitError);
  });

  it('refuses to return an extreme number of findings', () => {
    expect(() => lintAbapSource(`REPORT zlimits.\n${'.'.repeat(70_000)}`, 'zlimits.prog.abap')).toThrow(
      /too many findings to return: \d{5}/,
    );
  });

  it('reports a source that needs too much stack', () => {
    const registry = new Registry(getDefaultAbaplintConfig(Version.v758));
    vi.spyOn(AbaplintRegistry.prototype, 'parse').mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    expect(() => registry.parse()).toThrow(AnalysisLimitError);
  });

  it('still recognizes a statement after a missing full stop', () => {
    expect(types('REPORT zlimits.\nfoo bar\nWRITE 1.\n')).toEqual(['Report', 'Unknown', 'Write']);
  });

  it('refuses a source that is too large, whatever its characters are', () => {
    expect(() => statements(`REPORT zlimits.\n${'. '.repeat(300_000)}`)).toThrow(/too large to analyze/);
    expect(() => statements(`REPORT zlimits.\n* ${'a '.repeat(300_000)}`)).toThrow(/too large to analyze/);
    expect(statements(`REPORT zlimits.\n* ${'a'.repeat(1_000_000)}\n`)).toHaveLength(2);
  });

  it.each([
    ['steps', nestedSql(16)],
    ['copies', `${'a '.repeat(5000)}: ${'a,'.repeat(100)}a.`],
  ])('reports a stop that abaplint catches itself (%s)', (_kind, source) => {
    const registry = new Registry(getDefaultAbaplintConfig(Version.v758));
    vi.spyOn(AbaplintRegistry.prototype, 'parse').mockImplementationOnce(function (this: AbaplintRegistry) {
      try {
        statements(`REPORT zlimits.\n${source}`, new AbaplintRegistry(getDefaultAbaplintConfig(Version.v758)));
      } catch {
        // like abaplint's syntax check
      }
      return this;
    });
    expect(() => registry.parse()).toThrow(AnalysisLimitError);
  });

  it('leaves other users of abaplint in the same process alone', async () => {
    const source = `REPORT zlimits.\n${nestedSql(10).repeat(12)}`;
    const own = () => statements(source, new AbaplintRegistry(getDefaultAbaplintConfig(Version.v758))).length;
    expect(() => statements(source)).toThrow(AnalysisLimitError);
    expect(own()).toBe(13);
    const config = getDefaultAbaplintConfig(Version.v758);
    const fix = () => lintAndFix('REPORT z.\nSTART-OF-SELECTION.\n  DELETE foo FROM bar.\n', 'z.prog.abap', config);
    const fixing = fix();
    expect(() => statements(source)).toThrow(AnalysisLimitError);
    const alone = await fix();
    expect(await fixing).toEqual(alone);
    expect(alone.remainingIssues.map((issue) => issue.rule)).toContain('ambiguous_statement');
  });

  it('applies to SAPContext sources', () => {
    expect(() => extractDependencies(`REPORT zlimits.\n${nestedSql(16)}`, 'ZLIMITS')).toThrow(AnalysisLimitError);
  });

  it('is used by every module that parses', () => {
    const src = join(import.meta.dirname, '../../../src');
    const parsers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => readFileSync(join(src, file), 'utf8'))
      .filter((text) => /new Registry\(/.test(text));
    expect(parsers.length).toBeGreaterThan(5);
    for (const text of parsers)
      expect(text).toMatch(/import \{[^}]*\bRegistry\b[^}]*\} from '[^']*\/abaplint-limits\.js'/);
  });
});

describe('a stopped analysis never picks a method', () => {
  // The regex fallback misses the second method, so "run" would look unambiguous.
  const source = `${TOO_LARGE}CLASS zcl_c DEFINITION.
ENDCLASS.
CLASS zcl_c IMPLEMENTATION.
  METHOD zif_a~run.
  ENDMETHOD. METHOD zif_b~run. ENDMETHOD.
ENDCLASS.
`;

  it('refuses to list, read or replace a method', () => {
    expect(listMethods(source, 'ZCL_C')).toMatchObject({ success: false, methods: [] });
    expect(extractMethod(source, 'ZCL_C', 'run')).toMatchObject({
      success: false,
      error: expect.stringContaining('too large'),
    });
    expect(spliceMethod(source, 'ZCL_C', 'run', 'WRITE 1.')).toMatchObject({
      success: false,
      error: expect.stringContaining('too large'),
    });
  });

  it('does not report the method layout as safe', () => {
    expect(() => sharedMethodStartLine(source, 'ZCL_C')).toThrow(AnalysisLimitError);
  });
});
