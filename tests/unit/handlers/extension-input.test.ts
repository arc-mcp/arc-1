import { describe, expect, it } from 'vitest';
import { extensionReadMode } from '../../../src/handlers/extension-read.js';
import { SAPReadSchema, SAPReadSchemaBtp } from '../../../src/handlers/schemas.js';

describe('extension read inputs', () => {
  it.each([SAPReadSchema, SAPReadSchemaBtp])('accepts DDIC modes without adding a tool', (schema) => {
    for (const extensions of ['none', 'summary', 'sources'])
      expect(schema.safeParse({ type: 'TABL', name: 'ZROOT', extensions }).success).toBe(true);
    expect(schema.safeParse({ type: 'TABL', extensions: 'all' }).success).toBe(false);
  });
  it('accepts only an internally addressable main-object context for standalone INCL', () => {
    const context = { type: 'PROG', name: '/ARC/MAIN' };
    expect(
      SAPReadSchema.safeParse({ type: 'INCL', name: 'ZINCL', enhancementContext: context, extensions: 'sources' })
        .success,
    ).toBe(true);
    for (const type of ['CLAS', 'TABL', 'PROG'])
      expect(SAPReadSchema.safeParse({ type, enhancementContext: context }).success).toBe(false);
    for (const name of ['https://evil.invalid', '../other', 'main?client=002'])
      expect(SAPReadSchema.safeParse({ type: 'INCL', enhancementContext: { ...context, name } }).success).toBe(false);
    expect(
      SAPReadSchema.safeParse({ type: 'INCL', enhancementContext: { ...context, uri: '/sap/bc/adt/other' } }).success,
    ).toBe(false);
  });
  it.each([SAPReadSchema, SAPReadSchemaBtp])(
    'identifies the incompatible extension option on each schema',
    (schema) => {
      const unsupported =
        'extensions requires a supported source read (TABL, PROG, INCL, FUNC, FUGR, CLAS, INTF, BDEF).';
      const cases = [
        [{ type: 'DDLS' }, unsupported],
        [{ type: 'TABLE_CONTENTS' }, unsupported],
        [{ type: 'TABL', include: 'indexes' }, 'extensions is not supported with include="indexes"; omit extensions.'],
        [{ type: 'TABL', include: 'INDEXES' }, 'extensions is not supported with include="indexes"; omit extensions.'],
        [
          { type: 'CLAS', include: 'text_symbols' },
          'extensions is not supported with include="text_symbols"; omit extensions.',
        ],
        [
          { type: 'CLAS', include: 'TEXT_SYMBOLS' },
          'extensions is not supported with include="text_symbols"; omit extensions.',
        ],
        [{ type: 'TABL', action: 'diff' }, 'extensions is not supported with action="diff"; omit extensions.'],
        [{ type: 'CLAS', format: 'editable' }, 'extensions is not supported with format="editable"; omit extensions.'],
      ] as const;
      for (const [args, expected] of cases) {
        for (const extensions of ['none', 'summary', 'sources']) {
          const input = { name: 'ZROOT', ...args, extensions };
          const result = schema.safeParse(input);
          expect(
            result.error?.issues.filter((i) => i.path[0] === 'extensions').map((i) => i.message),
            JSON.stringify(input),
          ).toEqual([expected]);
        }
      }
    },
  );
  it.each(['PROG', 'INCL'])('explains why editable %s reads must omit extensions', (type) => {
    const result = SAPReadSchema.safeParse({ type, name: 'ZROOT', format: 'editable', extensions: 'none' });
    expect(result.error?.issues).toMatchObject([
      { path: ['extensions'], message: 'extensions is not supported with format="editable"; omit extensions.' },
    ]);
  });
  it('defaults qualified full source reads to summary', () => {
    for (const type of ['TABL', 'PROG', 'INCL', 'FUNC', 'FUGR', 'CLAS', 'INTF', 'BDEF'])
      expect(extensionReadMode({ type })).toBe('summary');
    for (const args of [
      { type: 'CLAS', format: 'structured' },
      { type: 'TABL', grep: 'field' },
      { type: 'TABL', lineStart: 1 },
      { type: 'CLAS', method: 'READ' },
      { type: 'CLAS', include: 'definitions' },
    ])
      expect(extensionReadMode(args)).toBe('none');
    expect(extensionReadMode({ type: 'TABL', grep: 'field', extensions: 'sources' })).toBe('sources');
  });
});
