/**
 * Shared abaplint fragment parsing and closing-line comment guards
 * for procedural (`unit-surgery.ts`) and class (`method-surgery.ts`) surgery.
 */

import { Comment as AbapComment, MemoryFile, Objects, Registry, type Version } from '@abaplint/core';
import { getDefaultAbaplintConfig } from '../lint/abaplint-config-cache.js';

/** Matches horizontal whitespace only — never matches `\r` or `\n`. */
export const HORIZONTAL_BLANK = /^[ \t]*$/;

/** Matches optional horizontal whitespace and one same-line trailing `"` comment (no `\r`/`\n`). */
export const SAME_LINE_INLINE_COMMENT = /^[ \t]*(?:"[^\r\n]*)?$/;

/** Build a regex matching a closing statement followed only by an optional same-line `"` comment. */
export function closingTerminatorPattern(
  keyword: 'ENDFORM' | 'ENDMODULE' | 'ENDMETHOD',
  anchoredStart = false,
): RegExp {
  const prefix = anchoredStart ? '^' : '';
  return new RegExp(`${prefix}${keyword}\\s*\\.[ \\t]*(?:"[^\\r\\n]*)?$`, 'i');
}

export type ParsedProgramFragment =
  | {
      ok: true;
      file: NonNullable<ReturnType<Objects.Program['getMainABAPFile']>>;
      statements: ReturnType<NonNullable<ReturnType<Objects.Program['getMainABAPFile']>>['getStatements']>;
      codeStatements: ReturnType<NonNullable<ReturnType<Objects.Program['getMainABAPFile']>>['getStatements']>;
    }
  | {
      ok: false;
      error: string;
    };

/** Parse a single ABAP program/fragment in memory and return both all statements and non-comment statements. */
export function parseProgramFragment(source: string, fileName: string, version: Version): ParsedProgramFragment {
  try {
    const registry = new Registry(getDefaultAbaplintConfig(version));
    registry.addFile(new MemoryFile(fileName, source));
    registry.parse();
    const object = registry.getFirstObject();
    if (!(object instanceof Objects.Program)) {
      return { ok: false, error: 'Source did not parse as an ABAP program fragment.' };
    }
    const file = object.getMainABAPFile();
    if (!file) {
      return { ok: false, error: 'Parsed ABAP fragment has no main file.' };
    }
    const statements = file.getStatements();
    const codeStatements = statements.filter((s) => !(s.get() instanceof AbapComment));
    return { ok: true, file, statements, codeStatements };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
