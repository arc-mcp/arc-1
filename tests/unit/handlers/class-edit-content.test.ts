import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const { SAPWriteSchema } = await import('../../../src/handlers/schemas.js');

const classPath = '/sap/bc/adt/oo/classes/ZEDIT';
const mainPath = `${classPath}/source/main`;
const implPath = `${classPath}/includes/implementations`;
const main = [
  'CLASS zedit DEFINITION PUBLIC FINAL CREATE PUBLIC.',
  '  PUBLIC SECTION.',
  '    METHODS first.',
  '    METHODS second.',
  'ENDCLASS.',
  'CLASS zedit IMPLEMENTATION.',
  '  METHOD first.',
  '    DATA lv_value TYPE i.',
  '    CLEAR lv_value.',
  '  ENDMETHOD.',
  '  METHOD second.',
  '    DATA lv_value TYPE i.',
  '    CLEAR lv_value.',
  '    lv_value = 2.',
  '  ENDMETHOD.',
  'ENDCLASS.',
].join('\n');
const impl = [
  'CLASS lcl_helper IMPLEMENTATION.',
  '  METHOD run.',
  "    DATA(text) = 'old'.",
  '  ENDMETHOD.',
  'ENDCLASS.',
].join('\n');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const config = { ...DEFAULT_CONFIG, abapRelease: '758' };
const base = {
  action: 'edit_content',
  type: 'CLAS',
  name: 'ZEDIT',
  oldContent: '    lv_value = 2.',
  newContent: '    lv_value = 3.',
  expectedSourceHash: hash(main),
};

interface Send {
  method: string;
  path: string;
  action: string | null;
  body?: string;
}
function backend(sources: Record<string, string> = { [mainPath]: main, [implPath]: impl }) {
  const state = { sources: { ...sources }, locked: false, sends: [] as Send[] };
  mockFetch.mockImplementation(async (url, init) => {
    const path = new URL(String(url));
    const method = init?.method ?? 'GET';
    const action = path.searchParams.get('_action');
    state.sends.push({ method, path: path.pathname, action, body: init?.body });
    const response = (status: number, body = '') =>
      mockResponse(status, body, { 'x-csrf-token': 'T', 'sap-cache-control': '+0' });
    if (method === 'HEAD') return response(200);
    if (path.pathname === '/sap/bc/adt/activation/inactiveobjects')
      return response(200, '<ioc:inactiveObjects xmlns:ioc="http://www.sap.com/adt/inactiveObjects"/>');
    if (method === 'GET' && path.pathname === classPath)
      return response(
        200,
        '<object xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:packageRef adtcore:name="$TMP"/></object>',
      );
    if (method === 'GET' && path.pathname in state.sources) return response(200, state.sources[path.pathname]);
    if (method === 'POST' && action === 'LOCK') {
      state.locked = true;
      return response(
        200,
        '<asx:abap><asx:values><DATA><LOCK_HANDLE>L1</LOCK_HANDLE><CORRNR></CORRNR><IS_LOCAL>X</IS_LOCAL></DATA></asx:values></asx:abap>',
      );
    }
    if (method === 'PUT' && path.pathname in state.sources) {
      state.sources[path.pathname] = String(init?.body);
      return response(200);
    }
    if (method === 'POST' && action === 'UNLOCK') {
      state.locked = false;
      return response(200);
    }
    return response(404, `Unexpected ${method} ${path.pathname}`);
  });
  return state;
}
const run = (args: Record<string, unknown>) => handleToolCall(createClient(), config, 'SAPWrite', args);
const puts = (state: ReturnType<typeof backend>) => state.sends.filter((s) => s.method === 'PUT');

beforeEach(() => {
  vi.resetAllMocks();
  resetCachedFeatures();
});

describe('SAPWrite edit_content type=CLAS', () => {
  it('replaces one exact match in /source/main under the lock', async () => {
    const state = backend();
    const result = await run(base);
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.content[0]?.text).toContain('Successfully replaced the matching text in CLAS ZEDIT.');
    expect(state.sources[mainPath]).toBe(main.replace('lv_value = 2.', 'lv_value = 3.'));
    const mutation = state.sends.filter((s) => s.path.startsWith(classPath) && s.method !== 'HEAD');
    expect(mutation.map((s) => s.action ?? `${s.method} ${s.path}`)).toEqual([
      'LOCK',
      `GET ${mainPath}`,
      `PUT ${mainPath}`,
      'UNLOCK',
    ]);
    expect(state.locked).toBe(false);
  });

  it('reports a deletion when newContent is empty', async () => {
    const state = backend();
    const result = await run({ ...base, oldContent: '\n    lv_value = 2.', newContent: '' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.content[0]?.text).toContain('Successfully removed the matching text in CLAS ZEDIT.');
    expect(state.sources[mainPath]).not.toContain('lv_value = 2.');
  });

  it('refuses ambiguous text without a PUT and releases the lock', async () => {
    const state = backend();
    const result = await run({ ...base, oldContent: 'CLEAR lv_value.', newContent: 'lv_value = 1.' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('oldContent is ambiguous');
    expect(result.content[0]?.text).toContain('Searched main source of ZEDIT');
    expect(puts(state)).toEqual([]);
    expect(state.locked).toBe(false);
  });

  it('limits the match to one method when method is set', async () => {
    const state = backend();
    const result = await run({ ...base, method: 'second', oldContent: 'CLEAR lv_value.', newContent: 'lv_value = 1.' });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(state.sources[mainPath]).toBe(
      [
        'CLASS zedit DEFINITION PUBLIC FINAL CREATE PUBLIC.',
        '  PUBLIC SECTION.',
        '    METHODS first.',
        '    METHODS second.',
        'ENDCLASS.',
        'CLASS zedit IMPLEMENTATION.',
        '  METHOD first.',
        '    DATA lv_value TYPE i.',
        '    CLEAR lv_value.',
        '  ENDMETHOD.',
        '  METHOD second.',
        '    DATA lv_value TYPE i.',
        '    lv_value = 1.',
        '    lv_value = 2.',
        '  ENDMETHOD.',
        'ENDCLASS.',
      ].join('\n'),
    );
  });

  it('keeps CRLF line ends and bytes outside a method-scoped match', async () => {
    const crlf = main.replace(/\n/g, '\r\n');
    const state = backend({ [mainPath]: crlf });
    const result = await run({
      ...base,
      method: 'first',
      oldContent: '    CLEAR lv_value.\n  ENDMETHOD.',
      newContent: '    lv_value = 5.\n  ENDMETHOD.',
      expectedSourceHash: hash(crlf),
    });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(state.sources[mainPath]).toBe(
      crlf.replace(
        '    CLEAR lv_value.\r\n  ENDMETHOD.\r\n  METHOD second.',
        '    lv_value = 5.\r\n  ENDMETHOD.\r\n  METHOD second.',
      ),
    );
  });

  it('does not match text outside the selected method', async () => {
    const state = backend();
    const result = await run({ ...base, method: 'first' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('oldContent was not found');
    expect(result.content[0]?.text).toContain('Searched method "first" in main source of ZEDIT');
    expect(puts(state)).toEqual([]);
    expect(state.locked).toBe(false);
  });

  it('refuses an unknown method without a PUT', async () => {
    const state = backend();
    const result = await run({ ...base, method: 'missing' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/missing/i);
    expect(result.content[0]?.text).toContain('Searched main source of ZEDIT');
    expect(puts(state)).toEqual([]);
    expect(state.locked).toBe(false);
  });

  it('suggests the local include when a local-class method is not in /source/main', async () => {
    backend();
    const result = await run({ ...base, method: 'lcl_helper~run' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Pass include="implementations"');
  });

  it('edits the selected local include with its own hash', async () => {
    const state = backend();
    const result = await run({
      ...base,
      include: 'implementations',
      method: 'lcl_helper~run',
      oldContent: "'old'",
      newContent: "'new'",
      expectedSourceHash: hash(impl),
    });
    expect(result.isError, result.content[0]?.text).toBeUndefined();
    expect(result.content[0]?.text).toContain(
      'Successfully replaced the matching text in CLAS ZEDIT (include: implementations).',
    );
    expect(puts(state).map((s) => s.path)).toEqual([implPath]);
    expect(state.sources[implPath]).toBe(impl.replace("'old'", "'new'"));
    expect(state.sources[mainPath]).toBe(main);
  });

  it('explains a missing local include and releases the lock', async () => {
    const state = backend({ [mainPath]: main });
    const result = await run({ ...base, include: 'testclasses' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Include "testclasses" does not exist in ZEDIT');
    expect(puts(state)).toEqual([]);
    expect(state.locked).toBe(false);
  });

  it('refuses a changed source under the lock', async () => {
    const state = backend();
    const result = await run({ ...base, expectedSourceHash: hash('other') });
    expect(result.isError).toBe(true);
    expect(puts(state)).toEqual([]);
    expect(state.locked).toBe(false);
  });

  it('requires expectedSourceHash before any request', async () => {
    backend();
    const result = await run({ ...base, expectedSourceHash: undefined });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('edit_content requires expectedSourceHash');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('previews without a lock, then writes exactly the previewed bytes', async () => {
    const state = backend();
    const preview = await run({ ...base, dryRun: true });
    expect(preview.isError, preview.content[0]?.text).toBeUndefined();
    const text = preview.content[0]?.text ?? '';
    expect(text).toContain('Dry run for CLAS ZEDIT — nothing was written.');
    const proposed = main.replace('lv_value = 2.', 'lv_value = 3.');
    expect(text).toContain(`"resultHash":"${hash(proposed)}"`);
    expect(state.sends.some((s) => s.action === 'LOCK' || s.method === 'PUT')).toBe(false);

    const stale = await run({ ...base, expectedResultHash: hash(main) });
    expect(stale.isError).toBe(true);
    expect(puts(state)).toEqual([]);

    const written = await run({ ...base, expectedResultHash: hash(proposed) });
    expect(written.isError, written.content[0]?.text).toBeUndefined();
    expect(state.sources[mainPath]).toBe(proposed);
  });
});

describe('SAPWrite edit_content schema', () => {
  const parse = (args: Record<string, unknown>) => SAPWriteSchema.safeParse(args);

  it('accepts CLAS with and without a local include', () => {
    expect(parse(base).success).toBe(true);
    expect(parse({ ...base, include: 'definitions', method: 'run' }).success).toBe(true);
  });

  it.each(['PROG', 'FUNC'])('still refuses include for %s', (type) => {
    const result = parse({ ...base, type, include: 'definitions' });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('SAPWrite include is only supported for type=\\"CLAS\\"');
  });

  it('refuses the SFPF layout include for CLAS', () => {
    expect(parse({ ...base, include: 'layout' }).success).toBe(false);
  });
});
