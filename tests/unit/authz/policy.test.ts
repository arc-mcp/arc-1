import { describe, expect, it } from 'vitest';
import { OperationType, type OperationTypeCode } from '../../../src/adt/safety.js';
import {
  ACTION_POLICY,
  allPolicyKeys,
  expandScopes,
  getActionPolicy,
  hasRequiredScope,
  invocationPolicyKey,
} from '../../../src/authz/policy.js';
import { getToolDefinitions } from '../../../src/handlers/tools.js';
import { validateDenyActions } from '../../../src/server/deny-actions.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

describe('ACTION_POLICY matrix', () => {
  it('derives one canonical policy key for dispatch and multi-target preflight', () => {
    expect(invocationPolicyKey('SAPRead', { type: 'table_contents' })).toBe('TABLE_CONTENTS');
    expect(invocationPolicyKey('SAPSearch', { searchType: 'tadir_lookup', source: 'DB' })).toBe('tadir_lookup_db');
    expect(invocationPolicyKey('SAPDiagnose', { action: 'atc' })).toBe('atc');
    expect(invocationPolicyKey('SAPQuery', {})).toBe('sql');
    expect(invocationPolicyKey('SAPQuery', { action: 'sql' })).toBe('sql');
    expect(invocationPolicyKey('SAPQuery', { action: 'long_text' })).toBe('long_text');
  });

  it('gives every tool with an optional action the key of its default', () => {
    const config = { ...DEFAULT_CONFIG, allowWrites: true, allowDataPreview: true, allowFreeSQL: true };
    const optional = getToolDefinitions(config).filter(({ inputSchema }) => {
      const { properties, required } = inputSchema as { properties: object; required?: string[] };
      return 'action' in properties && !required?.includes('action');
    });
    for (const action of [undefined, null, '']) {
      expect(Object.fromEntries(optional.map(({ name }) => [name, invocationPolicyKey(name, { action })]))).toEqual({
        SAPActivate: 'activate',
        SAPContext: 'deps',
        SAPQuery: 'sql',
      });
    }
  });

  it('includes tool-level defaults for every top-level tool', () => {
    const tools = [
      'SAPRead',
      'SAPSearch',
      'SAPQuery',
      'SAPWrite',
      'SAPActivate',
      'SAPNavigate',
      'SAPLint',
      'SAPDiagnose',
      'SAPTransport',
      'SAPGit',
      'SAPContext',
      'SAPManage',
      'SAP',
    ];
    for (const t of tools) {
      expect(ACTION_POLICY[t]).toBeDefined();
    }
  });

  it('registers add_unit as an individually deniable update', () => {
    expect(ACTION_POLICY['SAPWrite.add_unit']).toEqual({ scope: 'write', opType: OperationType.Update });
    expect(() => validateDenyActions(['SAPWrite.add_unit'])).not.toThrow();
  });

  it('SAPRead.TABLE_CONTENTS requires data scope (not read)', () => {
    const policy = getActionPolicy('SAPRead', 'TABLE_CONTENTS');
    expect(policy?.scope).toBe('data');
    expect(policy?.opType).toBe(OperationType.Query);
  });

  it('SAPRead default (any other type) is read', () => {
    const policy = getActionPolicy('SAPRead', 'PROG');
    expect(policy?.scope).toBe('read');
    expect(policy?.opType).toBe(OperationType.Read);
  });

  it('SAPDiagnose.atc_variants requires only read scope', () => {
    const policy = getActionPolicy('SAPDiagnose', 'atc_variants');
    expect(policy?.scope).toBe('read');
    expect(policy?.opType).toBe(OperationType.Read);
  });

  it('SAPDiagnose.atc_ci is a workload-producing read', () => {
    const policy = getActionPolicy('SAPDiagnose', 'atc_ci');
    expect(policy?.scope).toBe('read');
    expect(policy?.opType).toBe(OperationType.Read);
  });

  it('SAPDiagnose.unittest_ci is a workload-producing test read', () => {
    const policy = getActionPolicy('SAPDiagnose', 'unittest_ci');
    expect(policy?.scope).toBe('read');
    expect(policy?.opType).toBe(OperationType.Test);
  });

  it('CLASSIFICATION FIX: SAPLint.set_formatter_settings requires write scope', () => {
    const policy = getActionPolicy('SAPLint', 'set_formatter_settings');
    expect(policy?.scope).toBe('write');
    expect(policy?.opType).toBe(OperationType.Update);
  });

  it('SAPLint read actions require read scope', () => {
    for (const action of ['lint', 'lint_and_fix', 'list_rules', 'format', 'get_formatter_settings']) {
      const policy = getActionPolicy('SAPLint', action);
      expect(policy?.scope, `SAPLint.${action}`).toBe('read');
    }
  });

  it('CLASSIFICATION FIX: SAPManage.flp_list_* require read scope', () => {
    for (const action of ['flp_list_catalogs', 'flp_list_groups', 'flp_list_tiles']) {
      const policy = getActionPolicy('SAPManage', action);
      expect(policy?.scope, `SAPManage.${action}`).toBe('read');
    }
  });

  it('CLASSIFICATION FIX: SAPTransport.check/history require read scope', () => {
    expect(getActionPolicy('SAPTransport', 'check')?.scope).toBe('read');
    expect(getActionPolicy('SAPTransport', 'history')?.scope).toBe('read');
    expect(getActionPolicy('SAPTransport', 'list')?.scope).toBe('read');
    expect(getActionPolicy('SAPTransport', 'get')?.scope).toBe('read');
    expect(getActionPolicy('SAPTransport', 'diff')?.scope).toBe('read');
  });

  it('SAPTransport mutations require transports scope', () => {
    for (const action of ['create', 'release', 'release_recursive', 'reassign', 'delete']) {
      expect(getActionPolicy('SAPTransport', action)?.scope, `SAPTransport.${action}`).toBe('transports');
    }
  });

  it('SAPGit mutations require git scope', () => {
    for (const action of [
      'external_info',
      'stage',
      'clone',
      'pull',
      'push',
      'switch_branch',
      'create_branch',
      'unlink',
    ]) {
      expect(getActionPolicy('SAPGit', action)?.scope, `SAPGit.${action}`).toBe('git');
    }
    expect(getActionPolicy('SAPGit', 'external_info')?.opType).toBe(OperationType.Update);
  });

  it('SAPGit read actions require read scope', () => {
    for (const action of ['list_repos', 'whoami', 'config', 'branches', 'history', 'objects', 'check']) {
      expect(getActionPolicy('SAPGit', action)?.scope, `SAPGit.${action}`).toBe('read');
    }
  });

  it('SAPQuery requires sql scope', () => {
    expect(getActionPolicy('SAPQuery')?.scope).toBe('sql');
  });

  it('SAPDiagnose.object_state requires only read scope', () => {
    const policy = getActionPolicy('SAPDiagnose', 'object_state');
    expect(policy?.scope).toBe('read');
    expect(policy?.opType).toBe(OperationType.Read);
    expect(hasRequiredScope(['read'], policy!.scope)).toBe(true);
  });

  it('SAPDiagnose.cds_testcases requires only read scope', () => {
    const policy = getActionPolicy('SAPDiagnose', 'cds_testcases');
    expect(policy?.scope).toBe('read');
    expect(policy?.opType).toBe(OperationType.Read);
    expect(hasRequiredScope(['read'], policy!.scope)).toBe(true);
  });

  it('SAPDiagnose.apply_quickfix requires write scope', () => {
    const policy = getActionPolicy('SAPDiagnose', 'apply_quickfix');
    expect(policy?.scope).toBe('write');
    expect(policy?.opType).toBe(OperationType.Update);
    expect(hasRequiredScope(['read'], policy!.scope)).toBe(false);
    expect(hasRequiredScope(['read', 'write'], policy!.scope)).toBe(true);
  });

  it('SAPDiagnose.authorization_trace requires data scope', () => {
    const policy = getActionPolicy('SAPDiagnose', 'authorization_trace');
    expect(policy?.scope).toBe('data');
    expect(policy?.opType).toBe(OperationType.Query);
    expect(hasRequiredScope(['read'], policy!.scope)).toBe(false);
    expect(hasRequiredScope(['read', 'data'], policy!.scope)).toBe(true);
  });

  it('hyperfocused mixed delegators are read-scoped; concrete sub-actions enforce mutations', () => {
    expect(getActionPolicy('SAP', 'transport')?.scope).toBe('read');
    expect(getActionPolicy('SAP', 'git')?.scope).toBe('read');
    expect(getActionPolicy('SAP', 'manage')?.scope).toBe('read');
  });

  it('SAPManage read actions require read scope', () => {
    for (const action of ['features', 'probe', 'cache_stats']) {
      expect(getActionPolicy('SAPManage', action)?.scope, `SAPManage.${action}`).toBe('read');
    }
  });

  it('SAPManage write actions require write scope', () => {
    for (const action of ['create_package', 'delete_package', 'change_package']) {
      expect(getActionPolicy('SAPManage', action)?.scope, `SAPManage.${action}`).toBe('write');
    }
  });

  it('SAPWrite.scaffold_rap_handlers has explicit entry with rap feature gate', () => {
    // Regression: after the authz refactor (commit 7be4ff0), every SAPWrite
    // action has its own entry so admins can target them individually in
    // SAP_DENY_ACTIONS. Without this entry, deny-actions startup validation
    // rejects `SAPWrite.scaffold_rap_handlers` as "matches no actions".
    const policy = getActionPolicy('SAPWrite', 'scaffold_rap_handlers');
    expect(policy?.scope).toBe('write');
    expect(policy?.opType).toBe(OperationType.Update);
    expect(policy?.featureGate).toBe('rap');
  });

  it('SAPWrite.generate_behavior_implementation has explicit entry with rap feature gate (PR-C)', () => {
    // Mirror of the scaffold_rap_handlers contract — the same admin
    // SAP_DENY_ACTIONS surface and RAP feature-availability gate apply.
    const policy = getActionPolicy('SAPWrite', 'generate_behavior_implementation');
    expect(policy?.scope).toBe('write');
    expect(policy?.opType).toBe(OperationType.Update);
    expect(policy?.featureGate).toBe('rap');
  });

  it('SAPSearch.tadir_lookup_db requires sql scope (FreeSQL opType)', () => {
    // The DB-mode TADIR lookup issues freestyle SQL — viewer-only profiles must
    // not be able to escalate by piggybacking on the ADT info-system route.
    const policy = getActionPolicy('SAPSearch', 'tadir_lookup_db');
    expect(policy?.scope).toBe('sql');
    expect(policy?.opType).toBe(OperationType.FreeSQL);
  });

  it('SAPSearch.tadir_lookup_both requires sql scope (FreeSQL opType)', () => {
    // 'both' fans out an ADT call AND a SQL call, so the SQL gate still applies.
    const policy = getActionPolicy('SAPSearch', 'tadir_lookup_both');
    expect(policy?.scope).toBe('sql');
    expect(policy?.opType).toBe(OperationType.FreeSQL);
  });

  it('SAPSearch tool-level default stays on read scope (preserves viewer default)', () => {
    // Calling tadir_lookup without source (or with source='adt') must NOT
    // escalate — viewer-only profiles continue to work.
    expect(getActionPolicy('SAPSearch')?.scope).toBe('read');
  });
});

describe('getActionPolicy', () => {
  it('returns specific key when present', () => {
    const policy = getActionPolicy('SAPRead', 'TABLE_CONTENTS');
    expect(policy?.scope).toBe('data');
  });

  it('falls back to tool-level default when specific absent', () => {
    const policy = getActionPolicy('SAPRead', 'PROG');
    expect(policy?.scope).toBe('read'); // falls back to SAPRead tool-level
  });

  it('returns tool-level when action is undefined', () => {
    const policy = getActionPolicy('SAPRead');
    expect(policy?.scope).toBe('read');
  });

  it('returns undefined for unknown tool', () => {
    expect(getActionPolicy('SAPFoo', 'bar')).toBeUndefined();
    expect(getActionPolicy('SAPFoo')).toBeUndefined();
  });
});

describe('expandScopes', () => {
  it('admin implies all 7 scopes', () => {
    const result = expandScopes(['admin']);
    expect(result).toContain('read');
    expect(result).toContain('write');
    expect(result).toContain('data');
    expect(result).toContain('sql');
    expect(result).toContain('transports');
    expect(result).toContain('git');
    expect(result).toContain('admin');
    expect(result.length).toBe(7);
  });

  it('write implies read', () => {
    const result = expandScopes(['write']);
    expect(result.sort()).toEqual(['read', 'write']);
  });

  it('sql implies data', () => {
    const result = expandScopes(['sql']);
    expect(result.sort()).toEqual(['data', 'sql']);
  });

  it('read alone does not imply others', () => {
    expect(expandScopes(['read'])).toEqual(['read']);
  });

  it('deduplicates repeated scopes', () => {
    expect(expandScopes(['read', 'read', 'write'])).toEqual(['read', 'write']);
  });

  it('empty input returns empty', () => {
    expect(expandScopes([])).toEqual([]);
  });
});

describe('hasRequiredScope', () => {
  it('admin satisfies every required scope', () => {
    const scopes = ['admin'];
    for (const req of ['read', 'write', 'data', 'sql', 'transports', 'git', 'admin'] as const) {
      expect(hasRequiredScope(scopes, req), `admin → ${req}`).toBe(true);
    }
  });

  it('write implies read', () => {
    expect(hasRequiredScope(['write'], 'read')).toBe(true);
  });

  it('sql implies data', () => {
    expect(hasRequiredScope(['sql'], 'data')).toBe(true);
  });

  it('read does not imply write', () => {
    expect(hasRequiredScope(['read'], 'write')).toBe(false);
  });

  it('write does not imply transports', () => {
    expect(hasRequiredScope(['write'], 'transports')).toBe(false);
  });

  it('write does not imply git', () => {
    expect(hasRequiredScope(['write'], 'git')).toBe(false);
  });

  it('combined scopes each match', () => {
    expect(hasRequiredScope(['read', 'transports'], 'transports')).toBe(true);
    expect(hasRequiredScope(['read', 'transports'], 'read')).toBe(true);
    expect(hasRequiredScope(['read', 'transports'], 'write')).toBe(false);
  });
});

describe('allPolicyKeys', () => {
  it('returns >70 entries (sanity check against inventory)', () => {
    expect(allPolicyKeys().length).toBeGreaterThan(70);
  });
});

describe('opType ↔ scope consistency invariant', () => {
  // Mirrors the Pass-3 assertion in scripts/validate-action-policy.ts: a mutating
  // opType must require a write-family scope; a Query opType must require data+; a
  // FreeSQL opType must require sql+. This locks the invariant so a future entry
  // (or a state-changing action that silently inherits a read-default tool scope)
  // can't under-scope a privileged operation. (security audit 2026-06)
  const MUTATING = new Set<OperationTypeCode>([
    OperationType.Create,
    OperationType.Update,
    OperationType.Delete,
    OperationType.Activate,
    OperationType.Workflow,
    OperationType.Transport,
  ]);
  const WRITE_FAMILY = new Set(['write', 'transports', 'git', 'admin']);

  it('every mutating opType maps to a write-family scope', () => {
    for (const key of allPolicyKeys()) {
      const { opType, scope } = ACTION_POLICY[key];
      if (MUTATING.has(opType)) {
        expect(
          WRITE_FAMILY.has(scope),
          `${key} (opType=${opType}) must be write/transports/git/admin, got '${scope}'`,
        ).toBe(true);
      }
    }
  });

  it('every Query opType requires data+ and every FreeSQL opType requires sql+', () => {
    for (const key of allPolicyKeys()) {
      const { opType, scope } = ACTION_POLICY[key];
      if (opType === OperationType.Query) {
        expect(['data', 'sql', 'admin'].includes(scope), `${key} (Query) must be data/sql/admin, got '${scope}'`).toBe(
          true,
        );
      }
      if (opType === OperationType.FreeSQL) {
        expect(['sql', 'admin'].includes(scope), `${key} (FreeSQL) must be sql/admin, got '${scope}'`).toBe(true);
      }
    }
  });
});
