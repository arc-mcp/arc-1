import { MemoryFile } from '@abaplint/core';
import { describe, expect, it, vi } from 'vitest';
import { grepSourceBlocks } from '../../../src/context/grep.js';
import { withTimeLimit } from '../../../src/context/time-limit.js';
import { getDefaultAbaplintConfig } from '../../../src/lint/abaplint-config-cache.js';
import { Registry } from '../../../src/lint/abaplint-limits.js';

vi.mock('../../../src/context/time-limit.js', async (importActual) => {
  const actual = await importActual<typeof import('../../../src/context/time-limit.js')>();
  return { withTimeLimit: vi.fn(actual.withTimeLimit) };
});

/** Far longer than every limit below, but finite: without a limit the test fails instead of hanging. */
const forever = () => {
  const end = Date.now() + 1500;
  while (Date.now() < end);
  return 'ran to the end';
};

describe('withTimeLimit', () => {
  it('stops an endless loop and keeps later calls working', () => {
    expect(withTimeLimit<string>(20, forever, () => 'stopped')).toBe('stopped');
    expect(withTimeLimit(1000, () => 'done', forever)).toBe('done');
  });

  it('can be nested', () => {
    const inner = () => withTimeLimit<string>(20, forever, () => 'inner stopped');
    expect(withTimeLimit(5000, () => `${inner()}, outer done`, forever)).toBe('inner stopped, outer done');
    expect(
      withTimeLimit<string>(
        20,
        () => withTimeLimit(5000, forever, forever),
        () => 'outer stopped',
      ),
    ).toBe('outer stopped');
  });

  it('passes errors of the code on', () => {
    const fail = () => {
      throw new RangeError('own error');
    };
    expect(() => withTimeLimit(1000, fail, forever)).toThrow(RangeError);
  });

  it('covers all sources of one grep together', () => {
    vi.mocked(withTimeLimit).mockClear();
    const blocks = ['ZINC1', 'ZINC2', 'ZINC3'].map((name) => ({ name, source: 'WRITE 1.' }));
    expect(grepSourceBlocks(blocks, 'write').matchCount).toBe(3);
    expect(vi.mocked(withTimeLimit).mock.calls.map(([milliseconds]) => milliseconds)).toEqual([500]);
  });

  it.each([
    ['z.prog.abap', `REPORT z.\nSELECT ${'coalesce( '.repeat(30)}a${', b )'.repeat(30)} AS x FROM t INTO TABLE @r.`],
    [
      'z.ddls.asddls',
      `define view entity Z as select from t { ${'cast( '.repeat(30)}a${' as abap.int4 )'.repeat(30)} as x }`,
    ],
    ['zstop.prog.abap', `REPORT zstop.\n${'foo\n'.repeat(19_000)}.`],
  ])('stops nested expressions and missing full stops (%s)', async (file, source) => {
    const actual = await vi.importActual<typeof import('../../../src/context/time-limit.js')>(
      '../../../src/context/time-limit.js',
    );
    vi.mocked(withTimeLimit).mockImplementationOnce((_ms, run, onTimeout) => actual.withTimeLimit(100, run, onTimeout));
    const registry = new Registry(getDefaultAbaplintConfig('v758' as never));
    registry.addFile(new MemoryFile(file, source));
    expect(() => registry.parse()).toThrow('takes too long to analyze');
    expect(vi.mocked(withTimeLimit).mock.lastCall?.[0]).toBe(5000);
  });

  it('covers every abaplint parse and rule run', () => {
    const registry = new Registry(getDefaultAbaplintConfig('v758' as never));
    registry.addFile(new MemoryFile('zlimits.prog.abap', 'REPORT zlimits.\n'));
    const timeOut = <T>(_ms: number, _run: () => T, onTimeout: () => T) => onTimeout();
    vi.mocked(withTimeLimit).mockImplementationOnce(timeOut);
    expect(() => registry.parse()).toThrow('takes too long to analyze');
    registry.parse(); // Otherwise findIssues parses first and reports that time limit.
    vi.mocked(withTimeLimit).mockImplementationOnce(timeOut);
    expect(() => registry.findIssues()).toThrow('takes too long to analyze');
  });
});
