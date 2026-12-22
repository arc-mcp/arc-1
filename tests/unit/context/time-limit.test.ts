import { MemoryFile, Version } from '@abaplint/core';
import { describe, expect, it, vi } from 'vitest';
import { withTimeLimit } from '../../../src/context/time-limit.js';
import { getDefaultAbaplintConfig } from '../../../src/lint/abaplint-config-cache.js';
import { Registry } from '../../../src/lint/abaplint-limits.js';

vi.mock('../../../src/context/time-limit.js', async (importActual) => {
  const actual = await importActual<typeof import('../../../src/context/time-limit.js')>();
  return { withTimeLimit: vi.fn(actual.withTimeLimit), actual: actual.withTimeLimit };
});
const { actual } = (await import('../../../src/context/time-limit.js')) as unknown as { actual: typeof withTimeLimit };

/** Far longer than every limit below, but finite: without a limit the test fails instead of hanging. */
const forever = () => {
  const end = Date.now() + 1500;
  while (Date.now() < end);
  return 'ran to the end';
};
const registry = (file: string, source: string) => {
  const result = new Registry(getDefaultAbaplintConfig(Version.v758));
  result.addFile(new MemoryFile(file, source));
  return result;
};

describe('withTimeLimit', () => {
  it('stops an endless loop, also inside another limit, and keeps later calls working', () => {
    const inner = () => withTimeLimit<string>(20, forever, () => 'stopped');
    expect(withTimeLimit(5000, () => `${inner()}, outer done`, forever)).toBe('stopped, outer done');
    const outer = () => withTimeLimit(5000, forever, forever);
    expect(withTimeLimit<string>(20, outer, () => 'outer stopped')).toBe('outer stopped');
    expect(withTimeLimit(1000, () => 'done', forever)).toBe('done');
  });

  it('passes errors of the code on', () => {
    const fail = () => {
      throw new RangeError('own error');
    };
    expect(() => withTimeLimit(1000, fail, forever)).toThrow(RangeError);
  });

  it.each([
    ['z.prog.abap', `REPORT z.\nSELECT ${'coalesce( '.repeat(16)}a${', b )'.repeat(16)} AS x FROM t INTO TABLE @r.`],
    [
      'z.ddls.asddls',
      `define view entity Z as select from t { ${'cast( '.repeat(18)}a${' as abap.int4 )'.repeat(18)} as x }`,
    ],
    // All copies at once would need about 3 GB.
    ['zstop.prog.abap', `REPORT zstop.\n${'foo\n'.repeat(19_000)}.`],
  ])('stops nested expressions and missing full stops (%s)', (file, source) => {
    vi.mocked(withTimeLimit).mockImplementationOnce((_ms, run, onTimeout) => actual(100, run, onTimeout));
    expect(() => registry(file, source).parse()).toThrow('takes too long to analyze');
    expect(vi.mocked(withTimeLimit).mock.lastCall?.[0]).toBe(5000);
  });

  it('also covers the rules', () => {
    const parsed = registry('z.prog.abap', 'REPORT z.\n');
    parsed.parse(); // Otherwise findIssues parses first and reports that time limit.
    vi.mocked(withTimeLimit).mockImplementationOnce((_ms, _run, onTimeout) => onTimeout());
    expect(() => parsed.findIssues()).toThrow('takes too long to analyze');
  });
});
