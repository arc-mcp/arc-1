/**
 * Method-level surgery for ABAP classes.
 *
 * Provides three operations for token-efficient class editing:
 * 1. listMethods    — Extract method table-of-contents (names, signatures, visibility, line ranges)
 * 2. extractMethod  — Read a single method implementation (~95% token reduction vs full class)
 * 3. spliceMethod   — Surgically replace a single method body, return new full source
 *
 * All functions are pure (no I/O) — they operate on source strings and return results.
 * Uses @abaplint/core statements for implementations; signatures fall back to regex without a class structure.
 */

import {
  Comment as AbapComment,
  MemoryFile,
  type Objects,
  Registry,
  Statements,
  Structures,
  Unknown,
  Version,
} from '@abaplint/core';
import { getDefaultAbaplintConfig } from '../lint/abaplint-config-cache.js';
import { HORIZONTAL_BLANK, parseProgramFragment, SAME_LINE_INLINE_COMMENT } from './abap-fragment.js';
import { methodNotFoundMessage } from './method-suggestions.js';

const DEFAULT_VERSION = Version.Cloud;
// Blanks and comments. Each alternative starts differently, so matching stays linear.
const GAP = String.raw`(?:\s|"[^\n]*\n|(?<=\n)\*[^\n]*\n)*`;
// A real ENDMETHOD is followed by METHOD or ENDCLASS; a variable named `endmethod` or `method` is not.
const ENDMETHOD_BOUNDARY = new RegExp(
  String.raw`\bENDMETHOD${GAP}\.${GAP}(?:ENDCLASS\b|METHOD\b${GAP}(?::|##|!?(?:\w|/\w)))`,
  'gi',
);
// Catch unterminated METHOD/ENDMETHOD lines that abaplint leaves as Unknown (e.g. missing trailing period)
// without tripping on valid body statements using `method` or `endmethod` as identifiers (`method = 1.`).
const UNKNOWN_METHOD_BOUNDARY = /^(?:METHOD\s+!?[a-z_/]|ENDMETHOD(?:\s|$))/i;

/** `!` only marks a name as an identifier; it is not part of it. */
const unescapeName = (name: string) => name.replaceAll('!', '');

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

// ─── AST Node Type ──────────────────────────────────────────────────

type AstNode = {
  findAllStatements(type: unknown): Array<{ concatTokens(): string; getFirstToken(): { getRow(): number } }>;
  findAllStatementNodes(): Array<{ concatTokens(): string; get(): { constructor: { name: string } } }>;
  findDirectStructures(type: unknown): AstNode[];
  findAllStructuresRecursive(type: unknown): AstNode[];
  findAllStructures(type: unknown): AstNode[];
  concatTokens(): string;
};

// ─── List Methods ───────────────────────────────────────────────────

/**
 * List all methods in a class with their signatures, visibility, and line ranges.
 */
export function listMethods(source: string, className: string, abaplintVersion?: Version): MethodListResult {
  // Full-line comments hold no boundaries, and one ending in "ENDMETHOD." inside an AMDP crashes abaplint.
  const normalized = source.replace(/\r\n/g, '\n').replace(/^\*.*$/gm, '*');
  try {
    const reg = new Registry(getDefaultAbaplintConfig(abaplintVersion ?? DEFAULT_VERSION));
    reg.addFile(new MemoryFile(`${className.toLowerCase().replace(/\//g, '#')}.clas.abap`, normalized));
    reg.parse();
    const file = (reg.getFirstObject() as Objects.Class | undefined)?.getMainABAPFile();
    if (!file) throw new Error('the source did not parse as an ABAP class');

    const implementations = findImplementations(normalized, file.getStatements());
    const structure = file.getStructure() as AstNode | undefined;
    const result = structure && listMethodsAST(structure, className, implementations);
    // Sources without one complete global class (e.g. CCIMP) have no structure
    return result?.methods.length ? result : listMethodsRegex(normalized, className, implementations);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      className,
      methods: [],
      success: false,
      error: `Cannot identify every method implementation in ${className}: ${reason}. Read and update the full source instead.`,
    };
  }
}

type MethodImplementation = { name: string; startLine: number; endLine: number; containingClass: string };

/**
 * Locate every METHOD block from statements, which exist even without a class structure.
 * Throws when one cannot be identified: a dropped method makes an ambiguous name look unique,
 * or hides inside the line range of its neighbor.
 */
function findImplementations(
  source: string,
  statements: ReturnType<NonNullable<ReturnType<Objects.Class['getMainABAPFile']>>['getStatements']>,
): MethodImplementation[] {
  const unidentified = (line: number) => new Error(`unmatched or unreadable METHOD/ENDMETHOD at line ${line}`);
  const implementations: MethodImplementation[] = [];
  const lines = source.split('\n');
  const closings = new Set<string>();
  let containingClass = '';
  let open: Omit<MethodImplementation, 'endLine'> | undefined;

  for (const statement of statements) {
    const type = statement.get();
    const line = statement.getStart().getRow();
    const column = statement.getStart().getCol();
    if (type instanceof AbapComment) {
      lines[line - 1] = lines[line - 1]!.slice(0, column - 1);
      continue;
    }
    if (type instanceof Statements.EndMethod) {
      if (!open) throw unidentified(line);
      implementations.push({ ...open, endLine: statement.getEnd().getRow() });
      closings.add(`${line}:${column}`);
      open = undefined;
      continue;
    }
    const text = statement.concatTokens();
    const classHeader = text.match(/^CLASS\s+(\S+)\s+IMPLEMENTATION/i);
    if (classHeader || type instanceof Statements.EndClass) {
      if (open) throw unidentified(open.startLine);
      containingClass = unescapeName(classHeader?.[1] ?? '');
    } else if (
      type instanceof Statements.MethodImplementation ||
      (type instanceof Unknown && UNKNOWN_METHOD_BOUNDARY.test(text))
    ) {
      const name = implementedName(statement);
      if (open || !name || !containingClass) throw unidentified(open?.startLine ?? line);
      open = { name, startLine: line, containingClass };
    }
  }
  if (open) throw unidentified(open.startLine);

  // abaplint can read ENDMETHOD and the next METHOD as SQL, e.g. after a lone "|" in an AMDP comment.
  const code = lines.join('\n');
  let line = 1;
  let scanned = 0;
  for (const { index } of code.matchAll(ENDMETHOD_BOUNDARY)) {
    line += code.slice(scanned, index).split('\n').length - 1;
    scanned = index;
    if (!closings.has(`${line}:${index - code.lastIndexOf('\n', index)}`)) throw unidentified(line);
  }
  return implementations;
}

function listMethodsAST(
  structure: AstNode,
  className: string,
  implementations: MethodImplementation[],
): MethodListResult {
  // Collect method signatures from DEFINITION with visibility
  const signatures = new Map<
    string,
    { signature: string; visibility: 'public' | 'protected' | 'private'; isRedefinition: boolean }
  >();

  const classDefs = structure.findAllStructuresRecursive(Structures.ClassDefinition);
  for (const classDef of classDefs) {
    extractMethodSignatures(classDef, 'public', Structures.PublicSection, signatures);
    extractMethodSignatures(classDef, 'protected', Structures.ProtectedSection, signatures);
    extractMethodSignatures(classDef, 'private', Structures.PrivateSection, signatures);
  }

  // Build a set of all definition method names (upper) so we can detect impl-only methods
  const definedUpper = new Set(signatures.keys());

  // Merge: start from implementations (since those have line ranges) and enrich with definition info
  const methods: MethodInfo[] = [];
  const processed = new Set<string>();

  for (const impl of implementations) {
    // The statement already carries the original spelling. A line may contain multiple methods.
    const originalName = impl.name;
    const upperImplName = impl.name.toUpperCase();

    // Try to match to a definition signature
    // For interface methods like "zif_order~create", the definition has "create" (INTERFACES zif_order)
    // For regular methods, definition name matches implementation name
    let sig = signatures.get(upperImplName);
    if (!sig) {
      // For interface methods: try matching by the part after ~
      const parts = upperImplName.split('~');
      if (parts.length === 2) {
        sig = signatures.get(parts[1]!);
      }
    }

    const visibility = sig?.visibility ?? 'public';
    const signature = sig?.signature ?? `METHODS ${originalName}.`;
    const isRedefinition = sig?.isRedefinition ?? false;

    methods.push({
      name: originalName,
      visibility,
      signature,
      startLine: impl.startLine,
      endLine: impl.endLine,
      isRedefinition,
      isInterfaceMethod: originalName.includes('~'),
      containingClass: impl.containingClass,
    });

    processed.add(upperImplName);
    // Also mark the definition key as processed (may differ for interface methods)
    if (sig) {
      // Try exact match first
      if (definedUpper.has(upperImplName)) {
        processed.add(upperImplName);
      } else {
        // For interface methods: mark the short name as processed
        const parts = upperImplName.split('~');
        if (parts.length === 2 && definedUpper.has(parts[1]!)) {
          processed.add(parts[1]!);
        }
      }
    } else {
      // No definition found — still mark it processed under its own key
      // to prevent duplication
    }
  }

  // Add methods that are in definition but have no implementation (unusual but possible)
  for (const [upperName, sig] of signatures) {
    if (processed.has(upperName)) continue;
    const originalName = unescapeName(sig.signature.match(/(?:CLASS-)?METHODS\s+(\S+)/i)?.[1] ?? upperName);
    methods.push({
      name: originalName,
      visibility: sig.visibility,
      signature: sig.signature,
      startLine: 0,
      endLine: 0,
      isRedefinition: sig.isRedefinition,
      isInterfaceMethod: originalName.includes('~'),
    });
  }

  // Sort: public first, then protected, then private, alphabetical within each
  const order = { public: 0, protected: 1, private: 2 };
  methods.sort((a, b) => {
    const vis = order[a.visibility] - order[b.visibility];
    if (vis !== 0) return vis;
    return a.name.toUpperCase().localeCompare(b.name.toUpperCase());
  });

  return { className, methods, success: true };
}

function extractMethodSignatures(
  classDef: AstNode,
  visibility: 'public' | 'protected' | 'private',
  sectionType: unknown,
  signatures: Map<
    string,
    { signature: string; visibility: 'public' | 'protected' | 'private'; isRedefinition: boolean }
  >,
): void {
  const sections = classDef.findDirectStructures(sectionType);
  for (const section of sections) {
    const methodDefs = section.findAllStatements(Statements.MethodDef);
    for (const methodDef of methodDefs) {
      const sigText = methodDef.concatTokens();
      // Extract method name from "METHODS method_name ..." or "CLASS-METHODS ..."
      const match = sigText.match(/(?:CLASS-)?METHODS\s+(\S+)/i);
      if (match) {
        // Strip trailing period (abaplint concatTokens includes it for single-word statements like "METHODS helper.")
        const name = unescapeName(match[1]!.replace(/\.$/, ''));
        const isRedefinition = /REDEFINITION/i.test(sigText);
        signatures.set(name.toUpperCase(), { signature: sigText, visibility, isRedefinition });
      }
    }
  }
}

// ─── Regex Fallback ─────────────────────────────────────────────────

function listMethodsRegex(
  source: string,
  className: string,
  implementations: MethodImplementation[],
): MethodListResult {
  const lines = source.split('\n');
  const signatureMap = new Map<
    string,
    { signature: string; visibility: 'public' | 'protected' | 'private'; isRedefinition: boolean }
  >();

  // Scan DEFINITION for method signatures and visibility
  let inDefinition = false;
  let currentVisibility: 'public' | 'protected' | 'private' = 'public';

  for (const line of lines) {
    const trimmed = line.trim();
    const upper = trimmed.toUpperCase();

    if (upper.match(/^CLASS\s+\S+\s+DEFINITION/)) {
      inDefinition = true;
      continue;
    }
    if (upper === 'ENDCLASS.' && inDefinition) {
      inDefinition = false;
      continue;
    }

    if (inDefinition) {
      if (upper === 'PUBLIC SECTION.') {
        currentVisibility = 'public';
        continue;
      }
      if (upper === 'PROTECTED SECTION.') {
        currentVisibility = 'protected';
        continue;
      }
      if (upper === 'PRIVATE SECTION.') {
        currentVisibility = 'private';
        continue;
      }

      const methodMatch = trimmed.match(/^(?:CLASS-)?METHODS\s+(\S+)/i);
      if (methodMatch) {
        const name = unescapeName(methodMatch[1]!);
        // Collect full method statement (may span multiple lines)
        let fullSig = trimmed;
        if (!trimmed.endsWith('.')) {
          // Multi-line signature — collect until we find a period
          const startIdx = lines.indexOf(line);
          for (let i = startIdx + 1; i < lines.length; i++) {
            fullSig += ` ${lines[i]!.trim()}`;
            if (lines[i]!.trim().endsWith('.')) break;
          }
        }
        signatureMap.set(name.toUpperCase(), {
          signature: fullSig,
          visibility: currentVisibility,
          isRedefinition: /REDEFINITION/i.test(fullSig),
        });
      }
    }
  }

  const methods = implementations.map((impl): MethodInfo => {
    const sig = signatureMap.get(impl.name.toUpperCase());
    return {
      ...impl,
      visibility: sig?.visibility ?? 'public',
      signature: sig?.signature ?? `METHODS ${impl.name}.`,
      isRedefinition: sig?.isRedefinition ?? false,
      isInterfaceMethod: impl.name.includes('~'),
    };
  });

  // Sort: public first, then protected, then private
  const order = { public: 0, protected: 1, private: 2 };
  methods.sort((a, b) => {
    const vis = order[a.visibility] - order[b.visibility];
    if (vis !== 0) return vis;
    return a.name.toUpperCase().localeCompare(b.name.toUpperCase());
  });

  // Success if we found methods OR if the source contains a class (even with no methods)
  const hasClass = /CLASS\s+\S+\s+IMPLEMENTATION/i.test(source);
  return { className, methods, success: methods.length > 0 || hasClass || source.trim().length === 0 };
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

  // ── Step 1: cross-class ambiguity guard ──
  // If caller passed bare "approve_project" and the source has BOTH
  //   CLASS lhc_project IMPLEMENTATION. METHOD approve_project. ENDMETHOD.
  //   CLASS lhc_task IMPLEMENTATION.    METHOD approve_project. ENDMETHOD.
  // …then `find()` would silently pick whichever appears first in source order.
  // Detect the multi-class match early and ask the caller to qualify.
  const exactCandidates = listing.methods.filter((m) => m.name.toUpperCase() === upperName);
  if (exactCandidates.length > 1) {
    const distinctClasses = Array.from(
      new Set(exactCandidates.map((c) => (c.containingClass ?? '').trim()).filter((c) => c.length > 0)),
    );
    if (distinctClasses.length > 1) {
      const qualified = distinctClasses.map((cls) => `${cls}~${methodName}`).join(', ');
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
          `Multiple local classes define it: ${distinctClasses.join(', ')}. ` +
          `Use a qualified name like "${qualified.split(', ')[0]}".`,
      };
    }
  }

  // ── Step 2: exact match ──
  let method = listing.methods.find((m) => m.name.toUpperCase() === upperName);

  // ── Step 3: qualified-class match (lhc_project~approve_project) ──
  // Only fires when caller passed a tilde AND the exact lookup above didn't
  // catch it. This branch must NOT intercept global-interface methods like
  // `zif_order~create` — those are stored with `~` in `m.name` and are
  // matched by step 2.
  if (!method && hasTilde) {
    const tildeIdx = upperName.indexOf('~');
    const lhsUpper = upperName.slice(0, tildeIdx);
    const rhsUpper = upperName.slice(tildeIdx + 1);
    const qualifiedMatches = listing.methods.filter(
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

  // ── Step 4: existing fuzzy interface match — unchanged ──
  if (!method) {
    // Fuzzy: user said "process", we try to match "*~process"
    const candidates = listing.methods.filter((m) => {
      const parts = m.name.toUpperCase().split('~');
      return parts.length === 2 && parts[1] === upperName;
    });
    if (candidates.length === 1) {
      method = candidates[0];
    } else if (candidates.length > 1) {
      const names = candidates.map((c) => c.name).join(', ');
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

  if (!method || method.startLine === 0 || method.endLine === 0) {
    return {
      className,
      methodName,
      methodSource: '',
      bodySource: '',
      startLine: 0,
      endLine: 0,
      success: false,
      error: methodNotFoundMessage(className, methodName, listing.methods, method),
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
  const parsed = parseProgramFragment(source, 'zmethod.prog.abap', version);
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
  const hasMalformedBoundary = statements.some(
    (s) => s.get() instanceof Unknown && UNKNOWN_METHOD_BOUNDARY.test(s.concatTokens()),
  );
  if (!boundaries.length && !hasMalformedBoundary) return { kind: 'body' };

  const first = statements[0];
  const last = statements.at(-1);
  if (!(first?.get() instanceof Statements.MethodImplementation)) {
    return {
      kind: 'invalid',
      error: `Replacement source must be either a method body or one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
    };
  }

  const declaredName = implementedName(first);
  if (!declaredName) {
    return {
      kind: 'invalid',
      error: `Could not determine the declared method name for METHOD ${expectedMethodName}.`,
    };
  }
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
  const classification = classifyMethodReplacement(normalizedBody, extracted.methodName, version);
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
          : 'Cannot isolate the method boundaries for a body-only edit. Put METHOD and ENDMETHOD on separate lines, then retry with a complete METHOD...ENDMETHOD block.',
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
    return `=== ${listing.className} (0 methods) ===\nNo methods found.`;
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

    // Show the signature (strip trailing period for cleaner display)
    const sig = method.signature.replace(/\.\s*$/, '');
    lines.push(`  ${sig}${flagStr}${lineRange}`);
  }

  return lines.join('\n');
}
