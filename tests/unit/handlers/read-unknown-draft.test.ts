/** SAPRead version="inactive"/"auto" when the list of inactive objects cannot be read. */
import { beforeEach, describe, expect, it } from 'vitest';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const UNKNOWN =
  'Note: The list of inactive objects could not be read, so it is not known whether an inactive draft exists.';
const INACTIVE_NOTE = `${UNKNOWN} SAP may return the active version if no draft exists.`;
const AUTO_NOTE = `${UNKNOWN} ARC-1 requested the active version. Use version='inactive' to ask SAP for the draft.`;

const classSource = (state: string) =>
  [
    'CLASS zcl_demo DEFINITION PUBLIC.',
    '  PUBLIC SECTION.',
    '    METHODS run IMPORTING iv TYPE i.',
    'ENDCLASS.',
    'CLASS zcl_demo IMPLEMENTATION.',
    '  METHOD run.',
    `    WRITE '${state}'.`,
    '  ENDMETHOD.',
    'ENDCLASS.',
  ].join('\n');
const ktd = `<sktd:docu xmlns:sktd="http://www.sap.com/wbobj/texts/sktd"><sktd:element><sktd:id>ZDEMO</sktd:id><sktd:text>${Buffer.from('Root docs.').toString('base64')}</sktd:text></sktd:element></sktd:docu>`;
const binding =
  '<srvb:serviceBinding xmlns:srvb="http://www.sap.com/adt/ddic/ServiceBindings" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="ZDEMO"/>';

/** SAP answers `version=inactive` with the draft, everything else with the active source. */
function sourceFor(url: string): string {
  const state = url.includes('version=inactive') ? 'draft' : 'active';
  if (url.includes('/oo/classes/')) return classSource(state);
  if (url.includes('/ktd/documents/')) return ktd;
  if (url.includes('/businessservices/bindings/')) return binding;
  if (url.includes('/fmodules/')) return `FUNCTION z_demo.\n  WRITE '${state}'.\nENDFUNCTION.`;
  if (url.includes('/programs/includes/')) return `WRITE '${state} include'.`;
  if (url.includes('/ddl/sources/ZEMPTY')) return '';
  return `REPORT zdemo.\nINCLUDE zdemo_f01.\nWRITE '${state}'.`;
}

function serve(list: () => Promise<Response>): void {
  mockFetch.mockImplementation((input: unknown) => {
    const url = String(input);
    if (url.includes('/activation/inactiveobjects')) return list();
    // Only the draft of the class has macros.
    return url.includes('/includes/macros') && !url.includes('version=inactive')
      ? Promise.resolve(mockResponse(404, 'Not Found'))
      : Promise.resolve(mockResponse(200, sourceFor(url), { 'x-csrf-token': 'T' }));
  });
}

const refused = () => Promise.resolve(mockResponse(403, 'Forbidden'));

async function read(args: Record<string, unknown>, layer?: CachingLayer, perUser = false) {
  const result = await handleToolCall(
    createClient(),
    DEFAULT_CONFIG,
    'SAPRead',
    { type: 'CLAS', name: 'ZCL_DEMO', ...args },
    perUser ? { token: 'test', clientId: 'test', scopes: ['read'], extra: { sub: 'alice' } } : undefined,
    undefined,
    layer,
    perUser,
  );
  return { isError: result.isError ?? false, text: result.content[0]?.text ?? '' };
}

describe('SAPRead when the list of inactive objects cannot be read', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    serve(refused);
  });

  it.each([
    ['no authorization', refused],
    ['no such service', () => Promise.resolve(mockResponse(404, 'Not Found'))],
    ['server error', () => Promise.resolve(mockResponse(500, 'Error'))],
    ['network error', () => Promise.reject(new TypeError('fetch failed'))],
    ['broken XML', () => Promise.resolve(mockResponse(200, '<ioc:inactiveObjects><ioc:entry'))],
  ])('does not say whether a draft exists: %s', async (_reason, list) => {
    serve(list);
    expect(await read({ version: 'inactive' })).toEqual({
      isError: false,
      text: `${INACTIVE_NOTE}\n\n${classSource('draft')}`,
    });
    expect(await read({ version: 'auto' })).toEqual({
      isError: false,
      text: `${AUTO_NOTE}\n\n${classSource('active')}`,
    });
  });

  it('adds nothing to active reads', async () => {
    const layer = new CachingLayer(new MemoryCache());
    expect((await read({}, layer)).text).toBe(classSource('active'));
    expect((await read({ version: 'active', grep: 'WRITE' }, layer)).text).not.toContain('Note:');
  });

  it.each([false, true])('asks again on the next read (per-user client: %s)', async (perUser) => {
    const layer = new CachingLayer(new MemoryCache());
    expect((await read({ version: 'auto' }, layer, perUser)).text).toContain(AUTO_NOTE);
    const draft =
      '<inactiveObjects><entry><object><ref type="CLAS/OC" name="ZCL_DEMO"/></object></entry></inactiveObjects>';
    serve(() => Promise.resolve(mockResponse(200, draft)));
    expect((await read({ version: 'auto' }, layer, perUser)).text).toBe(classSource('draft'));
    expect(layer.inactiveLists.getCached(perUser ? 'test:sub:alice' : 'admin')).toHaveLength(1);
  });

  it.each([
    { type: 'PROG', name: '/ABC/DEMO' },
    { type: 'INCL', name: 'ZDEMO_F01' },
    { type: 'CLAS', name: 'ZCL_DEMO', include: 'testclasses' },
    { type: 'CLAS', name: 'ZCL_DEMO', method: 'run' },
    { type: 'PROG', name: 'ZDEMO', expand_includes: true },
  ])('puts the note before the source: $type $name', async (args) => {
    expect((await read({ ...args, version: 'inactive' })).text.startsWith(`${INACTIVE_NOTE}\n\n`)).toBe(true);
    expect((await read({ ...args, version: 'auto' })).text.startsWith(`${AUTO_NOTE}\n\n`)).toBe(true);
  });

  it.each([
    { type: 'PROG', name: 'ZDEMO', grep: 'nowhere' },
    { type: 'PROG', name: 'ZDEMO', grep: 'nowhere', expand_includes: true },
    { type: 'INCL', name: 'ZDEMO_F01', grep: 'nowhere' },
    { type: 'INTF', name: 'ZIF_DEMO', grep: 'nowhere' },
    { type: 'CLAS', name: 'ZCL_DEMO', grep: 'nowhere' },
    { type: 'CLAS', name: 'ZCL_DEMO', grep: 'nowhere', include: 'macros' },
    { type: 'CLAS', name: 'ZCL_DEMO', method: '*' },
    { type: 'DDLS', name: 'ZEMPTY' },
  ])('puts the note after a result that is no source: $type $name %#', async (args) => {
    const { isError, text } = await read({ ...args, version: 'auto' });
    expect(isError).toBe(false);
    expect(text.endsWith(`\n\n${AUTO_NOTE}`)).toBe(true);
    expect(text.split(UNKNOWN)).toHaveLength(2);
  });

  it.each([
    ['Method "added_in_draft" not found', { method: 'added_in_draft' }],
    ['No unambiguous own method declaration', { method: 'added_in_draft', methodView: 'signature' }],
    ['Include "macros" is not available', { method: 'run', include: 'macros' }],
    ['No source found', { include: 'macros', lineStart: 1, lineEnd: 2 }],
    ['no literal match', { grep: 'added(' }],
    ['no literal match', { type: 'PROG', name: 'ZDEMO', grep: 'added(' }],
    ['past the end of the source', { lineStart: 10, lineEnd: 11 }],
  ])('adds the note when the active version lacks the part: %s', async (message, args) => {
    const { isError, text } = await read({ ...args, version: 'auto' });
    expect(isError).toBe(true);
    expect(text).toContain(message);
    expect(text.endsWith(`\n\n${AUTO_NOTE}`)).toBe(true);
  });

  it.each([{ grep: 'nowhere' }, { method: '*' }])(
    'leaves results without a draft note alone for version="inactive" %#',
    async (args) => {
      expect((await read({ ...args, version: 'inactive' })).text).not.toContain('Note:');
    },
  );

  it.each([
    { type: 'SRVB', name: 'ZDEMO' },
    { type: 'CLAS', name: 'ZCL_DEMO', method: 'run', methodView: 'signature' },
  ])('keeps JSON parseable: $type $name', async (args) => {
    expect(JSON.parse((await read({ ...args, version: 'auto' })).text).warning).toBe(AUTO_NOTE);
  });

  it.each([
    { version: 'inactive', state: 'draft', warning: INACTIVE_NOTE },
    { version: 'auto', state: 'active', warning: AUTO_NOTE },
  ])('keeps the warning separate from FUNC source and signature for $version', async ({ version, state, warning }) => {
    const { text } = await read({ type: 'FUNC', name: 'Z_DEMO', group: 'ZDEMO', includeSignature: true, version });
    expect(JSON.parse(text)).toMatchObject({
      warning,
      source: `FUNCTION z_demo.\n  WRITE '${state}'.\nENDFUNCTION.`,
      signature: { importing: [] },
    });
  });

  it('keeps the KTD writable: the note follows the marker', async () => {
    const { text } = await read({ type: 'SKTD', name: 'ZDEMO', version: 'auto' });
    expect(text).toMatch(/^Root docs\.\n\n<!-- arc1:ktd-meta/);
    expect(text).toContain(AUTO_NOTE);
  });
});
