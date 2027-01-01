/**
 * ARC1_PLUGIN_TOOL_SCOPES: an extra XSUAA scope a caller needs for one `Custom_*` tool.
 *
 * It comes on top of the scope the tool declares, so it can only narrow access. The mapping belongs
 * to the deployment, not to the plugin: the same plugin can serve different teams elsewhere.
 */
import type { RegistryEntry } from '../registry/tool-registry.js';

/** The scopes ARC-1 defines itself. An extra scope must be a different one to mean anything. */
export const BUILTIN_SCOPES = ['read', 'write', 'data', 'sql', 'transports', 'git', 'admin'];

const ENTRY_RE = /^(Custom_[A-Za-z0-9_-]+)=([A-Za-z][A-Za-z0-9_-]*)$/;

/** Parse `Custom_A=tool_support;Custom_B=tool_sales`. Throws on anything else. */
export function parsePluginToolScopes(raw: string): Record<string, string> {
  const scopes = new Map<string, string>();
  for (const entry of raw.split(';').map((s) => s.trim())) {
    if (!entry) continue;
    const [, tool, scope] = ENTRY_RE.exec(entry) ?? [];
    if (!tool || !scope) {
      throw new Error(
        `ARC1_PLUGIN_TOOL_SCOPES: invalid entry '${entry}'. Use Custom_<Tool>=<scope>, separated by ';'.`,
      );
    }
    if (BUILTIN_SCOPES.includes(scope)) {
      throw new Error(
        `ARC1_PLUGIN_TOOL_SCOPES: '${scope}' is a built-in scope. Define a scope of your own for ${tool}.`,
      );
    }
    if (scopes.has(tool)) throw new Error(`ARC1_PLUGIN_TOOL_SCOPES: '${tool}' is listed twice.`);
    scopes.set(tool, scope);
  }
  return Object.fromEntries(scopes);
}

/** Refuse startup when a mapped tool is not loaded: a typo would leave the real tool open. */
export function validatePluginToolScopes(
  toolScopes: Record<string, string>,
  registeredEntries: readonly Pick<RegistryEntry, 'name' | 'source'>[],
): void {
  const loaded = registeredEntries.filter((entry) => entry.source === 'plugin').map((entry) => entry.name);
  for (const tool of Object.keys(toolScopes)) {
    if (loaded.includes(tool)) continue;
    throw new Error(
      `ARC1_PLUGIN_TOOL_SCOPES: unknown plugin tool '${tool}'. Loaded plugin tools: ${loaded.sort().join(', ') || '(none)'}. Check ARC1_PLUGINS.`,
    );
  }
}

/** The extra scope this caller lacks for the tool, if any. `admin` does not imply it. */
export function missingPluginToolScope(
  toolScopes: Record<string, string>,
  tool: string,
  scopes: readonly string[],
): string | undefined {
  const extra = Object.hasOwn(toolScopes, tool) ? toolScopes[tool] : undefined;
  return extra === undefined || scopes.includes(extra) ? undefined : extra;
}
