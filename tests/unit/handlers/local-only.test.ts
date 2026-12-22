import { describe, expect, it } from 'vitest';
import { isLocalOnlyToolCall, needsFeatureProbe } from '../../../src/handlers/local-only.js';

describe('isLocalOnlyToolCall', () => {
  it.each([
    ['SAPLint', { action: 'lint', source: 'REPORT ztest.' }],
    ['SAPLint', { action: 'lint_and_fix', source: 'REPORT ztest.' }],
    ['SAPLint', { action: 'list_rules' }],
    ['SAPManage', { action: 'cache_stats' }],
    ['SAPManage', { action: 'features' }],
    ['SAP', { action: 'lint', params: { action: 'lint', source: 'REPORT ztest.' } }],
    ['SAP', { action: 'lint', params: { action: 'lint_and_fix', source: 'REPORT ztest.' } }],
    ['SAP', { action: 'lint', params: { action: 'list_rules' } }],
    ['SAP', { action: 'manage', params: { action: 'cache_stats' } }],
    ['SAP', { action: 'manage', params: { action: 'features' } }],
  ])('returns true for local-only %s %j', (toolName, args) => {
    expect(isLocalOnlyToolCall(toolName, args)).toBe(true);
  });

  it.each([
    ['SAPLint', { action: 'format', source: 'REPORT ztest.' }],
    ['SAPLint', { action: 'get_formatter_settings' }],
    ['SAPLint', { action: 'set_formatter_settings', indentation: true }],
    ['SAPManage', { action: 'probe' }],
    ['SAPManage', { action: 'create_package', name: 'ZTEST' }],
    ['SAP', { action: 'lint', params: { action: 'format', source: 'REPORT ztest.' } }],
    ['SAP', { action: 'manage', params: { action: 'probe' } }],
    ['SAP', { action: 'read', type: 'PROG', name: 'ZTEST' }],
    ['SAPRead', { type: 'PROG', name: 'ZTEST' }],
    ['Custom_LocalLike', { action: 'lint' }],
    ['SAPLint', { action: 'LINT', source: 'REPORT ztest.' }],
    ['SAPLint', { action: ['lint'] }],
    ['SAPLint', {}],
    ['SAP', { action: 'lint' }],
    ['SAP', { action: 'lint', params: null }],
    ['SAP', { action: 'lint', params: ['lint'] }],
    ['SAP', { action: 'toString', params: { action: 'lint' } }],
    ['constructor', { action: 'lint' }],
    ['SAPLint', null],
    ['SAPLint', undefined],
  ])('fails closed for non-local or malformed %s %j', (toolName, args) => {
    expect(isLocalOnlyToolCall(toolName, args)).toBe(false);
  });
});

describe('needsFeatureProbe', () => {
  it.each(['features', 'cache_stats', 'probe'])('leaves SAPManage %s alone, also in hyperfocused mode', (action) => {
    expect(needsFeatureProbe('SAPManage', { action })).toBe(false);
    expect(needsFeatureProbe('SAP', { action: 'manage', params: { action } })).toBe(false);
  });

  it.each([
    ['SAPLint', { action: 'lint' }],
    ['SAP', { action: 'lint', params: { action: 'list_rules' } }],
    ['SAPManage', { action: 'create_package' }],
    ['SAPRead', { type: 'PROG', name: 'ZTEST' }],
    ['Custom_Tool', undefined],
  ])('covers %s %j', (toolName, args) => {
    expect(needsFeatureProbe(toolName, args)).toBe(true);
  });
});
