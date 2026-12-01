import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * True when the module owning `meta` is the program being run, false when it is imported.
 * True wherever the plain argv[1] match was (a preload of the entry itself runs with main false), plus
 * `import.meta.main`, and argv[1] resolved through symlinks on Node without it (23.x, 24.0–24.1).
 */
export function isRunAsProgram(meta: { main?: boolean; url?: string }, entry = process.argv[1]): boolean {
  if (meta.main) return true;
  if (!entry) return false;
  if (pathToFileURL(entry).href === meta.url) return true;
  // false: Node knows another instance of this file is the entry (e.g. preloaded via a symlink).
  if (meta.main === false) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === meta.url;
  } catch {
    return false;
  }
}
