/**
 * Method-level surgery for ABAP classes.
 *
 * Provides three operations for token-efficient class editing:
 * 1. listMethods    — Extract method table-of-contents (names, signatures, visibility, line ranges)
 * 2. extractMethod  — Read a single method implementation (~95% token reduction vs full class)
 * 3. spliceMethod   — Surgically replace a single method body, return new full source
 *
 * All functions are pure (no I/O) — they operate on source strings and return results.
 * Uses @abaplint/core AST for accurate parsing with regex fallback for unparseable source.
 */

import { MemoryFile, Registry, Statements, Structures, Unknown, Version } from '@abaplint/core';
import { getDefaultAbaplintConfig } from '../lint/abaplint-config-cache.js';
import {
  closingTerminatorPattern,
  HORIZONTAL_BLANK,
  parseProgramFragment,
  SAME_LINE_INLINE_COMMENT,
} from './abap-fragment.js';
import { methodNotFoundMessage } from './method-suggestions.js';

const DEFAULT_VERSION = Version.Cloud;
const REGEX_ENDMETHOD_LINE = closingTerminatorPattern('ENDMETHOD', true);
// Catch unterminated METHOD/ENDMETHOD lines that abaplint leaves as Unknown (e.g. missing trailing period)
// without tripping on valid body statements using `method` or `endmethod` as identifiers (`method = 1.`).
const UNKNOWN_METHOD_BOUNDARY = /^(?:METHOD\s+[a-z_/]|ENDMETHOD(?:\s|$))/i;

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
  getFirstStatement(): { concatTokens(): string; getFirstToken(): { getRow(): number } } | undefined;
  getLastToken(): { getRow(): number };
};

// ─── List Methods ───────────────────────────────────────────────────

/**
 * List all methods in a class with their signatures, visibility, and line ranges.
 */
export function listMethods(source: string, className: string, abaplintVersion?: Version): MethodListResult {
  const normalized = source.replace(/\r\n/g, '\n');
  try {
    const result = listMethodsAST(normalized, className, abaplintVersion ?? DEFAULT_VERSION);
    if (result.success && result.methods.length > 0) return result;
    // Fallback to regex if AST found nothing
    const regexResult = listMethodsRegex(normalized, className);
    return regexResult;
  } catch (_err: unknown) {
    // AST parsing failed — use regex fallback
    const regexResult = listMethodsRegex(normalized, className);
    return regexResult;
  }
}

function listMethodsAST(source: string, className: string, ver: Version): MethodListResult {
  const config = getDefaultAbaplintConfig(ver);
  const reg = new Registry(config);
  reg.addFile(new MemoryFile(`${className.toLowerCase().replace(/\//g, '#')}.clas.abap`, source));
  reg.parse();

  // Collect method signatures from DEFINITION with visibility
  const signatures = new Map<
    string,
    { signature: string; visibility: 'public' | 'protected' | 'private'; isRedefinition: boolean }
  >();

  // Collect method line ranges from IMPLEMENTATION, tagged with the containing
  // local-class name. Multiple local classes inside one source can declare the
  // same bare method name; the upper-case name alone is not unique, so the map
  // key combines containing-class + method name.
  const implementations = new Map<
    string,
    { startLine: number; endLine: number; containingClass: string; bareName: string }
  >();

  for (const obj of reg.getObjects()) {
    const file = (obj as { getMainABAPFile?: () => unknown }).getMainABAPFile?.() as
      | { getStructure(): AstNode | undefined }
      | undefined;
    if (!file) continue;

    const structure = file.getStructure();
    if (!structure) continue;

    // ── Definition: extract method signatures with visibility ──
    const classDefs = structure.findAllStructuresRecursive(Structures.ClassDefinition);
    for (const classDef of classDefs) {
      extractMethodSignatures(classDef, 'public', Structures.PublicSection, signatures);
      extractMethodSignatures(classDef, 'protected', Structures.ProtectedSection, signatures);
      extractMethodSignatures(classDef, 'private', Structures.PrivateSection, signatures);
    }

    // ── Implementation: extract METHOD ... ENDMETHOD line ranges ──
    const classImpls = structure.findAllStructuresRecursive(Structures.ClassImplementation);
    for (const classImpl of classImpls) {
      // Capture the containing local-class name from "CLASS <name> IMPLEMENTATION."
      const classFirstStmt = classImpl.getFirstStatement?.();
      const classTokens = classFirstStmt?.concatTokens() ?? '';
      const classMatch = classTokens.match(/^CLASS\s+(\S+)\s+IMPLEMENTATION/i);
      const containingClass = classMatch?.[1] ?? '';

      const methods = classImpl.findAllStructuresRecursive(Structures.Method) as AstNode[];
      for (const method of methods) {
        const firstStmt = method.getFirstStatement();
        if (!firstStmt) continue;
        const tokens = firstStmt.concatTokens();
        // Extract method name from "METHOD method_name."
        const match = tokens.match(/^METHOD\s+(\S+)/i);
        if (match) {
          const name = match[1]!.replace(/\.$/, '');
          const startLine = firstStmt.getFirstToken().getRow();
          const endLine = method.getLastToken().getRow();
          // Composite key: containing class + bare method name. Two local
          // classes can legally declare a method with the same bare name.
          const mapKey = `${containingClass.toUpperCase()}~${name.toUpperCase()}`;
          implementations.set(mapKey, { startLine, endLine, containingClass, bareName: name });
        }
      }
    }
  }

  // Build a set of all definition method names (upper) so we can detect impl-only methods
  const definedUpper = new Set(signatures.keys());

  // Merge: start from implementations (since those have line ranges) and enrich with definition info
  const methods: MethodInfo[] = [];
  const processed = new Set<string>();

  for (const [, impl] of implementations) {
    // Find original case from source
    const lines = source.split('\n');
    const methodLine = lines[impl.startLine - 1] ?? '';
    const nameMatch = methodLine.match(/METHOD\s+(\S+)\s*\./i);
    const originalName = nameMatch?.[1] ?? impl.bareName;
    const upperImplName = impl.bareName.toUpperCase();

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
    const originalName = sig.signature.match(/(?:CLASS-)?METHODS\s+(\S+)/i)?.[1] ?? upperName;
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
        const name = match[1]!.replace(/\.$/, '');
        const isRedefinition = /REDEFINITION/i.test(sigText);
        signatures.set(name.toUpperCase(), { signature: sigText, visibility, isRedefinition });
      }
    }
  }
}

// ─── Regex Fallback ─────────────────────────────────────────────────

function listMethodsRegex(source: string, className: string): MethodListResult {
  const lines = source.split('\n');
  const methods: MethodInfo[] = [];
  const signatureMap = new Map<
    string,
    { signature: string; visibility: 'public' | 'protected' | 'private'; isRedefinition: boolean }
  >();

  // Phase 1: Scan DEFINITION for method signatures and visibility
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
        const name = methodMatch[1]!;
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

  // Phase 2: Scan IMPLEMENTATION for METHOD ... ENDMETHOD line ranges
  let inImplementation = false;
  let currentContainingClass = '';
  let currentMethodName = '';
  let methodStartLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    const upper = trimmed.toUpperCase();

    const implOpen = trimmed.match(/^CLASS\s+(\S+)\s+IMPLEMENTATION\s*\.?$/i);
    if (implOpen) {
      inImplementation = true;
      currentContainingClass = implOpen[1]!;
      continue;
    }
    if (upper === 'ENDCLASS.' && inImplementation) {
      inImplementation = false;
      currentContainingClass = '';
      continue;
    }

    if (inImplementation) {
      const methodStart = trimmed.match(/^METHOD\s+(\S+)\s*\./i);
      if (methodStart) {
        currentMethodName = methodStart[1]!;
        methodStartLine = i + 1; // 1-based
      }
      if (REGEX_ENDMETHOD_LINE.test(trimmed) && currentMethodName) {
        const endLine = i + 1; // 1-based
        const sig = signatureMap.get(currentMethodName.toUpperCase());

        methods.push({
          name: currentMethodName,
          visibility: sig?.visibility ?? 'public',
          signature: sig?.signature ?? `METHODS ${currentMethodName}.`,
          startLine: methodStartLine,
          endLine,
          isRedefinition: sig?.isRedefinition ?? false,
          isInterfaceMethod: currentMethodName.includes('~'),
          containingClass: currentContainingClass,
        });

        currentMethodName = '';
      }
    }
  }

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
 * 1. **Cross-class ambiguity guard** — if the caller passed a bare name (no `~`)
 *    and multiple methods with that name exist in different containing local
 *    classes, error with a list of qualified candidates. Prevents silent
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

  const upperName = methodName.toUpperCase();
  const hasTilde = methodName.includes('~');

  // ── Step 1: cross-class ambiguity guard ──
  // If caller passed bare "approve_project" and the source has BOTH
  //   CLASS lhc_project IMPLEMENTATION. METHOD approve_project. ENDMETHOD.
  //   CLASS lhc_task IMPLEMENTATION.    METHOD approve_project. ENDMETHOD.
  // …then `find()` would silently pick whichever appears first in source order.
  // Detect the multi-class match early and ask the caller to qualify.
  if (!hasTilde) {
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
  }

  // ── Step 2: exact match ──
  let method = listing.methods.find((m) => m.name.toUpperCase() === upperName);

  // ── Step 3: qualified-class match (lhc_project~approve_project) ──
  // Only fires when caller passed a tilde AND the exact lookup above didn't
  // catch it. This branch must NOT intercept global-interface methods like
  // `zif_order~create` — those are stored with `~` in `m.name` and are
  // matched by step 2.
  if (!method && hasTilde) {
    const tildeIdx = methodName.indexOf('~');
    const lhsUpper = methodName.slice(0, tildeIdx).toUpperCase();
    const rhsUpper = methodName.slice(tildeIdx + 1).toUpperCase();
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
  | { kind: 'body' }
  | { kind: 'full'; hasClosingComment: boolean }
  | { kind: 'invalid'; error: string };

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
  if (boundaries.length === 0) {
    if (hasMalformedBoundary) {
      return {
        kind: 'invalid',
        error: `Replacement source must be either a method body or one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
      };
    }
    return { kind: 'body' };
  }

  const first = statements[0];
  const last = statements.at(-1);

  if (!(first?.get() instanceof Statements.MethodImplementation)) {
    return {
      kind: 'invalid',
      error: `Replacement source must be either a method body or one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
    };
  }

  const declaredName = first.concatTokens().match(/^METHOD\s+([^\s.]+)/i)?.[1];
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

  if (boundaries.length !== 2) {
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

  if (hasMalformedBoundary) {
    return {
      kind: 'invalid',
      error: `Replacement source must contain exactly one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
    };
  }

  const lines = normalizedBody.split('\n');
  const startRow = first.getStart().getRow() - 1;
  const startCol = first.getStart().getCol() - 1;
  const endRow = last.getEnd().getRow() - 1;
  const endCol = last.getEnd().getCol() - 1;
  if (startRow < 0 || endRow >= lines.length) {
    return {
      kind: 'invalid',
      error: `Replacement source must contain exactly one complete METHOD ${expectedMethodName}...ENDMETHOD. block.`,
    };
  }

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

  const { statements } = fragment;
  const matchingOpenIndices: number[] = [];
  for (let index = 0; index < statements.length; index++) {
    const stmt = statements[index]!;
    if (!(stmt.get() instanceof Statements.MethodImplementation)) continue;
    const name = stmt.concatTokens().match(/^METHOD\s+([^\s.]+)/i)?.[1];
    if (name && name.toUpperCase() === expectedMethodName.toUpperCase()) {
      matchingOpenIndices.push(index);
    }
  }
  if (matchingOpenIndices.length !== 1) return undefined;

  const openIndex = matchingOpenIndices[0]!;
  let closeIndex = -1;
  for (let index = openIndex + 1; index < statements.length; index++) {
    const kind = statements[index]!.get();
    if (kind instanceof Statements.MethodImplementation) return undefined;
    if (kind instanceof Statements.EndMethod) {
      closeIndex = index;
      break;
    }
  }
  if (closeIndex === -1) return undefined;

  const lines = extractedSource.split('\n');
  const openStmt = statements[openIndex]!;
  const closeStmt = statements[closeIndex]!;
  const openRow = openStmt.getStart().getRow() - 1;
  const openCol = openStmt.getStart().getCol() - 1;
  const closeRow = closeStmt.getEnd().getRow() - 1;
  const closeCol = closeStmt.getEnd().getCol() - 1;
  if (openRow < 0 || closeRow >= lines.length) return undefined;

  const prefixOnOpenLine = lines[openRow]!.slice(0, openCol);
  const leadingPrefix = HORIZONTAL_BLANK.test(prefixOnOpenLine) ? '' : prefixOnOpenLine;
  const suffixOnCloseLine = lines[closeRow]!.slice(closeCol);
  const trailingSuffix = SAME_LINE_INLINE_COMMENT.test(suffixOnCloseLine) ? '' : suffixOnCloseLine;

  const bodyPart = leadingPrefix ? normalizedBody.trimStart() : normalizedBody;
  let splicedCore = `${leadingPrefix}${bodyPart}`;
  if (trailingSuffix) {
    if (hasClosingComment || splicedCore.endsWith('\n')) {
      splicedCore = `${splicedCore.replace(/\n+$/, '')}\n${trailingSuffix.trimStart()}`;
    } else {
      splicedCore = `${splicedCore}${trailingSuffix}`;
    }
  }

  return [...lines.slice(0, openRow), splicedCore, ...lines.slice(closeRow + 1)].join('\n');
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

  const boundaries = methodBoundaries(extracted.methodSource, version);
  let newMethodBlock: string;
  if (classification.kind === 'full') {
    if (boundaries) {
      // Target method owns its opening and closing lines — replace the line span verbatim.
      newMethodBlock = normalizedBody;
    } else {
      const preserved = spliceFullBlockWithinRange(
        extracted.methodSource,
        extracted.methodName,
        normalizedBody,
        classification.hasClosingComment,
        version,
      );
      if (!preserved) {
        return {
          newSource: '',
          oldMethodSource: extracted.methodSource,
          newMethodSource: '',
          success: false,
          error:
            'Cannot safely replace this method because another statement shares its opening or closing line. Put METHOD and ENDMETHOD on separate lines, or update the class source directly.',
        };
      }
      newMethodBlock = preserved;
    }
  } else {
    if (!boundaries) {
      return {
        newSource: '',
        oldMethodSource: extracted.methodSource,
        newMethodSource: '',
        success: false,
        error:
          'Cannot isolate the method boundaries for a body-only edit. Put METHOD and ENDMETHOD on separate lines, then retry with a complete METHOD...ENDMETHOD block.',
      };
    }
    newMethodBlock = `${boundaries.opening}\n${normalizedBody}\n${boundaries.closing}`;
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
