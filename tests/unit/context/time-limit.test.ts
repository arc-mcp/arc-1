import { MemoryFile, Registry } from '@abaplint/core';
import { describe, expect, it, vi } from 'vitest';
import { withTimeLimit } from '../../../src/context/time-limit.js';
import { getDefaultAbaplintConfig } from '../../../src/lint/abaplint-config-cache.js';

vi.mock('../../../src/context/time-limit.js', async (importActual) => {
  const actual = await importActual<typeof import('../../../src/context/time-limit.js')>();
  return { withTimeLimit: vi.fn(actual.withTimeLimit) };
});

const forever = () => {
  for (;;);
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

  it('covers every abaplint parse and rule run', () => {
    const registry = new Registry(getDefaultAbaplintConfig('v758' as never));
    registry.addFile(new MemoryFile('zlimits.prog.abap', 'REPORT zlimits.\n'));
    const timeOut = <T>(_ms: number, _run: () => T, onTimeout: () => T) => onTimeout();
    vi.mocked(withTimeLimit).mockImplementationOnce(timeOut);
    expect(() => registry.parse()).toThrow('takes too long to analyze');
    vi.mocked(withTimeLimit).mockImplementationOnce(timeOut);
    expect(() => registry.findIssues()).toThrow('takes too long to analyze');
  });
});
