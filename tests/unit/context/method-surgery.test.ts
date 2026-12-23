/**
 * Unit tests for method-level surgery.
 */

import { Version } from '@abaplint/core';
import { describe, expect, it } from 'vitest';
import { extractMethod, formatMethodListing, listMethods, spliceMethod } from '../../../src/context/method-surgery.js';

// ─── Test Fixtures ──────────────────────────────────────────────────

const SIMPLE_CLASS = `CLASS zcl_order DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS get_id RETURNING VALUE(rv_id) TYPE string.
    METHODS process RETURNING VALUE(rv_ok) TYPE abap_bool.
  PROTECTED SECTION.
    METHODS helper.
  PRIVATE SECTION.
    METHODS _init.
ENDCLASS.
CLASS zcl_order IMPLEMENTATION.
  METHOD get_id.
    rv_id = mv_id.
  ENDMETHOD.
  METHOD process.
    DATA lv_result TYPE abap_bool.
    lv_result = abap_true.
    rv_ok = lv_result.
  ENDMETHOD.
  METHOD helper.
    " internal helper
  ENDMETHOD.
  METHOD _init.
    mv_id = 'default'.
  ENDMETHOD.
ENDCLASS.`;

const INTERFACE_CLASS = `CLASS zcl_impl DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES zif_order.
    METHODS run.
ENDCLASS.
CLASS zcl_impl IMPLEMENTATION.
  METHOD zif_order~create.
    rv_id = 'new'.
  ENDMETHOD.
  METHOD zif_order~delete.
    " delete logic
  ENDMETHOD.
  METHOD run.
    " main logic
  ENDMETHOD.
ENDCLASS.`;

const REDEFINITION_CLASS = `CLASS zcl_child DEFINITION PUBLIC INHERITING FROM zcl_parent.
  PUBLIC SECTION.
    METHODS run REDEFINITION.
    METHODS get_name RETURNING VALUE(rv) TYPE string.
ENDCLASS.
CLASS zcl_child IMPLEMENTATION.
  METHOD run.
    super->run( ).
    " child logic
  ENDMETHOD.
  METHOD get_name.
    rv = 'child'.
  ENDMETHOD.
ENDCLASS.`;

const EMPTY_BODY_CLASS = `CLASS zcl_stub DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS noop.
ENDCLASS.
CLASS zcl_stub IMPLEMENTATION.
  METHOD noop.
  ENDMETHOD.
ENDCLASS.`;

// ─── listMethods Tests ──────────────────────────────────────────────

describe('listMethods', () => {
  it('lists methods with correct visibility', () => {
    const result = listMethods(SIMPLE_CLASS, 'zcl_order');
    expect(result.success).toBe(true);
    expect(result.methods.length).toBe(4);

    const names = result.methods.map((m) => m.name.toUpperCase());
    expect(names).toContain('GET_ID');
    expect(names).toContain('PROCESS');
    expect(names).toContain('HELPER');
    expect(names).toContain('_INIT');

    // Visibility
    const getId = result.methods.find((m) => m.name.toUpperCase() === 'GET_ID');
    expect(getId?.visibility).toBe('public');

    const helper = result.methods.find((m) => m.name.toUpperCase() === 'HELPER');
    expect(helper?.visibility).toBe('protected');

    const init = result.methods.find((m) => m.name.toUpperCase() === '_INIT');
    expect(init?.visibility).toBe('private');
  });

  it('extracts method signatures', () => {
    const result = listMethods(SIMPLE_CLASS, 'zcl_order');
    const getId = result.methods.find((m) => m.name.toUpperCase() === 'GET_ID');
    expect(getId?.signature).toContain('RETURNING');
    expect(getId?.signature).toContain('rv_id');
    expect(getId?.signature).toContain('string');
  });

  it('returns valid line ranges', () => {
    const result = listMethods(SIMPLE_CLASS, 'zcl_order');
    for (const method of result.methods) {
      expect(method.startLine).toBeGreaterThan(0);
      expect(method.endLine).toBeGreaterThanOrEqual(method.startLine);
    }
  });

  it('detects interface methods', () => {
    const result = listMethods(INTERFACE_CLASS, 'zcl_impl');
    expect(result.success).toBe(true);

    const ifMethods = result.methods.filter((m) => m.isInterfaceMethod);
    expect(ifMethods.length).toBeGreaterThanOrEqual(2);

    const create = result.methods.find((m) => m.name.toUpperCase().includes('CREATE'));
    expect(create?.isInterfaceMethod).toBe(true);
  });

  it('detects REDEFINITION keyword', () => {
    const result = listMethods(REDEFINITION_CLASS, 'zcl_child');
    expect(result.success).toBe(true);

    const run = result.methods.find((m) => m.name.toUpperCase() === 'RUN');
    expect(run?.isRedefinition).toBe(true);

    const getName = result.methods.find((m) => m.name.toUpperCase() === 'GET_NAME');
    expect(getName?.isRedefinition).toBe(false);
  });

  it('handles empty class', () => {
    const source = `CLASS zcl_empty DEFINITION PUBLIC.
  PUBLIC SECTION.
ENDCLASS.
CLASS zcl_empty IMPLEMENTATION.
ENDCLASS.`;
    const result = listMethods(source, 'zcl_empty');
    expect(result.success).toBe(true);
    expect(result.methods.length).toBe(0);
  });

  it('sorts methods: public > protected > private', () => {
    const result = listMethods(SIMPLE_CLASS, 'zcl_order');
    const visibilities = result.methods.map((m) => m.visibility);
    const publicIdx = visibilities.indexOf('public');
    const protectedIdx = visibilities.indexOf('protected');
    const privateIdx = visibilities.indexOf('private');

    if (publicIdx >= 0 && protectedIdx >= 0) expect(publicIdx).toBeLessThan(protectedIdx);
    if (protectedIdx >= 0 && privateIdx >= 0) expect(protectedIdx).toBeLessThan(privateIdx);
  });

  it('handles namespaced class names', () => {
    const source = `CLASS /dmo/cl_flight DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS get_flight RETURNING VALUE(rv) TYPE string.
ENDCLASS.
CLASS /dmo/cl_flight IMPLEMENTATION.
  METHOD get_flight.
    rv = 'LH123'.
  ENDMETHOD.
ENDCLASS.`;
    const result = listMethods(source, '/DMO/CL_FLIGHT');
    expect(result.success).toBe(true);
    expect(result.methods.length).toBe(1);
  });
});

// ─── extractMethod Tests ────────────────────────────────────────────

describe('extractMethod', () => {
  it('extracts a method by exact name', () => {
    const result = extractMethod(SIMPLE_CLASS, 'zcl_order', 'get_id');
    expect(result.success).toBe(true);
    expect(result.methodSource).toContain('METHOD get_id');
    expect(result.methodSource).toContain('ENDMETHOD');
    expect(result.bodySource).toContain('rv_id = mv_id');
  });

  it('extracts interface method by full name', () => {
    const result = extractMethod(INTERFACE_CLASS, 'zcl_impl', 'zif_order~create');
    expect(result.success).toBe(true);
    expect(result.methodSource).toContain('METHOD zif_order~create');
    expect(result.bodySource).toContain("rv_id = 'new'");
  });

  it('extracts interface method by short name (fuzzy match)', () => {
    const result = extractMethod(INTERFACE_CLASS, 'zcl_impl', 'create');
    expect(result.success).toBe(true);
    expect(result.methodName.toUpperCase()).toContain('CREATE');
    expect(result.bodySource).toContain("rv_id = 'new'");
  });

  it('reports ambiguity for multiple interface matches', () => {
    // Both interfaces have same method name "process"
    const source = `CLASS zcl_test DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES zif_a.
    INTERFACES zif_b.
ENDCLASS.
CLASS zcl_test IMPLEMENTATION.
  METHOD zif_a~process.
    " a logic
  ENDMETHOD.
  METHOD zif_b~process.
    " b logic
  ENDMETHOD.
ENDCLASS.`;
    const result = extractMethod(source, 'zcl_test', 'process');
    expect(result.success).toBe(false);
    expect(result.error).toContain('Ambiguous');
  });

  it('returns error when method not found', () => {
    const result = extractMethod(SIMPLE_CLASS, 'zcl_order', 'nonexistent');
    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
    expect(result.error).toContain('method="*"'); // Explicit inventory follow-up instead of an unbounded list
  });

  it('matches case-insensitively', () => {
    const result = extractMethod(SIMPLE_CLASS, 'zcl_order', 'GET_ID');
    expect(result.success).toBe(true);
    expect(result.bodySource).toContain('rv_id');
  });

  it('handles multi-line method body', () => {
    const result = extractMethod(SIMPLE_CLASS, 'zcl_order', 'process');
    expect(result.success).toBe(true);
    expect(result.bodySource).toContain('lv_result');
    expect(result.bodySource).toContain('abap_true');
    expect(result.bodySource).toContain('rv_ok');
    // Body should have 3 content lines
    const bodyLines = result.bodySource.split('\n').filter((l) => l.trim().length > 0);
    expect(bodyLines.length).toBe(3);
  });

  it('handles empty method body', () => {
    const result = extractMethod(EMPTY_BODY_CLASS, 'zcl_stub', 'noop');
    expect(result.success).toBe(true);
    expect(result.bodySource.trim()).toBe('');
    expect(result.methodSource).toContain('METHOD noop');
    expect(result.methodSource).toContain('ENDMETHOD');
  });

  it('returns correct line numbers', () => {
    const result = extractMethod(SIMPLE_CLASS, 'zcl_order', 'get_id');
    expect(result.success).toBe(true);
    expect(result.startLine).toBeGreaterThan(0);
    expect(result.endLine).toBeGreaterThan(result.startLine);

    // Verify the lines match the source
    const lines = SIMPLE_CLASS.split('\n');
    expect(lines[result.startLine - 1]).toContain('METHOD get_id');
    expect(lines[result.endLine - 1]).toContain('ENDMETHOD');
  });
});

// ─── spliceMethod Tests ─────────────────────────────────────────────

describe('spliceMethod', () => {
  it('replaces a method body', () => {
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', "    rv_id = 'new_value'.");
    expect(result.success).toBe(true);
    expect(result.newSource).toContain("'new_value'");
    expect(result.newSource).not.toContain('rv_id = mv_id');
    // Other methods should remain
    expect(result.newSource).toContain('METHOD process');
    expect(result.newSource).toContain('METHOD helper');
    expect(result.newSource).toContain('METHOD _init');
  });

  it('preserves all other methods unchanged', () => {
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', "    rv_id = 'changed'.");
    expect(result.success).toBe(true);

    // Verify other method bodies are untouched
    expect(result.newSource).toContain('lv_result = abap_true');
    expect(result.newSource).toContain("mv_id = 'default'");
    expect(result.newSource).toContain('internal helper');
  });

  it('accepts body-only input (wraps with METHOD/ENDMETHOD)', () => {
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', "    rv_id = 'wrapped'.");
    expect(result.success).toBe(true);
    expect(result.newMethodSource).toContain('METHOD get_id');
    expect(result.newMethodSource).toContain('ENDMETHOD');
    expect(result.newMethodSource).toContain("'wrapped'");
  });

  it('accepts full METHOD...ENDMETHOD block', () => {
    const fullBlock = `METHOD get_id.\n    rv_id = 'full_block'.\n  ENDMETHOD.`;
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', fullBlock);
    expect(result.success).toBe(true);
    expect(result.newSource).toContain("'full_block'");
  });

  it('handles interface method in splice', () => {
    const result = spliceMethod(INTERFACE_CLASS, 'zcl_impl', 'zif_order~create', "    rv_id = 'spliced'.");
    expect(result.success).toBe(true);
    expect(result.newSource).toContain("'spliced'");
    // Original create body should be gone
    expect(result.newSource).not.toContain("rv_id = 'new'");
    // Other methods should remain
    expect(result.newSource).toContain('METHOD run');
  });

  it('returns error when method not found', () => {
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'nonexistent', 'body');
    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });

  it('returns old method source for verification', () => {
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', "    rv_id = 'new'.");
    expect(result.success).toBe(true);
    expect(result.oldMethodSource).toContain('METHOD get_id');
    expect(result.oldMethodSource).toContain('rv_id = mv_id');
    expect(result.oldMethodSource).toContain('ENDMETHOD');
  });

  it.each([
    {
      label: 'pretty-printer trailing inline comment on ENDMETHOD',
      block: "  METHOD get_id.\n    rv_id = 'commented'.\n  ENDMETHOD.                    \" get_id",
    },
    {
      label: 'no-space inline comment on ENDMETHOD',
      block: "  METHOD get_id.\n    rv_id = 'tight'.\n  ENDMETHOD.\"get_id",
    },
    {
      label: 'inline comments on both METHOD and ENDMETHOD',
      block: '  METHOD get_id. " opening\n    rv_id = \'both\'.\n  ENDMETHOD. " closing',
    },
    {
      label: 'single-line full block with trailing inline comment',
      block: "  METHOD get_id. rv_id = 'inline'. ENDMETHOD. \" get_id",
    },
    {
      label: 'split closing statement with trailing inline comment',
      block: "  METHOD get_id.\n    rv_id = 'split'.\n  ENDMETHOD\n    . \" get_id",
    },
  ])('accepts full block with $label without double-wrapping', ({ block }) => {
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', block);
    expect(result.success, result.error).toBe(true);
    expect(result.newMethodSource).toBe(block);
    expect(result.newSource).toBe(SIMPLE_CLASS.replace('  METHOD get_id.\n    rv_id = mv_id.\n  ENDMETHOD.', block));
  });

  it('preserves CRLF line endings for full blocks with trailing inline comments', () => {
    const crlfSource = SIMPLE_CLASS.replaceAll('\n', '\r\n');
    const block = "  METHOD get_id.\r\n    rv_id = 'crlf'.\r\n  ENDMETHOD.                    \" get_id";
    const result = spliceMethod(crlfSource, 'zcl_order', 'get_id', block);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(crlfSource.replace('  METHOD get_id.\r\n    rv_id = mv_id.\r\n  ENDMETHOD.', block));
  });

  it('accepts full AMDP block with dotted SQLScript references and trailing inline comment', () => {
    const amdpClass = `CLASS zcl_amdp DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS get_data.
ENDCLASS.
CLASS zcl_amdp IMPLEMENTATION.
  METHOD get_data BY DATABASE PROCEDURE FOR HDB LANGUAGE SQLSCRIPT OPTIONS READ-ONLY.
    et_out = SELECT a.carrid FROM sflight AS a;
  ENDMETHOD. " get_data
ENDCLASS.`;
    const body = '    et_out = SELECT a."CARRID" FROM sflight AS a;';
    const bodyEdit = spliceMethod(amdpClass, 'zcl_amdp', 'get_data', body);
    expect(bodyEdit.newSource).toBe(amdpClass.replace('    et_out = SELECT a.carrid FROM sflight AS a;', body));
    const replacement = `  METHOD get_data BY DATABASE PROCEDURE FOR HDB LANGUAGE SQLSCRIPT OPTIONS READ-ONLY.
    et_out = SELECT a.connid FROM sflight AS a;
  ENDMETHOD. " updated`;
    const result = spliceMethod(amdpClass, 'zcl_amdp', 'get_data', replacement);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(
      amdpClass.replace(
        `  METHOD get_data BY DATABASE PROCEDURE FOR HDB LANGUAGE SQLSCRIPT OPTIONS READ-ONLY.\n    et_out = SELECT a.carrid FROM sflight AS a;\n  ENDMETHOD. " get_data`,
        replacement,
      ),
    );
  });

  it('preserves both neighboring statements when editing the second method on a CRLF line', () => {
    const source = [
      'CLASS zcl_test DEFINITION PUBLIC. PUBLIC SECTION. METHODS first. METHODS Second. ENDCLASS.',
      'CLASS zcl_test IMPLEMENTATION.',
      '  METHOD first. ENDMETHOD. METHOD Second. WRITE 2. ENDMETHOD. ENDCLASS.',
    ].join('\r\n');
    expect(listMethods(source, 'zcl_test').methods.map((m) => m.name)).toContain('Second');
    const result = spliceMethod(source, 'zcl_test', 'second', 'METHOD second. WRITE 3. ENDMETHOD. " edited');
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(
      source.replace('METHOD Second. WRITE 2. ENDMETHOD. ', 'METHOD second. WRITE 3. ENDMETHOD. " edited\r\n'),
    );
  });

  it('accepts namespaced interface method full block with trailing inline comment and refuses mismatches', () => {
    const nsClass = `CLASS /ns/cl_impl DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES /ns/zif_order.
ENDCLASS.
CLASS /ns/cl_impl IMPLEMENTATION.
  METHOD /ns/zif_order~create.
    rv_id = 'old'.
  ENDMETHOD. " /ns/zif_order~create
ENDCLASS.`;
    const replacement = `  METHOD /ns/zif_order~create.
    rv_id = 'new'.
  ENDMETHOD.                    " /ns/zif_order~create`;
    const result = spliceMethod(nsClass, '/NS/CL_IMPL', '/ns/zif_order~create', replacement);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toBe(
      nsClass.replace(
        `  METHOD /ns/zif_order~create.\n    rv_id = 'old'.\n  ENDMETHOD. " /ns/zif_order~create`,
        replacement,
      ),
    );

    const mismatched = spliceMethod(
      nsClass,
      '/NS/CL_IMPL',
      '/ns/zif_order~create',
      `  METHOD /ns/zif_order~delete.\n    rv_id = 'new'.\n  ENDMETHOD.`,
    );
    expect(mismatched.success).toBe(false);
    expect(mismatched.error).toContain(
      'Replacement declares METHOD "/ns/zif_order~delete", but the selected method is "/ns/zif_order~create".',
    );

    const duplicated = spliceMethod(
      nsClass,
      '/NS/CL_IMPL',
      '/ns/zif_order~create',
      `${replacement}\n  METHOD /ns/zif_order~delete.\n  ENDMETHOD.`,
    );
    expect(duplicated.success).toBe(false);
    expect(duplicated.error).toContain('exactly one complete METHOD /ns/zif_order~create...ENDMETHOD. block');
  });

  it('recognizes ENDMETHOD with trailing inline comment despite an unclosed IF', () => {
    const unparseable = `CLASS zcl_fallback IMPLEMENTATION.
  METHOD broken.
    IF abap_true = abap_true.
  ENDMETHOD.                    " broken
ENDCLASS.`;
    const listing = listMethods(unparseable, 'zcl_fallback');
    expect(listing.success).toBe(true);
    expect(listing.methods).toEqual([expect.objectContaining({ name: 'broken', startLine: 2, endLine: 4 })]);
  });

  it('accepts full block with surrounding blank lines and unrecognized ABAP statements inside the body', () => {
    const replacement = `\n  METHOD get_id.\n    FUTURE_SYNTAX foo.\n  ENDMETHOD. " get_id\n`;
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', replacement);
    expect(result.success, result.error).toBe(true);
    expect(result.newMethodSource).toBe(replacement);
  });

  it('treats body starting with identifier "method" and ending with an inline "endmethod." comment as body-only', () => {
    const body = '    method = 1. " endmethod.';
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', body);
    expect(result.success, result.error).toBe(true);
    expect(result.newMethodSource).toBe(`  METHOD get_id.\n${body}\n  ENDMETHOD.`);
  });

  it('treats comment-only and keyword-in-string inputs as body-only', () => {
    const commentBody = '    " only a comment mentioning ENDMETHOD.';
    const commentResult = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', commentBody);
    expect(commentResult.success, commentResult.error).toBe(true);
    expect(commentResult.newMethodSource).toBe(`  METHOD get_id.\n${commentBody}\n  ENDMETHOD.`);

    const stringBody = "    rv_id = 'METHOD get_id. ENDMETHOD.'.";
    const stringResult = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', stringBody);
    expect(stringResult.success, stringResult.error).toBe(true);
    expect(stringResult.newMethodSource).toBe(`  METHOD get_id.\n${stringBody}\n  ENDMETHOD.`);
  });

  it('accepts full block when declared method name differs only in case', () => {
    const replacement = "  METHOD GET_ID.\n    rv_id = 'upper'.\n  ENDMETHOD. \" GET_ID";
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', replacement);
    expect(result.success, result.error).toBe(true);
    expect(result.newMethodSource).toBe(replacement);
  });

  it('preserves neighboring statements when a full-block edit targets a method sharing its opening or closing line', () => {
    const sharedEndclass = SIMPLE_CLASS.replace('  ENDMETHOD.\nENDCLASS.', '  ENDMETHOD. ENDCLASS.');
    const endclassResult = spliceMethod(
      sharedEndclass,
      'zcl_order',
      '_init',
      "  METHOD _init.\n    mv_id = 'new'.\n  ENDMETHOD. \" _init",
    );
    expect(endclassResult.success, endclassResult.error).toBe(true);
    expect(endclassResult.newSource).toContain("  METHOD _init.\n    mv_id = 'new'.\n  ENDMETHOD. \" _init\nENDCLASS.");

    const sharedSibling = SIMPLE_CLASS.replace(
      '  METHOD get_id.\n    rv_id = mv_id.\n  ENDMETHOD.',
      '  METHOD get_id. ENDMETHOD. METHOD extra. ENDMETHOD.',
    );
    const siblingResult = spliceMethod(
      sharedSibling,
      'zcl_order',
      'get_id',
      "  METHOD get_id.\n    rv_id = 'new'.\n  ENDMETHOD. \" get_id",
    );
    expect(siblingResult.success, siblingResult.error).toBe(true);
    expect(siblingResult.newSource).toContain(
      "  METHOD get_id.\n    rv_id = 'new'.\n  ENDMETHOD. \" get_id\nMETHOD extra. ENDMETHOD.",
    );

    const singleLineClass =
      "CLASS lhc_x DEFINITION. PUBLIC SECTION. METHODS m. ENDCLASS.\nCLASS lhc_x IMPLEMENTATION. METHOD m. WRITE 'old'. ENDMETHOD. ENDCLASS.";
    const singleLineResult = spliceMethod(singleLineClass, 'ZGUARD', 'lhc_x~m', "METHOD m. WRITE 'new'. ENDMETHOD.");
    expect(singleLineResult.success, singleLineResult.error).toBe(true);
    expect(singleLineResult.newSource).toBe(
      "CLASS lhc_x DEFINITION. PUBLIC SECTION. METHODS m. ENDCLASS.\nCLASS lhc_x IMPLEMENTATION. METHOD m. WRITE 'new'. ENDMETHOD. ENDCLASS.",
    );
  });

  it.each([
    {
      label: 'trailing statement hidden behind a fake ENDMETHOD comment',
      replacement: `  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD. WRITE 1. " ENDMETHOD.`,
      expectedError: 'Only a trailing inline " comment may follow ENDMETHOD.',
    },
    {
      label: 'unterminated statement after ENDMETHOD',
      replacement: 'METHOD get_id. ENDMETHOD. WRITE 1',
      expectedError: 'Only a trailing inline " comment may follow ENDMETHOD.',
    },
    {
      label: 'extra empty statement after ENDMETHOD followed by fake comment',
      replacement: `  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD.. " ENDMETHOD.`,
      expectedError: 'Only a trailing inline " comment may follow ENDMETHOD.',
    },
    {
      label: 'bare carriage return between ENDMETHOD and inline comment',
      replacement: "  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD.\r\" next line",
      expectedError: 'Only a trailing inline " comment may follow ENDMETHOD.',
    },
    {
      label: 'bare carriage return inside the closing inline comment',
      replacement: "  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD. \" ok\rnext",
      expectedError: 'Only a trailing inline " comment may follow ENDMETHOD.',
    },
    {
      label: 'bare carriage return on a trailing line after ENDMETHOD',
      replacement: "  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD.\n\r",
      expectedError: 'Only a trailing inline " comment may follow ENDMETHOD.',
    },
    {
      label: 'trailing full-line comment after ENDMETHOD with inline comment',
      replacement: "  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD. \" get_id\n* trailing",
      expectedError: 'Only a trailing inline " comment may follow ENDMETHOD.',
    },
    {
      label: 'leading full-line comment before METHOD',
      replacement: "* leading\n  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD.",
      expectedError: 'only one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'leading statement before METHOD',
      replacement: `WRITE 1.\n  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD.`,
      expectedError: 'either a method body or one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'unterminated METHOD ending with commented ENDMETHOD',
      replacement: `  METHOD get_id.\n    rv_id = 'x'.\n  " ENDMETHOD.`,
      expectedError: 'must end with ENDMETHOD.',
    },
    {
      label: 'ENDMETHOD missing its terminating period',
      replacement: `  METHOD get_id.\n    rv_id = 'x'.\n  ENDMETHOD`,
      expectedError: 'must end with ENDMETHOD.',
    },
    {
      label: 'partial METHOD header missing its period with no ENDMETHOD',
      replacement: `  METHOD get_id\n    rv_id = 'x'.`,
      expectedError: 'either a method body or one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'partial METHOD and ENDMETHOD both missing periods',
      replacement: `  METHOD get_id\n    rv_id = 'x'.\n  ENDMETHOD`,
      expectedError: 'either a method body or one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'stray ENDMETHOD missing its period',
      replacement: `    rv_id = 'x'.\n  ENDMETHOD`,
      expectedError: 'either a method body or one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'malformed inner ENDMETHOD missing period inside a full block',
      replacement: `  METHOD get_id.\n    rv_id = 'a'.\n    ENDMETHOD\n    rv_id = 'b'.\n  ENDMETHOD.`,
      expectedError: 'exactly one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'stray ENDMETHOD without opening METHOD',
      replacement: `    rv_id = 'x'.\n  ENDMETHOD.`,
      expectedError: 'either a method body or one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'stray ENDMETHOD that abaplint cannot read after a lone "|"',
      replacement: `    -- a | b\n  ENDMETHOD.`,
      expectedError: 'either a method body or one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'two concatenated method blocks',
      replacement: `  METHOD get_id.\n    rv_id = 'a'.\n  ENDMETHOD.\n  METHOD process.\n    rv_ok = abap_true.\n  ENDMETHOD.`,
      expectedError: 'exactly one complete METHOD get_id...ENDMETHOD. block',
    },
    {
      label: 'mismatched method name in full block',
      replacement: `  METHOD process.\n    rv_id = 'x'.\n  ENDMETHOD.`,
      expectedError: 'Replacement declares METHOD "process", but the selected method is "get_id".',
    },
  ])('refuses $label', ({ replacement, expectedError }) => {
    const result = spliceMethod(SIMPLE_CLASS, 'zcl_order', 'get_id', replacement);
    expect(result.success).toBe(false);
    expect(result.newSource).toBe('');
    expect(result.error).toContain(expectedError);
  });
});

// ─── formatMethodListing Tests ──────────────────────────────────────

describe('formatMethodListing', () => {
  it('formats listing with visibility sections', () => {
    const listing = listMethods(SIMPLE_CLASS, 'zcl_order');
    const output = formatMethodListing(listing);

    expect(output).toContain('zcl_order');
    expect(output).toContain('4 methods');
    expect(output).toContain('PUBLIC:');
    expect(output).toContain('PROTECTED:');
    expect(output).toContain('PRIVATE:');
    expect(output).toContain('get_id');
  });

  it('shows interface and redefinition flags', () => {
    const listing = listMethods(INTERFACE_CLASS, 'zcl_impl');
    const output = formatMethodListing(listing);
    expect(output).toContain('[interface]');
  });

  it('handles empty class', () => {
    const source = `CLASS zcl_empty DEFINITION PUBLIC.
  PUBLIC SECTION.
ENDCLASS.
CLASS zcl_empty IMPLEMENTATION.
ENDCLASS.`;
    const listing = listMethods(source, 'zcl_empty');
    const output = formatMethodListing(listing);
    expect(output).toContain('0 methods');
  });
});

// ─── Local-handler classes inside CCDEF/CCIMP (PR-D) ────────────────

/**
 * Realistic CCIMP-only source: no global DEFINITION, two local handler
 * classes, each with its own method names. Modeled after the actual CCIMP
 * fetched from ZBP_DM_PROJECT on a4h (S/4HANA 2023) on 2026-05-10.
 */
const CCIMP_SINGLE_LHC = `*"* use this source file for the definition and implementation of
*"* local helper classes, interface definitions and type
*"* declarations
CLASS lhc_project IMPLEMENTATION.

  METHOD get_instance_authorizations.
    READ ENTITIES OF zr_dm_project IN LOCAL MODE
      ENTITY Project FIELDS ( ProjectId )
        WITH CORRESPONDING #( keys )
      RESULT DATA(projects).
    result = VALUE #( ).
  ENDMETHOD.

  METHOD approve_project.
    " original body
    DATA(x) = 1.
  ENDMETHOD.

ENDCLASS.`;

/**
 * Two distinct local classes both declaring a method with the same bare
 * name — exercises the cross-class ambiguity guard and qualified-name
 * disambiguation.
 */
const CCIMP_MULTI_LHC = `CLASS lhc_project IMPLEMENTATION.
  METHOD approve_project.
    " body in lhc_project
    WRITE 'project'.
  ENDMETHOD.
ENDCLASS.

CLASS lhc_task IMPLEMENTATION.
  METHOD approve_project.
    " body in lhc_task
    WRITE 'task'.
  ENDMETHOD.
  METHOD complete_task.
    WRITE 'done'.
  ENDMETHOD.
ENDCLASS.`;

/**
 * Local class that itself implements an interface — proves a global-style
 * `zif_X~method` lookup still works alongside the new qualified-class lookup
 * without one intercepting the other.
 */
const CCIMP_LHC_WITH_INTERFACE = `CLASS lhc_x IMPLEMENTATION.
  METHOD foo.
    WRITE 'foo'.
  ENDMETHOD.
  METHOD zif_order~create.
    rv_id = 'new'.
  ENDMETHOD.
ENDCLASS.`;

describe('listMethods — local handler classes (CCIMP)', () => {
  it('captures containingClass for each method in a single-class CCIMP', () => {
    const result = listMethods(CCIMP_SINGLE_LHC, 'ZBP_DM_PROJECT');
    expect(result.success).toBe(true);
    expect(result.methods.length).toBe(2);
    for (const m of result.methods) {
      expect(m.containingClass?.toLowerCase()).toBe('lhc_project');
    }
  });

  it('captures distinct containingClass values across multiple local classes', () => {
    const result = listMethods(CCIMP_MULTI_LHC, 'ZBP_DM_PROJECT');
    expect(result.success).toBe(true);
    const byClass = new Map<string, string[]>();
    for (const m of result.methods) {
      const key = (m.containingClass ?? '').toLowerCase();
      if (!byClass.has(key)) byClass.set(key, []);
      byClass.get(key)!.push(m.name.toLowerCase());
    }
    expect(byClass.get('lhc_project')).toEqual(['approve_project']);
    // lhc_task has both approve_project and complete_task (alphabetical from sort)
    const taskMethods = byClass.get('lhc_task') ?? [];
    expect(taskMethods.sort()).toEqual(['approve_project', 'complete_task']);
  });
});

describe('extractMethod — qualified <localclass>~<method> lookup', () => {
  it('resolves lhc_project~approve_project to the right block', () => {
    const result = extractMethod(CCIMP_MULTI_LHC, 'ZBP_DM_PROJECT', 'lhc_project~approve_project');
    expect(result.success).toBe(true);
    expect(result.methodSource).toContain("WRITE 'project'");
    expect(result.methodSource).not.toContain("WRITE 'task'");
  });

  it('resolves lhc_task~approve_project to the second class', () => {
    const result = extractMethod(CCIMP_MULTI_LHC, 'ZBP_DM_PROJECT', 'lhc_task~approve_project');
    expect(result.success).toBe(true);
    expect(result.methodSource).toContain("WRITE 'task'");
    expect(result.methodSource).not.toContain("WRITE 'project'");
  });

  it('resolves the bare name when only one local class defines it', () => {
    const result = extractMethod(CCIMP_SINGLE_LHC, 'ZBP_DM_PROJECT', 'approve_project');
    expect(result.success).toBe(true);
    expect(result.methodName).toBe('approve_project');
  });

  it('errors when a bare name is ambiguous across local classes', () => {
    const result = extractMethod(CCIMP_MULTI_LHC, 'ZBP_DM_PROJECT', 'approve_project');
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/ambiguous/i);
    expect(result.error).toContain('lhc_project');
    expect(result.error).toContain('lhc_task');
    expect(result.error).toContain('lhc_project~approve_project');
  });

  it('handles mixed case in qualified specifiers', () => {
    const result = extractMethod(CCIMP_MULTI_LHC, 'ZBP_DM_PROJECT', 'lhc_PROJECT~Approve_Project');
    expect(result.success).toBe(true);
    expect(result.methodSource).toContain("WRITE 'project'");
  });

  it('does NOT intercept global-interface methods (zif_X~create regression)', () => {
    // Existing test fixture INTERFACE_CLASS has zif_order~create stored as `m.name === 'zif_order~create'`.
    // Step 2 (exact match) must catch it — step 3 (qualified) must NOT fire and look up
    // m.containingClass === 'zif_order' (which doesn't exist).
    const result = extractMethod(INTERFACE_CLASS, 'zcl_impl', 'zif_order~create');
    expect(result.success).toBe(true);
    expect(result.methodSource).toContain("rv_id = 'new'");
  });

  it('disambiguates lhc_x~foo (qualified) vs zif_order~create (interface impl) in same CCIMP', () => {
    // CCIMP_LHC_WITH_INTERFACE has CLASS lhc_x with both METHOD foo and METHOD zif_order~create.
    const fooResult = extractMethod(CCIMP_LHC_WITH_INTERFACE, 'ZBP_X', 'lhc_x~foo');
    expect(fooResult.success).toBe(true);
    expect(fooResult.methodSource).toContain("WRITE 'foo'");

    const interfaceResult = extractMethod(CCIMP_LHC_WITH_INTERFACE, 'ZBP_X', 'zif_order~create');
    expect(interfaceResult.success).toBe(true);
    expect(interfaceResult.methodSource).toContain("rv_id = 'new'");
  });

  it('reports unknown qualified names with available-methods hint that includes class prefix', () => {
    const result = extractMethod(CCIMP_MULTI_LHC, 'ZBP_DM_PROJECT', 'lhc_typo~approve_project');
    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
    // Error should include qualified candidates so the LLM can fix the typo
    expect(result.error).toMatch(/lhc_project~approve_project|lhc_task~approve_project/);
  });
});

describe('spliceMethod — qualified specifier on CCIMP source', () => {
  it('splices into the right local class when both have the same bare method name', () => {
    const result = spliceMethod(
      CCIMP_MULTI_LHC,
      'ZBP_DM_PROJECT',
      'lhc_project~approve_project',
      "    \" rewritten body\n    WRITE 'rewritten'.",
    );
    expect(result.success).toBe(true);
    // Project class got the new body
    expect(result.newSource).toContain("WRITE 'rewritten'");
    expect(result.newSource).not.toContain("WRITE 'project'");
    // Task class is untouched — its approve_project still says 'task'
    expect(result.newSource).toContain("WRITE 'task'");
    expect(result.newSource).toContain("WRITE 'done'");
  });

  it('preserves the rest of the CCIMP after splice', () => {
    const result = spliceMethod(CCIMP_SINGLE_LHC, 'ZBP_DM_PROJECT', 'lhc_project~approve_project', '    DATA(y) = 99.');
    expect(result.success).toBe(true);
    expect(result.newSource).toContain('CLASS lhc_project IMPLEMENTATION.');
    expect(result.newSource).toContain('METHOD get_instance_authorizations');
    expect(result.newSource).toContain('DATA(y) = 99.');
    expect(result.newSource).not.toContain('DATA(x) = 1.');
    expect(result.newSource).toContain('ENDCLASS.');
  });

  it('accepts full block with trailing ENDMETHOD comment for qualified local-class specifier', () => {
    const replacement = `  METHOD approve_project.\n    DATA(y) = 42.\n  ENDMETHOD.                    " approve_project`;
    const result = spliceMethod(CCIMP_MULTI_LHC, 'ZBP_DM_PROJECT', 'lhc_project~approve_project', replacement);
    expect(result.success, result.error).toBe(true);
    expect(result.newSource).toContain(replacement);
    expect(result.newSource).not.toContain('METHOD approve_project.\n  METHOD approve_project.');
    expect(result.newSource).toContain("WRITE 'task'");
  });
});

// ─── Every implementation is identified, or nothing is ──────────────

/** Two local classes implementing `run`; only the second one varies. */
function twoClasses(methodHeader: string, classHeader = 'CLASS lcl_b IMPLEMENTATION.', body = '    WRITE 2.'): string {
  return `CLASS lcl_a IMPLEMENTATION.
  METHOD run.
    WRITE 1.
  ENDMETHOD.
ENDCLASS. "lcl_a
${classHeader}
${methodHeader}
${body}
  ENDMETHOD.
ENDCLASS.`;
}

describe('method identification across header layouts', () => {
  const amdp = 'BY DATABASE PROCEDURE FOR HDB LANGUAGE SQLSCRIPT';
  it.each([
    ['name on the next line', twoClasses('  METHOD\n    run.')],
    ['comments and pragma before the name', twoClasses('  METHOD " run of lcl_b\n* lcl_b\n    ##NEEDED\n    run.')],
    ['period on the next line', twoClasses('  METHOD run\n  .')],
    ['escaped names', twoClasses('  METHOD !run.', 'CLASS !lcl_b IMPLEMENTATION.')],
    ['chained colon', twoClasses('  METHOD: run.')],
    ['AMDP header', twoClasses(`  METHOD run ${amdp}.`)],
    ['class header across lines', twoClasses('  METHOD run.', 'CLASS\n  lcl_b\n  IMPLEMENTATION. "lcl_b')],
    ['namespaced class', twoClasses('  METHOD\n    run.', 'CLASS /foo/cl_b IMPLEMENTATION.'), '/foo/cl_b'],
  ])('lists, reads and edits the right class: %s', (_label, source, owner = 'lcl_b') => {
    const listing = listMethods(source, 'ZCL_C');
    expect(listing.methods.map((m) => `${m.containingClass}~${m.name}`)).toEqual(['lcl_a~run', `${owner}~run`]);
    for (const bare of [extractMethod(source, 'ZCL_C', 'run'), spliceMethod(source, 'ZCL_C', 'run', '    WRITE 9.')])
      expect(bare.error).toContain('Ambiguous method name "run"');
    expect(extractMethod(source, 'ZCL_C', `${owner}~run`).bodySource).toContain('WRITE 2.');
    const edited = spliceMethod(source, 'ZCL_C', `${owner}~run`, '    WRITE 9.');
    expect(edited.newSource, edited.error).toBe(source.replace('WRITE 2.', 'WRITE 9.'));
  });

  it('refuses an interface method of several local classes until it is qualified', () => {
    const source = twoClasses('  METHOD !zif_x~run.').replace('METHOD run.', 'METHOD zif_x~run.');
    for (const result of [
      extractMethod(source, 'ZCL_C', 'zif_x~run'),
      spliceMethod(source, 'ZCL_C', 'zif_x~run', '    WRITE 9.'),
    ])
      expect(result.error).toContain('Use a qualified name like "lcl_a~zif_x~run"');
    expect(extractMethod(source, 'ZCL_C', 'run').error).toContain('lcl_a~zif_x~run, lcl_b~zif_x~run');
    expect(spliceMethod(source, 'ZCL_C', 'lcl_b~zif_x~run', '    WRITE 9.').newSource).toBe(
      source.replace('WRITE 2.', 'WRITE 9.'),
    );
  });

  it('refuses a name that is implemented twice or only declared', () => {
    const twice = 'CLASS lcl_a IMPLEMENTATION.\n  METHOD run.\n  ENDMETHOD.\n  METHOD run.\n  ENDMETHOD.\nENDCLASS.';
    expect(spliceMethod(twice, 'ZCL_C', 'run', '    WRITE 9.').error).toContain('Ambiguous method name "run"');
    const declared = `CLASS lcl_a DEFINITION.\n  PUBLIC SECTION.\n    METHODS run.\nENDCLASS.\n${twice.replaceAll('METHOD run', 'METHOD zif_x~run')}`;
    expect(spliceMethod(declared, 'ZCL_C', 'run', '    WRITE 9.').error).toContain(
      'declared without an implementation',
    );
  });

  it('takes signature and visibility from the declaration in the same class', () => {
    const source = `CLASS lcl_a DEFINITION DEFERRED.
INTERFACE lif.
  METHODS other.
ENDINTERFACE.
CLASS lcl_a DEFINITION.
  PRIVATE SECTION.
    CLASS-METHODS: !run IMPORTING a TYPE i, stop.
ENDCLASS.
CLASS lcl_b DEFINITION.
  PROTECTED SECTION.
    METHODS: run REDEFINITION,
      method ABSTRACT.
ENDCLASS.
${twoClasses('  METHOD run.')}
CLASS lcl_c IMPLEMENTATION.
  METHOD zif_x~go.
  ENDMETHOD.
ENDCLASS.`;
    expect(listMethods(source, 'ZCL_C').methods).toMatchObject([
      { name: 'zif_x~go', containingClass: 'lcl_c', visibility: 'public', isInterfaceMethod: true },
      { name: 'method', visibility: 'protected', startLine: 0 },
      { name: 'run', containingClass: 'lcl_b', visibility: 'protected', isRedefinition: true, startLine: 20 },
      { name: 'run', containingClass: 'lcl_a', visibility: 'private', isRedefinition: false, startLine: 15 },
      { name: 'stop', visibility: 'private', startLine: 0 }, // Declared, but not implemented here.
    ]);
    expect(extractMethod(source, 'ZCL_C', 'stop').error).toContain(
      'Method "stop" is declared without an implementation',
    );
    const block = '  METHOD !run.\n    WRITE 9.\n  ENDMETHOD.';
    expect(spliceMethod(source, 'ZCL_C', 'lcl_a~!run', block).newSource).toBe(
      source.replace('  METHOD run.\n    WRITE 1.\n  ENDMETHOD.', block),
    );
  });

  it.each(['ru!n', 'run!', '!!run'])('does not accept %s as a spelling of run', (name) => {
    expect(extractMethod(twoClasses('  METHOD other.'), 'ZCL_C', name).success).toBe(false);
  });

  it.each(['METHOD run', `METHOD run ${amdp}`])('lists "%s" without its period but refuses to edit it', (header) => {
    const source = twoClasses('  METHOD run.').replace('METHOD run.\n    WRITE 1.', `${header}\n    x = 1;`);
    expect(listMethods(source, 'ZCL_C').methods.map((m) => m.containingClass)).toEqual(['lcl_a', 'lcl_b']);
    expect(spliceMethod(source, 'ZCL_C', 'lcl_a~run', '    WRITE 9.').error).toContain('Cannot isolate');
  });

  it.each([
    ['missing ENDMETHOD', twoClasses('  METHOD other.\n  METHOD run.'), 7],
    ['missing ENDMETHOD after SQL', twoClasses(`  METHOD run ${amdp}.\n    x = 1;\n  METHOD: after.`), 7],
    ['second ENDMETHOD in SQL', twoClasses(`  METHOD run ${amdp}.\n    -- ENDMETHOD.\n    SELECT a FROM "t";`), 11],
    ['unclosed DEFINE', twoClasses('  METHOD run.\n  ENDMETHOD.\n  DEFINE m.\n  METHOD after.'), 12],
    ['lone "|" in EXEC SQL', twoClasses('  METHOD run.', undefined, '  EXEC SQL.\n    -- a | b\n  ENDEXEC.'), 9],
    ['missing last ENDMETHOD', 'CLASS lcl_a IMPLEMENTATION.\n  METHOD run.', 2],
    ['ENDCLASS before ENDMETHOD', 'CLASS lcl_a IMPLEMENTATION.\n  METHOD run.\nENDCLASS.\n  ENDMETHOD.', 2],
    ['ENDMETHOD without a METHOD', twoClasses('  my_macro run.'), 9],
    ['unreadable class header', twoClasses('  METHOD run.', 'CLASS lcl_b IMPLEMENTATON.'), 7],
    [
      'ENDMETHOD in an open template',
      twoClasses('  METHOD run.', undefined, '    x = |a.\n  ENDMETHOD.\n  METHOD after.\n    x = |.'),
      8,
    ],
    ['METHOD in a SORT', twoClasses('  METHOD run.', undefined, '    SORT lt BY a\n  METHOD /ns/if_x~!after ##X.'), 8],
    [
      'AMDP in a BREAK',
      twoClasses('  METHOD run.', undefined, `    BREAK a\n  METHOD: after "b. c\n* d\n  ${amdp}.`),
      8,
    ],
    ...['BREAK', 'SYSTEM-CALL', 'my_macro'].map((start): [string, string, number] => [
      `boundaries in an open template after ${start}`,
      `DEFINE my_macro.\n  x = &1.\nEND-OF-DEFINITION.
${twoClasses('  METHOD run.', undefined, `    ${start} |{ a }. ENDMETHOD. METHOD after.\n    x = |{ b }|.`)}`,
      11,
    ]),
    ['METHOD in the header of an AMDP', twoClasses(`  METHOD run ${amdp} USING t\n  METHOD !after.`), 7],
    [
      'open template in the call of a known macro',
      `DEFINE m.\n  WRITE &1.\nEND-OF-DEFINITION.\n${twoClasses('  METHOD run ##NEEDED.\n    x = |a|.').replace('WRITE 1', 'm |a { b }')}`,
      6,
    ],
    [
      'ENDMETHOD in the header of an AMDP',
      twoClasses(`  METHOD run ${amdp} USING t`, undefined, '    call "p"( );\n  ENDMETHOD.\n    x = 1;'),
      7,
    ],
    [
      'class header in a macro',
      `CLASS lcl_a IMPLEMENTATION.\n  DEFINE m.\n    CLASS lcl_b IMPLEMENTATION.\n  END-OF-DEFINITION.\n  METHOD run.\n  ENDMETHOD.`,
      3,
    ],
  ])('refuses to list, read or edit when a method cannot be identified: %s', (_label, source, line) => {
    for (const result of [
      listMethods(source, 'ZCL_C', Version.v758),
      extractMethod(source, 'ZCL_C', 'run', Version.v758),
      spliceMethod(source, 'ZCL_C', 'lcl_b~run', '    WRITE 9.', Version.v758),
    ]) {
      expect(result.success).toBe(false);
      expect(result.error).toContain(`METHOD/ENDMETHOD at line ${line}.`);
    }
  });

  it.each([
    [
      'variables',
      '    CLEAR\n      endmethod.\n    SORT lt BY class\n      a method b.\n    SORT lt BY\n      method\n      line.\n    CALL\n      METHOD lo->run.',
    ],
    [
      'macros and structures',
      '    DEFINE m.\n      method = &1.\n    END-OF-DEFINITION.\n    DATA: BEGIN OF ls,\n        method TYPE i,\n      END OF ls.',
    ],
    ['comments', '*  ENDMETHOD.\n*  METHOD old.\n"  ENDMETHOD.\n    x = 1. " ENDMETHOD. METHOD old.'],
    [
      'generated source',
      "    APPEND 'ENDMETHOD. METHOD old.' TO lt.\n    x = |METHOD old. { y } ENDMETHOD.|.\n    my_macro 'ENDMETHOD.' lv_endmethod endmethods.",
    ],
    ['native SQL', '    EXEC SQL.\n      select a,\n        method into :b, :c from t\n    ENDEXEC.'],
    // Times out if every part of the statement searches all of its lines.
    ['a long chained statement', `    WRITE: a,${'\n'.repeat(400_000)}a${',a'.repeat(5_000)}.`],
  ])('does not mistake %s for a boundary', (_label, body) => {
    const source = `CLASS lcl_a IMPLEMENTATION.\n  METHOD run.\n${body}\n  ENDMETHOD.\n  METHOD after.\n  ENDMETHOD.\nENDCLASS.`;
    expect(listMethods(source, 'ZCL_C', Version.v758).methods.map((m) => m.name)).toEqual(['after', 'run']);
    const edited = spliceMethod(source, 'ZCL_C', 'run', '    WRITE 9.', Version.v758);
    expect(edited.newSource, edited.error).toBe(source.replace(body, () => '    WRITE 9.'));
  });

  it.each([
    ['a lone "|"', '    -- a | b', '\n  ENDMETHOD.\n" ENDMETHOD.'],
    ['a full-line comment', '* old ENDMETHOD.\n    x = 1;', '\n  ENDMETHOD.'],
    ['a literal', "    x = 'ENDMETHOD.';", '\n  ENDMETHOD.'],
    ['an ENDMETHOD on the same line', "    SELECT t.method, 'a' FROM t;", ' ENDMETHOD.'],
    ['an ENDMETHOD without its period', '    SELECT t.method FROM t;', ' ENDMETHOD\n  .'],
  ])('is not misled by %s in the SQL of an AMDP', (_label, sql, end) => {
    // abaplint reads everything from the lone "|" to this template as one text.
    const next = `${end}\n  METHOD next.\n    x = |a{ b }|.`;
    const header = `  METHOD run ${amdp} " Reads t. Fast.\n* Reads t. Fast.\n    USING t.`;
    const source = twoClasses(header, undefined, `${sql}${next}`);
    expect(listMethods(source, 'ZCL_C').methods.map((m) => m.name)).toEqual(['next', 'run', 'run']);
    const edited = spliceMethod(source, 'ZCL_C', 'lcl_b~run', '    y = 2;');
    expect(edited.newSource, edited.error).toBe(source.replace(sql + end, () => `    y = 2;\n  ${end.trim()}`));
  });

  it('reads the ABAP after the ENDMETHOD of an AMDP on the same line', () => {
    const sql = '    x = 1; ENDMETHOD. ENDCLASS. CLASS lcl_b IMPLEMENTATION.';
    const source = `CLASS lcl_a IMPLEMENTATION.\n  METHOD run ${amdp}.\n${sql}\n  METHOD after.\n  ENDMETHOD.\nENDCLASS.`;
    const { methods } = listMethods(source, 'ZCL_C');
    expect(methods.map((m) => `${m.containingClass}~${m.name}`)).toEqual(['lcl_b~after', 'lcl_a~run']);
  });

  it('checks the new body of an AMDP as SQL', () => {
    const edit = (sql: string) => spliceMethod(twoClasses(`  METHOD run ${amdp}.`), 'ZCL_C', 'lcl_b~run', sql);
    expect(edit('* old ENDMETHOD.\n    x = SELECT t.method FROM t;').success).toBe(true);
    expect(edit('    x = SELECT "A" FROM t; ENDMETHOD. METHOD extra.').error).toContain('must be either a method body');
  });
});
