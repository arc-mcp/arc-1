import { Config, Version } from '@abaplint/core';
import { describe, expect, it } from 'vitest';
import { buildLintConfig } from '../../../src/lint/config-builder.js';
import { detectFilename, lintAbapSource, validateBeforeWrite } from '../../../src/lint/lint.js';

describe('ABAP Lint', () => {
  describe('lintAbapSource', () => {
    it('returns issues for code with problems', () => {
      const source = `REPORT ztest.
DATA lv_unused TYPE string.
WRITE: / 'Hello'.`;
      const results = lintAbapSource(source, 'ztest.prog.abap');
      // Should find at least some issues (naming, unused var, etc.)
      expect(Array.isArray(results)).toBe(true);
    });

    it('returns result objects with correct shape', () => {
      const source = "REPORT ztest.\nWRITE: / 'Hello'.";
      const results = lintAbapSource(source, 'ztest.prog.abap');
      for (const r of results) {
        expect(r).toHaveProperty('rule');
        expect(r).toHaveProperty('message');
        expect(r).toHaveProperty('line');
        expect(r).toHaveProperty('column');
        expect(r).toHaveProperty('severity');
        expect(['error', 'warning', 'info']).toContain(r.severity);
      }
    });

    it('handles empty source', () => {
      const results = lintAbapSource('', 'empty.prog.abap');
      expect(Array.isArray(results)).toBe(true);
    });

    it('handles class source', () => {
      const source = `CLASS zcl_test DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS test_method.
ENDCLASS.

CLASS zcl_test IMPLEMENTATION.
  METHOD test_method.
  ENDMETHOD.
ENDCLASS.`;
      const results = lintAbapSource(source, 'zcl_test.clas.abap');
      expect(Array.isArray(results)).toBe(true);
    });
  });

  describe('detectFilename', () => {
    // GHSA-hrhw-6v33-2268: abaplint compiles a function group's name into a regex (check_text_elements).
    it.each([
      ['a quantified group', `$|()|(a+)+c|${'a'.repeat(40)}b`],
      ['an escaped "?"', `$|${'a%3F'.repeat(40)}${'a'.repeat(40)}c|${'a'.repeat(40)}b`],
    ])('lints a function group whose name holds %s without backtracking', (_label, name) => {
      const source = 'FUNCTION zfoo.\n  WRITE TEXT-001.\nENDFUNCTION.\n';
      const config = buildLintConfig({ ruleOverrides: { check_text_elements: true } });
      const rules = lintAbapSource(source, detectFilename(source, name), config).map((issue) => issue.rule);
      expect(rules).toContain('check_text_elements');
    });

    it('keeps namespaces and paths in the name', () => {
      expect(detectFilename('CLASS a DEFINITION.', 'src/(ABC)ZCL_X')).toBe('src/(abc)zcl_x.clas.abap');
      expect(detectFilename('CLASS a DEFINITION.', '/ABC/CL_X')).toBe('/abc/cl_x.clas.abap');
      expect(detectFilename('CLASS a DEFINITION.', '%23abc%23cl_x')).toBe('%23abc%23cl_x.clas.abap');
    });

    it('detects REPORT as .prog.abap', () => {
      expect(detectFilename('REPORT ztest.', 'ZTEST')).toBe('ztest.prog.abap');
    });

    it('detects CLASS as .clas.abap', () => {
      expect(detectFilename('CLASS zcl_test DEFINITION.', 'ZCL_TEST')).toBe('zcl_test.clas.abap');
    });

    it('detects INTERFACE as .intf.abap', () => {
      expect(detectFilename('INTERFACE zif_test PUBLIC.', 'ZIF_TEST')).toBe('zif_test.intf.abap');
    });

    it('detects FUNCTION-POOL as .fugr.abap', () => {
      expect(detectFilename('FUNCTION-POOL zutils.', 'ZUTILS')).toBe('zutils.fugr.abap');
    });

    it('detects CDS (DEFINE VIEW) as .ddls.asddls', () => {
      expect(detectFilename('define view entity Z_TEST as select from mara', 'Z_TEST')).toBe('z_test.ddls.asddls');
    });

    it('detects legacy CDS view extensions as .ddls.asddls', () => {
      expect(detectFilename('extend view Z_BASE with Z_EXT { field }', 'Z_EXT')).toBe('z_ext.ddls.asddls');
    });

    it('detects annotation-free CDS view entity extensions as .ddls.asddls', () => {
      expect(detectFilename('extend view entity Z_BASE with { field }', 'Z_EXT')).toBe('z_ext.ddls.asddls');
    });

    it('detects CDS with annotation as .ddls.asddls', () => {
      expect(detectFilename('@AbapCatalog.viewEnhancementCategory: [#NONE]\ndefine view', 'Z_TEST')).toBe(
        'z_test.ddls.asddls',
      );
    });

    it('detects BDEF as .bdef.asbdef', () => {
      expect(detectFilename('managed implementation in class zbp_test', 'Z_TEST')).toBe('z_test.bdef.asbdef');
    });

    it('detects BDEF projection as .bdef.asbdef', () => {
      expect(detectFilename('projection;\ndefine behavior for ZC_TRAVEL', 'ZC_TRAVEL')).toBe('zc_travel.bdef.asbdef');
    });

    it('detects SRVD (define service) as .srvd.asrvd', () => {
      expect(
        detectFilename(
          "@EndUserText.label: 'My Service'\ndefine service ZSD_TRAVEL {\n  expose ZI_TRAVEL;\n}",
          'ZSD_TRAVEL',
        ),
      ).toBe('zsd_travel.srvd.asrvd');
    });

    it('detects SRVD without annotation as .srvd.asrvd', () => {
      expect(detectFilename('define service ZSD_TRAVEL {\n  expose ZI_TRAVEL;\n}', 'ZSD_TRAVEL')).toBe(
        'zsd_travel.srvd.asrvd',
      );
    });

    it('detects TABL (define table) as .tabl.astabl', () => {
      expect(
        detectFilename(
          "@EndUserText.label: 'Test'\n@AbapCatalog.tableCategory: #TRANSPARENT\ndefine table ztable {\n  key f1 : abap.char(10);\n}",
          'ZTABLE',
        ),
      ).toBe('ztable.tabl.astabl');
    });

    it('detects DDLX (annotate view) as .ddlx.asddlx', () => {
      expect(
        detectFilename(
          '@Metadata.layer: #CUSTOMER\nannotate view ZI_TRAVEL with {\n  @UI.lineItem: [{ position: 10 }]\n  TravelId;\n}',
          'ZI_TRAVEL',
        ),
      ).toBe('zi_travel.ddlx.asddlx');
    });

    it('detects DDLX (annotate entity) as .ddlx.asddlx', () => {
      expect(detectFilename('annotate entity ZI_TRAVEL with {\n  TravelId;\n}', 'ZI_TRAVEL')).toBe(
        'zi_travel.ddlx.asddlx',
      );
    });

    it('detects CDS root view as .ddls.asddls', () => {
      expect(detectFilename('define root view entity ZR_TRAVEL as select from ztravel { key id }', 'ZR_TRAVEL')).toBe(
        'zr_travel.ddls.asddls',
      );
    });

    it.each([
      [
        'a block-comment header',
        "/****\n* Header\n****/\n@EndUserText.label: 'x'\ndefine view entity ZX as select from t { key a }",
      ],
      ['a line-comment header', "// Header\n@EndUserText.label: 'x'\ndefine view entity ZX as select from t { key a }"],
      [
        'an obsolete -- comment header',
        "-- Header\n@EndUserText.label: 'x'\ndefine view entity ZX as select from t { key a }",
      ],
      [
        'a comment between annotations',
        "@EndUserText.label: 'x'\n// note\ndefine custom entity ZX { key a : abap.char(1); }",
      ],
      ['define custom entity', 'define custom entity ZX { key a : abap.char(1); }'],
      ['define root custom entity', 'define root custom entity ZX { key a : abap.char(1); }'],
      ['define abstract entity', 'define abstract entity ZX { a : abap.char(1); }'],
      [
        'define transient view entity',
        'define transient view entity ZX provider contract analytical_query as projection on ZY { a }',
      ],
      [
        'define hierarchy',
        'define hierarchy ZX as parent child hierarchy( source ZY child to parent association _p ) { a }',
      ],
      [
        'define table function',
        'define table function ZX returns { key a : abap.char(1); } implemented by method zcl_x=>m;',
      ],
      ['extend custom entity', 'extend custom entity ZY with { b : abap.char(1); }'],
      ['extend abstract entity', 'extend abstract entity ZY with { b : abap.char(1); }'],
    ])('detects CDS with %s as .ddls.asddls', (_label, source) => {
      expect(detectFilename(source, 'ZX')).toBe('zx.ddls.asddls');
    });

    it('keeps define table (without function) as .tabl.astabl', () => {
      expect(detectFilename('define table ztable { key f1 : abap.char(10); }', 'ZTABLE')).toBe('ztable.tabl.astabl');
    });

    it('still strips ABAP comment lines before a CLASS header', () => {
      expect(detectFilename('* header\n"! doc\nCLASS zcl_x DEFINITION.', 'ZCL_X')).toBe('zcl_x.clas.abap');
    });

    it('defaults to .clas.abap for unknown', () => {
      expect(detectFilename('DATA lv_test TYPE string.', 'UNKNOWN')).toBe('unknown.clas.abap');
    });
  });

  describe('CDS Lint', () => {
    it('detects and validates a raw table function instead of silently skipping it as TABL', () => {
      const source = `/* header */
@EndUserText.label: 'Table function'
// comment after annotation
define table function Z_TEST returns { key f1 : abap.char(10); } implemented by method zcl_x=>m;`;
      const filename = detectFilename(source, 'Z_TEST');
      const options = { systemType: 'onprem' as const, abapRelease: '758' };
      expect(filename).toBe('z_test.ddls.asddls');
      expect(validateBeforeWrite(source, filename, options).pass).toBe(true);
      const invalid = validateBeforeWrite(source.replace('f1 :', 'f1 INVALID :'), filename, options);
      expect(invalid.pass).toBe(false);
      expect(invalid.errors.some((issue) => issue.rule === 'cds_parser_error')).toBe(true);
    });

    it('returns no cds_parser_error for valid CDS view', () => {
      const source = `define view entity ZI_TEST as select from ztable {
  key field1,
  field2
}`;
      const results = lintAbapSource(source, 'zi_test.ddls.asddls');
      const parserErrors = results.filter((r) => r.rule === 'cds_parser_error');
      expect(parserErrors).toHaveLength(0);
    });

    it.each([
      ['legacy view extension', 'extend view Z_BASE with Z_EXT { field }'],
      ['view entity extension', 'extend view entity Z_BASE with { field }'],
    ])('pre-write validation treats a %s as DDLS rather than ABAP class source', (_label, source) => {
      const filename = detectFilename(source, 'Z_EXT');
      const result = validateBeforeWrite(source, filename, { systemType: 'onprem', abapRelease: '758' });

      expect(filename).toBe('z_ext.ddls.asddls');
      expect(result.errors.filter((issue) => issue.rule === 'structure' || issue.rule === 'parser_error')).toEqual([]);
    });

    it('returns cds_parser_error for invalid CDS (missing comma)', () => {
      const source = `define view entity ZI_TEST as select from ztable {
  key field1
  field2
}`;
      const results = lintAbapSource(source, 'zi_test.ddls.asddls');
      const parserErrors = results.filter((r) => r.rule === 'cds_parser_error');
      expect(parserErrors.length).toBeGreaterThan(0);
      expect(parserErrors[0].severity).toBe('error');
    });

    it('returns cds_association_name for bad association name', () => {
      const source = `define view entity ZI_TEST as select from ztable
  association [0..*] to zi_other as BadName on BadName.id = ztable.id {
  key field1
}`;
      const results = lintAbapSource(source, 'zi_test.ddls.asddls');
      const nameErrors = results.filter((r) => r.rule === 'cds_association_name');
      expect(nameErrors.length).toBeGreaterThan(0);
      expect(nameErrors[0].message).toContain('underscore');
    });

    it('returns cds_field_order for associations before key fields', () => {
      const source = `define view entity ZI_TEST as select from ztable
  association [0..*] to zi_other as _Other on _Other.id = ztable.id {
  _Other,
  key field1
}`;
      const results = lintAbapSource(source, 'zi_test.ddls.asddls');
      const orderErrors = results.filter((r) => r.rule === 'cds_field_order');
      expect(orderErrors.length).toBeGreaterThan(0);
    });

    it('returns cds_legacy_view for view without entity keyword (Cloud version)', () => {
      const source = `@AbapCatalog.sqlViewName: 'ZSQL_TEST'
define view ZI_TEST as select from ztable {
  key field1
}`;
      // cds_legacy_view only fires with Cloud version (legacy views not supported on BTP)
      const cloudConfig = Config.getDefault(Version.Cloud);
      const results = lintAbapSource(source, 'zi_test.ddls.asddls', cloudConfig);
      const legacyErrors = results.filter((r) => r.rule === 'cds_legacy_view');
      expect(legacyErrors.length).toBeGreaterThan(0);
    });

    it('reports parser errors for malformed BDEF source', () => {
      const source = 'this is not a behavior definition';
      const results = lintAbapSource(source, 'zi_test.bdef.asbdef');
      expect(results).toEqual(
        expect.arrayContaining([expect.objectContaining({ rule: 'bdef_parser_error', severity: 'error' })]),
      );
    });

    it('parses valid BDEF source while retaining missing-entity diagnostics', () => {
      const source = 'projection;\ndefine behavior for ZI_TEST { use create; }';
      const results = lintAbapSource(source, 'zi_test.bdef.asbdef');
      expect(results.some((result) => result.rule === 'bdef_parser_error')).toBe(false);
      expect(results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ rule: 'bdef_check_syntax', message: 'Entity "ZI_TEST" not found' }),
        ]),
      );
    });
  });

  describe('CDS validateBeforeWrite', () => {
    it('passes for valid CDS view', () => {
      const source = `define view entity ZI_TEST as select from ztable {
  key field1,
  field2
}`;
      const result = validateBeforeWrite(source, 'zi_test.ddls.asddls');
      expect(result.pass).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('fails for CDS view with syntax error', () => {
      const source = `define view entity ZI_TEST as select from ztable {
  key field1
  field2
}`;
      const result = validateBeforeWrite(source, 'zi_test.ddls.asddls');
      expect(result.pass).toBe(false);
      expect(result.errors.some((e) => e.rule === 'cds_parser_error')).toBe(true);
    });
  });

  describe('validateBeforeWrite — 8xx releases beyond abaplint ceiling demote parse errors', () => {
    // abaplint's grammar ceiling is v758 (ABAPLINT_MAX_RELEASE). On releases beyond it,
    // abaplint may reject newer syntax it cannot yet parse (`READ TABLE ... WHERE`, RAP
    // keywords, ...); those parse errors must NOT block the write — they are demoted to a
    // non-blocking warning and SAP-side activation becomes the definitive syntax check. On
    // supported releases (<=758) they still block, so genuine syntax errors are still caught
    // pre-write. The demote is purely release-driven (see config-builder `parserSeverity`),
    // so the CDS case is exercised with an invalid DDL snippet that abaplint reliably reports
    // as a cds_parser_error regardless of grammar version (newer abaplint now parses valid
    // constructs like `define table entity` that older grammars rejected).
    const invalidCds = `define view entity ZTE_TEST as select from spfli {
  key carrid,
  connid :
}`;
    const readTableWhere = `CLASS zcl_t DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS m.
ENDCLASS.
CLASS zcl_t IMPLEMENTATION.
  METHOD m.
    DATA itab TYPE TABLE OF i.
    READ TABLE itab INTO DATA(x) WHERE table_line > 2.
  ENDMETHOD.
ENDCLASS.`;

    it('does NOT block a CDS parse error on release 816 (cds_parser_error demoted to warning)', () => {
      const result = validateBeforeWrite(invalidCds, 'zte_test.ddls.asddls', {
        abapRelease: '816',
        systemType: 'onprem',
      });
      expect(result.pass).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.warnings.find((w) => w.rule === 'cds_parser_error')?.severity).toBe('warning');
    });

    it('still blocks a CDS parse error on a supported release (758)', () => {
      const result = validateBeforeWrite(invalidCds, 'zte_test.ddls.asddls', {
        abapRelease: '758',
        systemType: 'onprem',
      });
      expect(result.pass).toBe(false);
      expect(result.errors.some((e) => e.rule === 'cds_parser_error')).toBe(true);
    });

    it('does NOT block new ABAP syntax (READ TABLE ... WHERE) on release 816', () => {
      const result = validateBeforeWrite(readTableWhere, 'zcl_t.clas.abap', {
        abapRelease: '816',
        systemType: 'onprem',
      });
      expect(result.pass).toBe(true);
      expect(result.warnings.some((w) => w.rule === 'parser_error')).toBe(true);
    });

    it('still blocks an ABAP parser error on a supported release (758)', () => {
      const result = validateBeforeWrite(readTableWhere, 'zcl_t.clas.abap', {
        abapRelease: '758',
        systemType: 'onprem',
      });
      expect(result.pass).toBe(false);
      expect(result.errors.some((e) => e.rule === 'parser_error')).toBe(true);
    });

    it('standalone lint (buildLintConfig) demotes parser_error to warning on 816', () => {
      const cfg = buildLintConfig({ abapRelease: '816', systemType: 'onprem' });
      const parserIssue = lintAbapSource(readTableWhere, 'zcl_t.clas.abap', cfg).find((x) => x.rule === 'parser_error');
      expect(parserIssue?.severity).toBe('warning');
    });

    it('standalone lint keeps parser_error as error on a supported release (758)', () => {
      const cfg = buildLintConfig({ abapRelease: '758', systemType: 'onprem' });
      const parserIssue = lintAbapSource(readTableWhere, 'zcl_t.clas.abap', cfg).find((x) => x.rule === 'parser_error');
      expect(parserIssue?.severity).toBe('error');
    });
  });

  describe('validateBeforeWrite — ARC-1 pre-write hints (TABL draft admin include)', () => {
    it('appends arc1-tabl-draft-admin-include warning for bare include in TABL source', () => {
      const source = `@EndUserText.label : 'Draft'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
@AbapCatalog.tableCategory : #TRANSPARENT
@AbapCatalog.deliveryClass : #A
@AbapCatalog.dataMaintenance : #ALLOWED
define table zdraft_t {
  key client : abap.clnt not null;
  key id : abap.char(10) not null;
  include sych_bdl_draft_admin_inc;
}`;
      const result = validateBeforeWrite(source, 'zdraft_t.tabl.astabl');
      // Hints are advisory — write still passes as long as abaplint has no errors
      expect(result.pass).toBe(true);
      const hints = result.warnings.filter((w) => w.rule === 'arc1-tabl-draft-admin-include');
      expect(hints).toHaveLength(1);
      expect(hints[0].severity).toBe('warning');
      expect(hints[0].message).toContain('"%admin"');
    });

    it('does NOT emit hint for canonical %admin form in TABL', () => {
      const source = `@EndUserText.label : 'Draft'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
@AbapCatalog.tableCategory : #TRANSPARENT
@AbapCatalog.deliveryClass : #A
@AbapCatalog.dataMaintenance : #ALLOWED
define table zdraft_t {
  key client : abap.clnt not null;
  key id : abap.char(10) not null;
  "%admin" : include sych_bdl_draft_admin_inc;
}`;
      const result = validateBeforeWrite(source, 'zdraft_t.tabl.astabl');
      const hints = result.warnings.filter((w) => w.rule === 'arc1-tabl-draft-admin-include');
      expect(hints).toHaveLength(0);
    });

    it('does NOT emit hint for TABL with no draft admin include', () => {
      const source = `@EndUserText.label : 'Test'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
@AbapCatalog.tableCategory : #TRANSPARENT
@AbapCatalog.deliveryClass : #A
@AbapCatalog.dataMaintenance : #ALLOWED
define table z_simple {
  key client : abap.clnt not null;
  key id : abap.char(10) not null;
  data : abap.char(255);
}`;
      const result = validateBeforeWrite(source, 'z_simple.tabl.astabl');
      const hints = result.warnings.filter((w) => w.rule === 'arc1-tabl-draft-admin-include');
      expect(hints).toHaveLength(0);
    });

    it('does NOT emit TABL hint when filename is non-TABL even if source contains the include text', () => {
      // ABAP source containing the literal include text in a comment.
      // Filename gating must prevent the TABL hint from firing on PROG/CLAS/etc.
      const source = `REPORT z_test.

* This program documents how to add include sych_bdl_draft_admin_inc; to a draft table.
WRITE: 'Hello'.`;
      const result = validateBeforeWrite(source, 'z_test.prog.abap');
      const hints = result.warnings.filter((w) => w.rule === 'arc1-tabl-draft-admin-include');
      expect(hints).toHaveLength(0);
    });
  });
});
