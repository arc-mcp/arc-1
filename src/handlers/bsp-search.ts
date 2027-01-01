/**
 * SAPRead type=BSP with `grep`: search the text files below a folder of one BSP/UI5 application.
 * ADT has no search for the filestore, so every file is read. The reads are bounded, and the answer
 * names what was not searched: a "no matches" is only complete without such a note.
 */

import type { AdtClient } from '../adt/client.js';
import { AdtSafetyError } from '../adt/errors.js';
import type { AdtRequestOptions } from '../adt/http-deadline.js';
import { isDeadlineError } from '../adt/include-expansion.js';
import type { BspFileNode } from '../adt/types.js';
import { type GrepBlock, grepSourceBlocks, MAX_GREP_LINE_LENGTH, unsupportedPatternMessage } from '../context/grep.js';
import { getCurrentContext } from '../server/context.js';
import { errorResult, type ToolResult, textResult } from './shared.js';

export interface BspSearchLimits {
  maxFiles: number;
  /** Characters of file content over all files. */
  maxChars: number;
  maxMs: number;
}

const DEFAULT_LIMITS: BspSearchLimits = { maxFiles: 300, maxChars: 4_000_000, maxMs: 20_000 };
const PARALLEL_READS = 5;
const MAX_NAMES = 20;
const BINARY = /\.(png|jpe?g|gif|ico|bmp|webp|woff2?|ttf|otf|eot|pdf|zip|gz|mp[34]|wasm|xlsx?|docx?|pptx?)$/i;

/** grep looks at the start of a long line only. */
export function hasLongLine(source: string): boolean {
  return source.split('\n').some((line) => line.length > MAX_GREP_LINE_LENGTH);
}

function nameList(paths: string[]): string {
  const shown = paths.slice(0, MAX_NAMES).join(', ');
  return paths.length > MAX_NAMES ? `${shown} and ${paths.length - MAX_NAMES} more` : shown;
}

export async function searchBspFolder(
  client: AdtClient,
  appName: string,
  nodes: BspFileNode[],
  pattern: string,
  limits: BspSearchLimits = DEFAULT_LIMITS,
): Promise<ToolResult> {
  const unsupported = unsupportedPatternMessage(pattern);
  if (unsupported) return errorResult(unsupported);

  const signal = getCurrentContext()?.signal;
  const request: AdtRequestOptions = { deadline: Date.now() + limits.maxMs, ...(signal ? { signal } : {}) };
  const blocks: GrepBlock[] = [];
  const longLines: string[] = [];
  const pending: BspFileNode[] = [];
  const seen = new Set<string>();
  let binary = 0;
  let files = 0;
  let chars = 0;
  let stop: string | undefined;

  const add = (found: BspFileNode[]) => {
    for (const node of found) {
      if (seen.has(node.path)) continue;
      seen.add(node.path);
      if (node.type === 'file' && BINARY.test(node.path)) binary++;
      else pending.push(node);
    }
  };

  const read = async (node: BspFileNode) => {
    try {
      const content = await client.getBspPathContent(appName, node.path, request);
      if (content.kind === 'folder') return add(content.nodes);
      files++;
      chars += content.content.length;
      // A minified file would be searched in part.
      if (hasLongLine(content.content)) longLines.push(node.path);
      else blocks.push({ name: node.path, source: content.content });
    } catch (err) {
      if (err instanceof AdtSafetyError || signal?.aborted) throw err;
      if (isDeadlineError(err)) {
        stop = `after ${limits.maxMs / 1000} seconds`;
        pending.push(node);
      } else {
        blocks.push({ name: node.path, source: '', unreadable: true });
      }
    }
  };

  add(nodes);
  while (pending.length > 0 && !stop) {
    if (files >= limits.maxFiles) stop = `after ${files} files`;
    else if (chars >= limits.maxChars) stop = `after ${chars} characters`;
    else await Promise.all(pending.splice(0, Math.min(PARALLEL_READS, limits.maxFiles - files)).map(read));
  }

  blocks.sort((a, b) => (a.name < b.name ? -1 : 1));
  const result = grepSourceBlocks(blocks, pattern);
  const notes = [
    stop &&
      `INCOMPLETE: stopped ${stop}. Not searched: ${nameList(pending.map((node) => node.path))}. Search a subfolder with include="<path>".`,
    longLines.length > 0 &&
      `Not searched (a line over ${MAX_GREP_LINE_LENGTH} characters, usually minified): ${nameList(longLines.sort())}.`,
    binary > 0 && `Skipped ${binary} binary file(s).`,
  ];
  const output = [result.output, ...notes].filter(Boolean).join('\n\n');
  return result.invalidPattern ? errorResult(output) : textResult(output);
}
