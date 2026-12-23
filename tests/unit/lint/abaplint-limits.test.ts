/**
 * Limits on abaplint's work (security-model R28). Sizes are small enough to fail, not hang, without them, and each case
 * must take far less than the limit of 5 seconds, also on a slow CI runner.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Registry as AbaplintRegistry, MemoryFile, type Objects, Version } from '@abaplint/core';
// @ts-expect-error internal and without types
import { StatementParser } from '@abaplint/core/build/src/abap/2_statements/statement_parser.js';
import { describe, expect, it, vi } from 'vitest';
import { extractDependencies } from '../../../src/context/deps.js';
import { sharedMethodStartLine } from '../../../src/context/method-signature.js';
import { extractMethod, listMethods, spliceMethod } from '../../../src/context/method-surgery.js';
import { getDefaultAbaplintConfig } from '../../../src/lint/abaplint-config-cache.js';
import { AnalysisLimitError, Registry } from '../../../src/lint/abaplint-limits.js';
import { lintAbapSource } from '../../../src/lint/lint.js';

const config = getDefaultAbaplintConfig(Version.v758);
function statements(source: string, registry: AbaplintRegistry = new Registry(config)) {
  registry.addFile(new MemoryFile('zlimits.prog.abap', source));
  registry.parse();
  return (registry.getFirstObject() as Objects.Program).getMainABAPFile()!.getStatements();
}

/** A chain whose parts each copy 5,000 words. 40 parts need more than half of what one analysis may use. */
const chain = (parts: number) => `REPORT zlimits.\n${'a '.repeat(5000)}: ${'a,'.repeat(parts)}a.\n`;
/** Macro m0 calls m1, which calls m2, and so on; `calls` is the body of every level but the last. */
function macros(levels: number, calls: (next: string) => string, last: string, first: string) {
  let source = 'REPORT zlimits.\n';
  for (let i = 0; i < levels; i++) source += `DEFINE m${i}.\n${calls(`m${i + 1}`)}\nEND-OF-DEFINITION.\n`;
  return `${source}DEFINE m${levels}.\n${last}\nEND-OF-DEFINITION.\n${first}\n`;
}
const TOO_LARGE = `" ${'. '.repeat(400_000)}\n`;
const LONG_NAME = `lif_${'x'.repeat(10_000)}`;
const LONG_WRITE = `WRITE '${'a'.repeat(10_000)}'.`;

describe('abaplint limits', () => {
  it.each([
    ['many words', `REPORT zlimits.\n* ${'a '.repeat(400_000)}`],
    ['many symbols', `REPORT zlimits.\n${'. '.repeat(400_000)}`],
    ['macros that double the statements', macros(10, (next) => `${next}.\n${next}.`, LONG_WRITE, 'm0.')],
    ['macros that double their text', macros(20, (next) => `${next} &1&1.`, '&1 = 1.', 'm0 aaaaaaaa.')],
    [
      'macro arguments that contain each other', // The third would make 16 million characters.
      macros(0, String, 'WRITE &1.', `m0 ${[2, 3, 4, 5, 6].map((i) => `&${i}`.repeat(200)).join(' ')} aaaaaaaa.`),
    ],
    ['many calls of a long macro', macros(0, String, LONG_WRITE, 'm0 1.\n'.repeat(900))],
    ['a chain with a start of many words', chain(100)],
    ['a chain with a long start', `REPORT zlimits.\n${'x'.repeat(5000)}: ${'a,'.repeat(2000)}a.\n`],
    [
      'findings that repeat a long name',
      `INTERFACE ${LONG_NAME}.\nMETHODS: ${Array.from({ length: 900 }, (_, i) => `m${i}`).join(', ')}.\nENDINTERFACE.
CLASS lcl DEFINITION.\nPUBLIC SECTION.\nINTERFACES ${LONG_NAME}.\nENDCLASS.\nCLASS lcl IMPLEMENTATION.\nENDCLASS.`,
    ],
  ])('stops %s', (_label, source) => {
    expect(() => lintAbapSource(source, 'zlimits.prog.abap', config)).toThrow(/too large to analyze/);
  });

  it('stops too many findings', () => {
    const findings = Array(60_000).fill({ getMessage: () => '' });
    vi.spyOn(AbaplintRegistry.prototype, 'findIssues').mockReturnValueOnce(findings);
    expect(() => new Registry(config).findIssues()).toThrow(/too large to analyze/);
  });

  it('copies an unrecognized statement one line at a time', () => {
    const [a, b, c] = [1, 2, 3].map((row) => ({ getRow: () => row }));
    const splits = StatementParser.prototype.buildSplits([a, b, c]);
    expect(Array.isArray(splits)).toBe(false); // All copies at once can exhaust the memory.
    expect([...splits]).toEqual([
      { first: [a], second: [b, c] },
      { first: [a, b], second: [c] },
    ]);
  });

  it('expands ordinary macros and finds a statement after a missing full stop', () => {
    const source = macros(3, (next) => `${next} &1 &2.`, 'WRITE &1.\nCLEAR &2.', 'm0 lv_a lv_b.\nfoo bar\nWRITE 1.');
    const result = statements(source).slice(-4);
    expect(result.map((statement) => statement.concatTokens().replace(' .', '.'))).toEqual([
      'WRITE lv_a.',
      'CLEAR lv_b.',
      'foo bar',
      'WRITE 1.',
    ]);
  });

  it('shares one budget between the statements of a source and renews it for the next parse', () => {
    for (let i = 0; i < 3; i++) expect(statements(chain(40))).toHaveLength(42);
    expect(() => statements(chain(40) + chain(40))).toThrow(AnalysisLimitError);
  });

  it('reports a source that needs too much stack, and a stop that abaplint catches itself', () => {
    const parse = vi.spyOn(AbaplintRegistry.prototype, 'parse');
    parse.mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    expect(() => new Registry(config).parse()).toThrow(AnalysisLimitError);
    parse.mockImplementationOnce(function (this: AbaplintRegistry) {
      expect(() => statements(chain(100), new AbaplintRegistry(config))).toThrow(AnalysisLimitError);
      return this;
    });
    expect(() => new Registry(config).parse()).toThrow(AnalysisLimitError);
  });

  it('leaves other users of abaplint in the same process alone', () => {
    expect(() => statements(chain(100))).toThrow(AnalysisLimitError);
    expect(statements(chain(100), new AbaplintRegistry(config))).toHaveLength(102);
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

  it('never picks a method or a layout from a stopped analysis', () => {
    const source = `${TOO_LARGE}CLASS zcl_c DEFINITION.\nENDCLASS.\nCLASS zcl_c IMPLEMENTATION.
  METHOD zif_a~run.\n  ENDMETHOD. METHOD zif_b~run. ENDMETHOD.\nENDCLASS.\n`;
    const error = expect.stringMatching(/too large.* too many\. Read and update/);
    expect(listMethods(source, 'ZCL_C')).toMatchObject({ success: false, methods: [], error });
    expect(extractMethod(source, 'ZCL_C', 'run')).toMatchObject({ success: false, error });
    expect(spliceMethod(source, 'ZCL_C', 'run', 'WRITE 1.')).toMatchObject({ success: false, error });
    expect(() => sharedMethodStartLine(source, 'ZCL_C')).toThrow(AnalysisLimitError);
    expect(() => extractDependencies(source, 'ZCL_C')).toThrow(AnalysisLimitError);
  });
});
