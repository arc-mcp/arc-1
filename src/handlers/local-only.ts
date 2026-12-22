import { expandHyperfocusedArgs } from './hyperfocused.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The tool and action a call reaches, looking through the hyperfocused `SAP` wrapper. */
function resolveCall(toolName: string, args: unknown): { tool: string; action: unknown } | undefined {
  if (!isRecord(args) || typeof args.action !== 'string') return undefined;
  if (toolName !== 'SAP') return { tool: toolName, action: args.action };
  if (!isRecord(args.params)) return undefined;
  const expanded = expandHyperfocusedArgs(args);
  return 'error' in expanded ? undefined : { tool: expanded.toolName, action: expanded.expandedArgs.action };
}

// Only the shared SAP login preflight may be skipped. Dispatch still checks scopes and denyActions.
export function isLocalOnlyToolCall(toolName: string, args: unknown): boolean {
  const call = resolveCall(toolName, args);
  return !!call && isLocalAction(call.tool, call.action);
}

/** `features` and `cache_stats` only report state, and `probe` probes itself. Offline lint needs the SAP release. */
export function needsFeatureProbe(toolName: string, args: unknown): boolean {
  const call = resolveCall(toolName, args);
  return call?.tool !== 'SAPManage' || !['features', 'cache_stats', 'probe'].includes(String(call.action));
}

// Cover every entry in the zero SAP HTTP requests test in tests/unit/server/server.test.ts.
function isLocalAction(tool: string, action: unknown): boolean {
  if (tool === 'SAPLint') return action === 'lint' || action === 'lint_and_fix' || action === 'list_rules';
  if (tool === 'SAPManage') return action === 'cache_stats' || action === 'features';
  return false;
}
