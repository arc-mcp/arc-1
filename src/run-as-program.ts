import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * True when the module owning `meta` is the program being run, false when it is imported.
 * `import.meta.main` needs Node 22.18 / 24.2 (engines also allows 23.x and 24.0–24.1), so also match
 * argv[1] both as launched and resolved through symlinks, as Node resolves the module URL.
 */
export function isRunAsProgram(meta: { main?: boolean; url?: string }, entry = process.argv[1]): boolean {
  if (meta.main) return true;
  if (!entry) return false;
  if (pathToFileURL(entry).href === meta.url) return true;
  try {
    return pathToFileURL(realpathSync(entry)).href === meta.url;
  } catch {
    return false;
  }
}
