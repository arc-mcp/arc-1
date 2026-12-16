import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sourceHash } from '../../../src/adt/source-precondition.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { featuresOff } from './handler-test-config.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures, setCachedFeatures } = await import('../../../src/handlers/feature-cache.js');

type FetchCall = { method: string; url: string; body?: string };

function mockEditUnitFlow(opts: { objectPath: string; activeSource: string; inactiveSource?: string }): FetchCall[] {
  const calls: FetchCall[] = [];
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string | URL, request?: { method?: string; body?: string | Buffer | null }) => {
    const method = request?.method ?? 'GET';
    const urlString = String(url);
    const parsed = new URL(urlString);
    calls.push({ method, url: urlString, body: typeof request?.body === 'string' ? request.body : undefined });

    if (method === 'HEAD') return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'TOKEN' }));
    if (method === 'GET' && parsed.pathname === opts.objectPath) {
      return Promise.resolve(
        mockResponse(
          200,
          '<abap:object xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:packageRef adtcore:name="$TMP"/></abap:object>',
          { 'x-csrf-token': 'TOKEN' },
        ),
      );
    }
    if (method === 'GET' && parsed.pathname === `${opts.objectPath}/source/main`) {
      const body =
        parsed.searchParams.get('version') === 'active'
          ? opts.activeSource
          : (opts.inactiveSource ?? opts.activeSource);
      return Promise.resolve(mockResponse(200, body, { 'x-csrf-token': 'TOKEN' }));
    }
    if (method === 'POST' && parsed.pathname === opts.objectPath && parsed.searchParams.get('_action') === 'LOCK') {
      return Promise.resolve(
        mockResponse(
          200,
          '<asx:abap><asx:values><DATA><LOCK_HANDLE>LH1</LOCK_HANDLE><CORRNR></CORRNR><IS_LOCAL>X</IS_LOCAL></DATA></asx:values></asx:abap>',
          { 'x-csrf-token': 'TOKEN' },
        ),
      );
    }
    if (method === 'PUT' && parsed.pathname === `${opts.objectPath}/source/main`) {
      return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'TOKEN' }));
    }
    if (method === 'POST' && parsed.pathname === opts.objectPath && parsed.searchParams.get('_action') === 'UNLOCK') {
      return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'TOKEN' }));
    }
    return Promise.resolve(mockResponse(404, `Unexpected ${method} ${urlString}`, { 'x-csrf-token': 'TOKEN' }));
  });
  return calls;
}

describe('SAPWrite edit_unit', () => {
  const configDirectory = mkdtempSync(join(tmpdir(), 'arc1-unit-lint-'));
  const customConfig = join(configDirectory, 'abaplint.json');
  beforeAll(() => writeFileSync(customConfig, JSON.stringify({ syntax: { version: 'v750' } })));
  afterAll(() => rmSync(configDirectory, { recursive: true, force: true }));
  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
  });

  it.each<{
    label: string;
    configRelease?: string;
    probeRelease?: string;
    custom?: boolean;
    malformed?: boolean;
    outcome: 'write' | 'block';
    syntax?: string;
  }>([
    { label: 'unknown release', outcome: 'write' },
    { label: 'configured 758', configRelease: '758', outcome: 'write' },
    { label: 'probe 758 overrides configured 750', probeRelease: '758', configRelease: '750', outcome: 'write' },
    { label: 'configured 750', configRelease: '750', outcome: 'block', syntax: 'v750' },
    {
      label: 'probe 750 overrides configured 758',
      probeRelease: '750',
      configRelease: '758',
      outcome: 'block',
      syntax: 'v750',
    },
    { label: 'custom v750 syntax', custom: true, outcome: 'block', syntax: 'v750' },
    { label: 'malformed replacement, unknown release', malformed: true, outcome: 'block', syntax: 'v758' },
    {
      label: 'malformed replacement, configured 758',
      configRelease: '758',
      malformed: true,
      outcome: 'block',
      syntax: 'v758',
    },
  ])(
    'checks the #775 unchanged DELETE statement: $label',
    async ({ configRelease, probeRelease, custom, malformed, outcome, syntax }) => {
      const name = 'ZARC1_LINT';
      const surrounding = `FORM untouched.
  DO.
    DELETE FROM ztable WHERE some_field IN @lr_range AND key_field IN @s_key UP TO 20000 ROWS.
    IF sy-subrc IS NOT INITIAL. EXIT. ENDIF.
    COMMIT WORK.
  ENDDO.
ENDFORM.`;
      const calls = mockEditUnitFlow({
        objectPath: `/sap/bc/adt/programs/programs/${name}`,
        activeSource: `REPORT zarc1_lint.\n${surrounding}\nFORM target.\n WRITE 'old'.\nENDFORM.`,
      });
      if (probeRelease) {
        setCachedFeatures({ ...featuresOff(), systemType: 'onprem', abapRelease: probeRelease });
      }
      const config = {
        ...DEFAULT_CONFIG,
        abaplintConfig: custom ? customConfig : undefined,
        abapRelease: configRelease,
      };
      const result = await handleToolCall(createClient(), config, 'SAPWrite', {
        action: 'edit_unit',
        type: 'PROG',
        name,
        unit: 'target',
        source: malformed ? 'FORM target.\n not_an_abap_statement.\nENDFORM.' : "FORM target.\n WRITE 'new'.\nENDFORM.",
      });
      if (outcome === 'block') {
        expect(result.isError).toBe(true);
        expect(result.content[0]!.text).toContain('parser_error');
        expect(result.content[0]!.text).toContain('list_rules');
        expect(result.content[0]!.text).toContain(`abaplint syntax ${JSON.stringify(syntax)}`);
        if (malformed) expect(result.content[0]!.text).not.toContain('"DELETE"');
        expect(calls.some((call) => call.method === 'PUT')).toBe(false);
      } else {
        expect(result.isError).toBeUndefined();
        const put = calls.find((call) => call.method === 'PUT');
        expect(put?.body).toContain(surrounding);
        expect(put?.body).toContain("WRITE 'new'.");
      }
    },
  );

  it('validates unit, source, and supported object type before I/O', async () => {
    for (const args of [
      { action: 'edit_unit', type: 'PROG', name: 'ZTEST', source: 'FORM foo.\nENDFORM.' },
      { action: 'edit_unit', type: 'PROG', name: 'ZTEST', unit: 'foo' },
      { action: 'edit_unit', type: 'CLAS', name: 'ZCL_TEST', unit: 'foo', source: 'FORM foo.\nENDFORM.' },
    ]) {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', args);
      expect(result.isError).toBe(true);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('splices one FORM in a PROG and writes the full source under lock', async () => {
    const name = 'ZARC1_UNIT';
    const objectPath = `/sap/bc/adt/programs/programs/${name}`;
    const calls = mockEditUnitFlow({
      objectPath,
      activeSource: `REPORT zarc1_unit.
FORM alpha.
  WRITE 'alpha'.
ENDFORM.
FORM beta.
  WRITE 'old'.
ENDFORM.`,
    });

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_unit',
      type: 'PROG',
      name,
      unit: 'beta',
      source: "FORM beta.\n  WRITE 'new'.\nENDFORM.",
      lintBeforeWrite: false,
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('Successfully updated FORM "beta"');
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.url).toContain(`${objectPath}/source/main`);
    expect(put?.body).toContain("WRITE 'new'.");
    expect(put?.body).toContain("WRITE 'alpha'.");
    expect(put?.body).not.toContain("WRITE 'old'.");
  });

  it('splices into an existing inactive draft for consecutive edits', async () => {
    const name = 'ZARC1_DRAFT';
    const objectPath = `/sap/bc/adt/programs/programs/${name}`;
    const calls = mockEditUnitFlow({
      objectPath,
      activeSource: "REPORT zarc1_draft.\nFORM first.\n  WRITE 'active'.\nENDFORM.\nFORM second.\nENDFORM.",
      inactiveSource: "REPORT zarc1_draft.\nFORM first.\n  WRITE 'draft change'.\nENDFORM.\nFORM second.\nENDFORM.",
    });
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_unit',
      type: 'PROG',
      name,
      unit: 'second',
      source: "FORM second.\n  WRITE 'second change'.\nENDFORM.",
      lintBeforeWrite: false,
    });
    expect(result.isError).toBeUndefined();
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.body).toContain("WRITE 'draft change'.");
    expect(put?.body).toContain("WRITE 'second change'.");
  });

  it('preserves the editable draft of a standalone INCL', async () => {
    const name = 'ZARC1_INCLUDE';
    const objectPath = `/sap/bc/adt/programs/includes/${name}`;
    const calls = mockEditUnitFlow({
      objectPath,
      activeSource: "FORM first.\n  WRITE 'active'.\nENDFORM.\nFORM second.\nENDFORM.",
      inactiveSource: "FORM first.\n  WRITE 'draft change'.\nENDFORM.\nFORM second.\nENDFORM.",
    });
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_unit',
      type: 'INCL',
      name,
      unit: 'second',
      source: "FORM second.\n  WRITE 'second change'.\nENDFORM.",
      lintBeforeWrite: false,
    });
    expect(result.isError).toBeUndefined();
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.body).toContain("WRITE 'draft change'.");
    expect(put?.body).toContain("WRITE 'second change'.");
  });

  it('supports MODULE surgery in a function-group structural INCL', async () => {
    const name = 'LZARC1O01';
    const group = 'ZARC1';
    const objectPath = `/sap/bc/adt/functions/groups/${group.toLowerCase()}/includes/${name.toLowerCase()}`;
    const calls = mockEditUnitFlow({
      objectPath,
      activeSource: "MODULE status_0100 OUTPUT.\n  SET PF-STATUS 'OLD'.\nENDMODULE.",
    });
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_unit',
      type: 'INCL',
      group,
      name,
      unit: 'status_0100',
      source: "MODULE status_0100 OUTPUT.\n  SET PF-STATUS 'NEW'.\nENDMODULE.",
      lintBeforeWrite: false,
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('Successfully updated MODULE');
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.url).toContain(objectPath);
    expect(put?.body).toContain("SET PF-STATUS 'NEW'.");
  });

  it('preserves a function-group include draft without consulting worklist aliases', async () => {
    const name = 'LZARC1TOP';
    const group = 'ZARC1';
    const objectPath = `/sap/bc/adt/functions/groups/${group.toLowerCase()}/includes/${name.toLowerCase()}`;
    const calls = mockEditUnitFlow({
      objectPath,
      activeSource: "FORM first.\n  WRITE 'active'.\nENDFORM.\nFORM second.\nENDFORM.",
      inactiveSource: "FORM first.\n  WRITE 'draft change'.\nENDFORM.\nFORM second.\nENDFORM.",
    });
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_unit',
      type: 'INCL',
      group,
      name,
      unit: 'second',
      source: "FORM second.\n  WRITE 'second change'.\nENDFORM.",
      lintBeforeWrite: false,
    });
    expect(result.isError).toBeUndefined();
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.body).toContain("WRITE 'draft change'.");
    expect(put?.body).toContain("WRITE 'second change'.");
    expect(result.content[0]?.text).toContain('SAPActivate(type="INCL"');
  });
});

describe('SAPWrite add_unit (#776)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
  });

  it.each([
    {
      type: 'PROG',
      name: 'ZINSERT',
      objectPath: '/sap/bc/adt/programs/programs/ZINSERT',
      source: 'REPORT zinsert.\nFORM first.\nENDFORM.\n',
      block: 'FORM added.\nENDFORM.',
    },
    {
      type: 'INCL',
      name: 'ZINSERT_I',
      objectPath: '/sap/bc/adt/programs/includes/ZINSERT_I',
      source: 'MODULE first OUTPUT.\nENDMODULE.\n',
      block: 'MODULE added OUTPUT.\nENDMODULE.',
    },
  ])('inserts a new unit in $type through dispatch', async (row) => {
    const calls = mockEditUnitFlow({ objectPath: row.objectPath, activeSource: row.source });
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'add_unit',
      type: row.type,
      name: row.name,
      unit: 'added',
      source: row.block,
    });
    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    const body = calls.find((c) => c.method === 'PUT')?.body;
    expect(body).toContain(row.block);
    expect(body).toContain(row.source.trim());
    expect(calls.some((c) => c.url.includes('_action=UNLOCK'))).toBe(true);
  });

  it('writes a change-marker comment wrapped around the new unit', async () => {
    const calls = mockEditUnitFlow({
      objectPath: '/sap/bc/adt/programs/includes/ZINSERT_I',
      activeSource: 'MODULE first OUTPUT.\r\nENDMODULE.\r\n',
    });
    const wrapped = '* --> ZTAG 001\n\n  MODULE added OUTPUT.\n  ENDMODULE.\n\n* <-- ZTAG 001';
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'add_unit',
      type: 'INCL',
      name: 'ZINSERT_I',
      unit: 'added',
      source: wrapped,
    });
    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(calls.find((c) => c.method === 'PUT')?.body).toBe(
      `MODULE first OUTPUT.\r\nENDMODULE.\r\n${wrapped.replaceAll('\n', '\r\n')}\r\n`,
    );
  });

  it('preserves trailing inline comments on ENDFORM in edit_unit and add_unit', async () => {
    const editCalls = mockEditUnitFlow({
      objectPath: '/sap/bc/adt/programs/includes/ZINLINE_F01',
      activeSource: 'FORM first.\r\n  WRITE 1.\r\nENDFORM.                    " first\r\n',
    });
    const edited = 'FORM first.\n  WRITE 2.\nENDFORM.                    " first';
    const editResult = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_unit',
      type: 'INCL',
      name: 'ZINLINE_F01',
      unit: 'first',
      source: edited,
      lintBeforeWrite: false,
    });
    expect(editResult.isError, JSON.stringify(editResult)).toBeUndefined();
    expect(editCalls.find((c) => c.method === 'PUT')?.body).toBe(`${edited.replaceAll('\n', '\r\n')}\r\n`);

    const addCalls = mockEditUnitFlow({
      objectPath: '/sap/bc/adt/programs/includes/ZINLINE_F01',
      activeSource: 'FORM first.\nENDFORM. " first\n',
    });
    const added = 'FORM second.\n  WRITE 2.\nENDFORM. " second';
    const addResult = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'add_unit',
      type: 'INCL',
      name: 'ZINLINE_F01',
      unit: 'second',
      source: added,
      lintBeforeWrite: false,
    });
    expect(addResult.isError, JSON.stringify(addResult)).toBeUndefined();
    expect(addCalls.find((c) => c.method === 'PUT')?.body).toBe(`FORM first.\nENDFORM. " first\n${added}\n`);
  });
});

describe('automatic function-group include routing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
  });
  it.each(['update', 'edit_unit', 'add_unit', 'edit_content'])(
    'routes %s through the verified owner',
    async (action) => {
      const name = 'LZARC1TOP';
      const objectPath = '/sap/bc/adt/functions/groups/zarc1/includes/lzarc1top';
      const initial = 'FORM first.\nENDFORM.';
      const calls = mockEditUnitFlow({ objectPath, activeSource: initial });
      const client = createClient();
      vi.spyOn(client, 'lookupObjects').mockResolvedValue([
        {
          name,
          found: true,
          matches: [
            {
              objectName: name,
              objectType: 'FUGR/I',
              uri: objectPath,
              packageName: '$TMP',
              description: '',
            },
          ],
        },
      ]);
      const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPWrite', {
        action,
        type: 'INCL',
        name,
        unit: action === 'add_unit' ? 'added' : 'first',
        source: action === 'add_unit' ? 'FORM added.\nENDFORM.' : 'FORM first.\n WRITE 1.\nENDFORM.',
        oldContent: 'ENDFORM.',
        newContent: ' WRITE 1.\nENDFORM.',
        expectedSourceHash: sourceHash(initial),
      });
      expect(result.isError, JSON.stringify(result)).toBeUndefined();
      expect(calls.find((c) => c.method === 'PUT')?.url).toContain(objectPath);
      expect(calls.find((c) => c.method === 'PUT')?.body).toContain(action === 'add_unit' ? 'FORM added' : 'WRITE 1');
      expect(calls.some((c) => c.url.includes('_action=UNLOCK'))).toBe(true);
    },
  );
});

describe('edit_content on a function module', () => {
  const objectPath = '/sap/bc/adt/functions/groups/zgrp/fmodules/zfm_x';
  const nbsp = '\u00A0';
  const newStyle = [
    'FUNCTION zfm_x',
    '  IMPORTING',
    "    VALUE(iv_a) TYPE c DEFAULT 'a.b'",
    '  EXCEPTIONS',
    '    failed.',
    '',
    `  DATA lv TYPE string VALUE ' ${nbsp} '.`,
    '  lv = 1.',
    '  lv = 2.',
    'ENDFUNCTION.',
    '',
  ].join('\n');
  const run = async (
    initial: string,
    oldContent: string,
    newContent: string,
    options: Record<string, unknown> = {},
  ) => {
    const calls = mockEditUnitFlow({ objectPath, activeSource: initial });
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_content',
      type: 'FUNC',
      name: 'ZFM_X',
      group: 'ZGRP',
      oldContent,
      newContent,
      expectedSourceHash: sourceHash(initial),
      ...options,
    });
    return { result, calls, put: calls.find((c) => c.method === 'PUT') };
  };
  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
  });

  it('replaces one body line and leaves every other byte, including a non-breaking space, untouched', async () => {
    const { result, put } = await run(newStyle, 'lv = 2.', 'lv = 3.');
    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(put?.url).toContain(`${objectPath}/source/main`);
    expect(put?.body).toBe(newStyle.replace('lv = 2.', 'lv = 3.'));
    expect(put?.body).toContain(`' ${nbsp} '`);
  });

  it('preserves the lowercase signature SAP can return after a save', async () => {
    const draft = 'function zfm_x\n  importing\n    value(iv_input) type string.\n  WRITE iv_input.\nENDFUNCTION.';
    const { result, put } = await run(draft, 'WRITE iv_input.', 'WRITE / iv_input.');
    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(put?.body).toBe(draft.replace('WRITE iv_input.', 'WRITE / iv_input.'));
  });

  const signature = 'must not change the FUNCTION statement or signature';
  const boundary = 'Cannot identify the body';
  const terminator = 'must preserve ENDFUNCTION';
  const withGuiBlock = newStyle.replace('  lv = 1.', '*"  IMPORTING\n  lv = 1.');

  it.each([
    ['name', newStyle, 'FUNCTION zfm_x', 'FUNCTION zfm_y', signature],
    ['parameter', newStyle, 'VALUE(iv_a) TYPE c', 'VALUE(iv_a) TYPE i', signature],
    ['quoted period', newStyle, "'a.b'", "'a.c'", signature],
    ['header comment', `"! Header\n${newStyle}`, 'Header', 'Other', signature],
    ['signature template', newStyle.replace("'a.b'", '|a.b|'), 'failed.', 'other.', boundary],
    ['wrong module', newStyle.replace('zfm_x', 'zother'), 'lv = 2.', 'lv = 3.', 'Cannot confirm'],
    ['missing header', '  lv = 1.\n', 'lv = 1.', 'lv = 2.', 'Cannot confirm'],
    ['missing end', newStyle.replace('ENDFUNCTION.', ''), 'lv = 2.', 'lv = 3.', boundary],
    ['deleted end', newStyle, 'ENDFUNCTION.', '', terminator],
    ['premature end', newStyle, 'lv = 1.', 'ENDFUNCTION.', terminator],
    ['past the end', `${newStyle}* tail\n`, 'tail', 'changed', terminator],
    ['existing GUI block', withGuiBlock, 'lv = 2.', 'lv = 3.', 'already contains'],
    ['new GUI line', newStyle.replaceAll('\n', '\r\n'), '  lv = 2.', '*" new line', 'Use ordinary ABAP comments'],
  ])('refuses unsafe edits (%s) in preview and under lock', async (_label, initial, oldText, newText, reason) => {
    for (const dryRun of [true, false]) {
      const { result, calls, put } = await run(initial, oldText, newText, { dryRun });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(reason);
      expect(put).toBeUndefined();
      const actions = calls.filter((c) => c.method === 'POST').map((c) => new URL(c.url).searchParams.get('_action'));
      expect(actions).toEqual(dryRun ? [] : ['LOCK', 'UNLOCK']);
    }
  });

  it('uses the unchanged terminator as an anchor in an empty body and allows inline *" text', async () => {
    const empty = 'FUNCTION zfm_x.\nENDFUNCTION.\n';
    const insertion = '  DATA lv TYPE i. " inline *" text\nENDFUNCTION.';
    const { result, put } = await run(empty, 'ENDFUNCTION.', insertion);
    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(put?.body).toBe(empty.replace('ENDFUNCTION.', insertion));
  });

  it('pins the exact preview bytes on a namespaced function with a resolved group and CRLF', async () => {
    const initial = newStyle.replace('FUNCTION zfm_x', '  FUNCTION\t/ns/zfm_x').replaceAll('\n', '\r\n');
    const proposed = initial.replace('lv = 2.', 'lv = 4.');
    const client = createClient();
    const resolve = vi.spyOn(client, 'resolveFunctionGroup').mockResolvedValue('ZGRP');
    const args = {
      action: 'edit_content',
      type: 'FUNC',
      name: '/NS/ZFM_X',
      oldContent: 'lv = 2.',
      newContent: 'lv = 4.',
      expectedSourceHash: sourceHash(initial),
    };
    const calls = mockEditUnitFlow({ objectPath: objectPath.replace('zfm_x', '%2Fns%2Fzfm_x'), activeSource: initial });
    const preview = await handleToolCall(client, DEFAULT_CONFIG, 'SAPWrite', { ...args, dryRun: true });
    expect(preview.isError, JSON.stringify(preview)).toBeUndefined();
    expect(preview.content[0]?.text).toContain(sourceHash(proposed));
    expect(calls.every(({ method }) => method === 'GET')).toBe(true);
    const saved = await handleToolCall(client, DEFAULT_CONFIG, 'SAPWrite', {
      ...args,
      expectedResultHash: sourceHash(proposed),
    });
    expect(saved.isError, JSON.stringify(saved)).toBeUndefined();
    expect(resolve).toHaveBeenCalledWith('/NS/ZFM_X');
    expect(calls.find((c) => c.method === 'PUT')?.body).toBe(proposed);
  });

  it.each(['expectedSourceHash', 'expectedResultHash'])('refuses a stale %s before PUT', async (field) => {
    const { result, put, calls } = await run(newStyle, 'lv = 1.', 'lv = 3.', { [field]: sourceHash('stale') });
    expect(result.isError).toBe(true);
    expect(put).toBeUndefined();
    expect(calls.at(-1)?.url).toContain('_action=UNLOCK');
  });

  it('checks the actual package before acquiring the function lock', async () => {
    const client = createClient();
    const restricted = client.withSafety({ ...client.safety, allowedPackages: ['ZAPP'] });
    const calls = mockEditUnitFlow({ objectPath, activeSource: newStyle });
    const result = await handleToolCall(restricted, DEFAULT_CONFIG, 'SAPWrite', {
      action: 'edit_content',
      type: 'FUNC',
      name: 'ZFM_X',
      group: 'ZGRP',
      package: 'ZAPP',
      oldContent: 'lv = 1.',
      newContent: 'lv = 3.',
      expectedSourceHash: sourceHash(newStyle),
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/package/i);
    expect(calls.some((c) => c.method === 'PUT' || c.url.includes('_action=LOCK'))).toBe(false);
  });
});
