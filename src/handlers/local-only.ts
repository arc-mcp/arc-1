import { expandHyperfocusedArgs } from './hyperfocused.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Only the shared SAP login preflight may be skipped. Dispatch still checks scopes and denyActions.
export function isLocalOnlyToolCall(toolName: string, args: unknown): boolean {
  if (!isRecord(args) || typeof args.action !== 'string') return false;
  if (toolName === 'SAP') {
    if (!isRecord(args.params)) return false;
    const expanded = expandHyperfocusedArgs(args);
    if ('error' in expanded) return false;
    return isLocalAction(expanded.toolName, expanded.expandedArgs.action);
  }
  return isLocalAction(toolName, args.action);
}

/** `features` and `cache_stats` only report state, and `probe` probes itself. Offline lint needs the SAP release. */
export function needsFeatureProbe(toolName: string, args: Record<string, unknown>): boolean {
  return toolName !== 'SAPManage' || !['features', 'cache_stats', 'probe'].includes(String(args.action));
}

// Cover every entry in the zero SAP HTTP requests test in tests/unit/server/server.test.ts.
function isLocalAction(tool: string, action: unknown): boolean {
  if (tool === 'SAPLint') return action === 'lint' || action === 'lint_and_fix' || action === 'list_rules';
  if (tool === 'SAPManage') return action === 'cache_stats' || action === 'features';
  return false;
}
