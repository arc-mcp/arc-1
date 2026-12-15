/**
 * Classification of built-in MCP tool calls that run purely locally inside ARC-1
 * without making any SAP HTTP requests.
 *
 * Used by the MCP server to exempt offline actions from shared-credential startup
 * auth preflight blocking while keeping SAP-backed actions and unknown inputs
 * fail-closed. (Direct CLI `call` keeps its own narrower bootstrap-skip list so
 * `arc1 call SAPLint` can still probe the live SAP release when available.)
 */

import { resolveHyperfocusedTool } from './hyperfocused.js';

/** Single source of truth for built-in actions guaranteed to perform zero SAP HTTP calls. */
export const LOCAL_ONLY_TOOL_ACTIONS: ReadonlyMap<string, ReadonlySet<string>> = new Map<string, ReadonlySet<string>>([
  ['SAPLint', new Set(['lint', 'lint_and_fix', 'list_rules'])],
  ['SAPManage', new Set(['cache_stats', 'features'])],
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Return true only when the call is guaranteed to dispatch to a local-only built-in
 * action that performs no SAP HTTP requests. Fails closed on unknown tools, missing
 * or non-string actions, and malformed hyperfocused wrappers.
 */
export function isLocalOnlyToolCall(toolName: string, args: unknown): boolean {
  if (!isPlainObject(args) || typeof args.action !== 'string') return false;
  if (toolName === 'SAP') {
    const targetTool = resolveHyperfocusedTool(args.action);
    if (typeof targetTool !== 'string' || !isPlainObject(args.params)) return false;
    return isLocalOnlyToolCall(targetTool, args.params);
  }
  return LOCAL_ONLY_TOOL_ACTIONS.get(toolName)?.has(args.action) ?? false;
}
