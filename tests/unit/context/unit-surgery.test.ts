import { Version } from '@abaplint/core';
import { describe, expect, it } from 'vitest';
import { insertUnit, listEditableUnits, spliceUnit } from '../../../src/context/unit-surgery.js';

const PROGRAM = `REPORT zunit_surgery.

FORM alpha USING iv_value TYPE i.
  WRITE iv_value.
ENDFORM.

FORM beta.
  WRITE 'old beta'.
ENDFORM.

MODULE status_0100 OUTPUT.
  SET PF-STATUS 'MAIN'.
ENDMODULE.

START-OF-SELECTION.
  PERFORM alpha USING 1.`;

describe('procedural ABAP unit surgery', () => {
  it('lists FORM and MODULE blocks with exact ranges, excluding event blocks', () => {
    const units = listEditableUnits(PROGRAM, 'ZUNIT_SURGERY');
    expect(units).toEqual([
      { name: 'alpha', kind: 'FORM', startLine: 3, endLine: 5 },
      { name: 'beta', kind: 'FORM', startLine: 7, endLine: 9 },
      { name: 'status_0100', kind: 'MODULE', startLine: 11, endLine: 13 },
    ]);
    expect(units.some((unit) => unit.name.toUpperCase() === 'START-OF-SELECTION')).toBe(false);
  });

  it('finds procedural structures with both supported 7.50 and 7.58 grammars', () => {
    for (const version of [Version.v750, Version.v758]) {
      expect(listEditableUnits(PROGRAM, 'ZUNIT_SURGERY', version).map((unit) => unit.kind)).toEqual([
        'FORM',
        'FORM',
        'MODULE',
      ]);
    }
  });

  it('replaces one FORM and leaves sibling units unchanged', () => {
    const result = spliceUnit(
      PROGRAM,
      'ZUNIT_SURGERY',
      'BETA',
      `FORM beta.
  WRITE 'new beta'.
ENDFORM.`,
    );
    expect(result.success).toBe(true);
    expect(result.unit).toMatchObject({ name: 'beta', kind: 'FORM' });
    expect(result.oldUnitSource).toContain("WRITE 'old beta'.");
    expect(result.newSource).toContain("WRITE 'new beta'.");
    expect(result.newSource).toContain('FORM alpha USING iv_value TYPE i.');
    expect(result.newSource).toContain("SET PF-STATUS 'MAIN'.");
    expect(result.newSource).not.toContain("WRITE 'old beta'.");
  });

  it('replaces a MODULE block', () => {
    const result = spliceUnit(
      PROGRAM,
      'ZUNIT_SURGERY',
      'status_0100',
      `MODULE status_0100 OUTPUT.
  SET PF-STATUS 'DETAIL'.
ENDMODULE.`,
    );
    expect(result.success).toBe(true);
    expect(result.unit?.kind).toBe('MODULE');
    expect(result.newSource).toContain("SET PF-STATUS 'DETAIL'.");
    expect(result.newSource).not.toContain("SET PF-STATUS 'MAIN'.");
  });

  it('parses bare include fragments and preserves CRLF line endings', () => {
    const include = "FORM first.\r\n  WRITE 'one'.\r\nENDFORM.\r\n\r\nFORM second.\r\nENDFORM.";
    const result = spliceUnit(include, 'ZUNIT_INCLUDE', 'first', "FORM first.\n  WRITE 'changed'.\nENDFORM.");
    expect(result.success).toBe(true);
    expect(result.newSource).toContain("FORM first.\r\n  WRITE 'changed'.\r\nENDFORM.");
    expect(result.newSource.replace(/\r\n/g, '')).not.toContain('\n');
    expect(result.newSource).toContain('FORM second.');
  });

  it('returns available units when the requested name is absent', () => {
    const result = spliceUnit(PROGRAM, 'ZUNIT_SURGERY', 'missing', 'FORM missing.\nENDFORM.');
    expect(result.success).toBe(false);
    expect(result.error).toContain('Unit "missing" not found');
    expect(result.error).toContain('FORM alpha');
    expect(result.error).toContain('MODULE status_0100');
  });

  it('rejects replacement blocks with a different name or kind', () => {
    const wrongName = spliceUnit(PROGRAM, 'ZUNIT_SURGERY', 'beta', 'FORM other.\nENDFORM.');
    expect(wrongName.success).toBe(false);
    expect(wrongName.error).toContain('declares FORM "other"');

    const wrongKind = spliceUnit(PROGRAM, 'ZUNIT_SURGERY', 'beta', 'MODULE beta OUTPUT.\nENDMODULE.');
    expect(wrongKind.success).toBe(false);
    expect(wrongKind.error).toContain('replacement starts with MODULE');
  });

  it('requires a complete replacement block', () => {
    const bodyOnly = spliceUnit(PROGRAM, 'ZUNIT_SURGERY', 'beta', "WRITE 'new'.");
    expect(bodyOnly.success).toBe(false);
    expect(bodyOnly.error).toContain('complete FORM beta');

    const missingEnd = spliceUnit(PROGRAM, 'ZUNIT_SURGERY', 'beta', "FORM beta.\n  WRITE 'new'.");
    expect(missingEnd.success).toBe(false);
    expect(missingEnd.error).toContain('must end with ENDFORM');
  });

  it('rejects replacement payloads containing an additional procedural block', () => {
    const result = spliceUnit(
      PROGRAM,
      'ZUNIT_SURGERY',
      'beta',
      "FORM beta.\n  WRITE 'new'.\nENDFORM.\n\nFORM injected.\nENDFORM.",
    );
    expect(result.success).toBe(false);
    expect(result.error).toContain('exactly one complete FORM beta');
  });

  it.each([
    {
      label: 'Pretty Printer inline comment on ENDFORM',
      unit: 'beta',
      replacement: `FORM beta.\n  WRITE 'new beta'.\nENDFORM.                    " beta`,
    },
    {
      label: 'inline comment without space before quote',
      unit: 'beta',
      replacement: `FORM beta.\n  WRITE 'new beta'.\nENDFORM."beta`,
    },
    {
      label: 'inline comments on both FORM and ENDFORM',
      unit: 'beta',
      replacement: `FORM beta. " start\n  WRITE 'new beta'.\nENDFORM. " end`,
    },
    {
      label: 'single-line FORM with inline comment on ENDFORM',
      unit: 'beta',
      replacement: `FORM beta. WRITE 'new beta'. ENDFORM. " beta`,
    },
    {
      label: 'inline comment on ENDMODULE',
      unit: 'status_0100',
      replacement: `MODULE status_0100 OUTPUT.\n  SET PF-STATUS 'DETAIL'.\nENDMODULE. " status_0100`,
    },
  ])('accepts $label during edit_unit', ({ unit, replacement }) => {
    const result = spliceUnit(PROGRAM, 'ZUNIT_SURGERY', unit, replacement);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toContain(replacement);
    expect(result.newUnitSource).toBe(replacement);
  });

  it('round-trips a FORM with an existing inline comment on ENDFORM and namespaced object name', () => {
    const original = `REPORT /ns/unit_surgery.\r\n\r\nFORM /ns/beta.\r\n  WRITE 'old'.\r\nENDFORM.                    " /ns/beta\r\n`;
    const edited = `FORM /ns/beta.\n  WRITE 'new'.\nENDFORM.                    " /ns/beta`;
    const result = spliceUnit(original, '/NS/UNIT_SURGERY', '/ns/beta', edited);
    expect(result.success, result.error).toBe(true);
    expect(result.oldUnitSource).toBe(`FORM /ns/beta.\n  WRITE 'old'.\nENDFORM.                    " /ns/beta`);
    expect(result.newSource).toBe(
      `REPORT /ns/unit_surgery.\r\n\r\nFORM /ns/beta.\r\n  WRITE 'new'.\r\nENDFORM.                    " /ns/beta\r\n`,
    );
  });

  it.each([
    {
      label: 'statement after ENDFORM followed by fake ENDFORM comment',
      unit: 'beta',
      replacement: `FORM beta.\n  WRITE 'new'.\nENDFORM. WRITE 'extra'. " ENDFORM.`,
      expectedError: 'Only a trailing inline " comment may follow ENDFORM.',
    },
    {
      label: 'extra empty statement after ENDFORM before inline comment',
      unit: 'beta',
      replacement: `FORM beta.\n  WRITE 'new'.\nENDFORM.. " beta`,
      expectedError: 'must end with ENDFORM.',
    },
    {
      label: 'extra empty statement after ENDFORM hidden behind fake ENDFORM comment',
      unit: 'beta',
      replacement: `FORM beta.\n  WRITE 'new'.\nENDFORM.. " ENDFORM.`,
      expectedError: 'Only a trailing inline " comment may follow ENDFORM.',
    },
    {
      label: 'a carriage return between ENDFORM and the comment',
      unit: 'beta',
      replacement: 'FORM beta.\nENDFORM.\r" next line',
      expectedError: 'must end with ENDFORM.',
    },
    {
      label: 'trailing full-line comment after ENDFORM with inline comment',
      unit: 'beta',
      replacement: `FORM beta.\n  WRITE 'new'.\nENDFORM. " beta\n* trailing`,
      expectedError: 'must end with ENDFORM.',
    },
    {
      label: 'unterminated FORM ending with commented ENDFORM',
      unit: 'beta',
      replacement: `FORM beta.\n  WRITE 'new'.\n" ENDFORM.`,
      expectedError: 'incomplete ABAP structure',
    },
    {
      label: 'statement after ENDMODULE followed by fake ENDMODULE comment',
      unit: 'status_0100',
      replacement: `MODULE status_0100 OUTPUT.\n  SET PF-STATUS 'DETAIL'.\nENDMODULE. WRITE 'extra'. " ENDMODULE.`,
      expectedError: 'Only a trailing inline " comment may follow ENDMODULE.',
    },
  ])('refuses $label', ({ unit, replacement, expectedError }) => {
    const result = spliceUnit(PROGRAM, 'ZUNIT_SURGERY', unit, replacement);
    expect(result.success).toBe(false);
    expect(result.newSource).toBe('');
    expect(result.error).toContain(expectedError);
  });
});

describe('insertUnit', () => {
  const addition = 'FORM gamma.\n  WRITE 3.\nENDFORM.';
  it('appends without changing existing lines or SE80 headers', () => {
    const original = PROGRAM.replace('FORM beta.', '*& Form beta\nFORM beta.');
    const result = insertUnit(original, 'ZUNIT', 'gamma', addition);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(`${original}\n${addition}\n`);
  });

  it('appends the first MODULE and leaves trailing INCLUDEs in place, preserving CRLF', () => {
    const original = 'PROGRAM zmod.\r\nINCLUDE zmod_forms.\r\n';
    const result = insertUnit(original, 'ZMOD', 'status', 'MODULE status OUTPUT.\nENDMODULE.');
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toContain(original);
    expect(result.newSource.replace(/\r\n/g, '')).not.toContain('\n');
    expect(result.newSource.indexOf('MODULE status')).toBeGreaterThan(result.newSource.indexOf('INCLUDE'));
  });

  it('keeps change-marker comments wrapped around the new unit and reports the unit lines', () => {
    const wrapped = '* --> ZTAG 001\nFORM gamma.\n  WRITE 3.\nENDFORM.\n* <-- ZTAG 001';
    const result = insertUnit(PROGRAM, 'ZUNIT', 'gamma', `\n\n${wrapped}\n\n`);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(`${PROGRAM}\n${wrapped}\n`);
    expect(result.newUnitSource).toBe(wrapped);
    const lines = result.newSource.split('\n');
    expect(lines[result.unit!.startLine - 1]).toBe('FORM gamma.');
    expect(lines[result.unit!.endLine - 1]).toBe('ENDFORM.');
  });

  it.each([
    ['\n', '\n'],
    ['\r\n', '\n'],
    ['\n', '\r\n'],
    ['\r\n', '\r\n'],
  ])('preserves wrapper gaps with destination %j and input %j', (eol, inputEol) => {
    const original = `REPORT zunit.${eol}`;
    const wrapped = '* begin\n\n  " indented note  \n  FORM gamma.\n    WRITE 3.\n  ENDFORM.  \n\n* end';
    const result = insertUnit(original, 'ZUNIT', 'gamma', `\n\n${wrapped}\n\n`.replaceAll('\n', inputEol));
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(original + wrapped.replaceAll('\n', eol) + eol);
    expect(result.newUnitSource).toBe(wrapped);
    expect(result.unit).toMatchObject({ startLine: 5, endLine: 7 });
  });

  it('preserves indentation on a plain block while removing only outer blank lines', () => {
    const block = '  FORM gamma.\n  ENDFORM.  ';
    const result = insertUnit('REPORT zunit.\n', 'ZUNIT', 'gamma', `\n${block}\n\n`);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(`REPORT zunit.\n${block}\n`);
  });

  it('accepts quote comments around a MODULE and preserves CRLF', () => {
    const result = insertUnit(
      'PROGRAM zmod.\r\n',
      'ZMOD',
      'status',
      '" begin\nMODULE status OUTPUT.\nENDMODULE.\n" end',
    );
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe('PROGRAM zmod.\r\n" begin\r\nMODULE status OUTPUT.\r\nENDMODULE.\r\n" end\r\n');
  });

  it('accepts trailing inline comments on ENDFORM and ENDMODULE with optional wrapper markers', () => {
    const formBlock = '* --> ZTAG 001\nFORM gamma.\n  WRITE 3.\nENDFORM.                    " gamma\n* <-- ZTAG 001';
    const formResult = insertUnit(PROGRAM, 'ZUNIT', 'gamma', formBlock);
    expect(formResult.success, formResult.error).toBe(true);
    expect(formResult.newSource).toBe(`${PROGRAM}\n${formBlock}\n`);
    expect(formResult.unit).toMatchObject({ name: 'gamma', kind: 'FORM' });

    const modBlock = 'MODULE status_0200 INPUT.\n  EXIT.\nENDMODULE. " status_0200';
    const modResult = insertUnit('PROGRAM zmod.\n', 'ZMOD', 'status_0200', modBlock);
    expect(modResult.success, modResult.error).toBe(true);
    expect(modResult.newSource).toBe(`PROGRAM zmod.\n${modBlock}\n`);
  });

  it.each([
    { label: 'comments only', block: '* just a note\n" another' },
    { label: 'an indented asterisk is not a comment', block: '  * note\nFORM gamma.\nENDFORM.' },
    { label: 'code between the marker and the unit', block: '* tag\nWRITE 1.\nFORM gamma.\nENDFORM.' },
    { label: 'code after the unit', block: 'FORM gamma.\nENDFORM.\n* tag\nWRITE 1.' },
    { label: 'a second unit behind a comment', block: 'FORM gamma.\nENDFORM.\n* between\nFORM delta.\nENDFORM.' },
    {
      label: 'code after ENDFORM hidden behind a fake ENDFORM comment inside wrapper markers',
      block: '* --> TAG\nFORM gamma.\n  WRITE 3.\nENDFORM. WRITE 4. " ENDFORM.\n* <-- TAG',
    },
  ])('still refuses $label', (row) => {
    const result = insertUnit(PROGRAM, 'ZUNIT', 'gamma', row.block);
    expect(result.success).toBe(false);
    expect(result.newSource).toBe('');
  });

  it.each([
    { label: 'duplicate', source: PROGRAM, name: 'ALPHA', block: 'FORM alpha.\nENDFORM.' },
    { label: 'different name', source: PROGRAM, name: 'gamma', block: 'FORM other.\nENDFORM.' },
    {
      label: 'two units',
      source: PROGRAM,
      name: 'gamma',
      block: 'FORM gamma.\nENDFORM.\nFORM delta.\nENDFORM.',
    },
    { label: 'missing end', source: PROGRAM, name: 'gamma', block: 'FORM gamma.\nWRITE 1.' },
    { label: 'non-unit', source: PROGRAM, name: 'gamma', block: 'WRITE 1.' },
    { label: 'unclosed original', source: 'FORM alpha.\nWRITE 1.', name: 'gamma', block: addition },
    {
      label: 'unclosed MODULE',
      source: 'MODULE gamma OUTPUT.\nWRITE 1.',
      name: 'gamma',
      block: 'MODULE gamma OUTPUT.\nENDMODULE.',
    },
  ])('refuses $label without producing replacement source', (row) => {
    const result = insertUnit(row.source, 'ZUNIT', row.name, row.block);
    expect(result.success).toBe(false);
    expect(result.newSource).toBe('');
    expect(result.error).toBeTruthy();
  });
});
