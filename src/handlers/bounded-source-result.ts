import { grepSource } from '../context/grep.js';
import { readLineRange } from '../context/line-range.js';
import { errorResult, type ToolResult, textResult } from './shared.js';

export const MAX_SOURCE_CHARS = 100_000;

/** Render a complete text source or a bounded, numbered selection without silently truncating it. */
export function boundedSourceResult(
  args: Record<string, unknown>,
  label: string,
  document: string,
  example?: string,
): ToolResult {
  if (args.grep !== undefined) {
    const g = grepSource(document, String(args.grep));
    if (g.output.length > MAX_SOURCE_CHARS)
      return errorResult(
        'The grep result exceeds the document output limit. Narrow the pattern or request a line range.',
      );
    return g.invalidPattern ? errorResult(g.output) : textResult(g.output);
  }
  if (args.lineStart !== undefined) {
    const range = readLineRange(document, Number(args.lineStart), Number(args.lineEnd), MAX_SOURCE_CHARS);
    return range.invalidRange ? errorResult(range.output) : textResult(range.output);
  }
  if (document.length > MAX_SOURCE_CHARS) {
    return textResult(
      `${label} has ${document.length} characters on ${document.split('\n').length} lines, above the ` +
        `${MAX_SOURCE_CHARS}-character limit for a full read. Read it in parts with grep` +
        `${example ? ` (e.g. grep=${JSON.stringify(example)})` : ''} or lineStart/lineEnd.`,
    );
  }
  return textResult(document);
}
