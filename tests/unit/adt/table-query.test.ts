import { describe, expect, it } from 'vitest';
import { buildTableQuerySql } from '../../../src/adt/client.js';
import { exactSqlIdentifier, fitFreestyleSqlLines } from '../../../src/adt/table-query.js';

describe('fitFreestyleSqlLines', () => {
  it.each(['SELECT * FROM t000', 'SELECT mandt\r\nFROM t000', `${'x'.repeat(255)}\r\n`])(
    'preserves already-fitting input: %s',
    (sql) => {
      expect(fitFreestyleSqlLines(sql)).toBe(sql);
    },
  );

  it('normalizes short LF input, existing CRLF and inserted wraps to CRLF (#955)', () => {
    const sql =
      "SELECT tabname, fieldname, position FROM dd03l WHERE tabname = 'T000' AND as4local = 'A' AND as4vers\n= '0000' AND fieldname <> 'Z01' AND fieldname <> 'Z02' AND fieldname <> 'Q' AND fieldname = 'MANDT'";
    expect(sql).toHaveLength(200);
    expect(fitFreestyleSqlLines(sql)).toBe(sql.replaceAll('\n', '\r\n'));
    const long = `SELECT mandt FROM t000 WHERE ${Array(30).fill("mandt <> '999'").join(' AND ')}\r\n`;
    const fitted = fitFreestyleSqlLines(long);
    expect(fitted).not.toMatch(/(?<!\r)\n/);
    expect(fitted.endsWith('\r\n')).toBe(true);
    expect(fitFreestyleSqlLines(fitted)).toBe(fitted);
  });

  it('keeps a long statement intact while fitting every physical line', () => {
    const sql = `SELECT mandt FROM t000 WHERE ${Array(30).fill("mandt <> '999'").join(' AND ')}`;
    const result = fitFreestyleSqlLines(sql);
    expect(result).toContain('\r\n');
    expect(result.replaceAll('\r\n', ' ')).toBe(sql);
    expect(result.split('\r\n').every((line) => line.length <= 255)).toBe(true);
  });

  it.each(["'", '`'])('preserves spaces and doubled %s delimiters inside literals', (quote) => {
    const literal = quote + `a ${quote}${quote} b " | * `.repeat(12) + quote;
    const sql = `SELECT mandt FROM t000 WHERE mtext = ${literal} OR mtext = ${literal}`;
    const result = fitFreestyleSqlLines(sql);
    expect(result.split(literal)).toHaveLength(3);
    expect(result.replaceAll('\r\n', ' ')).toBe(sql);
    expect(result.split('\r\n').every((line) => line.length <= 255)).toBe(true);
  });

  it.each([
    ["'", 254],
    ["'", 255],
    ["'", 256],
    ['`', 254],
    ['`', 255],
    ['`', 256],
  ] as const)('preserves a doubled %s delimiter starting at column %i', (quote, column) => {
    const prefix = 'SELECT mandt FROM t000 WHERE mtext = ';
    const literal = `${quote}${'x'.repeat(column - prefix.length - 2)}${quote}${quote} y z${quote}`;
    const sql = `${prefix}${literal} OR mtext = ${literal}`;
    const result = fitFreestyleSqlLines(sql);
    expect(result.split(literal)).toHaveLength(3);
    expect(result.replaceAll('\r\n', ' ')).toBe(sql);
    expect(result.split('\r\n').every((line) => line.length <= 255)).toBe(true);
  });

  it('preserves a short inline comment and its CRLF boundary when wrapping the preceding SQL', () => {
    const commentAndNextLine = "\" keep this comment\r\nWHERE mandt <> '999'";
    const sql = `SELECT ${'mandt, '.repeat(35)}mandt FROM t000 ${commentAndNextLine}`;
    const result = fitFreestyleSqlLines(sql);
    expect(result).toContain(commentAndNextLine);
    expect(
      result
        .replaceAll('\r\n', '\n')
        .split('\n')
        .every((line) => line.length <= 255),
    ).toBe(true);
  });

  it('allows a break at exactly 255 without creating a column-one star comment', () => {
    const sql = `SELECT ${' '.repeat(248)}* FROM t000`;
    const result = fitFreestyleSqlLines(sql);
    expect(result.replaceAll('\r\n', ' ')).toBe(sql);
    expect(result.split('\r\n').every((line) => line.length <= 255 && !line.startsWith('*'))).toBe(true);
    expect(fitFreestyleSqlLines(`${'x'.repeat(255)} FROM t000`)).toBe(`${'x'.repeat(255)}\r\nFROM t000`);
  });

  it('wraps at tabs without changing the surrounding tokens', () => {
    expect(fitFreestyleSqlLines(`${'x'.repeat(255)}\tFROM t000`)).toBe(`${'x'.repeat(255)}\r\nFROM t000`);
  });

  it('keeps a source identifier intact when it crosses character 255', () => {
    const prefix = 'SELECT field FROM ';
    const sql = `${prefix}${' '.repeat(250 - prefix.length)}zexample_table`;
    const result = fitFreestyleSqlLines(sql);
    expect(result).toContain('zexample_table');
    expect(result.replaceAll('\r\n', ' ')).toBe(sql);
    expect(result.split('\r\n').every((line) => line.length <= 255)).toBe(true);
  });

  it.each([
    'x'.repeat(256),
    ` ${'x'.repeat(255)}`, // A break at the segment start would create an empty line.
    `SELECT '${'x '.repeat(130)}' FROM t000`,
    `SELECT \`${'x '.repeat(130)}\` FROM t000`,
    `SELECT mandt FROM t000 "${'comment '.repeat(40)}`,
    `*${'comment '.repeat(40)}`,
    `SELECT |${'template '.repeat(40)}| FROM t000`,
  ])('refuses an unsplittable token, literal, comment or template', (sql) => {
    expect(() => fitFreestyleSqlLines(sql)).toThrow('Cannot fit freestyle SQL');
  });
});

describe('buildTableQuerySql', () => {
  it.each(['IN', 'NOT IN'])('refuses unqualified space-preserving expressions in %s lists', (op) => {
    const where = [{ field: 'TDNAME', op, value: 'A  B,C' }];
    expect(buildTableQuerySql('STXH', ['TDNAME'], where)).toContain(`${op} ('A  B', 'C')`);
    expect(() => buildTableQuerySql('STXH', ['TDNAME'], where, true)).toThrow('does not support IN lists');
  });
  it('preserves repeated literal spaces only with the internal compatibility opt-in', () => {
    const where = [{ field: 'TDNAME', op: '=', value: "  A'B  C" }];
    expect(buildTableQuerySql('STXH', ['TDNAME'], where)).toContain("TDNAME = '  A''B  C'");
    expect(buildTableQuerySql('STXH', ['TDNAME'], where, true)).toContain(
      "TDNAME = concat_with_space( concat_with_space( ' ', 'A''B', 2 ), 'C', 2 )",
    );
  });

  it('treats prefix wildcard and escape characters literally', () => {
    expect(buildTableQuerySql('STXH', ['TDNAME'], [{ field: 'TDNAME', op: 'STARTS_WITH', value: "Z_%#'" }])).toBe(
      "SELECT TDNAME FROM STXH WHERE TDNAME LIKE 'Z#_#%##''%' ESCAPE '#'",
    );
  });

  it('uses a length-guarded slice for repeated-space prefixes without a LIKE expression', () => {
    expect(buildTableQuerySql('STXH', ['TDNAME'], [{ field: 'TDNAME', op: 'STARTS_WITH', value: "A'  " }], true)).toBe(
      "SELECT TDNAME FROM STXH WHERE ( left( TDNAME, 4 ) = concat_with_space( 'A''', ' ', 2 ) AND length( TDNAME ) >= 4 )",
    );
  });

  // ─── Basic SELECT ──────────────────────────────────────────────────

  it('builds SELECT * with no options', () => {
    expect(buildTableQuerySql('MSEG')).toBe('SELECT * FROM MSEG');
  });

  it('uppercases the table name', () => {
    expect(buildTableQuerySql('mseg')).toBe('SELECT * FROM MSEG');
  });

  it('selects specific columns', () => {
    expect(buildTableQuerySql('MSEG', ['MATNR', 'BWART', 'BUDAT_MKPF'])).toBe(
      'SELECT MATNR, BWART, BUDAT_MKPF FROM MSEG',
    );
  });

  // ─── WHERE conditions ──────────────────────────────────────────────

  it('adds a single WHERE condition', () => {
    expect(buildTableQuerySql('T000', undefined, [{ field: 'MANDT', op: '=', value: '100' }])).toBe(
      "SELECT * FROM T000 WHERE MANDT = '100'",
    );
  });

  it('ANDs multiple WHERE conditions', () => {
    const sql = buildTableQuerySql('MSEG', undefined, [
      { field: 'MATNR', op: '=', value: '300006888' },
      { field: 'BWART', op: '=', value: '262' },
      { field: 'BUDAT_MKPF', op: '>=', value: '20250101' },
    ]);
    expect(sql).toBe("SELECT * FROM MSEG WHERE MATNR = '300006888' AND BWART = '262' AND BUDAT_MKPF >= '20250101'");
  });

  it('handles <> and legacy != inequality operators', () => {
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MTART', op: '<>', value: 'ZRAW' }])).toBe(
      "SELECT * FROM MARA WHERE MTART <> 'ZRAW'",
    );
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MTART', op: '!=', value: 'ZRAW' }])).toBe(
      "SELECT * FROM MARA WHERE MTART != 'ZRAW'",
    );
  });

  it('handles LIKE operator', () => {
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MATNR', op: 'LIKE', value: 'Z%' }])).toBe(
      "SELECT * FROM MARA WHERE MATNR LIKE 'Z%'",
    );
  });

  it('handles NOT LIKE operator', () => {
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MATNR', op: 'NOT LIKE', value: 'Z%' }])).toBe(
      "SELECT * FROM MARA WHERE MATNR NOT LIKE 'Z%'",
    );
  });

  it('handles IS NULL operator (no value)', () => {
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MBRSH', op: 'IS NULL' }])).toBe(
      'SELECT * FROM MARA WHERE MBRSH IS NULL',
    );
  });

  it('handles IS NOT NULL operator', () => {
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MBRSH', op: 'IS NOT NULL' }])).toBe(
      'SELECT * FROM MARA WHERE MBRSH IS NOT NULL',
    );
  });

  it('handles IS NULL in lowercase (normalised)', () => {
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MBRSH', op: 'is null' }])).toBe(
      'SELECT * FROM MARA WHERE MBRSH IS NULL',
    );
  });

  // ─── IN / NOT IN ───────────────────────────────────────────────────

  it('handles IN operator with comma-separated raw values', () => {
    expect(buildTableQuerySql('MSEG', undefined, [{ field: 'BWART', op: 'IN', value: '261,262' }])).toBe(
      "SELECT * FROM MSEG WHERE BWART IN ('261', '262')",
    );
  });

  it('handles IN with parenthesised value for convenience', () => {
    expect(buildTableQuerySql('MSEG', undefined, [{ field: 'BWART', op: 'IN', value: '(261,262)' }])).toBe(
      "SELECT * FROM MSEG WHERE BWART IN ('261', '262')",
    );
  });

  it('handles NOT IN operator', () => {
    expect(buildTableQuerySql('MSEG', undefined, [{ field: 'BWART', op: 'NOT IN', value: '101,102' }])).toBe(
      "SELECT * FROM MSEG WHERE BWART NOT IN ('101', '102')",
    );
  });

  it('escapes inner single quotes in IN values', () => {
    expect(buildTableQuerySql('MARA', undefined, [{ field: 'MAKTX', op: 'IN', value: "O'Brien,Smith" }])).toBe(
      "SELECT * FROM MARA WHERE MAKTX IN ('O''Brien', 'Smith')",
    );
  });

  // ─── IN injection prevention ───────────────────────────────────────
  // buildInList wraps every element in quotes and double-escapes inner quotes,
  // so any injected SQL becomes a harmless string literal.

  it('neutralises SQL injection attempt in IN value (becomes quoted string)', () => {
    const sql = buildTableQuerySql('USR02', undefined, [{ field: 'BNAME', op: 'IN', value: "X') OR 1=1 --" }]);
    // The entire payload is treated as one string literal — injection neutralised
    expect(sql).toBe("SELECT * FROM USR02 WHERE BNAME IN ('X'') OR 1=1 --')");
  });

  it('neutralises subquery in IN value (becomes quoted string)', () => {
    const sql = buildTableQuerySql('USR02', undefined, [
      { field: 'BNAME', op: 'IN', value: 'SELECT BCODE FROM USR02' },
    ]);
    expect(sql).toBe("SELECT * FROM USR02 WHERE BNAME IN ('SELECT BCODE FROM USR02')");
  });

  it('handles unquoted numeric literals in IN value (wrapped as strings)', () => {
    const sql = buildTableQuerySql('T000', undefined, [{ field: 'MANDT', op: 'IN', value: '100,200' }]);
    expect(sql).toBe("SELECT * FROM T000 WHERE MANDT IN ('100', '200')");
  });

  // ─── BETWEEN removed ──────────────────────────────────────────────

  it('rejects BETWEEN operator (removed for safety)', () => {
    expect(() =>
      buildTableQuerySql('MSEG', undefined, [{ field: 'BUDAT_MKPF', op: 'BETWEEN', value: '20250101 AND 20250131' }]),
    ).toThrow('operator "BETWEEN" is not allowed');
  });

  // ─── General injection prevention ─────────────────────────────────

  it('escapes single quotes in scalar values', () => {
    const sql = buildTableQuerySql('MARA', undefined, [{ field: 'MATNR', op: '=', value: "O'Brien" }]);
    expect(sql).toBe("SELECT * FROM MARA WHERE MATNR = 'O''Brien'");
  });

  // Identifiers are validated, never rewritten. Stripping used to make the authorized identity
  // differ from the executed one, so anything needing character removal is now refused outright.
  it('rejects field names containing non-identifier characters instead of stripping them', () => {
    expect(() => buildTableQuerySql('T000', undefined, [{ field: 'MANDT; DROP', op: '=', value: '100' }])).toThrow(
      /not an exact technical name/,
    );
  });

  it('rejects column names containing non-identifier characters instead of stripping them', () => {
    expect(() => buildTableQuerySql('T000', ['MANDT; DROP TABLE T000--', 'MTEXT'])).toThrow(
      /not an exact technical name/,
    );
  });

  it('never rewrites an identifier: checked identity equals executed identity', () => {
    // The old sanitiser stripped `$`, so the policy authorized USR02$ while SAP executed USR02.
    // `$` and namespace slashes are legal name characters and must now survive intact; the only
    // permitted transformation is ASCII case folding.
    expect(buildTableQuerySql('USR02$')).toBe('SELECT * FROM USR02$');
    expect(buildTableQuerySql('$tmp_view')).toBe('SELECT * FROM $TMP_VIEW');
    expect(buildTableQuerySql('/dmo/i_flight')).toBe('SELECT * FROM /DMO/I_FLIGHT');

    for (const name of ['usr02', 'USR02', '/dmo/i_flight', 'z_table_2', 'USR02$', '$tmp_view']) {
      const executed = /FROM (\S+)$/.exec(buildTableQuerySql(name))?.[1];
      expect(executed).toBe(exactSqlIdentifier(name, 'table'));
    }
  });

  // ─── Error cases ───────────────────────────────────────────────────

  it('throws on empty table name', () => {
    expect(() => buildTableQuerySql('')).toThrow(/TABLE_QUERY table name is empty/);
  });

  it('throws on a table name made only of punctuation', () => {
    expect(() => buildTableQuerySql('!!!')).toThrow(/TABLE_QUERY table name/);
    expect(() => buildTableQuerySql('___')).toThrow(/at least one ASCII letter or digit/);
  });

  it('throws on an invalid column (fail closed, no "SELECT , X")', () => {
    expect(() => buildTableQuerySql('T000', ['', 'MTEXT'])).toThrow(/TABLE_QUERY column name is empty/);
    expect(() => buildTableQuerySql('T000', ['!!!', 'MTEXT'])).toThrow(/TABLE_QUERY column name/);
  });

  it('throws on an invalid where-field (fail closed, no "WHERE  =")', () => {
    expect(() => buildTableQuerySql('T000', undefined, [{ field: '', op: '=', value: '100' }])).toThrow(
      /TABLE_QUERY field name is empty/,
    );
    expect(() => buildTableQuerySql('T000', undefined, [{ field: '@@@', op: '=', value: '1' }])).toThrow(
      /TABLE_QUERY field name/,
    );
  });

  it('throws on disallowed operator and lists portable allowed operators (preferring <> over !=)', () => {
    const expectedList =
      'Allowed operators: =, <>, <, <=, >, >=, LIKE, NOT LIKE, IN, NOT IN, IS NULL, IS NOT NULL, STARTS_WITH';
    for (const badOp of ['EQ', 'NE', 'DROP TABLE']) {
      let thrown: Error | undefined;
      try {
        buildTableQuerySql('T000', undefined, [{ field: 'MANDT', op: badOp, value: '100' }]);
      } catch (err) {
        thrown = err as Error;
      }
      expect(thrown?.message).toBe(`TABLE_QUERY: operator "${badOp}" is not allowed. ${expectedList}`);
      expect(thrown?.message).not.toContain('!=');
    }
  });

  it('throws on operator with extra spaces that normalise to allowed op', () => {
    // 'IS  NULL' (double space) normalises to 'IS  NULL' which is NOT in the set → rejected
    expect(() => buildTableQuerySql('MARA', undefined, [{ field: 'MBRSH', op: 'IS  NULL' }])).toThrow('is not allowed');
  });

  // ─── Columns + WHERE combined ─────────────────────────────────────

  it('combines columns and WHERE', () => {
    const sql = buildTableQuerySql(
      'MSEG',
      ['MATNR', 'BWART', 'BUDAT_MKPF', 'MENGE'],
      [
        { field: 'MATNR', op: '=', value: '300006888' },
        { field: 'BWART', op: '=', value: '262' },
      ],
    );
    expect(sql).toBe("SELECT MATNR, BWART, BUDAT_MKPF, MENGE FROM MSEG WHERE MATNR = '300006888' AND BWART = '262'");
  });

  // ─── Security invariant ───────────────────────────────────────────
  // Whatever the caller throws at the injectable positions, the emitted SQL must remain a
  // single, single-table SELECT: no statement break, no comment, no UNION/JOIN, no subquery.
  // This is what justifies gating TABLE_QUERY by allowDataPreview instead of allowFreeSQL.
  //
  // Hostile *values* are SAFE precisely because they are escaped into quoted literals — but the
  // literal text still contains ';', '--', 'DROP TABLE' etc. So we inspect the SQL *skeleton*
  // (literals removed): if the skeleton is clean, nothing dangerous can execute.

  it('keeps a clean single-statement SELECT skeleton for hostile input (literals stripped)', () => {
    const stripLiterals = (sql: string) => sql.replace(/'(?:[^']|'')*'/g, "''");
    const hostileValues = [
      "x' OR '1'='1",
      "'; DROP TABLE T000; --",
      'x UNION SELECT bcode FROM usr02',
      'x) UNION SELECT * FROM usr02 --',
      '/* */ ; SELECT',
    ];
    // Hostile IDENTIFIERS are now rejected outright rather than sanitised into something else.
    for (const hostileIdentifier of ['T000); DROP TABLE T000 --', 'MANDT UNION SELECT', 'MANDT OR 1']) {
      expect(() => buildTableQuerySql(hostileIdentifier)).toThrow(/not an exact technical name/);
    }

    for (const v of hostileValues) {
      for (const op of ['=', 'LIKE', 'IN'] as const) {
        const sql = buildTableQuerySql('T000', ['MANDT', 'MTEXT'], [{ field: 'MANDT', op, value: v }]);
        expect(sql.startsWith('SELECT ')).toBe(true);
        const skeleton = stripLiterals(sql);
        // The hostile value must live ONLY inside a literal — gone from the skeleton.
        expect(skeleton.includes(';')).toBe(false);
        expect(skeleton.includes('--')).toBe(false);
        expect(skeleton.includes('/*')).toBe(false);
        expect(/\bUNION\s+SELECT\b/i.test(skeleton)).toBe(false);
        expect(/\bJOIN\b/i.test(skeleton)).toBe(false);
        expect(/\bDROP\s+TABLE\b/i.test(skeleton)).toBe(false);
        expect(/\(\s*SELECT\b/i.test(skeleton)).toBe(false);
      }
    }
  });
});
