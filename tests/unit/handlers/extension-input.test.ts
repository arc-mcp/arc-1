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
  it('refuses modes for non-source reads, excluded families, diff and editable envelopes with specific messages', () => {
    const cases: Array<{ args: Record<string, unknown>; expected: string }> = [
      {
        args: { type: 'DDLS', extensions: 'summary' },
        expected: 'extensions requires a supported source read (TABL, PROG, INCL, FUNC, FUGR, CLAS, INTF, BDEF).',
      },
      {
        args: { type: 'TABLE_CONTENTS', extensions: 'summary' },
        expected: 'extensions requires a supported source read (TABL, PROG, INCL, FUNC, FUGR, CLAS, INTF, BDEF).',
      },
      {
        args: { type: 'TABL', include: 'indexes', extensions: 'summary' },
        expected: 'extensions is not supported with include="indexes"; omit extensions.',
      },
      {
        args: { type: 'TABL', include: 'INDEXES', extensions: 'none' },
        expected: 'extensions is not supported with include="indexes"; omit extensions.',
      },
      {
        args: { type: 'CLAS', include: 'text_symbols', extensions: 'summary' },
        expected: 'extensions is not supported with include="text_symbols"; omit extensions.',
      },
      {
        args: { type: 'CLAS', include: 'TEXT_SYMBOLS', extensions: 'none' },
        expected: 'extensions is not supported with include="text_symbols"; omit extensions.',
      },
      {
        args: { type: 'TABL', action: 'diff', name: 'ZROOT', extensions: 'summary' },
        expected: 'extensions is not supported with action="diff"; omit extensions.',
      },
      {
        args: { type: 'CLAS', format: 'editable', extensions: 'summary' },
        expected: 'extensions is not supported with format="editable"; omit extensions.',
      },
      {
        args: { type: 'INCL', name: 'ZINCL', format: 'editable', extensions: 'none' },
        expected: 'extensions is not supported with format="editable"; omit extensions.',
      },
      {
        args: { type: 'PROG', name: 'ZPROG', format: 'editable', extensions: 'sources' },
        expected: 'extensions is not supported with format="editable"; omit extensions.',
      },
    ];
    for (const { args, expected } of cases) {
      const result = SAPReadSchema.safeParse(args);
      expect(result.success).toBe(false);
      const extIssues = result.error!.issues.filter((i) => i.path.join('.') === 'extensions');
      expect(extIssues.map((i) => i.message)).toEqual([expected]);
    }
  });
  it('emits specific extension errors on the BTP schema too', () => {
    for (const { args, expected } of [
      {
        args: { type: 'CLAS', format: 'editable', extensions: 'none' },
        expected: 'extensions is not supported with format="editable"; omit extensions.',
      },
      {
        args: { type: 'TABL', action: 'diff', name: 'ZROOT', extensions: 'summary' },
        expected: 'extensions is not supported with action="diff"; omit extensions.',
      },
      {
        args: { type: 'CLAS', include: 'text_symbols', extensions: 'summary' },
        expected: 'extensions is not supported with include="text_symbols"; omit extensions.',
      },
    ]) {
      const result = SAPReadSchemaBtp.safeParse(args);
      expect(result.success).toBe(false);
      const extIssues = result.error!.issues.filter((i) => i.path.join('.') === 'extensions');
      expect(extIssues.map((i) => i.message)).toEqual([expected]);
    }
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
