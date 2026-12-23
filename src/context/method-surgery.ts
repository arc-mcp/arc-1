/**
 * Method-level surgery for ABAP classes.
 *
 * Provides three operations for token-efficient class editing:
 * 1. listMethods    — Extract method table-of-contents (names, signatures, visibility, line ranges)
 * 2. extractMethod  — Read a single method implementation (~95% token reduction vs full class)
 * 3. spliceMethod   — Surgically replace a single method body, return new full source
 *
 * All functions are pure (no I/O) — they operate on source strings and return results.
 * Uses @abaplint/core statements.
 */

import {
  MacroCall,
  MacroContent,
  MemoryFile,
  NativeSQL,
  type Nodes,
  type Objects,
  Statements,
  Unknown,
  Version,
} from '@abaplint/core';
import { getDefaultAbaplintConfig } from '../lint/abaplint-config-cache.js';
import { Registry } from '../lint/abaplint-limits.js';
import { HORIZONTAL_BLANK, parseProgramFragment, SAME_LINE_INLINE_COMMENT } from './abap-fragment.js';
import { methodNotFoundMessage } from './method-suggestions.js';

const DEFAULT_VERSION = Version.Cloud;
/** Only these take any words, so a missing full stop or an unclosed "|" can hide an ENDMETHOD or METHOD in them. */
const takesAnyWords = (statement: Nodes.StatementNode) =>
  [MacroCall, MacroContent, NativeSQL, Statements.Break, Statements.SystemCall, Unknown].some(
    (kind) => statement.get() instanceof kind,
  );

/** A METHOD or ENDMETHOD that abaplint could not read. Variables named `method` and literals do not match. */
const isUnreadBoundary = (statement: Nodes.StatementNode) =>
  takesAnyWords(statement) &&
  /^METHOD[\s:]+!?[a-z_/]|\bENDMETHOD\b/i.test(statement.concatTokensWithoutStringsAndComments());

/** A line such as "METHOD run." or "METHOD run BY DATABASE", but not "method TYPE string,". */
const HEADER_LINE = /^\s*METHOD[\s:]+!?[a-z_/][^\s.]*\s*(?:[."#]|BY\s|$)/i;

// Up to the next (END)METHOD or (END)CLASS line, or to the end of the source so that the search stays linear.
const AMDP_METHOD =
  /^([ \t]*METHOD\s+\S+\s+BY\s+DATABASE\b(?:".*$|[^."])*\.?)([\s\S]*?)(?=^[ \t]*(?:END)?(?:METHOD|CLASS)\b|$(?![\s\S]))/gim;

/**
 * Blanks the SQL of an AMDP, because abaplint reads it as ABAP, where quotes or "|" can hide the ENDMETHOD.
 * As in SAP, an ENDMETHOD counts even in an SQL comment, but not in a '...' literal or a "*" line. ABAP can follow it.
 */
const blankSql = (sql: string) =>
  sql.replace(
    /^\*.*|'[^'\n]*'|(\bENDMETHOD\b(?:\s*\.)?.*)|./gim,
    (text, end?: string) => end ?? ' '.repeat(text.length),
  );

const withoutSql = (source: string) =>
  source
    .replace(/^\*.*$/gm, '*') // One that ends in "ENDMETHOD." inside an AMDP crashes abaplint.
    .replace(AMDP_METHOD, (_all, header: string, sql: string) => header + blankSql(sql));

/** `!` before a name or component is an escape, not part of the name (`!run`, `zif_x~!run`). */
const unescapeName = (name: string) => name.replace(/(^|~)!/g, '$1');

/** Method name declared by a METHOD statement. */
const implementedName = (statement: { concatTokens(): string }) => {
  const name = statement.concatTokens().match(/^METHOD\s+([^\s.]+)/i)?.[1];
  return name && unescapeName(name);
};

// ─── Types ──────────────────────────────────────────────────────────

/** Metadata about a single method in a class */
export interface MethodInfo {
  /** Method name, e.g. "get_name" or "zif_order~process" */
  name: string;
  /** Visibility section where the method is defined */
  visibility: 'public' | 'protected' | 'private';
  /** Full METHODS statement text from the definition (e.g. "METHODS get_name RETURNING VALUE(rv) TYPE string.") */
  signature: string;
  /** 1-based line number of METHOD statement in implementation */
  startLine: number;
  /** 1-based line number of ENDMETHOD statement */
  endLine: number;
  /** Whether the method has REDEFINITION keyword */
  isRedefinition: boolean;
  /** Whether the name contains ~ (interface method implementation) */
  isInterfaceMethod: boolean;
  /**
   * Local class name from `CLASS xxx IMPLEMENTATION.` containing this method
   * (e.g. "lhc_project", "lcl_helper"). Distinct from `MethodListResult.className`,
   * which is the global class. For sources containing only one class block this
   * matches the global name; for CCDEF/CCIMP includes with multiple local classes
   * this is what enables qualified-name disambiguation in `extractMethod`.
   *
   * Empty string when no IMPLEMENTATION block could be associated (e.g. a
   * definition-only signature with no impl).
   */
  containingClass?: string;
}

/** Result of listing all methods in a class */
export interface MethodListResult {
  className: string;
  methods: MethodInfo[];
  success: boolean;
  error?: string;
}

/** Result of extracting a single method */
export interface MethodExtractResult {
  className: string;
  methodName: string;
  /** Full method block: METHOD ... ENDMETHOD. (including keywords) */
  methodSource: string;
  /** Just the body between METHOD and ENDMETHOD */
  bodySource: string;
  /** 1-based start line in original source */
  startLine: number;
  /** 1-based end line in original source */
  endLine: number;
  success: boolean;
  error?: string;
}

/** Result of splicing a new method body into the class source */
export interface MethodSpliceResult {
  /** Complete new class source with method replaced */
  newSource: string;
  /** The old method source that was replaced */
  oldMethodSource: string;
  /** The new method source that replaced it */
  newMethodSource: string;
  success: boolean;
  error?: string;
}

// ─── List Methods ───────────────────────────────────────────────────

/**
 * List all methods in a class with their signatures, visibility, and line ranges.
 *
 * Fails when a METHOD or ENDMETHOD cannot be identified: a dropped method makes an ambiguous name look unique,
 * or hides inside the line range of its neighbor.
 */
export function listMethods(source: string, className: string, abaplintVersion?: Version): MethodListResult {
  try {
    const methods = findMethods(source, abaplintVersion ?? DEFAULT_VERSION);
    const order = { public: 0, protected: 1, private: 2 };
    methods.sort(
      (a, b) => order[a.visibility] - order[b.visibility] || a.name.toUpperCase().localeCompare(b.name.toUpperCase()),
    );
    return { className, methods, success: true };
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
    return {
      className,
      methods: [],
      success: false,
      error: `Cannot identify every method implementation in ${className}: ${reason}. Read and update the full source instead.`,
    };
  }
}

/** Reads statements, not the class structure: abaplint builds none for local-class includes or incomplete classes. */
function findMethods(source: string, version: Version): MethodInfo[] {
  const code = withoutSql(source);
  let headers = 0;
  const headersUpTo = [0, ...code.split('\n').map((line) => (HEADER_LINE.test(line) ? ++headers : headers))];
  const file = new MemoryFile('source.clas.abap', code);
  const parsed = new Registry(getDefaultAbaplintConfig(version)).addFile(file).parse();
  const statements = (parsed.getFirstObject() as Objects.Class).getMainABAPFile()!.getStatements();

  const unidentified = (line: number) => new Error(`unmatched or unreadable CLASS/METHOD/ENDMETHOD at line ${line}`);
  const methods: MethodInfo[] = [];
  const declared = new Map<string, MethodInfo>();
  let containingClass = '';
  let implementing = false;
  let visibility: MethodInfo['visibility'] = 'public';
  let open: { name: string; startLine: number } | undefined;
  const key = (name: string) => `${containingClass}~${name}`.toUpperCase();
  const describe = (name: string, signature = `METHODS ${name}.`): MethodInfo => ({
    name,
    visibility,
    signature,
    startLine: 0,
    endLine: 0,
    isRedefinition: /\sREDEFINITION\b/i.test(signature),
    isInterfaceMethod: name.includes('~'),
  });

  for (const statement of statements) {
    const type = statement.get();
    const text = statement.concatTokens();
    const line = statement.getStart().getRow();
    const opens = type instanceof Statements.MethodImplementation || isUnreadBoundary(statement);
    const hidesMethod =
      implementing &&
      (opens || takesAnyWords(statement)) &&
      headersUpTo[statement.getEnd().getRow()] > headersUpTo[line];
    if (hidesMethod || (opens && /\bENDMETHOD\b/i.test(text))) throw unidentified(line);
    const header = text.match(/^CLASS\s+(\S+)\s+(?:(IMPLEMENTATION)|DEFINITION(?!\s+(?:DEFERRED|LOAD|LOCAL)\b))/i);

    if (header || type instanceof Statements.EndClass) {
      // A CLASS inside a class can be the text of a macro.
      if (open || (header && containingClass)) throw unidentified(open?.startLine ?? line);
      containingClass = unescapeName(header?.[1] ?? '');
      implementing = Boolean(header?.[2]);
      visibility = 'public';
    } else if (type instanceof Statements.EndMethod) {
      if (!open) throw unidentified(line);
      const { name, startLine } = open;
      const method = declared.get(key(name)) ?? describe(name);
      declared.delete(key(name));
      methods.push({ ...method, name, startLine, endLine: statement.getEnd().getRow(), containingClass });
      open = undefined;
    } else if (opens) {
      const name = implementedName(statement);
      if (open || !name || !implementing) throw unidentified(open?.startLine ?? line);
      open = { name, startLine: line };
    } else if (containingClass && !implementing) {
      const section = text.match(/^(PUBLIC|PROTECTED|PRIVATE)\s+SECTION/i)?.[1];
      if (section) visibility = section.toLowerCase() as MethodInfo['visibility'];
      const name = unescapeName(text.match(/^(?:CLASS-)?METHODS\s+([^\s.,]+)/i)?.[1] ?? '');
      if (name) declared.set(key(name), describe(name, text));
    }
  }
  if (open) throw unidentified(open.startLine);
  return [...methods, ...declared.values()];
}

// ─── Extract Method ─────────────────────────────────────────────────

/**
 * Extract a single method's implementation from a class.
 *
 * Lookup order:
 * 1. **Cross-class ambiguity guard** — if the name as passed (bare, or an
 *    interface method like `zif_order~create`) exists in different containing
 *    local classes, error with a list of qualified candidates. Prevents silent
 *    first-match wins on CCIMP sources.
 * 2. **Exact match** — `m.name === methodName`. Catches both unique bare names
 *    and global-interface implementations stored as `zif_order~create`.
 * 3. **Qualified-class match** — only when methodName has `~` AND step 2 found
 *    nothing. Splits LHS/RHS and matches against the method's `containingClass`
 *    plus its bare name. Routes `lhc_project~approve_project` → the right
 *    method inside `CLASS lhc_project IMPLEMENTATION`.
 * 4. **Fuzzy interface match** — last-resort suffix match for callers who pass
 *    a bare name that happens to match the right-hand side of an interface
 *    method specifier (e.g. `process` → `zif_order~process`).
 *
 * Supports:
 * - Exact name match: "get_name"
 * - Interface method: "zif_order~process"
 * - Local-class qualified: "lhc_project~approve_project"
 * - Fuzzy interface match: "process" finds "zif_order~process"
 */
export function extractMethod(
  source: string,
  className: string,
  methodName: string,
  abaplintVersion?: Version,
): MethodExtractResult {
  const normalized = source.replace(/\r\n/g, '\n');
  const listing = listMethods(normalized, className, abaplintVersion);

  if (!listing.success) {
    return {
      className,
      methodName,
      methodSource: '',
      bodySource: '',
      startLine: 0,
      endLine: 0,
      success: false,
      error: listing.error ?? 'Failed to list methods',
    };
  }

  const upperName = unescapeName(methodName).toUpperCase();
  const hasTilde = methodName.includes('~');
  const implemented = listing.methods.filter((m) => m.startLine > 0);

  // ── Step 1: cross-class ambiguity guard ──
  // If caller passed bare "approve_project" and the source has BOTH
  //   CLASS lhc_project IMPLEMENTATION. METHOD approve_project. ENDMETHOD.
  //   CLASS lhc_task IMPLEMENTATION.    METHOD approve_project. ENDMETHOD.
  // …then `find()` would silently pick whichever appears first in source order.
  // Detect the multi-class match early and ask the caller to qualify.
  const exactCandidates = implemented.filter((m) => m.name.toUpperCase() === upperName);
  if (exactCandidates.length > 1) {
    const owners = exactCandidates.map((m) => m.containingClass);
    return {
      className,
      methodName,
      methodSource: '',
      bodySource: '',
      startLine: 0,
      endLine: 0,
      success: false,
      error:
        `Ambiguous method name "${methodName}" in ${className}. ` +
        `Multiple local classes define it: ${owners.join(', ')}. ` +
        `Use a qualified name like "${owners[0]}~${methodName}".`,
    };
  }

  // ── Step 2: exact match ──
  let method = exactCandidates[0];

  // ── Step 3: qualified-class match (lhc_project~approve_project) ──
  // Only fires when caller passed a tilde AND the exact lookup above didn't
  // catch it. This branch must NOT intercept global-interface methods like
  // `zif_order~create` — those are stored with `~` in `m.name` and are
  // matched by step 2.
  if (!method && hasTilde) {
    const tildeIdx = upperName.indexOf('~');
    const lhsUpper = upperName.slice(0, tildeIdx);
    const rhsUpper = upperName.slice(tildeIdx + 1);
    const qualifiedMatches = implemented.filter(
      (m) => (m.containingClass ?? '').toUpperCase() === lhsUpper && m.name.toUpperCase() === rhsUpper,
    );
    if (qualifiedMatches.length === 1) {
      method = qualifiedMatches[0];
    } else if (qualifiedMatches.length > 1) {
      // ABAP forbids two methods with the same name in the same class, but
      // belt-and-braces — surface it instead of silently picking one.
      const names = qualifiedMatches.map((c) => `${c.containingClass}~${c.name}`).join(', ');
      return {
        className,
        methodName,
        methodSource: '',
        bodySource: '',
        startLine: 0,
        endLine: 0,
        success: false,
        error: `Ambiguous qualified method "${methodName}". Matched multiple: ${names}.`,
      };
    }
  }

  // ── Step 4: fuzzy interface match, unless the class declares the name itself ──
  const declared = listing.methods.find((m) => m.name.toUpperCase() === upperName);
  if (!method && !declared) {
    // Fuzzy: user said "process", we try to match "*~process"
    const candidates = implemented.filter((m) => {
      const parts = m.name.toUpperCase().split('~');
      return parts.length === 2 && parts[1] === upperName;
    });
    if (candidates.length === 1) {
      method = candidates[0];
    } else if (candidates.length > 1) {
      const names = candidates.map((c) => `${c.containingClass}~${c.name}`).join(', ');
      return {
        className,
        methodName,
        methodSource: '',
        bodySource: '',
        startLine: 0,
        endLine: 0,
        success: false,
        error: `Ambiguous method name "${methodName}". Multiple interface methods match: ${names}. Use the full name (e.g., "zif_order~process").`,
      };
    }
  }

  if (!method) {
    return {
      className,
      methodName,
      methodSource: '',
      bodySource: '',
      startLine: 0,
      endLine: 0,
      success: false,
      error: methodNotFoundMessage(className, methodName, listing.methods, declared),
    };
  }

  const lines = normalized.split('\n');
  const methodLines = lines.slice(method.startLine - 1, method.endLine);
  const methodSource = methodLines.join('\n');

  // Body = everything between METHOD line and ENDMETHOD line
  const bodyLines = methodLines.slice(1, -1);
  const bodySource = bodyLines.join('\n');

  return {
    className,
    methodName: method.name,
    methodSource,
    bodySource,
    startLine: method.startLine,
    endLine: method.endLine,
    success: true,
  };
}

// ─── Splice Method ──────────────────────────────────────────────────

function parseMethodFragment(source: string, version: Version) {
  const parsed = parseProgramFragment(withoutSql(source), 'zmethod.prog.abap', version);
  if (!parsed.ok) return parsed;
  const statements = parsed.codeStatements;
  const boundaries = statements.filter(
    (s) => s.get() instanceof Statements.MethodImplementation || s.get() instanceof Statements.EndMethod,
  );
  return { ok: true as const, statements, boundaries };
}

/** Preserve boundary statements, including multiline AMDP headers and trailing comments. */
function methodBoundaries(source: string, version: Version): { opening: string; closing: string } | undefined {
  const fragment = parseMethodFragment(source, version);
  if (!fragment.ok) return undefined;
  const { statements, boundaries } = fragment;
  const first = statements[0];
  const last = statements.at(-1);
  // extractMethod selects whole lines. Refuse when a neighboring statement shares those lines.
  if (
    !(first?.get() instanceof Statements.MethodImplementation) ||
    !(last?.get() instanceof Statements.EndMethod) ||
    boundaries.length !== 2
  )
    return undefined;
  const lines = source.split('\n');
  const headerRow = first.getEnd().getRow() - 1;
  const headerColumn = first.getEnd().getCol() - 1;
  const headerLine = lines[headerRow]!;
  // Keep an inline header comment, but discard an old body on the same line.
  const headerEnd = SAME_LINE_INLINE_COMMENT.test(headerLine.slice(headerColumn)) ? headerLine.length : headerColumn;
  const opening = [...lines.slice(0, headerRow), headerLine.slice(0, headerEnd)].join('\n');
  const footerRow = last.getStart().getRow() - 1;
  const footerColumn = last.getStart().getCol() - 1;
  const footerLine = lines[footerRow]!;
  const prefix = footerLine.slice(0, footerColumn);
  const indent = HORIZONTAL_BLANK.test(prefix) ? prefix : source.match(/^[ \t]*/)![0];
  return { opening, closing: [indent + footerLine.slice(footerColumn), ...lines.slice(footerRow + 1)].join('\n') };
}

type MethodReplacementClassification =
  { kind: 'body' } | { kind: 'full'; hasClosingComment: boolean } | { kind: 'invalid'; error: string };

/**
 * Classify `edit_method` input using abaplint statements rather than comment-blind regexes:
 * - Fragment parse failures and malformed METHOD/ENDMETHOD boundaries are refused without requiring
 *   full ABAP syntax validation of the method body.
 * - No METHOD/ENDMETHOD boundary statements (and no malformed Unknown METHOD/ENDMETHOD lines)
 *   → body-only edit (wrapped with original boundaries).
 * - One complete METHOD <expectedMethodName>...ENDMETHOD. block (with optional same-line trailing `"`
 *   comment on the closing line, and no leading/trailing non-blank content) → full-block replacement.
 * - Any partial, mismatched, multi-block, or trailing-statement boundary input → explicit refusal.
 */
function classifyMethodReplacement(
  normalizedBody: string,
  expectedMethodName: string,
  version: Version,
): MethodReplacementClassification {
  const fragment = parseMethodFragment(normalizedBody, version);
  if (!fragment.ok) {
    return { kind: 'invalid', error: `Could not parse replacement source with abaplint: ${fragment.error}` };
  }

  const { statements, boundaries } = fragment;
  const hasMalformedBoundary = statements.some(isUnreadBoundary);
  if (!boundaries.length && !hasMalformedBoundary) return { kind: 'body' };

  const first = statements[0];
  const last = statements.at(-1);
  if (!(first?.get() instanceof Statements.MethodImplementation)) {
    return {
      kind: 'invalid',
      error: `Replacement source must be either a method body or one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
    };
  }

  const declaredName = implementedName(first)!;
  if (declaredName.toUpperCase() !== expectedMethodName.toUpperCase()) {
    return {
      kind: 'invalid',
      error: `Replacement declares METHOD "${declaredName}", but the selected method is "${expectedMethodName}".`,
    };
  }

  if (!boundaries.some((s) => s.get() instanceof Statements.EndMethod)) {
    return { kind: 'invalid', error: 'Replacement source must end with ENDMETHOD.' };
  }

  if (boundaries.length !== 2 || hasMalformedBoundary) {
    return {
      kind: 'invalid',
      error: `Replacement source must contain exactly one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
    };
  }

  if (!(last?.get() instanceof Statements.EndMethod)) {
    return {
      kind: 'invalid',
      error: 'Only a trailing inline " comment may follow ENDMETHOD. on the closing line.',
    };
  }

  const lines = normalizedBody.split('\n');
  const startRow = first.getStart().getRow() - 1;
  const startCol = first.getStart().getCol() - 1;
  const endRow = last.getEnd().getRow() - 1;
  const endCol = last.getEnd().getCol() - 1;
  const hasLeadingContent =
    lines.slice(0, startRow).some((line) => !HORIZONTAL_BLANK.test(line)) ||
    !HORIZONTAL_BLANK.test(lines[startRow]!.slice(0, startCol));
  if (hasLeadingContent) {
    return {
      kind: 'invalid',
      error: `Replacement source must contain only one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
    };
  }

  const closingTail = lines[endRow]!.slice(endCol);
  const hasTrailingLines = lines.slice(endRow + 1).some((line) => !HORIZONTAL_BLANK.test(line));
  if (!SAME_LINE_INLINE_COMMENT.test(closingTail) || hasTrailingLines) {
    return {
      kind: 'invalid',
      error: 'Only a trailing inline " comment may follow ENDMETHOD. on the closing line.',
    };
  }

  return { kind: 'full', hasClosingComment: closingTail.includes('"') };
}

/**
 * When another statement shares the original method's opening or closing line (for example
 * `CLASS lhc_x IMPLEMENTATION. METHOD m. ... ENDMETHOD. ENDCLASS.` or `ENDMETHOD. ENDCLASS.`),
 * preserve the neighboring statements around the target method span instead of dropping them.
 */
function spliceFullBlockWithinRange(
  extractedSource: string,
  expectedMethodName: string,
  normalizedBody: string,
  hasClosingComment: boolean,
  version: Version,
): string | undefined {
  const fragment = parseMethodFragment(extractedSource, version);
  if (!fragment.ok) return undefined;

  // The next boundary after the selected METHOD must be its ENDMETHOD.
  const { boundaries } = fragment;
  const matches = boundaries.filter(
    (s) =>
      s.get() instanceof Statements.MethodImplementation &&
      implementedName(s)?.toUpperCase() === expectedMethodName.toUpperCase(),
  );
  if (matches.length !== 1) return undefined;
  const openStmt = matches[0]!;
  const closeStmt = boundaries[boundaries.indexOf(openStmt) + 1];
  if (!(closeStmt?.get() instanceof Statements.EndMethod)) return undefined;

  const lines = extractedSource.split('\n');
  const openRow = openStmt.getStart().getRow() - 1;
  const openCol = openStmt.getStart().getCol() - 1;
  const closeRow = closeStmt.getEnd().getRow() - 1;
  const closeCol = closeStmt.getEnd().getCol() - 1;

  const prefix = lines[openRow]!.slice(0, openCol);
  const suffix = lines[closeRow]!.slice(closeCol);
  let replacement = HORIZONTAL_BLANK.test(prefix) ? normalizedBody : prefix + normalizedBody.trimStart();
  if (!SAME_LINE_INLINE_COMMENT.test(suffix)) {
    // A closing comment must never swallow the next statement.
    replacement =
      hasClosingComment || replacement.endsWith('\n')
        ? `${replacement.replace(/\n+$/, '')}\n${suffix.trimStart()}`
        : replacement + suffix;
  }
  return [...lines.slice(0, openRow), replacement, ...lines.slice(closeRow + 1)].join('\n');
}

/**
 * Surgically replace a single method's implementation in a class source.
 *
 * @param source - Full class source code
 * @param className - Class name
 * @param methodName - Method to replace
 * @param newBody - New method body. Either:
 *   - Just the body content (auto-wrapped with METHOD/ENDMETHOD)
 *   - Full METHOD...ENDMETHOD block (detected and used as-is)
 */
export function spliceMethod(
  source: string,
  className: string,
  methodName: string,
  newBody: string,
  abaplintVersion?: Version,
): MethodSpliceResult {
  // Detect line ending style (preserve original)
  const hasCRLF = source.includes('\r\n');
  const normalized = source.replace(/\r\n/g, '\n');
  const extracted = extractMethod(normalized, className, methodName, abaplintVersion);

  if (!extracted.success) {
    return {
      newSource: '',
      oldMethodSource: '',
      newMethodSource: '',
      success: false,
      error: extracted.error,
    };
  }

  const version = abaplintVersion ?? DEFAULT_VERSION;
  const normalizedBody = newBody.replace(/\r\n/g, '\n');
  // Only the header of the selected method tells that a body is SQL.
  const isSql = extracted.methodSource.search(AMDP_METHOD) >= 0 && !/^\s*METHOD\b/i.test(normalizedBody);
  const classification = classifyMethodReplacement(
    isSql ? blankSql(normalizedBody) : normalizedBody,
    extracted.methodName,
    version,
  );
  if (classification.kind === 'invalid') {
    return {
      newSource: '',
      oldMethodSource: extracted.methodSource,
      newMethodSource: '',
      success: false,
      error: classification.error,
    };
  }

  let newMethodBlock: string | undefined;
  if (classification.kind === 'full') {
    newMethodBlock = spliceFullBlockWithinRange(
      extracted.methodSource,
      extracted.methodName,
      normalizedBody,
      classification.hasClosingComment,
      version,
    );
  } else {
    const boundaries = methodBoundaries(extracted.methodSource, version);
    if (boundaries) newMethodBlock = `${boundaries.opening}\n${normalizedBody}\n${boundaries.closing}`;
  }
  if (newMethodBlock === undefined) {
    return {
      newSource: '',
      oldMethodSource: extracted.methodSource,
      newMethodSource: '',
      success: false,
      error:
        classification.kind === 'full'
          ? 'Cannot safely isolate the selected method. Put METHOD and ENDMETHOD on separate lines, or update the class source directly.'
          : 'Cannot isolate the method boundaries for a body-only edit. Put METHOD and ENDMETHOD on separate lines, then retry with a complete METHOD...ENDMETHOD block, or update the class source directly.',
    };
  }

  // Replace in source
  const lines = normalized.split('\n');
  const before = lines.slice(0, extracted.startLine - 1);
  const after = lines.slice(extracted.endLine);

  let newSource = [...before, newMethodBlock, ...after].join('\n');

  // Restore original line ending style
  if (hasCRLF) {
    newSource = newSource.replace(/\n/g, '\r\n');
  }

  return {
    newSource,
    oldMethodSource: extracted.methodSource,
    newMethodSource: newMethodBlock,
    success: true,
  };
}

// ─── Format Method Listing ──────────────────────────────────────────

/**
 * Format a MethodListResult into a human-readable, LLM-friendly text.
 */
export function formatMethodListing(listing: MethodListResult): string {
  if (!listing.success) {
    return `Failed to list methods for ${listing.className}: ${listing.error}`;
  }

  if (listing.methods.length === 0) {
    return `=== ${listing.className} (0 methods) ===\nNo method implementations found.`;
  }

  const lines: string[] = [];
  lines.push(`=== ${listing.className} (${listing.methods.length} methods) ===`);

  let currentVisibility = '';
  for (const method of listing.methods) {
    if (method.visibility !== currentVisibility) {
      currentVisibility = method.visibility;
      lines.push(`${currentVisibility.toUpperCase()}:`);
    }

    const flags: string[] = [];
    if (method.isInterfaceMethod) flags.push('interface');
    if (method.isRedefinition) flags.push('redefinition');
    const flagStr = flags.length > 0 ? `  [${flags.join(', ')}]` : '';
    const lineRange = method.startLine > 0 ? `  [lines ${method.startLine}-${method.endLine}]` : '';

    // Show the signature without its period, or the comma of a chain
    const sig = method.signature.replace(/[.,]\s*$/, '');
    lines.push(`  ${sig}${flagStr}${lineRange}`);
  }

  return lines.join('\n');
}
