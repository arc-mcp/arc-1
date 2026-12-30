/**
 * SAPWrite schema-pollution regression tests (issues #360, #664) — end-to-end through
 * `handleToolCall`, i.e. scope → arg normalization → Zod → handler, not the normalizer alone.
 *
 * A strict-mode caller (OpenAI/GPT structured outputs, and the MCP clients emulating it) must emit
 * a value for every advertised schema property. `SAPWrite` has no `null` form by default (#526), so
 * such a caller fabricates values for fields its call has nothing to do with. Those calls must still
 * do what the caller asked for.
 *
 * The undici mock + AdtClient + createClient live in ./setup-undici-mock.ts — import that helper
 * and keep all other src-module imports dynamic (see its header for the ordering rules).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { getToolDefinitions } = await import('../../../src/handlers/tools.js');
const { handleSAPWrite } = await import('../../../src/handlers/write.js');

describe('fabricated FUNC processing metadata does not block unrelated writes (issue #664)', () => {
  const POLLUTION_ERROR = 'processingType and updateTaskKind are only supported';

  beforeEach(() => {
    vi.resetAllMocks();
    mockFetch.mockResolvedValue(
      mockResponse(200, "REPORT zhello.\nWRITE: / 'Hello'.", { 'x-csrf-token': 'mock-csrf-token' }),
    );
  });

  it('creates a PROG despite fabricated processing metadata, and never sends it to SAP', async () => {
    const tool = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true }).find((t) => t.name === 'SAPWrite');
    const schema = tool?.inputSchema as { properties: { expectedSourceHash: Record<string, unknown> } };
    expect(schema.properties.expectedSourceHash).not.toHaveProperty('pattern');
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'create',
      type: 'PROG',
      name: 'ZPLU_HELLO_WORLD',
      package: '$TMP',
      description: 'Hello World report',
      source: "REPORT zplu_hello_world.\n\nWRITE: / 'Hello World'.",
      expectedSourceHash: '',
      processingType: 'normal',
      updateTaskKind: 'startImmediate',
    });
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain('Created PROG ZPLU_HELLO_WORLD');
    const bodies = (mockFetch.mock.calls as [string, { body?: string }][]).map(([, o]) => o?.body ?? '');
    expect(bodies.some((b) => b.includes('processingType') || b.includes('updateTaskKind'))).toBe(false);
  });

  it('accepts a batch_create whose items carry fabricated metadata', async () => {
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'batch_create',
      type: 'CLAS',
      include: 'definitions',
      objects: [
        {
          type: 'PROG',
          name: 'ZPLU664_P',
          include: '   ',
          source: 'REPORT zplu664_p.',
          package: '$TMP',
          processingType: 'normal',
          updateTaskKind: 'startImmediate',
        },
      ],
    });
    expect(result.content[0]?.text).not.toContain(POLLUTION_ERROR);
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain('ZPLU664_P');
  });

  it('still refuses a batch FUNC item asking for update without a task kind', async () => {
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'batch_create',
      objects: [{ type: 'FUNC', name: 'Z_PLU664_FM', group: 'ZPLU664_FG', processingType: 'update' }],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('requires an explicit updateTaskKind');
  });
});

describe('CLAS/SFPF include is never silently dropped into a global-object mutation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockFetch.mockResolvedValue(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
  });

  it.each(['onprem', 'btp'] as const)('rejects an item include before any batch create (%s)', async (systemType) => {
    const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, systemType }, 'SAPWrite', {
      action: 'batch_create',
      objects: [
        { type: 'CLAS', name: 'ZCL_FIRST', package: '$TMP' },
        { type: 'CLAS/OC', name: 'ZCL_SECOND', package: '$TMP', include: 'testclasses' },
      ],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('include');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses CLAS delete with include= (including slash-form/lowercase type and BTP schema) before contacting SAP', async () => {
    const btpConfig = { ...DEFAULT_CONFIG, systemType: 'btp' as const };
    for (const [type, config] of [
      ['CLAS', DEFAULT_CONFIG],
      ['CLAS/OC', DEFAULT_CONFIG],
      ['clas', DEFAULT_CONFIG],
      ['CLAS', btpConfig],
    ] as const) {
      const result = await handleToolCall(createClient(), config, 'SAPWrite', {
        action: 'delete',
        type,
        name: 'ZCL_KEEP_ME',
        include: 'testclasses',
      });
      expect(result.isError, `type=${type} must reject delete with include=`).toBe(true);
      expect(result.content[0]?.text).toContain('SAPWrite delete operates on the entire class');
      expect(result.content[0]?.text).not.toContain('/source/main');
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses MAIN-only CLAS surgery and other non-include-aware CLAS actions with include= before contacting SAP', async () => {
    const cases: Record<string, unknown>[] = [
      { action: 'delete_method', type: 'CLAS', name: 'ZCL_X', method: 'foo', include: 'implementations', dryRun: true },
      {
        action: 'add_method',
        type: 'CLAS',
        name: 'ZCL_X',
        method: 'METHODS bar.',
        include: 'definitions',
        dryRun: true,
      },
      {
        action: 'edit_method_signature',
        type: 'CLAS',
        name: 'ZCL_X',
        method: 'foo',
        source: 'METHODS foo.',
        include: 'definitions',
        dryRun: true,
      },
      {
        action: 'change_method_visibility',
        type: 'CLAS',
        name: 'ZCL_X',
        method: 'foo',
        visibility: 'private',
        include: 'implementations',
        dryRun: true,
      },
      { action: 'create', type: 'CLAS', name: 'ZCL_X', package: '$TMP', include: 'definitions' },
      { action: 'edit_text_symbols', type: 'CLAS', name: 'ZCL_X', source: '001\tHello', include: 'definitions' },
      { action: 'scaffold_rap_handlers', type: 'CLAS', name: 'ZCL_X', bdefName: 'ZI_X', include: 'implementations' },
    ];
    for (const args of cases) {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', args);
      expect(result.isError, `${String(args.action)} must reject include=`).toBe(true);
      expect(result.content[0]?.text).toContain('SAPWrite include is only supported');
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses invalid include values on CLAS (e.g. layout, main, uppercase) before contacting SAP', async () => {
    for (const args of [
      { action: 'delete', type: 'CLAS', name: 'ZCL_X', include: 'layout' },
      { action: 'update', type: 'CLAS', name: 'ZCL_X', include: 'layout', source: 'CLASS zcl_x DEFINITION. ENDCLASS.' },
      { action: 'delete', type: 'CLAS', name: 'ZCL_X', include: 'main' },
      { action: 'delete', type: 'CLAS', name: 'ZCL_X', include: 'TESTCLASSES' },
    ]) {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', args);
      expect(result.isError, `${args.action} include=${args.include} must be rejected`).toBe(true);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses unsupported SFPF include combinations with SFPF-accurate messaging (no misleading CLAS hint)', async () => {
    const btpConfig = { ...DEFAULT_CONFIG, systemType: 'btp' as const };
    for (const [args, config] of [
      [{ action: 'delete', type: 'SFPF', name: 'ZFORM_KEEP_ME', include: 'layout' }, DEFAULT_CONFIG],
      [{ action: 'delete', type: 'SFPF/5F', name: 'ZFORM_KEEP_ME', include: 'layout' }, DEFAULT_CONFIG],
      [{ action: 'delete', type: 'SFPF', name: 'ZFORM_KEEP_ME', include: 'layout' }, btpConfig],
      [{ action: 'create', type: 'SFPF', name: 'ZFORM_KEEP_ME', package: '$TMP', include: 'layout' }, DEFAULT_CONFIG],
      [
        { action: 'update', type: 'SFPF', name: 'ZFORM_KEEP_ME', include: 'definitions', source: '<xdp/>' },
        DEFAULT_CONFIG,
      ],
    ] as const) {
      const result = await handleToolCall(createClient(), config, 'SAPWrite', { ...args });
      expect(result.isError, `${args.action} ${args.type} include=${args.include} must fail`).toBe(true);
      expect(result.content[0]?.text).toContain('include="layout" with type="SFPF" and action="update"');
      expect(result.content[0]?.text).not.toContain('global class /source/main');
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses non-enum sub-resource include names on non-CLAS/non-SFPF objects before contacting SAP', async () => {
    for (const args of [
      { action: 'delete', type: 'TABL', name: 'ZTAB_KEEP_ME', include: 'indexes' },
      { action: 'delete', type: 'PROG', name: 'ZPROG_KEEP_ME', include: 'text_symbols' },
      { action: 'update', type: 'PROG', name: 'ZPROG_KEEP_ME', include: 'text_symbols', source: '001\tHi' },
    ]) {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', args);
      expect(result.isError, `${args.action} ${args.type} include=${args.include} must fail`).toBe(true);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('still accepts null/empty include on CLAS delete and executes the delete', async () => {
    for (const emptyInclude of [null, '', '   ']) {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(
        mockResponse(
          200,
          '<asx:abap><asx:values><DATA><LOCK_HANDLE>LOCK1</LOCK_HANDLE></DATA></asx:values>' +
            '<adtcore:packageRef adtcore:name="$TMP"/></asx:abap>',
          { 'x-csrf-token': 'mock-csrf-token' },
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
        action: 'delete',
        type: 'CLAS',
        name: 'ZCL_OK_NULL',
        include: emptyInclude,
      });
      expect(result.isError, `empty include ${JSON.stringify(emptyInclude)} must succeed`).toBeFalsy();
      expect(result.content[0]?.text).toContain('Deleted CLAS ZCL_OK_NULL');
      expect(mockFetch).toHaveBeenCalled();
    }
  });

  it('enforces handler-level include guards even if handleSAPWrite is invoked directly (bypassing Zod)', async () => {
    const cacheSec = { isPerUserClient: false };
    const clasDel = await handleSAPWrite(
      createClient(),
      { action: 'delete', type: 'CLAS', name: 'ZCL_DIRECT', include: 'testclasses' },
      DEFAULT_CONFIG,
      undefined,
      cacheSec,
    );
    expect(clasDel.isError).toBe(true);
    expect(clasDel.content[0]?.text).toContain('does not support include=');

    const sfpfDel = await handleSAPWrite(
      createClient(),
      { action: 'delete', type: 'SFPF', name: 'ZFORM_DIRECT', include: 'layout' },
      DEFAULT_CONFIG,
      undefined,
      cacheSec,
    );
    expect(sfpfDel.isError).toBe(true);
    expect(sfpfDel.content[0]?.text).toContain('include="layout" with type="SFPF" and action="update"');

    const sfpfBadUpdate = await handleSAPWrite(
      createClient(),
      { action: 'update', type: 'SFPF', name: 'ZFORM_DIRECT', include: 'definitions', source: '{}' },
      DEFAULT_CONFIG,
      undefined,
      cacheSec,
    );
    expect(sfpfBadUpdate.isError).toBe(true);
    expect(sfpfBadUpdate.content[0]?.text).toContain('include="layout" with type="SFPF" and action="update"');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('keeps #360 tolerance for schema-enum include placeholders on unrelated PROG updates end-to-end', async () => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(
      mockResponse(
        200,
        '<asx:abap><asx:values><DATA><LOCK_HANDLE>LOCK1</LOCK_HANDLE></DATA></asx:values>' +
          '<adtcore:packageRef adtcore:name="$TMP"/></asx:abap>',
        { 'x-csrf-token': 'mock-csrf-token' },
      ),
    );
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'PROG',
      name: 'ZPROG_COMPAT',
      source: 'REPORT zprog_compat.',
      include: 'definitions',
      lintBeforeWrite: false,
    });
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain('Successfully updated PROG ZPROG_COMPAT');
    const urls = (mockFetch.mock.calls as [string][]).map(([url]) => url);
    expect(urls.some((u) => u.toLowerCase().includes('/programs/programs/zprog_compat/source/main'))).toBe(true);
    expect(urls.some((u) => u.includes('/includes/'))).toBe(false);
  });

  it('uses the same normalized include check for SFPF guard and layout routing on direct handleSAPWrite calls', async () => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(
      mockResponse(200, '<adtcore:packageRef adtcore:name="$TMP"/>', { 'x-csrf-token': 'mock-csrf-token' }),
    );
    const client = createClient();
    client.http.setDiscoveryMap(
      new Map([['/sap/bc/adt/formobjects/sfpf5f', ['application/vnd.sap.adt.blues.v1+xml']]]),
    );
    await expect(
      handleSAPWrite(
        client,
        { action: 'update', type: 'SFPF', name: 'ZFORM_TRIM', include: ' layout ', source: 'not-json' },
        DEFAULT_CONFIG,
        undefined,
        { isPerUserClient: false },
      ),
    ).rejects.toThrow('Expected an XDP XML document');
  });
});
