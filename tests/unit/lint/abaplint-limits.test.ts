/** Limits on abaplint's parser (security-model R28). Sizes are small enough to fail, not hang, without them. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryFile, type Objects, Registry, Version } from '@abaplint/core';
import { StatementParser } from '@abaplint/core/build/src/abap/2_statements/statement_parser.js';
import { describe, expect, it } from 'vitest';
import { extractDependencies } from '../../../src/context/deps.js';
import { getDefaultAbaplintConfig } from '../../../src/lint/abaplint-config-cache.js';
import { lintAbapSource } from '../../../src/lint/lint.js';

function statements(source: string) {
  const registry = new Registry(getDefaultAbaplintConfig(Version.v758));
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

describe('abaplint limits', () => {
  it('gives up on a statement that needs exponential work, and only on that one', () => {
    expect(types(`REPORT zlimits.\n${nestedSql(14)}WRITE 1.\n`)).toEqual(['Report', 'Unknown', 'Write']);
  });

  it('still recognizes nested SQL of ordinary depth', () => {
    expect(types(`REPORT zlimits.\n${nestedSql(6)}`)).toEqual(['Report', 'Select']);
  });

  it('shares one budget between the statements of a source and renews it for the next parse', () => {
    const many = types(`REPORT zlimits.\n${nestedSql(9).repeat(60)}`);
    expect(many[1]).toBe('Select');
    expect(many.at(-1)).toBe('Unknown');
    expect(types(`REPORT zlimits.\n${nestedSql(9)}`)).toEqual(['Report', 'Select']);
  });

  it('gives up on a CDS view that needs exponential work', () => {
    const view = (levels: number) =>
      `define view entity ZI_LIMITS as select from t { ${'cast( '.repeat(levels)}a${' as abap.int4 )'.repeat(levels)} as x }`;
    const parserErrors = (levels: number) =>
      lintAbapSource(view(levels), 'zi_limits.ddls.asddls', getDefaultAbaplintConfig(Version.v758)).filter(
        (issue) => issue.rule === 'cds_parser_error',
      ).length;
    expect(parserErrors(4)).toBe(0);
    expect(parserErrors(13)).toBe(1);
  });

  it('stops expanding macros that double the number of statements', () => {
    const source = nestedMacros(15, (next) => `  ${next}.\n  ${next}.`, '  WRITE 1.', 'm0.');
    expect(statements(source).length).toBeLessThan(40_000);
  });

  it('stops expanding macros that double their text', () => {
    const source = nestedMacros(20, (next) => `  ${next} &1&1.`, '  &1 = 1.', 'm0 aaaaaaaa.');
    const longest = Math.max(...statements(source).map((statement) => statement.concatTokens().length));
    expect(longest).toBeGreaterThan(8);
    expect(longest).toBeLessThan(2_000_000);
  });

  it('stops one macro call whose arguments refer to each other', () => {
    const args = Array.from({ length: 8 }, (_, i) => `&${i + 2}`.repeat(5)).join(' ');
    const source = `REPORT zlimits.\nDEFINE m.\n  WRITE &1.\nEND-OF-DEFINITION.\nm ${args} aaaaaaaa.\n`;
    expect(types(source).slice(-1)).toEqual(['MacroCall']);
  });

  it('uses the nine arguments ABAP allows', () => {
    const source = 'REPORT zlimits.\nDEFINE m.\n  WRITE &1&9.\nEND-OF-DEFINITION.\nm a b c d e f g h i &9 k.\n';
    expect(statements(source).at(-1)!.concatTokens().replace(' .', '.')).toBe('WRITE ai.');
  });

  it('still expands ordinary nested macros with arguments', () => {
    const source = nestedMacros(3, (next) => `  ${next} &1 &2.`, '  WRITE &1.\n  CLEAR &2.', 'm0 lv_a lv_b.');
    const result = statements(source).slice(-2);
    expect(result.map((statement) => statement.concatTokens().replace(' .', '.'))).toEqual([
      'WRITE lv_a.',
      'CLEAR lv_b.',
    ]);
  });

  it('copies an unrecognized statement once at a time, and only as often as the budget allows', () => {
    const split = (lines: number) => {
      const unknown = statements(`REPORT zlimits.\n${'foo\n'.repeat(lines)}.\n`)[1]!;
      return StatementParser.prototype.buildSplits(unknown.getTokens());
    };
    expect(Array.isArray(split(10))).toBe(false);
    const [first] = split(10);
    expect([first!.first.length, first!.second.length]).toEqual([1, 10]);
    expect([...split(10)]).toHaveLength(10);
    expect([...split(3000)].length).toBeLessThan(500);
  });

  it('still recognizes a statement after a missing full stop', () => {
    expect(types('REPORT zlimits.\nfoo bar\nWRITE 1.\n')).toEqual(['Report', 'Unknown', 'Write']);
  });

  it('refuses a source that is too large, whatever its characters are', () => {
    expect(() => statements(`REPORT zlimits.\n${'. '.repeat(300_000)}`)).toThrow(/too large to analyze/);
    expect(() => statements(`REPORT zlimits.\n* ${'a '.repeat(300_000)}`)).toThrow(/too large to analyze/);
    expect(statements(`REPORT zlimits.\n* ${'a'.repeat(1_000_000)}\n`)).toHaveLength(2);
  });

  it('applies to SAPContext sources', () => {
    expect(extractDependencies(`REPORT zlimits.\n${nestedSql(14)}`, 'ZLIMITS', true, Version.v758)).toEqual([]);
    expect(() => extractDependencies(`REPORT zlimits.\n${'. '.repeat(300_000)}`, 'ZLIMITS')).toThrow(/too large/);
  });

  it('is loaded by every module that parses', () => {
    const src = join(import.meta.dirname, '../../../src');
    const parsers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => readFileSync(join(src, file), 'utf8'))
      .filter((text) => /new Registry\(/.test(text));
    expect(parsers.length).toBeGreaterThan(5);
    for (const text of parsers) expect(text).toContain('abaplint-config-cache.js');
  });
});
