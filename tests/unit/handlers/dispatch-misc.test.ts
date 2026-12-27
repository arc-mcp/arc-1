/**
 * Tool-dispatch & cross-cutting handler unit tests — split from the former intent.test.ts monolith.
 * The undici mock + AdtClient + createClient live in ./setup-undici-mock.ts — import that helper
 * and keep all other src-module imports dynamic (see its header for the ordering rules).
 */
import { readFileSync } from 'node:fs';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { logger } from '../../../src/server/logger.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { features, featuresOff } from './handler-test-config.js';
import { AdtClient, createClient, mockFetch } from './setup-undici-mock.js';

const catalog = readFileSync(new URL('../../fixtures/xml/replacement-catalog-scarr.xml', import.meta.url), 'utf8');
const { handleToolCall, hasRequiredScope, TOOL_SCOPES } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures, setCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const { normalizeObjectType, stripLlmEmptyValues, normalizeTypeArgsForValidation } = await import(
  '../../../src/handlers/object-types.js'
);
const { warnCdsReservedKeywords } = await import('../../../src/handlers/cds-hints.js');
const { parseArgs } = await import('../../../src/server/config.js');

describe('tool dispatch & cross-cutting handler behavior', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // Default: return ABAP source with CSRF token for any request
    mockFetch.mockResolvedValue(
      mockResponse(200, "REPORT zhello.\nWRITE: / 'Hello'.", { 'x-csrf-token': 'mock-csrf-token' }),
    );
  });

  describe('unknown tool', () => {
    it('returns error for unknown tool name', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'UnknownTool', {});
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Unknown tool');
    });
  });

  describe('error handling', () => {
    it('returns isError=true for all error responses', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'INVALID_TYPE',
        name: 'X',
      });
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(1);
      expect(result.content[0]?.type).toBe('text');
    });

    it('catches non-Error exceptions', async () => {
      // This tests the catch(err) path with a non-Error value
      const client = new AdtClient({
        baseUrl: 'http://sap:8000',
        safety: { ...unrestrictedSafetyConfig(), allowFreeSQL: false },
      });
      const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT * FROM T000',
      });
      expect(result.isError).toBe(true);
    });
  });

  describe('scope enforcement', () => {
    const readAuth: AuthInfo = {
      token: 'test-token',
      clientId: 'test-client',
      scopes: ['read'],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };

    const writeAuth: AuthInfo = {
      token: 'test-token',
      clientId: 'test-client',
      scopes: ['read', 'write'],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };

    const dataAuth: AuthInfo = {
      token: 'test-token',
      clientId: 'test-client',
      scopes: ['read', 'data'],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };

    const sqlAuth: AuthInfo = {
      token: 'test-token',
      clientId: 'test-client',
      scopes: ['read', 'sql'],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };

    it('allows SAPRead with read scope', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPRead',
        { type: 'PROG', name: 'ZHELLO' },
        readAuth,
      );
      expect(result.isError).toBeUndefined();
    });

    // ── Privilege-escalation regression (security audit 2026-06) ──
    // The scope key must be derived from the SAME normalized value the handler
    // dispatches on. Before the fix, the lookup read the RAW `type`, so a value
    // that missed the `SAPRead.TABLE_CONTENTS` policy key here — but was then
    // canonicalized into the data-scoped `TABLE_CONTENTS` for the handler —
    // slipped past the gate with only `read` scope. Two such forms existed:
    it('blocks SAPRead TABLE_CONTENTS passed as an ARRAY with read-only scope', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPRead',
        // typeof ["TABLE_CONTENTS"] === "object" → used to yield an undefined
        // policy key → base `read`; String() coercion now maps it to the
        // data-scoped TABLE_CONTENTS policy.
        { type: ['TABLE_CONTENTS'], name: 'T000' },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'data'");
    });

    it('blocks SAPRead TABLE_CONTENTS passed as a LOWERCASE string with read-only scope', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPRead',
        // "table_contents" matched no policy key (keys are upper-case) → base
        // `read`; normalizing first upper-cases it before the lookup.
        { type: 'table_contents', name: 'T000' },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'data'");
    });

    it('allows SAPRead TABLE_CONTENTS in array form with data scope (normalization keeps the legit path)', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPRead',
        { type: ['TABLE_CONTENTS'], name: 'T000' },
        dataAuth,
      );
      // Scope check passes (data ≥ data); it may still fail downstream for
      // non-scope reasons, but must NOT be a scope rejection.
      expect(result.content[0]?.text ?? '').not.toContain('Insufficient scope');
    });

    it('blocks SAPWrite with read-only scope', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPWrite',
        { type: 'PROG', name: 'ZHELLO', source: 'test' },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'write'");
      expect(result.content[0]?.text).toContain('SAPWrite');
    });

    it('allows SAPWrite with write scope', async () => {
      // SAPWrite will fail (unknown tool in switch), but it should NOT be blocked by scope
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPWrite',
        { type: 'PROG', name: 'ZHELLO', source: 'test' },
        writeAuth,
      );
      // Should reach the switch statement, not be blocked by scope
      expect(result.content[0]?.text).not.toContain('Insufficient scope');
    });

    it('allows SAPTransport with write scope', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPTransport',
        { action: 'list' },
        writeAuth,
      );
      // Should reach the switch, not blocked by scope
      expect(result.content[0]?.text).not.toContain('Insufficient scope');
    });

    it('allows SAPTransport read actions with read scope (v0.7: check/history/list/get require read, not write)', async () => {
      // This test inverts the v0.6 behavior — SAPTransport.list is now classified as read.
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPTransport', { action: 'list' }, readAuth);
      // Not blocked by scope — may error for other reasons (e.g., SAP backend), but not "Insufficient scope".
      expect(result.content[0]?.text).not.toContain('Insufficient scope');
    });

    it('blocks SAPTransport write actions with read scope', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPTransport',
        { action: 'create', description: 'Test' },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'transports'");
    });

    it('allows SAPManage probe/features actions with read scope', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPManage',
        { action: 'features' },
        readAuth,
      );
      expect(result.content[0]?.text).not.toContain('Insufficient scope');
    });

    it('blocks SAPManage write actions with read scope', async () => {
      for (const action of ['create_package', 'set_api_state']) {
        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPManage', { action }, readAuth);
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain("Insufficient scope: 'write'");
        expect(result.content[0]?.text).toContain(`SAPManage(action="${action}")`);
      }
    });

    it('blocks SAP(manage) write sub-action escalation with read scope', async () => {
      // Hyperfocused SAP.manage is a coarse "go call SAPManage"; action-level check happens
      // downstream when the inner SAPManage action is dispatched, not here.
      // The hyperfocused outer call requires 'write' scope (SAP.manage is write in ACTION_POLICY).
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAP',
        { action: 'manage', params: { action: 'create_package' } },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Insufficient scope');
    });

    it('allows SAPManage write actions with write scope (scope check passes)', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPManage',
        { action: 'create_package' },
        writeAuth,
      );
      // Should proceed to handler-level validation, not action-scope rejection.
      expect(result.content[0]?.text).not.toContain("Insufficient scope: 'write'");
      expect(result.content[0]?.text).toContain('"name" is required');
    });

    it('blocks SAPQuery with read-only scope (requires sql)', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPQuery',
        { sql: 'SELECT * FROM t000' },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'sql'");
    });

    it('blocks SAPQuery with data-only scope (requires sql)', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPQuery',
        { sql: 'SELECT * FROM t000' },
        dataAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'sql'");
    });

    it('allows SAPQuery with sql scope (sql implies data)', async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPQuery',
        { sql: 'SELECT * FROM t000' },
        sqlAuth,
      );
      // Should reach the handler, not blocked by scope
      expect(result.content[0]?.text).not.toContain('Insufficient scope');
    });

    it("blocks SAPSearch tadir_lookup source='db' with viewer (read-only) scope", async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPSearch',
        { searchType: 'tadir_lookup', names: ['ZA'], source: 'db' },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'sql'");
    });

    it("blocks SAPSearch tadir_lookup source='both' with viewer (read-only) scope", async () => {
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPSearch',
        { searchType: 'tadir_lookup', names: ['ZA'], source: 'both' },
        readAuth,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'sql'");
    });

    it("allows SAPSearch tadir_lookup default (source='adt' / unset) with read scope", async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPSearch',
        { searchType: 'tadir_lookup', names: ['ZA'] },
        readAuth,
      );
      // Should reach the handler — not blocked by scope.
      expect(result.content[0]?.text).not.toContain('Insufficient scope');
    });

    it('allows all tools when no authInfo (backward compat)', async () => {
      // No authInfo = no scope enforcement (stdio mode, API key without XSUAA)
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZHELLO' });
      expect(result.isError).toBeUndefined();
    });

    it('includes user scopes in error message', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {}, readAuth);
      expect(result.content[0]?.text).toContain('Your scopes: [read]');
    });

    it('write scope implies read for SAPRead', async () => {
      // User with only write scope (no explicit read) can access SAPRead
      const writeOnlyAuth: AuthInfo = {
        token: 'test-token',
        clientId: 'test-client',
        scopes: ['write'],
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      };
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPRead',
        { type: 'PROG', name: 'ZHELLO' },
        writeOnlyAuth,
      );
      expect(result.isError).toBeUndefined();
    });
  });

  describe('TOOL_SCOPES (back-compat re-export derived from ACTION_POLICY)', () => {
    it('maps read tools to read scope', () => {
      // SAPTransport is now read at tool-level (check/history/list/get).
      // Mutations require the `transports` scope via action-level policy.
      for (const tool of [
        'SAPRead',
        'SAPSearch',
        'SAPNavigate',
        'SAPContext',
        'SAPLint',
        'SAPDiagnose',
        'SAPGit',
        'SAPTransport',
      ]) {
        expect(TOOL_SCOPES[tool]).toBe('read');
      }
    });

    it('maps write tools to write scope', () => {
      // SAPManage default is write (create/delete/change_package mutate); individual
      // read actions (features/probe/cache_stats/flp_list_*) have action-level read scope.
      for (const tool of ['SAPWrite', 'SAPActivate', 'SAPManage']) {
        expect(TOOL_SCOPES[tool]).toBe('write');
      }
    });

    it('maps SAPQuery to sql scope', () => {
      expect(TOOL_SCOPES.SAPQuery).toBe('sql');
    });

    it('covers all 12 tools', () => {
      expect(Object.keys(TOOL_SCOPES)).toHaveLength(12);
    });
  });

  describe('hasRequiredScope', () => {
    function makeAuth(scopes: string[]): AuthInfo {
      return {
        token: 'test-token',
        clientId: 'test-client',
        scopes,
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      };
    }

    it('returns true for direct scope match', () => {
      expect(hasRequiredScope(makeAuth(['read']), 'read')).toBe(true);
      expect(hasRequiredScope(makeAuth(['write']), 'write')).toBe(true);
      expect(hasRequiredScope(makeAuth(['data']), 'data')).toBe(true);
      expect(hasRequiredScope(makeAuth(['sql']), 'sql')).toBe(true);
    });

    it('returns false when scope is missing', () => {
      expect(hasRequiredScope(makeAuth(['read']), 'write')).toBe(false);
      expect(hasRequiredScope(makeAuth(['read']), 'data')).toBe(false);
      expect(hasRequiredScope(makeAuth(['data']), 'read')).toBe(false);
    });

    it('write implies read', () => {
      expect(hasRequiredScope(makeAuth(['write']), 'read')).toBe(true);
    });

    it('sql implies data', () => {
      expect(hasRequiredScope(makeAuth(['sql']), 'data')).toBe(true);
    });

    it('write does NOT imply data', () => {
      expect(hasRequiredScope(makeAuth(['write']), 'data')).toBe(false);
    });

    it('sql does NOT imply read', () => {
      expect(hasRequiredScope(makeAuth(['sql']), 'read')).toBe(false);
    });

    it('returns false for empty scopes', () => {
      expect(hasRequiredScope(makeAuth([]), 'read')).toBe(false);
      expect(hasRequiredScope(makeAuth([]), 'write')).toBe(false);
      expect(hasRequiredScope(makeAuth([]), 'data')).toBe(false);
      expect(hasRequiredScope(makeAuth([]), 'sql')).toBe(false);
    });

    it('admin scope implies ALL other scopes (v0.7 change)', () => {
      expect(hasRequiredScope(makeAuth(['admin']), 'read')).toBe(true);
      expect(hasRequiredScope(makeAuth(['admin']), 'write')).toBe(true);
      expect(hasRequiredScope(makeAuth(['admin']), 'data')).toBe(true);
      expect(hasRequiredScope(makeAuth(['admin']), 'sql')).toBe(true);
      expect(hasRequiredScope(makeAuth(['admin']), 'transports')).toBe(true);
      expect(hasRequiredScope(makeAuth(['admin']), 'git')).toBe(true);
    });
  });

  describe('error guidance', () => {
    it.each([
      ['SAPRead', { type: 'TABLE_CONTENTS', name: 'USR02' }],
      ['SAPQuery', { sql: 'SELECT * FROM USR02' }],
    ])('preserves the experimental policy reason for %s and classifies it in audit', async (tool, args) => {
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        const safety = { ...unrestrictedSafetyConfig(), blockedDataSources: ['USR02'] };
        const client = new AdtClient({ baseUrl: 'http://sap:8000', safety });
        const result = await handleToolCall(
          client,
          { ...DEFAULT_CONFIG, allowDataPreview: true, allowFreeSQL: true, blockedDataSources: ['USR02'] },
          tool,
          args,
        );
        const text = result.content[0]?.text ?? '';
        expect(result.isError).toBe(true);
        expect(text).toContain('DATA_SOURCE_BLOCKED');
        expect(text).toContain('request denied before data execution');
        expect(text).toContain('USR02');
        expect(text).not.toContain('Set SAP_ALLOW_DATA_PREVIEW');

        const endEvent = auditSpy.mock.calls
          .map(([event]) => event)
          .find(
            (event) =>
              typeof event === 'object' &&
              event !== null &&
              (event as { event?: string; status?: string }).event === 'tool_call_end' &&
              (event as { event?: string; status?: string }).status === 'error',
          ) as { errorClass?: string } | undefined;
        expect(endEvent?.errorClass).toBe('DataSourcePolicyError:DATA_SOURCE_BLOCKED');
      } finally {
        auditSpy.mockRestore();
      }
    });

    it('keeps lineage failures actionable without leaking SAP diagnostics in minimal-error mode', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError('locked by SECRETUSER in DEVK900001', 423, '/sap/bc/adt/repository/informationsystem/search'),
      );
      const safety = { ...unrestrictedSafetyConfig(), blockedDataSources: ['USR02'] };
      const client = new AdtClient({ baseUrl: 'http://sap:8000', safety });

      const result = await handleToolCall(
        client,
        {
          ...DEFAULT_CONFIG,
          allowDataPreview: true,
          allowFreeSQL: true,
          blockedDataSources: ['USR02'],
          minimalErrors: true,
        },
        'SAPQuery',
        { sql: 'SELECT * FROM SCARR' },
      );
      const text = result.content[0]?.text ?? '';

      expect(result.isError).toBe(true);
      // Minimal mode keeps exactly what the model needs to act...
      expect(text).toContain('DATA_LINEAGE_UNRESOLVED');
      expect(text).toContain('executed=false');
      expect(text).toMatch(/decisionId=dsp_[0-9a-f]+/);
      // ...and nothing that is policy-sensitive or backend-derived.
      expect(text).not.toMatch(/SECRETUSER|DEVK900001|informationsystem/i);
      expect(text).not.toContain('HTTP 423');
      expect(text).not.toContain('SCARR');
      expect(text).not.toContain('SAP_BLOCKED_DATA_SOURCES');
    });

    it('explains unavailable policy metadata safely in minimal-error mode', async () => {
      mockFetch.mockImplementation(async (url: string) =>
        String(url).includes('/datapreview/')
          ? mockResponse(404, 'unavailable')
          : mockResponse(
              200,
              '<?xml version="1.0"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="/sap/bc/adt/ddic/tables/SCARR" adtcore:type="TABL/DT" adtcore:name="SCARR"/></adtcore:objectReferences>',
              { 'x-csrf-token': 'T' },
            ),
      );
      const safety = { ...unrestrictedSafetyConfig(), blockedDataSources: ['USR02'] };
      const client = new AdtClient({ baseUrl: 'http://sap:8000', safety });
      // A non-table entry means discovery is loaded while proving the table collection is absent.
      client.http.setDiscoveryMap(new Map([['/sap/bc/adt/ddic/structures', ['text/plain']]]));

      const result = await handleToolCall(
        client,
        {
          ...DEFAULT_CONFIG,
          allowDataPreview: true,
          allowFreeSQL: true,
          blockedDataSources: ['USR02'],
          minimalErrors: true,
        },
        'SAPQuery',
        { sql: 'SELECT * FROM SCARR' },
      );
      const text = result.content[0]?.text ?? '';

      expect(result.isError).toBe(true);
      expect(text).toContain('DATA_POLICY_UNAVAILABLE');
      expect(text).not.toContain('7.52');
      expect(text).toContain('executed=false');
      expect(text).toContain('Retrying unchanged');
      expect(text).not.toMatch(/SCARR|USR02|SAP_BLOCKED_DATA_SOURCES|\/ddic\/tables/i);
    });

    it('keeps internal data-operation denials minimal while preserving the feature guidance', async () => {
      mockFetch.mockReset();
      const safety = { ...unrestrictedSafetyConfig(), blockedDataSources: ['TADIR'] };
      const client = new AdtClient({ baseUrl: 'http://sap:8000', safety });

      const result = await handleToolCall(
        client,
        {
          ...DEFAULT_CONFIG,
          allowDataPreview: true,
          allowFreeSQL: true,
          blockedDataSources: ['TADIR'],
          minimalErrors: true,
        },
        'SAPSearch',
        { searchType: 'tadir_lookup', names: ['ZFOO'], source: 'db' },
      );
      const text = result.content[0]?.text ?? '';

      expect(result.isError).toBe(true);
      expect(text).toContain('DATA_SOURCE_BLOCKED');
      expect(text).toContain('executed=false');
      // Registry guidance may name the operation's documented source, never the rule or the variable.
      expect(text).toContain('Affected: SAPSearch(searchType="tadir_lookup"');
      expect(text).toContain('Retry with source="adt"');
      expect(text).not.toContain('Source path');
      expect(text).not.toContain('SAP_BLOCKED_DATA_SOURCES');
    });

    it('minimal mode redacts the client message but never the audit record', async () => {
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        mockFetch.mockReset();
        const safety = { ...unrestrictedSafetyConfig(), blockedDataSources: ['USR02'] };
        const client = new AdtClient({ baseUrl: 'http://sap:8000', safety });

        const result = await handleToolCall(
          client,
          {
            ...DEFAULT_CONFIG,
            allowDataPreview: true,
            allowFreeSQL: true,
            blockedDataSources: ['USR02'],
            minimalErrors: true,
          },
          'SAPQuery',
          { sql: 'SELECT * FROM USR02' },
        );
        const text = result.content[0]?.text ?? '';
        expect(text).toContain('DATA_SOURCE_BLOCKED');
        expect(text).not.toContain('USR02');

        const decision = auditSpy.mock.calls
          .map(([event]) => event as unknown as Record<string, unknown>)
          .find((event) => event?.event === 'data_source_policy_decision');

        // The protected record keeps the complete normalized decision.
        expect(decision).toBeDefined();
        expect(decision?.decision).toBe('deny');
        expect(decision?.code).toBe('DATA_SOURCE_BLOCKED');
        expect(decision?.executed).toBe(false);
        expect(decision?.matchedSource).toBe('USR02');
        expect(decision?.sourcePath).toEqual(['USR02']);
        expect(decision?.policyFingerprint).toMatch(/^[0-9a-f]{64}$/);
        expect(String(decision?.decisionId)).toMatch(/^dsp_/);
        // …and no SQL text or row data.
        expect(JSON.stringify(decision)).not.toContain('SELECT');
      } finally {
        auditSpy.mockRestore();
      }
    });

    it('emits exactly one allow decision per logical request', async () => {
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        mockFetch.mockReset();
        mockFetch.mockImplementation(async (url: string, opts: RequestInit) => {
          const u = String(url);
          if (u.includes('/repository/informationsystem/search')) {
            return mockResponse(
              200,
              '<?xml version="1.0"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
                '<adtcore:objectReference adtcore:uri="/sap/bc/adt/ddic/tables/scarr" adtcore:type="TABL/DT" adtcore:name="SCARR"/>' +
                '</adtcore:objectReferences>',
            );
          }
          if (String(opts.body).includes('FROM DD02L AS d')) return mockResponse(200, catalog);
          return mockResponse(
            200,
            '<?xml version="1.0"?><dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview"/>',
            { 'x-csrf-token': 'T' },
          );
        });
        const safety = { ...unrestrictedSafetyConfig(), blockedDataSources: ['USR02'] };
        const client = new AdtClient({ baseUrl: 'http://sap:8000', safety });

        await handleToolCall(
          client,
          { ...DEFAULT_CONFIG, allowDataPreview: true, allowFreeSQL: true, blockedDataSources: ['USR02'] },
          'SAPQuery',
          { sql: "SELECT * FROM SCARR WHERE CARRID IN ('A','B','C','D','E','F','G','H','I','J')" },
        );

        const decisions = auditSpy.mock.calls
          .map(([event]) => event as unknown as Record<string, unknown>)
          .filter((event) => event?.event === 'data_source_policy_decision');
        // One decision for the whole logical request, even though chunking may split the SQL.
        expect(decisions).toHaveLength(1);
        expect(decisions[0]?.decision).toBe('allow');
        expect(decisions[0]?.directRoots).toEqual(['SCARR']);
      } finally {
        auditSpy.mockRestore();
      }
    });

    it.each(['Not found', 'ZNONEXIST does not have any inactive version'])(
      'program 404 retains the SAPSearch hint: %s',
      async (message) => {
        mockFetch.mockReset();
        // Make the mock reject with a 404 AdtApiError
        mockFetch.mockRejectedValueOnce(
          new AdtApiError(message, 404, '/sap/bc/adt/programs/programs/ZNONEXIST/source/main', message),
        );
        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
          type: 'PROG',
          name: 'ZNONEXIST',
        });
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain('SAPSearch');
        expect(result.content[0]?.text).toContain('ZNONEXIST');
        expect(result.content[0]?.text).not.toContain('testclasses');
      },
    );

    it('401 error includes client hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(new AdtApiError('Auth failed', 401, '/sap/bc/adt/core/discovery'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('SAP_CLIENT');
    });

    it.each([
      [
        '/sap/bc/adt/datapreview/freestyle?rowNumber=10',
        'SAPQuery',
        { sql: "SELECT MANDT FROM T000 WHERE MANDT = '001'" },
      ],
      [
        '/sap/bc/adt/datapreview/ddic?rowNumber=10&ddicEntityName=T000',
        'SAPRead',
        { type: 'TABLE_CONTENTS', name: 'T000', sqlFilter: "MANDT = '001'" },
      ],
    ])('gives cautious WAF guidance for a bare data-preview 403 at %s', async (path, tool, args) => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(new AdtApiError('Forbidden', 403, path, 'Forbidden'));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, tool, args);
      const text = result.content[0]?.text ?? '';

      expect(result.isError).toBe(true);
      expect(text).toMatch(/possible upstream WAF|possible.*body inspection/i);
      expect(text).toContain('rejected CSRF/session pair');
      expect(text).toContain('gateway logs');
      expect(text).toContain('scoped WAF rule exclusion');
      expect(text).toContain('SAP_GZIP_DATAPREVIEW_BODY');
      expect(text).not.toContain('SAP_PASSWORD');
    });

    it('keeps the cautious WAF guidance in minimal-error mode without exposing the response body', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError('403 Forbidden', 403, '/sap/bc/adt/datapreview/freestyle?rowNumber=10', '403 Forbidden'),
      );

      const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, minimalErrors: true }, 'SAPQuery', {
        sql: "SELECT MANDT FROM T000 WHERE MANDT = '001'",
      });
      const text = result.content[0]?.text ?? '';

      expect(result.isError).toBe(true);
      expect(text).toMatch(/possible upstream WAF|possible.*body inspection/i);
      expect(text).toContain('request ID');
      expect(text).toContain('gateway logs');
      expect(text).toContain('rejected CSRF/session pair');
      expect(text).toContain('SAP_GZIP_DATAPREVIEW_BODY');
      expect(text).not.toContain('403 Forbidden');
      expect(text).not.toContain('SAP_PASSWORD');
    });

    it('does not label a structured SAP authorization fault on data preview as a WAF', async () => {
      const xml =
        '<exc:exception><type id="ExceptionNotAuthorized"/><localizedMessage>No authorization for S_TABU_NAM</localizedMessage></exc:exception>';
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError('Forbidden', 403, '/sap/bc/adt/datapreview/freestyle?rowNumber=10', xml),
      );

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: "SELECT MANDT FROM T000 WHERE MANDT = '001'",
      });
      const text = result.content[0]?.text ?? '';

      expect(text).toContain('SU53');
      expect(text).not.toContain('WAF');
      expect(text).not.toContain('SAP_GZIP_DATAPREVIEW_BODY');
    });

    it('keeps normal authorization guidance for an unfiltered, bodyless DDIC preview 403', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError('Forbidden', 403, '/sap/bc/adt/datapreview/ddic?rowNumber=10&ddicEntityName=T000', 'Forbidden'),
      );

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TABLE_CONTENTS',
        name: 'T000',
      });
      const text = result.content[0]?.text ?? '';

      expect(text).toContain('Authorization error');
      expect(text).not.toContain('WAF');
      expect(text).not.toContain('SAP_GZIP_DATAPREVIEW_BODY');
    });

    it.each([
      [403, '/sap/bc/adt/programs/programs/ZTEST/source/main'],
      [403, '/sap/bc/adt/datapreview/freestyle-extra'],
      [404, '/sap/bc/adt/datapreview/freestyle'],
      [500, '/sap/bc/adt/datapreview/freestyle'],
    ])('does not add WAF guidance for status %s at %s', async (status, path) => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(new AdtApiError('Forbidden', status, path, 'Forbidden'));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      const text = result.content[0]?.text ?? '';

      expect(text).not.toContain('WAF');
      expect(text).not.toContain('SAP_GZIP_DATAPREVIEW_BODY');
    });

    it('shows SAP error text entity-decoded, and none of it in minimal-error mode', async () => {
      const body =
        '<?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">' +
        '<namespace id="com.sap.adt"/><type id="uriMappingError"/>' +
        '<message lang="EN">Invalid URI: /x?a=1&amp;b=2 &lt;tag&gt;</message>' +
        '<localizedMessage lang="EN">Invalid URI: /x?a=1&amp;b=2 &lt;tag&gt;</localizedMessage>' +
        '<localizedMessage lang="EN">Second &amp; &amp;lt;last&amp;gt;</localizedMessage>' +
        '<properties><entry key="T100KEY-V1">/x?a=1&amp;b=2</entry></properties></exc:exception>';
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, body));

      const shown = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZTEST' });
      const text = shown.content[0]?.text ?? '';
      expect(text).toContain('Invalid URI: /x?a=1&b=2 <tag>');
      expect(text).toContain('Second & &lt;last&gt;');
      expect(text).toContain('V1=/x?a=1&b=2');
      expect(text).not.toContain('&amp;');

      const hidden = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, minimalErrors: true }, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(hidden.content[0]?.text).toContain('ARC1_MINIMAL_ERRORS=true');
      expect(hidden.content[0]?.text).not.toContain('Invalid URI');
    });
  });

  describe('SAP domain error classification hints', () => {
    it.each([
      ['onprem', undefined, true],
      ['btp', undefined, false],
      ['auto', 'btp', false],
      ['auto', 'onprem', true],
      ['auto', undefined, false],
    ] as const)('shows lock guidance for configured %s and detected %s', async (systemType, detected, classic) => {
      setCachedFeatures(detected ? { systemType: detected } : undefined);
      try {
        mockFetch.mockReset();
        mockFetch.mockRejectedValueOnce(
          new AdtApiError(
            'Conflict',
            409,
            '/sap/bc/adt/oo/interfaces/ZIF_TEST/source/main',
            `<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <type id="ExceptionResourceLockedByAnotherUser"/>
  <exc:localizedMessage lang="EN">Object is locked by user DEVELOPER in task E19K900001</exc:localizedMessage>
</exc:exception>`,
          ),
        );
        const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, systemType }, 'SAPRead', {
          type: 'INTF',
          name: 'ZIF_TEST',
        });
        expect(result.isError).toBe(true);
        if (classic) expect(result.content[0]?.text).toContain('SAP Transaction: SM12');
        else {
          expect(result.content[0]?.text).toContain('ADT editor holding the lock');
          expect(result.content[0]?.text).not.toMatch(/SM12|SE80/);
        }
        expect(result.content[0]?.text).toContain('DEVELOPER');
        expect(result.content[0]?.text).toContain('E19K900001');
      } finally {
        resetCachedFeatures();
      }
    });

    it('423 lock handle error returns enqueue hint (release unknown → combined guidance)', async () => {
      resetCachedFeatures(); // no detected release → unknown-release branch
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError(
          'Locked',
          423,
          '/sap/bc/adt/ddic/ddl/sources/ZI_TEST/source/main',
          '<exc:exception><type id="ExceptionResourceInvalidLockHandle"/><localizedMessage>Invalid lock handle</localizedMessage></exc:exception>',
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZPROG' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Lock handle is invalid or expired');
      // Release unknown → still point at the real fix for < 7.51 (abapfs_extensions);
      // SAP Note 2727890 is kept only as a "separate, narrow bug" mention (issue #293).
      expect(result.content[0]?.text).toContain('abapfs_extensions');
      expect(result.content[0]?.text).toContain('2727890');
    });

    it('423 on detected SAP_BASIS < 7.51 leads with the abapfs_extensions fix', async () => {
      setCachedFeatures({ ...featuresOff(), abapRelease: '750', systemType: 'onprem' });
      try {
        mockFetch.mockReset();
        mockFetch.mockRejectedValueOnce(
          new AdtApiError(
            'Locked',
            423,
            '/sap/bc/adt/programs/programs/ZPROG/source/main',
            '<exc:exception><type id="ExceptionResourceInvalidLockHandle"/></exc:exception>',
          ),
        );
        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZPROG' });
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain('abapfs_extensions');
        expect(result.content[0]?.text).toContain('750');
      } finally {
        resetCachedFeatures();
      }
    });

    it('423 on detected SAP_BASIS >= 7.51 does NOT mention abapfs_extensions', async () => {
      setCachedFeatures({ ...featuresOff(), abapRelease: '758', systemType: 'onprem' });
      try {
        mockFetch.mockReset();
        mockFetch.mockRejectedValueOnce(
          new AdtApiError(
            'Locked',
            423,
            '/sap/bc/adt/programs/programs/ZPROG/source/main',
            '<exc:exception><type id="ExceptionResourceInvalidLockHandle"/></exc:exception>',
          ),
        );
        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZPROG' });
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).not.toContain('abapfs_extensions');
        expect(result.content[0]?.text).toContain('Retry first');
      } finally {
        resetCachedFeatures();
      }
    });

    it('403 authorization XML returns SU53/PFCG hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError(
          'Forbidden',
          403,
          '/sap/bc/adt/programs/programs/ZPROG/source/main',
          '<exc:exception><type id="ExceptionNotAuthorized"/><localizedMessage>No authorization for S_DEVELOP</localizedMessage></exc:exception>',
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZPROG' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('SU53');
      expect(result.content[0]?.text).toContain('PFCG');
      expect(result.content[0]?.text).toContain('S_DEVELOP');
    });

    it('409 already-exists error returns object-exists hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError(
          'Conflict',
          409,
          '/sap/bc/adt/ddic/ddl/sources',
          '<exc:exception><type id="ExceptionResourceCreationFailure"/><localizedMessage>Object does already exist</localizedMessage></exc:exception>',
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZA_TEST' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('already exists');
      expect(result.content[0]?.text).toContain('Inspect its identity, package and source');
      expect(result.content[0]?.text).toContain('Do not blindly repeat create or overwrite');
    });

    it('400 activation dependency message returns activation hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError(
          'Bad request',
          400,
          '/sap/bc/adt/activation',
          'Activation failed: dependency ZI_TRAVEL is inactive and not active',
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', {
        type: 'DDLS',
        name: 'ZI_TRAVEL',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("SAPRead(type='INACTIVE_OBJECTS')");
      expect(result.content[0]?.text).toContain('SAPActivate');
    });

    it('unclassifiable 409 falls through without domain-specific hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError('Conflict', 409, '/sap/bc/adt/programs/programs/ZPROG/source/main', 'generic conflict'),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZPROG' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).not.toContain('SM12');
      expect(result.content[0]?.text).not.toContain('SU53');
      expect(result.content[0]?.text).not.toContain('INACTIVE_OBJECTS');
    });

    it('audit logging includes domain category in errorClass', async () => {
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        mockFetch.mockReset();
        mockFetch.mockRejectedValueOnce(
          new AdtApiError(
            'Conflict',
            409,
            '/sap/bc/adt/programs/programs/ZPROG/source/main',
            '<exc:exception><type id="ExceptionResourceLockedByAnotherUser"/><localizedMessage>Object is locked by user DEV1 in task E19K900001</localizedMessage></exc:exception>',
          ),
        );

        await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
          type: 'PROG',
          name: 'ZPROG',
        });

        const endEvent = auditSpy.mock.calls
          .map(([event]) => event)
          .find(
            (event) =>
              typeof event === 'object' &&
              event !== null &&
              (event as { event?: string; status?: string }).event === 'tool_call_end' &&
              (event as { event?: string; status?: string }).status === 'error',
          ) as { errorClass?: string } | undefined;
        expect(endEvent?.errorClass).toBe('AdtApiError:lock-conflict');
      } finally {
        auditSpy.mockRestore();
      }
    });

    // Agent attribution: dispatch RESOLVES the agent and stamps tool_call_start explicitly (the
    // request context opens after that event, so on stdio there is nothing to inherit from).
    // Later events pick it up via the context merge in Logger.emitAudit — covered in logger.test.ts.
    function startEventAgent(calls: unknown[][]): string | undefined {
      return calls
        .map(([e]) => e as { event?: string; clientAgent?: string })
        .find((e) => e.event === 'tool_call_start')?.clientAgent;
    }

    it('attributes the calling agent from the MCP handshake', async () => {
      // stdio: the connection is persistent, so the SDK Server knows the client precisely.
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        const fakeServer = { getClientVersion: () => ({ name: 'claude-code', version: '1.2.3' }) };
        await handleToolCall(
          createClient(),
          DEFAULT_CONFIG,
          'SAPRead',
          { type: 'PROG', name: 'ZPROG' },
          undefined,
          fakeServer as never,
        );

        expect(startEventAgent(auditSpy.mock.calls)).toBe('claude-code/1.2.3');
      } finally {
        auditSpy.mockRestore();
      }
    });

    it('falls back to the agent captured at the HTTP edge', async () => {
      // Stateless HTTP: the per-request Server never saw `initialize`, so getClientVersion() is
      // undefined and the User-Agent seeded by serveMcpRequest is the only agent signal.
      const { requestContext } = await import('../../../src/server/context.js');
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        await requestContext.run({ requestId: 'REQ-EDGE', clientAgent: 'vscode/1.107.0' }, () =>
          handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZPROG' }),
        );

        expect(startEventAgent(auditSpy.mock.calls)).toBe('vscode/1.107.0');
      } finally {
        auditSpy.mockRestore();
      }
    });

    it('attributes blocked calls too — the events emitted before the request context opens', async () => {
      // A denial is the event where "which agent did this" matters most, and these fire before
      // requestContext.run, so they carry clientAgent explicitly rather than inheriting it.
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        const fakeServer = { getClientVersion: () => ({ name: 'claude-code', version: '1.2.3' }) };
        await handleToolCall(
          createClient(),
          { ...DEFAULT_CONFIG, denyActions: ['SAPRead'] },
          'SAPRead',
          { type: 'PROG', name: 'ZPROG' },
          undefined,
          fakeServer as never,
        );

        const blocked = auditSpy.mock.calls
          .map(([e]) => e as { event?: string; clientAgent?: string })
          .find((e) => e.event === 'safety_blocked');
        expect(blocked?.clientAgent).toBe('claude-code/1.2.3');
      } finally {
        auditSpy.mockRestore();
      }
    });

    it('prefers the handshake identity over the HTTP-edge fallback', async () => {
      const { requestContext } = await import('../../../src/server/context.js');
      const auditSpy = vi.spyOn(logger, 'emitAudit');
      try {
        const fakeServer = { getClientVersion: () => ({ name: 'claude-code', version: '1.2.3' }) };
        await requestContext.run({ requestId: 'REQ-EDGE', clientAgent: 'node' }, () =>
          handleToolCall(
            createClient(),
            DEFAULT_CONFIG,
            'SAPRead',
            { type: 'PROG', name: 'ZPROG' },
            undefined,
            fakeServer as never,
          ),
        );

        expect(startEventAgent(auditSpy.mock.calls)).toBe('claude-code/1.2.3');
      } finally {
        auditSpy.mockRestore();
      }
    });

    it('network errors include probe-first connectivity guidance', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:8000'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'PROG', name: 'ZPROG' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Cannot reach the SAP system');
      expect(result.content[0]?.text).toContain('SAPRead(type="SYSTEM")');
      expect(result.content[0]?.text).toContain('batch/parallel');
    });

    it('network errors on SAPRead SYSTEM mention failed probe specifically', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:8000'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'SYSTEM' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Connectivity probe failed');
      expect(result.content[0]?.text).toContain('before running any batch or parallel tool calls');
    });
  });

  describe('BTP ABAP handler adaptation', () => {
    /** Create minimal BTP-detected features for testing */
    function setBtpMode(): void {
      setCachedFeatures({
        ...features({ abapGit: false, gcts: false, ui5: false, ui5repo: false, flp: false }),
        abapRelease: '758',
        systemType: 'btp',
      });
    }

    afterEach(() => {
      resetCachedFeatures();
    });

    it('returns helpful error for PROG read on BTP', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'RSHOWTIM',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on BTP');
      expect(result.content[0]?.text).toContain('IF_OO_ADT_CLASSRUN');
    });

    it('returns helpful error for INCL read on BTP', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'INCL',
        name: 'ZSOME_INCLUDE',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on BTP');
      expect(result.content[0]?.text).toContain('ABAP Cloud');
    });

    it('returns helpful error for VIEW read on BTP', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'VIEW',
        name: 'V_T002',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on BTP');
      expect(result.content[0]?.text).toContain('CDS views');
    });

    it('returns helpful error for TEXT_ELEMENTS read on BTP', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TEXT_ELEMENTS',
        name: 'RSHOWTIM',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on BTP');
    });

    it('returns helpful error for VARIANTS read on BTP', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'VARIANTS',
        name: 'RSHOWTIM',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on BTP');
    });

    it('returns helpful error for SOBJ read on BTP', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'SOBJ',
        name: 'BUS2032',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on BTP');
      expect(result.content[0]?.text).toContain('BDEF');
    });

    it('allows CLAS read on BTP (works normally)', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'CLAS',
        name: 'ZCL_TEST',
      });
      // Should succeed (not an error about BTP)
      expect(result.isError).toBeUndefined();
    });

    it('returns helpful error for TRAN read on BTP', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TRAN',
        name: 'SE38',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on BTP');
    });

    it('allows TABL read of a DDIC structure on BTP (via /tables/→/structures/ fallback)', async () => {
      setBtpMode();
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(404, '<?xml version="1.0"?><error/>'));
      mockFetch.mockResolvedValueOnce(
        mockResponse(200, '@EndUserText.label : "Return Parameter"\ndefine type bapiret2 { ... }'),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TABL',
        name: 'BAPIRET2',
      });
      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toContain('bapiret2');
    });

    it('rejects type=STRU on BTP at the schema layer', async () => {
      setBtpMode();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'STRU',
        name: 'BAPIRET2',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Invalid arguments for SAPRead');
    });
  });

  describe('hyperfocused mode (SAP tool)', () => {
    it('routes SAP(read) to SAPRead', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAP', {
        action: 'read',
        type: 'PROG',
        name: 'ZHELLO',
      });
      expect(result.isError).toBeUndefined();
      // Should get the same result as SAPRead(PROG)
      expect(result.content[0]?.text).toBeTruthy();
    });

    it('forwards the advertised top-level version to SAPRead', async () => {
      // 'inactive', not 'active': an omitted version also defaults to ?version=active.
      const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, toolMode: 'hyperfocused' }, 'SAP', {
        action: 'read',
        type: 'PROG',
        name: 'ZHELLO',
        version: 'inactive',
      });
      expect(result.isError).toBeUndefined();
      const sourceCall = mockFetch.mock.calls.find((call: any[]) => String(call[0]).includes('/source/main'));
      expect(String(sourceCall?.[0])).toContain('/programs/programs/ZHELLO/source/main?version=inactive');
    });

    it('returns error for unknown SAP action', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAP', {
        action: 'invalid_action',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Unknown action');
    });

    it('refuses SAP(read) TABLE_QUERY with a sqlFilter before any request is sent', async () => {
      mockFetch.mockReset();
      const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, toolMode: 'hyperfocused' }, 'SAP', {
        action: 'read',
        type: 'TABLE_QUERY',
        name: 'T000',
        params: { sqlFilter: "MANDT = '000'", maxRows: 5 },
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('TABLE_QUERY does not accept sqlFilter');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('routes SAP(search) with params', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAP', {
        action: 'search',
        version: 'auto',
        params: { query: 'ZCL*' },
      });
      // Should succeed (mock returns data)
      expect(result.isError).toBeUndefined();
    });

    it.each([
      { version: 'active', serviceVersion: undefined, expected: '0001' },
      { version: 'auto', serviceVersion: '0002', expected: '0002' },
    ])(
      'keeps read version=$version separate from service version=$expected',
      async ({ version, serviceVersion, expected }) => {
        mockFetch.mockImplementation(async (url) =>
          String(url).includes('/publishjobs')
            ? mockResponse(
                200,
                '<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><SEVERITY>OK</SEVERITY></DATA></asx:values></asx:abap>',
              )
            : mockResponse(200, '<serviceBinding published="true" bindingCreated="true"/>', { 'x-csrf-token': 'T' }),
        );
        const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, toolMode: 'hyperfocused' }, 'SAP', {
          action: 'activate',
          type: 'SRVB',
          name: 'ZUI_TEST_O4',
          version,
          params: { action: 'publish_srvb', service_type: 'odatav4', version: serviceVersion },
        });
        expect(result.isError, result.content[0]?.text).toBeUndefined();
        const posts = mockFetch.mock.calls.filter(
          ([url, options]) => options?.method === 'POST' && String(url).includes('/publishjobs'),
        );
        expect(posts).toHaveLength(1);
        expect(new URL(String(posts[0]![0])).searchParams.get('serviceversion')).toBe(expected);
      },
    );
  });

  describe('normalizeObjectType', () => {
    it('normalizes all supported slash-type mappings', () => {
      // Issue #218 audit follow-up: every entry below is verified against either
      // Eclipse ADT apidoc 3.58.1 or live a4h+npl ADT responses captured
      // 2026-05-08. See docs/research/abap-types/types/<short>.md.
      const mappings: Array<[string, string]> = [
        ['PROG/P', 'PROG'],
        ['PROG/I', 'INCL'],
        ['CLAS/OC', 'CLAS'],
        ['INTF/OI', 'INTF'],
        ['FUGR/F', 'FUGR'], // function group container
        ['FUGR/FF', 'FUNC'], // function module — routes to FUNC, not FUGR
        ['DDLS/DF', 'DDLS'],
        ['DCLS/DL', 'DCLS'],
        ['BDEF/BDO', 'BDEF'],
        ['SRVD/SRV', 'SRVD'],
        ['SRVB/SVB', 'SRVB'],
        ['DDLX/EX', 'DDLX'],
        // TABL/DT (transparent table) and TABL/DS (DDIC structure) both
        // collapse to the canonical 'TABL' short type (Model B). STRU/DS is
        // a legacy slash-form alias that also maps to TABL. Bare 'STRU' is
        // intentionally NOT aliased so schema validation rejects it.
        ['TABL/DT', 'TABL'],
        ['TABL/DS', 'TABL'],
        ['STRU/DS', 'TABL'],
        ['DOMA/DD', 'DOMA'],
        ['DTEL/DE', 'DTEL'],
        ['MSAG/N', 'MSAG'],
        ['DEVC/K', 'DEVC'],
        ['TRAN/T', 'TRAN'], // was 'TRAN/O' pre-audit — ADT actually emits TRAN/T
        ['VIEW/DV', 'VIEW'], // was 'VIEW/V' pre-audit — ADT actually emits VIEW/DV
        ['SKTD/TYP', 'SKTD'],
      ];

      for (const [input, expected] of mappings) {
        expect(normalizeObjectType(input)).toBe(expected);
      }
    });

    it('passes through invented slash codes removed in PR (regression guard)', () => {
      // These were aliased pre-audit. The audit (docs/research/abap-types/) verified
      // they don't exist in ADT or any SAP source. Pass-through means schema
      // validation rejects them loudly so the breaking change surfaces.
      expect(normalizeObjectType('FUNC/FM')).toBe('FUNC/FM');
      expect(normalizeObjectType('CLAS/LI')).toBe('CLAS/LI');
      expect(normalizeObjectType('VIEW/V')).toBe('VIEW/V');
      expect(normalizeObjectType('TRAN/O')).toBe('TRAN/O');
    });

    it('is case-insensitive for friendly and slash types', () => {
      expect(normalizeObjectType('clas')).toBe('CLAS');
      expect(normalizeObjectType('Prog/P')).toBe('PROG');
      expect(normalizeObjectType('ktd')).toBe('SKTD');
    });

    it('passes through already-correct types', () => {
      expect(normalizeObjectType('CLAS')).toBe('CLAS');
      expect(normalizeObjectType('PROG')).toBe('PROG');
    });

    it('passes through unknown types', () => {
      expect(normalizeObjectType('UNKNOWN')).toBe('UNKNOWN');
    });

    it('returns empty string for empty or whitespace input', () => {
      expect(normalizeObjectType('')).toBe('');
      expect(normalizeObjectType('   ')).toBe('');
    });
  });

  describe('type auto-mappings wiring', () => {
    it('normalizes SAPWrite create type "CLAS/OC" to class endpoint', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(200, '', { 'x-csrf-token': 'T' }));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
        action: 'create',
        type: 'CLAS/OC',
        name: 'ZCL_NORMALIZED',
      });

      expect(result.isError).toBeUndefined();
      const createCall = mockFetch.mock.calls.find(
        (c: unknown[]) =>
          typeof c[0] === 'string' &&
          c[0].includes('/sap/bc/adt/oo/classes') &&
          typeof c[1] === 'object' &&
          (c[1] as Record<string, unknown>).method === 'POST',
      );
      expect(createCall).toBeDefined();
    });

    it('normalizes SAPRead type "clas" to class read endpoint', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(200, 'CLASS zcl_test DEFINITION.\nENDCLASS.', { 'x-csrf-token': 'T' }));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'clas',
        name: 'ZCL_TEST',
      });

      expect(result.isError).toBeUndefined();
      const readCall = mockFetch.mock.calls.find(
        (c: unknown[]) => typeof c[0] === 'string' && c[0].includes('/sap/bc/adt/oo/classes/'),
      );
      expect(readCall).toBeDefined();
    });
  });

  describe('5xx error hints in formatErrorForLLM', () => {
    it('500 error includes server error hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(500, 'Internal Server Error', { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('SAP application server error');
      expect(result.content[0]?.text).toContain('500');
      expect(result.content[0]?.text).toContain('SAPDiagnose');
    });

    it('503 error includes server error hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(503, 'Service Unavailable', { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('SAP application server error');
      expect(result.content[0]?.text).toContain('503');
    });

    it('502 error includes server error hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(502, 'Bad Gateway', { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('SAP application server error');
      expect(result.content[0]?.text).toContain('502');
    });
  });

  describe('SAP error enrichment in formatErrorForLLM', () => {
    it('includes additional localized messages from SAP XML response', async () => {
      const xmlResponse = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage lang="EN">DDL source could not be saved</exc:localizedMessage>
  <exc:localizedMessage lang="EN">Field "POSITION" is a reserved keyword (line 5, col 3)</exc:localizedMessage>
  <exc:localizedMessage lang="EN">Check CDS documentation for valid identifiers</exc:localizedMessage>
</exc:exception>`;
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, xmlResponse, { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Additional detail');
      expect(result.content[0]?.text).toContain('reserved keyword');
    });

    it('includes DDIC diagnostics instead of raw properties for T100KEY errors', async () => {
      const xmlResponse = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage lang="EN">Syntax error in DDL source</exc:localizedMessage>
  <exc:properties>
    <entry key="T100KEY-NO">039</entry>
    <entry key="LINE">15</entry>
    <entry key="COLUMN">8</entry>
  </exc:properties>
</exc:exception>`;
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, xmlResponse, { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      // DDIC diagnostics replace raw Properties when T100KEY entries are present
      expect(result.content[0]?.text).toContain('DDIC diagnostics:');
      expect(result.content[0]?.text).toContain('Line 15');
      expect(result.content[0]?.text).not.toContain('Properties:');
    });

    it('includes raw properties for non-DDIC errors without T100KEY entries', async () => {
      const xmlResponse = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage lang="EN">Some generic error</exc:localizedMessage>
  <exc:properties>
    <entry key="MSG_ID">CL</entry>
    <entry key="SEVERITY">E</entry>
  </exc:properties>
</exc:exception>`;
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, xmlResponse, { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Properties:');
      expect(result.content[0]?.text).toContain('MSG_ID=CL');
      expect(result.content[0]?.text).not.toContain('DDIC diagnostics:');
    });

    it('hides SAP diagnostic details from client-facing errors when minimal errors are enabled', async () => {
      const xmlResponse = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage lang="EN">Object is locked by SECRETUSER</exc:localizedMessage>
  <exc:properties>
    <entry key="LOCK_USER">SECRETUSER</entry>
    <entry key="TRANSPORT">DEVK900001</entry>
  </exc:properties>
</exc:exception>`;
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(423, xmlResponse, { 'x-csrf-token': 'T' }));

      const detailed = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(detailed.isError).toBe(true);
      expect(detailed.content[0]?.text).toContain('SECRETUSER');
      expect(detailed.content[0]?.text).toContain('DEVK900001');

      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(423, xmlResponse, { 'x-csrf-token': 'T' }));
      const minimal = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, minimalErrors: true }, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });

      expect(minimal.isError).toBe(true);
      const text = minimal.content[0]?.text ?? '';
      expect(text).toContain('ADT API error: status 423');
      expect(text).toContain('ARC1_MINIMAL_ERRORS=true');
      expect(text).not.toContain('SECRETUSER');
      expect(text).not.toContain('DEVK900001');
      expect(text).not.toContain('Properties:');
    });

    it('hides SAP diagnostic details by default for HTTP transport errors', async () => {
      const xmlResponse = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage lang="EN">Object is locked by HTTPSECRETUSER</exc:localizedMessage>
  <exc:properties>
    <entry key="LOCK_USER">HTTPSECRETUSER</entry>
    <entry key="TRANSPORT">DEVK900002</entry>
  </exc:properties>
</exc:exception>`;
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(423, xmlResponse, { 'x-csrf-token': 'T' }));

      const previousMinimalErrors = process.env.ARC1_MINIMAL_ERRORS;
      delete process.env.ARC1_MINIMAL_ERRORS;
      try {
        const httpConfig = parseArgs(['--transport', 'http-streamable', '--api-keys', 'test-key:viewer']);
        expect(httpConfig.minimalErrors).toBe(true);

        const result = await handleToolCall(createClient(), httpConfig, 'SAPRead', {
          type: 'PROG',
          name: 'ZTEST',
        });

        expect(result.isError).toBe(true);
        const text = result.content[0]?.text ?? '';
        expect(text).toContain('ADT API error: status 423');
        expect(text).toContain('ARC1_MINIMAL_ERRORS=true');
        expect(text).not.toContain('HTTPSECRETUSER');
        expect(text).not.toContain('DEVK900002');
        expect(text).not.toContain('Properties:');
      } finally {
        if (previousMinimalErrors === undefined) delete process.env.ARC1_MINIMAL_ERRORS;
        else process.env.ARC1_MINIMAL_ERRORS = previousMinimalErrors;
      }
    });

    it('includes DDIC diagnostics block when T100KEY entries are present', async () => {
      const xmlResponse = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage lang="EN">Can't save due to errors in source</exc:localizedMessage>
  <exc:properties>
    <entry key="T100KEY-MSGID">SBD_MESSAGES</entry>
    <entry key="T100KEY-MSGNO">007</entry>
    <entry key="T100KEY-V1">FIELD_X</entry>
    <entry key="LINE">5</entry>
  </exc:properties>
</exc:exception>`;
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, xmlResponse, { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TABL',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('DDIC diagnostics:');
      expect(result.content[0]?.text).toContain('[SBD_MESSAGES/007]');
    });

    it('does not add DDIC diagnostics block when no DDIC details are present', async () => {
      const xmlResponse = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage lang="EN">Object not found</exc:localizedMessage>
</exc:exception>`;
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, xmlResponse, { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TABL',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).not.toContain('DDIC diagnostics:');
    });

    it('adds DDIC save hint for 400 with TABL type', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, 'Bad Request', { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TABL',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Hint: DDIC save failed.');
    });

    it('adds DDIC save hint for 409 with BDEF type', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(409, 'Conflict', { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'BDEF',
        name: 'ZI_TEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Hint: DDIC save failed.');
    });

    it('prefers the View Extend restriction hint over the generic DDIC save hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(
        mockResponse(
          400,
          '<exc:exception><type id="ExceptionResourceSaveFailure"/><localizedMessage>Object type View Extend is not allowed in this system</localizedMessage></exc:exception>',
          { 'x-csrf-token': 'T' },
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'DDLS',
        name: 'Z_EXT',
      });
      const text = result.content[0]?.text ?? '';

      expect(result.isError).toBe(true);
      expect(text).toContain('SAPWrite type="DDLS"');
      expect(text).toContain('SAP Note 3567464');
      expect(text).not.toContain('DDIC save failed');
    });

    it('adds a BDEF base-extensible hint for behavior extension create failures', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValue(
        mockResponse(
          400,
          '<exc:exception><localizedMessage>Behavior Definition ZR_BASE is not marked as extensible</localizedMessage></exc:exception>',
          { 'x-csrf-token': 'T' },
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
        action: 'create',
        type: 'BDEF',
        name: 'ZR_BASE_X',
        package: '$TMP',
        source: 'extension implementation in class zbp_base_x unique;\nextend behavior for ZR_BASE\n{\n}',
      });
      const text = result.content[0]?.text ?? '';
      expect(result.isError).toBe(true);
      expect(text).toContain('Behavior Definition ZR_BASE is not marked as extensible');
      expect(text).toContain('Hint: The base behavior definition is not extensible');
      expect(text).toContain('mapping ... corresponding extensible');
    });

    it('keeps DDIC hint for generic "already exists" conflicts without creation signatures', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(
        mockResponse(
          409,
          '<exc:exception><localizedMessage>Activation failed: element already exists in metadata extension</localizedMessage></exc:exception>',
          { 'x-csrf-token': 'T' },
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'BDEF',
        name: 'ZI_TEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Hint: DDIC save failed.');
      expect(result.content[0]?.text).not.toContain('choose a different name');
    });

    it('adds behavior-pool save failure remediation hint for generic CLAS save errors', async () => {
      mockFetch.mockReset();
      mockFetch.mockImplementation((url: string | URL, opts?: { method?: string }) => {
        const method = opts?.method ?? 'GET';
        const urlStr = String(url);

        if (method === 'POST' && urlStr.includes('_action=LOCK')) {
          return Promise.resolve(
            mockResponse(
              200,
              '<asx:abap><asx:values><DATA><LOCK_HANDLE>LH1</LOCK_HANDLE><CORRNR></CORRNR><IS_LOCAL>X</IS_LOCAL></DATA></asx:values></asx:abap>',
              { 'x-csrf-token': 'T' },
            ),
          );
        }
        if (method === 'PUT' && urlStr.includes('/sap/bc/adt/oo/classes/ZBP_I_TRAVELREQ/source/main')) {
          return Promise.reject(
            new AdtApiError(
              'Bad Request',
              400,
              '/sap/bc/adt/oo/classes/ZBP_I_TRAVELREQ/source/main',
              '<exc:exception><localizedMessage>An error occured during the save operation. The changes were not stored.</localizedMessage></exc:exception>',
            ),
          );
        }
        return Promise.resolve(mockResponse(200, '<ok/>', { 'x-csrf-token': 'T' }));
      });

      const source = `CLASS zbp_i_travelreq DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zi_travelreq.
ENDCLASS.
CLASS zbp_i_travelreq IMPLEMENTATION.
ENDCLASS.`;
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
        action: 'update',
        type: 'CLAS',
        name: 'ZBP_I_TRAVELREQ',
        source,
        lintBeforeWrite: false,
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('scaffold_rap_handlers');
      expect(result.content[0]?.text).toContain('edit_method');
    });

    it('does not add DDIC hint for 404 not-found path', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(404, 'Not Found', { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'TABL',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('was not found');
      expect(result.content[0]?.text).not.toContain('Hint: DDIC save failed.');
    });

    it('does not add DDIC hint for non-DDIC types', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(400, 'Bad Request', { 'x-csrf-token': 'T' }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).not.toContain('Hint: DDIC save failed.');
    });
  });

  describe('warnCdsReservedKeywords', () => {
    it('detects "position" as a reserved keyword', () => {
      const source = `define view entity ZI_Football as select from ztab {
  key id : abap.int4;
  position : abap.int4;
  player_name : abap.char(40);
}`;
      const warning = warnCdsReservedKeywords(source);
      expect(warning).toBeDefined();
      expect(warning).toContain('position');
      expect(warning).toContain('reserved keyword');
    });

    it('detects multiple reserved keywords', () => {
      const source = `define view entity ZI_Test as select from ztab {
  key id : abap.int4;
  position : abap.int4;
  value : abap.dec(10,2);
  type : abap.char(4);
}`;
      const warning = warnCdsReservedKeywords(source);
      expect(warning).toBeDefined();
      expect(warning).toContain('position');
      expect(warning).toContain('value');
      expect(warning).toContain('type');
    });

    it('ignores normal field names', () => {
      const source = `define view entity ZI_Test as select from ztab {
  key travel_id : abap.int4;
  customer_name : abap.char(40);
  booking_date : abap.dats;
}`;
      const warning = warnCdsReservedKeywords(source);
      expect(warning).toBeUndefined();
    });

    it('works with nested structures', () => {
      const source = `define view entity ZI_Test as select from ztab {
  key id : abap.int4;
  position : abap.int4;
} composition [0..*] of ZI_Child as _Child`;
      const warning = warnCdsReservedKeywords(source);
      expect(warning).toBeDefined();
      expect(warning).toContain('position');
    });

    it('returns undefined for source without braces', () => {
      const source = 'extend view entity ZI_Base with';
      const warning = warnCdsReservedKeywords(source);
      expect(warning).toBeUndefined();
    });

    it('handles key fields with reserved names', () => {
      const source = `define view entity ZI_Test as select from ztab {
  key name : abap.char(40);
  description : abap.char(80);
}`;
      const warning = warnCdsReservedKeywords(source);
      expect(warning).toBeDefined();
      expect(warning).toContain('name');
      expect(warning).toContain('description');
    });
  });

  describe('cookie-aware error hint in formatErrorForLLM', () => {
    it('emits cookie refresh hint on 401 when cookieFile is configured', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(401, 'Unauthorized'));
      const result = await handleToolCall(
        createClient(),
        { ...DEFAULT_CONFIG, cookieFile: '/path/to/cookies.txt' },
        'SAPRead',
        { type: 'PROG', name: 'ZTEST' },
      );
      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('SAP cookies have expired');
      expect(text).toContain('arc1-cli extract-cookies');
      expect(text).toContain('no restart needed');
      expect(text).not.toContain('Check SAP_CLIENT');
    });

    it('emits cookie refresh hint on 401 when cookieString is configured', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(401, 'Unauthorized'));
      const result = await handleToolCall(
        createClient(),
        { ...DEFAULT_CONFIG, cookieString: 'MYSAPSSO2=xyz' },
        'SAPRead',
        { type: 'PROG', name: 'ZTEST' },
      );
      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('SAP cookies have expired');
      expect(text).toContain('arc1-cli extract-cookies');
    });

    it('falls back to standard auth hint on 401 when no cookie auth is configured', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(401, 'Unauthorized'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', {
        type: 'PROG',
        name: 'ZTEST',
      });
      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('Check SAP_CLIENT');
      expect(text).not.toContain('SAP cookies have expired');
    });

    it('explains SAML bearer mapping failures without suggesting shared credentials', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(mockResponse(401, 'Logon failed'));
      const result = await handleToolCall(
        createClient(),
        { ...DEFAULT_CONFIG, ppEnabled: true, samlIdpKeyFile: '/tmp/idp.key' },
        'SAPRead',
        { type: 'PROG', name: 'ZTEST' },
        undefined,
        undefined,
        undefined,
        true,
      );
      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('unique SAP NameID mapping');
      expect(text).not.toContain('Check SAP_CLIENT');
      expect(text).not.toContain('SAP_PASSWORD');
    });
  });
});

describe('stripLlmEmptyValues (issue #360 GPT/OpenAI pollution)', () => {
  it('strips null-valued keys (strict-mode optional emulation emits null)', () => {
    const out = stripLlmEmptyValues({
      action: 'create',
      type: 'DTEL',
      name: 'Z',
      serviceDefinition: null,
      group: null,
    });
    expect(out).toEqual({ action: 'create', type: 'DTEL', name: 'Z' });
  });

  it('strips empty / whitespace-only strings', () => {
    const out = stripLlmEmptyValues({ action: 'update', type: 'DTEL', name: 'Z', odataVersion: '', source: '   ' });
    expect(out).toEqual({ action: 'update', type: 'DTEL', name: 'Z' });
  });

  it('PRESERVES real boolean false (must not be treated as empty)', () => {
    const out = stripLlmEmptyValues({ signExists: false, lowercase: false });
    expect(out).toEqual({ signExists: false, lowercase: false });
  });

  it('PRESERVES numeric 0 (must not be treated as empty)', () => {
    const out = stripLlmEmptyValues({ length: 0, decimals: 0 });
    expect(out).toEqual({ length: 0, decimals: 0 });
  });

  it('keeps an empty STRING for meaningful-empty fields (target, proposalUserContent) but still strips null', () => {
    const keptEmpty = stripLlmEmptyValues({ action: 'create', target: '   ', proposalUserContent: '' });
    expect(keptEmpty).toEqual({ action: 'create', target: '   ', proposalUserContent: '' });
    const nullStillStripped = stripLlmEmptyValues({ action: 'create', target: null });
    expect(nullStillStripped).toEqual({ action: 'create' });
  });

  it('sanitizes each objects[] item (null/empty dropped per item)', () => {
    const out = stripLlmEmptyValues({
      action: 'batch_create',
      objects: [{ type: 'DTEL', name: 'Z1', serviceDefinition: null, source: '' }],
    });
    expect(out.objects).toEqual([{ type: 'DTEL', name: 'Z1' }]);
  });

  it('does NOT recurse into leaf data arrays (fixedValues keeps its inner empty strings)', () => {
    const out = stripLlmEmptyValues({
      action: 'create',
      type: 'DOMA',
      name: 'Z',
      fixedValues: [{ low: '', high: '', description: '' }],
    });
    expect(out.fixedValues).toEqual([{ low: '', high: '', description: '' }]);
  });

  it('returns a new object and does not mutate the input', () => {
    const input = { a: null, b: 'keep' };
    const out = stripLlmEmptyValues(input);
    expect(out).toEqual({ b: 'keep' });
    expect(input).toEqual({ a: null, b: 'keep' });
  });
});

describe('normalizeTypeArgsForValidation include-drop + strip wiring (issue #360)', () => {
  it('drops an inapplicable include on a non-CLAS SAPWrite update', () => {
    const out = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'update',
      type: 'DDLS',
      name: 'ZC_V',
      source: 'x',
      include: 'definitions',
    });
    expect('include' in out).toBe(false);
    expect(out.type).toBe('DDLS');
  });

  it('keeps include on a valid CLAS include-write action (update)', () => {
    const out = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'update',
      type: 'CLAS',
      name: 'ZCL_X',
      source: 'x',
      include: 'definitions',
    });
    expect(out.include).toBe('definitions');
  });

  it('preserves include on SFPF actions so validation rejects unsupported action/include pairs', () => {
    const base = { type: 'SFPF', name: 'ZFORM_X', source: '<xdp/>' };
    expect(normalizeTypeArgsForValidation('SAPWrite', { ...base, action: 'update', include: 'layout' }).include).toBe(
      'layout',
    );
    expect(normalizeTypeArgsForValidation('SAPWrite', { ...base, action: 'create', include: 'layout' }).include).toBe(
      'layout',
    );
    expect(normalizeTypeArgsForValidation('SAPWrite', { ...base, action: 'delete', include: 'layout' }).include).toBe(
      'layout',
    );
    expect(
      normalizeTypeArgsForValidation('SAPWrite', { ...base, action: 'update', include: 'definitions' }).include,
    ).toBe('definitions');
  });

  it('drops schema-enum include placeholders on non-CLAS/non-SFPF, but preserves non-enum values and all CLAS/SFPF includes', () => {
    const delProg = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'delete',
      type: 'PROG',
      name: 'ZPROG_X',
      include: 'definitions',
    });
    expect('include' in delProg).toBe(false);
    const delTablIndexes = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'delete',
      type: 'TABL',
      name: 'ZTAB_X',
      include: 'indexes',
    });
    expect(delTablIndexes.include).toBe('indexes');
    const delProgTextSymbols = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'delete',
      type: 'PROG',
      name: 'ZPROG_X',
      include: 'text_symbols',
    });
    expect(delProgTextSymbols.include).toBe('text_symbols');
    const delClas = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'delete',
      type: 'CLAS',
      name: 'ZCL_X',
      include: 'testclasses',
    });
    expect(delClas.include).toBe('testclasses');
    const batch = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'batch_create',
      include: 'definitions',
      objects: [{ type: 'DTEL', name: 'Z' }],
    });
    expect('include' in batch).toBe(false);
  });

  it('preserves include on MAIN-only CLAS surgery actions so schema validation rejects them', () => {
    for (const action of ['add_method', 'delete_method', 'edit_method_signature', 'change_method_visibility']) {
      const out = normalizeTypeArgsForValidation('SAPWrite', {
        action,
        type: 'CLAS',
        name: 'ZCL_X',
        method: 'foo',
        include: 'implementations',
      });
      expect(out.include, `${action} must preserve include`).toBe('implementations');
    }
  });

  it('strips null/empty pollution for every tool (not just SAPWrite)', () => {
    const read = normalizeTypeArgsForValidation('SAPRead', { type: 'CLAS', name: 'X', format: '', version: null });
    expect('format' in read).toBe(false);
    expect('version' in read).toBe(false);
  });
});

describe('normalizeTypeArgsForValidation FUNC processing-metadata drop (issue #664)', () => {
  it('drops fabricated processing metadata on a non-FUNC create', () => {
    const out = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'create',
      type: 'PROG',
      name: 'ZPLU_HELLO_WORLD',
      source: 'REPORT zplu_hello_world.',
      processingType: 'normal',
      updateTaskKind: 'startImmediate',
    });
    expect('processingType' in out).toBe(false);
    expect('updateTaskKind' in out).toBe(false);
    expect(out.type).toBe('PROG');
  });

  it('drops processing metadata on a FUNC write that is not a create', () => {
    const out = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'update',
      type: 'FUNC',
      name: 'Z_FM',
      group: 'Z_FG',
      source: 'x',
      processingType: 'rfc',
    });
    expect('processingType' in out).toBe(false);
  });

  it('keeps genuine FUNC create metadata (applicability follows the NORMALIZED type)', () => {
    const rfc = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'create',
      type: 'FUGR/FF', // ADT slash form for a function module → normalizes to FUNC
      name: 'Z_FM',
      group: 'Z_FG',
      processingType: 'rfc',
    });
    expect(rfc.type).toBe('FUNC');
    expect(rfc.processingType).toBe('rfc');
    const upd = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'create',
      type: 'FUNC',
      name: 'Z_FM',
      group: 'Z_FG',
      processingType: 'update',
      updateTaskKind: 'startDelayed',
    });
    expect(upd.processingType).toBe('update');
    expect(upd.updateTaskKind).toBe('startDelayed');
  });

  it('drops an orphan updateTaskKind on a genuine FUNC create', () => {
    const out = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'create',
      type: 'FUNC',
      name: 'Z_FM',
      group: 'Z_FG',
      processingType: 'rfc',
      updateTaskKind: 'startImmediate',
    });
    expect(out.processingType).toBe('rfc');
    expect('updateTaskKind' in out).toBe(false);
  });

  it('applies the same drop per batch_create item, by item type', () => {
    const out = normalizeTypeArgsForValidation('SAPWrite', {
      action: 'batch_create',
      objects: [
        { type: 'PROG', name: 'Z_P', source: 'x', processingType: 'normal', updateTaskKind: 'startImmediate' },
        { type: 'FUNC', name: 'Z_FM', group: 'Z_FG', processingType: 'rfc', updateTaskKind: 'startImmediate' },
        { type: 'FUNC', name: 'Z_FM2', group: 'Z_FG', processingType: 'update', updateTaskKind: 'startDelayed' },
      ],
    });
    const [prog, rfc, upd] = out.objects as Record<string, unknown>[];
    expect('processingType' in prog).toBe(false);
    expect('updateTaskKind' in prog).toBe(false);
    expect(rfc.processingType).toBe('rfc');
    expect('updateTaskKind' in rfc).toBe(false);
    expect(upd.processingType).toBe('update');
    expect(upd.updateTaskKind).toBe('startDelayed');
  });

  it('does not mutate the caller-supplied args or batch items', () => {
    const input = {
      action: 'create',
      type: 'PROG',
      name: 'Z_P',
      processingType: 'normal',
      objects: [{ type: 'PROG', name: 'Z_Q', processingType: 'normal' }],
    };
    normalizeTypeArgsForValidation('SAPWrite', input);
    expect(input.processingType).toBe('normal');
    expect(input.objects[0].processingType).toBe('normal');
  });
});
