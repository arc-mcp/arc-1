/**
 * Token-efficient surgery for procedural ABAP units.
 *
 * Locates named FORM...ENDFORM and MODULE...ENDMODULE blocks with abaplint's
 * structure tree, then replaces or inserts one whole block. Event blocks are
 * deliberately excluded because abaplint does not expose them as structures.
 */

import { Comment as AbapComment, MemoryFile, Registry, Statements, Structures, type Version } from '@abaplint/core';
import { ABAPLINT_MAX_RELEASE, mapSapReleaseToAbaplintVersion } from '../adt/features.js';
import { getDefaultAbaplintConfig } from '../lint/abaplint-config-cache.js';

// Procedural unit surgery is on-prem only. Cloud grammar intentionally rejects classic MODULE
// blocks, so the no-probe fallback must use the on-prem parser ceiling.
const DEFAULT_VERSION = mapSapReleaseToAbaplintVersion(String(ABAPLINT_MAX_RELEASE));

export type EditableUnitKind = 'FORM' | 'MODULE';

export interface EditableUnitInfo {
  name: string;
  kind: EditableUnitKind;
  startLine: number;
  endLine: number;
}

export interface UnitSpliceResult {
  newSource: string;
  oldUnitSource: string;
  newUnitSource: string;
  unit?: EditableUnitInfo;
  success: boolean;
  error?: string;
}

type AstNode = {
  findAllStructuresRecursive(type: unknown): AstNode[];
  getFirstStatement(): { concatTokens(): string; getFirstToken(): { getRow(): number } } | undefined;
  getLastToken(): { getRow(): number };
};

function parseUnitName(tokens: string, kind: EditableUnitKind): string | undefined {
  const match = tokens.match(kind === 'FORM' ? /^FORM\s+([^\s.]+)/i : /^MODULE\s+([^\s.]+)/i);
  return match?.[1];
}

function collectUnits(root: AstNode, kind: EditableUnitKind): EditableUnitInfo[] {
  const structureType = kind === 'FORM' ? Structures.Form : Structures.Module;
  const units: EditableUnitInfo[] = [];
  for (const node of root.findAllStructuresRecursive(structureType)) {
    const first = node.getFirstStatement();
    if (!first) continue;
    const name = parseUnitName(first.concatTokens(), kind);
    if (!name) continue;
    units.push({
      name,
      kind,
      startLine: first.getFirstToken().getRow(),
      endLine: node.getLastToken().getRow(),
    });
  }
  return units;
}

interface ParsedEditableUnits {
  units: EditableUnitInfo[];
  lastCodeStatement: { get(): unknown } | undefined;
}

function parseEditableUnits(source: string, objectName: string, abaplintVersion?: Version): ParsedEditableUnits {
  const normalized = source.replace(/\r\n/g, '\n');
  const config = getDefaultAbaplintConfig(abaplintVersion ?? DEFAULT_VERSION);
  const registry = new Registry(config);
  registry.addFile(new MemoryFile(`${objectName.toLowerCase().replace(/\//g, '#')}.prog.abap`, normalized));
  registry.parse();

  const units: EditableUnitInfo[] = [];
  let lastCodeStatement: { get(): unknown } | undefined;
  for (const object of registry.getObjects()) {
    const file = (object as { getMainABAPFile?: () => unknown }).getMainABAPFile?.() as
      | { getStructure(): AstNode | undefined; getStatements(): { get(): unknown }[] }
      | undefined;
    const structure = file?.getStructure();
    if (!structure) throw new Error('Source has an incomplete ABAP structure.');
    const statements = file!.getStatements();
    const modules = collectUnits(structure, 'MODULE');
    // abaplint can retain an unterminated MODULE as flat statements in a valid root.
    // Every MODULE/ENDMODULE statement must belong to a complete structure.
    const boundaries = statements.filter(
      (statement) => statement.get() instanceof Statements.Module || statement.get() instanceof Statements.EndModule,
    );
    if (boundaries.length !== modules.length * 2) throw new Error('Source has an incomplete MODULE structure.');
    for (let index = statements.length - 1; index >= 0; index--) {
      if (!(statements[index]!.get() instanceof AbapComment)) {
        lastCodeStatement = statements[index];
        break;
      }
    }
    units.push(...collectUnits(structure, 'FORM'), ...modules);
  }
  return {
    units: units.sort((a, b) => a.startLine - b.startLine),
    lastCodeStatement,
  };
}

/** List the editable FORM and MODULE blocks in a program-style source file. */
export function listEditableUnits(source: string, objectName: string, abaplintVersion?: Version): EditableUnitInfo[] {
  return parseEditableUnits(source, objectName, abaplintVersion).units;
}

function replacementError(
  unit: EditableUnitInfo,
  replacement: string,
  objectName: string,
  abaplintVersion?: Version,
): string | undefined {
  const trimmed = replacement.trim();
  const opening = trimmed.match(/^(FORM|MODULE)\s+([^\s.]+)/i);
  if (!opening) {
    return `Replacement source must be a complete ${unit.kind} ${unit.name}...END${unit.kind} block.`;
  }

  const replacementKind = opening[1]!.toUpperCase() as EditableUnitKind;
  const replacementName = opening[2]!;
  if (replacementKind !== unit.kind) {
    return `Unit "${unit.name}" is a ${unit.kind}, but the replacement starts with ${replacementKind}.`;
  }
  if (replacementName.toUpperCase() !== unit.name.toUpperCase()) {
    return `Replacement declares ${replacementKind} "${replacementName}", but the selected unit is "${unit.name}".`;
  }

  const terminator =
    unit.kind === 'FORM' ? /ENDFORM\s*\.[ \t]*(?:"[^\r\n]*)?$/i : /ENDMODULE\s*\.[ \t]*(?:"[^\r\n]*)?$/i;
  if (!terminator.test(trimmed)) {
    return `Replacement source must end with END${unit.kind}.`;
  }

  // The opening/terminator checks alone would accept two concatenated units or
  // code followed by a fake `" ENDFORM.` comment on the closing line. Parse the
  // fragment too and require the selected unit to be the only structure, span
  // every supplied line, and end on its closing statement (with optional inline `"` comment).
  let parsed: ParsedEditableUnits;
  try {
    parsed = parseEditableUnits(trimmed, `${objectName}_replacement`, abaplintVersion);
  } catch (error) {
    return `Could not parse replacement source with abaplint: ${error instanceof Error ? error.message : String(error)}`;
  }
  const replacementLineCount = trimmed.replace(/\r\n/g, '\n').split('\n').length;
  if (
    parsed.units.length !== 1 ||
    parsed.units[0]?.startLine !== 1 ||
    parsed.units[0]?.endLine !== replacementLineCount
  ) {
    return `Replacement source must contain exactly one complete ${unit.kind} ${unit.name}...END${unit.kind} block.`;
  }
  const expectedEndStatement = unit.kind === 'FORM' ? Statements.EndForm : Statements.EndModule;
  if (!(parsed.lastCodeStatement?.get() instanceof expectedEndStatement)) {
    return `Only a trailing inline " comment may follow END${unit.kind}. on the closing line.`;
  }
  return undefined;
}

/** Replace one named FORM or MODULE block while preserving the file's line endings. */
export function spliceUnit(
  source: string,
  objectName: string,
  unitName: string,
  replacement: string,
  abaplintVersion?: Version,
): UnitSpliceResult {
  const hasCRLF = source.includes('\r\n');
  const normalized = source.replace(/\r\n/g, '\n');

  let units: EditableUnitInfo[];
  try {
    units = listEditableUnits(normalized, objectName, abaplintVersion);
  } catch (error) {
    return {
      newSource: '',
      oldUnitSource: '',
      newUnitSource: '',
      success: false,
      error: `Could not parse ${objectName} with abaplint: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const matches = units.filter((unit) => unit.name.toUpperCase() === unitName.toUpperCase());
  if (matches.length === 0) {
    const available = units.map((unit) => `${unit.kind} ${unit.name}`).join(', ');
    return {
      newSource: '',
      oldUnitSource: '',
      newUnitSource: '',
      success: false,
      error: `Unit "${unitName}" not found in ${objectName}. Available units: ${available || '(none)'}`,
    };
  }
  if (matches.length > 1) {
    const candidates = matches
      .map((unit) => `${unit.kind} ${unit.name} (lines ${unit.startLine}-${unit.endLine})`)
      .join(', ');
    return {
      newSource: '',
      oldUnitSource: '',
      newUnitSource: '',
      success: false,
      error: `Unit name "${unitName}" is ambiguous in ${objectName}: ${candidates}.`,
    };
  }

  const unit = matches[0]!;
  const invalidReplacement = replacementError(unit, replacement, objectName, abaplintVersion);
  if (invalidReplacement) {
    return {
      newSource: '',
      oldUnitSource: '',
      newUnitSource: '',
      unit,
      success: false,
      error: invalidReplacement,
    };
  }

  const lines = normalized.split('\n');
  const oldUnitSource = lines.slice(unit.startLine - 1, unit.endLine).join('\n');
  const newUnitSource = replacement.replace(/\r\n/g, '\n').trim();
  const newLines = [...lines.slice(0, unit.startLine - 1), newUnitSource, ...lines.slice(unit.endLine)];
  let newSource = newLines.join('\n');
  if (hasCRLF) newSource = newSource.replace(/\n/g, '\r\n');

  return { newSource, oldUnitSource, newUnitSource, unit, success: true };
}

const COMMENT_OR_BLANK = /^(\s*$|\*|\s*")/;

/** Split `source` into leading/trailing full-line comments (outer blank lines dropped) and the block between. */
function splitCommentWrapper(source: string): { head: string[]; core: string; tail: string[] } {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let first = 0;
  let last = lines.length;
  while (first < last && !lines[first]!.trim()) first++;
  while (last > first && !lines[last - 1]!.trim()) last--;
  let start = first;
  let end = last;
  while (start < end && COMMENT_OR_BLANK.test(lines[start]!)) start++;
  while (end > start && COMMENT_OR_BLANK.test(lines[end - 1]!)) end--;
  return {
    head: lines.slice(first, start),
    core: lines.slice(start, end).join('\n'),
    tail: lines.slice(end, last),
  };
}

/** Append a complete new unit at physical EOF; never reposition INCLUDEs. */
export function insertUnit(
  source: string,
  objectName: string,
  unitName: string,
  addition: string,
  abaplintVersion?: Version,
): UnitSpliceResult {
  const fail = (error: string): UnitSpliceResult => ({
    success: false,
    error,
    newSource: '',
    oldUnitSource: '',
    newUnitSource: '',
  });
  const normalized = source.replace(/\r\n/g, '\n');
  let units: EditableUnitInfo[];
  try {
    units = listEditableUnits(normalized, objectName, abaplintVersion);
  } catch (error) {
    return fail(`Could not parse ${objectName}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (units.some((unit) => unit.name.toUpperCase() === unitName.toUpperCase())) {
    return fail(`Unit "${unitName}" already exists in ${objectName}; use edit_unit to replace it.`);
  }
  // Full-line comments and blank lines around the block (e.g. `* --> TAG` / `* <-- TAG` change markers)
  // are kept verbatim; anything else outside the single block is still refused.
  const { head, core, tail } = splitCommentWrapper(addition);
  const kind = core.match(/^\s*(FORM|MODULE)\s/i)?.[1]?.toUpperCase() as EditableUnitKind | undefined;
  if (!kind) {
    return fail(
      'source must contain one complete FORM...ENDFORM or MODULE...ENDMODULE block (full-line comments around it are allowed).',
    );
  }
  const unit: EditableUnitInfo = { name: unitName, kind, startLine: 1, endLine: 1 };
  const invalid = replacementError(unit, core, objectName, abaplintVersion);
  if (invalid) return fail(invalid);

  const prefix = normalized && !normalized.endsWith('\n') ? `${normalized}\n` : normalized;
  const newUnitSource = [...head, core, ...tail].join('\n');
  let newSource = `${prefix}${newUnitSource}\n`;
  if (source.includes('\r\n')) newSource = newSource.replace(/\n/g, '\r\n');
  unit.startLine = prefix.split('\n').length + head.length;
  unit.endLine = unit.startLine + core.split('\n').length - 1;
  return { success: true, newSource, newUnitSource, oldUnitSource: '', unit };
}
