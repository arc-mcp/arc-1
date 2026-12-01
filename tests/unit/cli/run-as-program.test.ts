import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { isRunAsProgram } from '../../../src/run-as-program.js';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'arc1-run-as-program-')));
mkdirSync(join(dir, 'real'));
const file = join(dir, 'real', 'entry.js');
writeFileSync(file, '');
const host = join(dir, 'real', 'host.js');
writeFileSync(host, '');
symlinkSync(join(dir, 'real'), join(dir, 'link'), 'junction');
const linked = join(dir, 'link', 'entry.js');
const url = pathToFileURL(file).href;

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('isRunAsProgram', () => {
  it('trusts import.meta.main when Node sets it', () => {
    expect(isRunAsProgram({ main: true, url }, '')).toBe(true);
  });

  it('without import.meta.main, matches argv[1] as launched and through a symlink', () => {
    expect(isRunAsProgram({ url }, file)).toBe(true);
    expect(isRunAsProgram({ url }, linked)).toBe(true);
    // --preserve-symlinks-main keeps the symlinked path in the module URL
    expect(isRunAsProgram({ url: pathToFileURL(linked).href }, linked)).toBe(true);
  });

  it('is false when the module is imported', () => {
    expect(isRunAsProgram({ main: false, url }, '')).toBe(false);
    expect(isRunAsProgram({ url }, host)).toBe(false);
    expect(isRunAsProgram({ url }, join(dir, 'real', 'missing.js'))).toBe(false);
    // The CommonJS single-executable bundle turns import.meta into {}.
    expect(isRunAsProgram({}, file)).toBe(false);
  });
});
