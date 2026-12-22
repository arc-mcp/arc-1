/** Limits on abaplint's parser (security-model R28). Sizes are small enough to fail, not hang, without them. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Registry as AbaplintRegistry, MemoryFile, type Objects, Version } from '@abaplint/core';
import { StatementParser } from '@abaplint/core/build/src/abap/2_statements/statement_parser.js';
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

/** A chain whose parts each copy 5,000 words. 40 parts need about half of what one analysis may spend. */
const chain = (parts: number) => `REPORT zlimits.\n${'a '.repeat(5000)}: ${'a,'.repeat(parts)}a.\n`;
const TOO_COMPLEX = chain(200);

/** Macro m0 calls m1, which calls m2, and so on; `calls` is the body of every level but the last. */
function nestedMacros(levels: number, calls: (next: string) => string, last: string, first: string) {
  let source = 'REPORT zlimits.\n';
  for (let i = 0; i < levels; i++) source += `DEFINE m${i}.\n${calls(`m${i + 1}`)}\nEND-OF-DEFINITION.\n`;
  return `${source}DEFINE m${levels}.\n${last}\nEND-OF-DEFINITION.\n${first}\n`;
}

/** More symbols than the limit, in a comment that ABAP ignores. */
const TOO_LARGE = `${`* ${'. '.repeat(5000)}\n`.repeat(61)}`;

describe('abaplint limits', () => {
  it('shares one budget between the statements of a source and renews it for the next parse', () => {
    const half = chain(40);
    for (let i = 0; i < 3; i++) expect(types(half)).toHaveLength(42);
    expect(() => statements(half + half + half)).toThrow(/too complex to analyze/);
  });

  it('still accepts a time stamp built from date and time fields', () => {
    // 13 nested calls, and each level doubles the parser's work.
    const parts = ['4', "'-'", '2', "'-'", '2', "'T'", '2', "':'", '2', "':'", '2', "'.'", 'ms', "'Z'"].map((part) =>
      /^\d/.test(part) ? `substring( changed_at, 1, ${part} )` : part,
    );
    const stamp = parts.reduce((left, right) => `concat( ${left}, ${right} )`);
    const cds = `define view entity ZI_LIMITS as select from t { ${stamp} as x }`;
    const issues = lintAbapSource(cds, 'zi_limits.ddls.asddls', getDefaultAbaplintConfig(Version.v758));
    expect(issues.filter((issue) => issue.rule === 'cds_parser_error')).toEqual([]);
  });

  it('stops macros that double the number of statements', () => {
    // Little text, but 256,000 statements: four times as many can exhaust a small heap.
    const source = nestedMacros(8, (next) => `  ${next}.\n  ${next}.`, 'b.'.repeat(1000), 'm0.');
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
    expect(() => statements(source(600))).toThrow(AnalysisLimitError);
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

  it('copies an unrecognized statement one line at a time', () => {
    expect(types(`REPORT zlimits.\n${'foo\n'.repeat(100)}.\n`)).toEqual(['Report', 'Unknown']);
    const tokens = [1, 2, 3].map((row) => ({ getRow: () => row }));
    const splits = () => StatementParser.prototype.buildSplits(tokens as never) as Iterable<unknown>;
    let limited: Iterable<unknown> = [];
    vi.spyOn(AbaplintRegistry.prototype, 'parse').mockImplementationOnce(function (this: AbaplintRegistry) {
      limited = splits();
      return this;
    });
    new Registry(getDefaultAbaplintConfig(Version.v758)).parse();
    expect(Array.isArray(limited)).toBe(false); // All copies at once can exhaust the memory.
    expect([...limited]).toEqual(splits());
  });

  it('stops chains that repeat a long start in every part', () => {
    expect(types(`REPORT zlimits.\nDATA: ${'a,'.repeat(500)}a.\n`)).toHaveLength(502);
    expect(() => statements(TOO_COMPLEX)).toThrow(AnalysisLimitError);
    expect(() => statements(`REPORT zlimits.\n${'x'.repeat(5000)}: ${'a,'.repeat(1500)}a.\n`)).toThrow(
      AnalysisLimitError,
    );
  });

  it('refuses to return an extreme number of findings', () => {
    expect(() => lintAbapSource(`REPORT zlimits.\n${'.'.repeat(70_000)}`, 'zlimits.prog.abap')).toThrow(
      /too many findings to return: \d{5}/,
    );
    const long = { getMessage: () => 'x'.repeat(10_000_000) };
    vi.spyOn(AbaplintRegistry.prototype, 'findIssues').mockReturnValueOnce([long] as never);
    expect(() => new Registry(getDefaultAbaplintConfig(Version.v758)).findIssues()).toThrow('too many findings');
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

  it('reports a stop that abaplint catches itself', () => {
    const registry = new Registry(getDefaultAbaplintConfig(Version.v758));
    vi.spyOn(AbaplintRegistry.prototype, 'parse').mockImplementationOnce(function (this: AbaplintRegistry) {
      try {
        statements(TOO_COMPLEX, new AbaplintRegistry(getDefaultAbaplintConfig(Version.v758)));
      } catch {
        // like abaplint's syntax check
      }
      return this;
    });
    expect(() => registry.parse()).toThrow(AnalysisLimitError);
  });

  it('leaves other users of abaplint in the same process alone', async () => {
    const own = () => statements(TOO_COMPLEX, new AbaplintRegistry(getDefaultAbaplintConfig(Version.v758))).length;
    expect(() => statements(TOO_COMPLEX)).toThrow(AnalysisLimitError);
    expect(own()).toBe(202);
    const config = getDefaultAbaplintConfig(Version.v758);
    const fix = () => lintAndFix('REPORT z.\nSTART-OF-SELECTION.\n  DELETE foo FROM bar.\n', 'z.prog.abap', config);
    const fixing = fix();
    expect(() => statements(TOO_COMPLEX)).toThrow(AnalysisLimitError);
    const alone = await fix();
    expect(await fixing).toEqual(alone);
    expect(alone.remainingIssues.map((issue) => issue.rule)).toContain('ambiguous_statement');
  });

  it('applies to SAPContext sources', () => {
    expect(() => extractDependencies(TOO_COMPLEX, 'ZLIMITS')).toThrow(AnalysisLimitError);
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
