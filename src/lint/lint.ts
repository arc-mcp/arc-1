/**
 * ABAP Lint wrapper using @abaplint/core.
 *
 * In the Go version, we had a custom port of the abaplint lexer (1,700 LOC).
 * Now that we're in TypeScript, we use @abaplint/core directly — it's the
 * original implementation, maintained by the abaplint author.
 *
 * This gives us the full lexer + parser + linter with 100+ rules,
 * instead of our Go port's 8 rules and 48 token types.
 *
 * Enhanced with:
 * - Version-aware config (cloud vs on-prem presets)
 * - Auto-fix support via abaplint quickfix API
 * - Pre-write validation (blocks writes on hard errors)
 */

import { setImmediate } from 'node:timers/promises';
import { type Config, Edits, MemoryFile, Version } from '@abaplint/core';
import { getDefaultAbaplintConfig } from './abaplint-config-cache.js';
import { Registry } from './abaplint-limits.js';
import { buildPreWriteConfig, getLintSyntaxVersion, type LintConfigOptions } from './config-builder.js';
import { inspectTablSource } from './pre-write-hints.js';

/** Lint result from @abaplint/core */
export interface LintResult {
  rule: string;
  message: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  severity: 'error' | 'warning' | 'info';
}

/** Result of lint-and-fix operation */
export interface LintFixResult {
  /** Source code after applying all available fixes */
  fixedSource: string;
  /** Number of fixes applied */
  appliedFixes: number;
  /** Rules that were auto-fixed */
  fixedRules: string[];
  /** Issues remaining after fixes */
  remainingIssues: LintResult[];
}

/** Result of pre-write validation */
export interface PreWriteResult {
  /** Syntax from the same config used for validation, after custom overrides. */
  syntaxVersion: ReturnType<typeof getLintSyntaxVersion>;
  /** Whether the write should proceed */
  pass: boolean;
  /** Errors that block the write */
  errors: LintResult[];
  /** Warnings (advisory, don't block) */
  warnings: LintResult[];
}

/** Default abaplint configuration for ARC-1 (legacy, used as fallback) */
const DEFAULT_CONFIG = getDefaultAbaplintConfig(Version.v702);

/** Start no further fix after this time. The result lists what is left, so the caller can continue. */
const MAX_FIX_MS = 10_000;

/**
 * Lint ABAP source code using @abaplint/core.
 *
 * @param source - ABAP source code
 * @param filename - Filename with appropriate extension (.prog.abap, .clas.abap, etc.)
 * @param config - Optional abaplint configuration (defaults to standard ABAP rules)
 */
export function lintAbapSource(source: string, filename: string, config?: Config): LintResult[] {
  const reg = new Registry(config ?? DEFAULT_CONFIG);
  reg.addFile(new MemoryFile(filename, source));
  reg.parse();

  return reg.findIssues().map((issue) => ({
    rule: issue.getKey(),
    message: issue.getMessage(),
    line: issue.getStart().getRow(),
    column: issue.getStart().getCol(),
    endLine: issue.getEnd().getRow(),
    endColumn: issue.getEnd().getCol(),
    severity: mapSeverity(issue.getSeverity()),
  }));
}

/**
 * Lint ABAP source and auto-fix all fixable issues.
 *
 * Uses abaplint's quickfix API (getDefaultFix + applyEditSingle) to
 * iteratively apply fixes. Returns the cleaned source and remaining issues.
 *
 * Inspired by ABAP cleaner's "clean at a keystroke" approach, but using
 * abaplint's native fix system.
 */
export async function lintAndFix(source: string, filename: string, config?: Config): Promise<LintFixResult> {
  const cfg = config ?? DEFAULT_CONFIG;
  const reg = new Registry(cfg);
  reg.addFile(new MemoryFile(filename, source));
  reg.parse();

  const fixedRules: string[] = [];
  let appliedFixes = 0;

  // Iterative fix loop — apply one fix at a time, re-parse, repeat
  // Limit iterations to prevent infinite loops from conflicting fixes
  const MAX_ITERATIONS = 50;
  const deadline = Date.now() + MAX_FIX_MS;
  for (let i = 0; i < MAX_ITERATIONS && Date.now() < deadline; i++) {
    await setImmediate(); // Every fix parses the whole source again; answer other requests in between.
    const issues = reg.findIssues();
    let fixApplied = false;

    for (const issue of issues) {
      const fix = issue.getDefaultFix();
      if (fix) {
        Edits.applyEditSingle(reg, fix);
        reg.parse();
        appliedFixes++;
        if (!fixedRules.includes(issue.getKey())) {
          fixedRules.push(issue.getKey());
        }
        fixApplied = true;
        break; // Re-parse and re-scan after each fix
      }
    }

    if (!fixApplied) break;
  }

  // Get remaining issues after all fixes
  const remainingIssues = reg.findIssues().map((issue) => ({
    rule: issue.getKey(),
    message: issue.getMessage(),
    line: issue.getStart().getRow(),
    column: issue.getStart().getCol(),
    endLine: issue.getEnd().getRow(),
    endColumn: issue.getEnd().getCol(),
    severity: mapSeverity(issue.getSeverity()),
  }));

  const file = reg.getFileByName(filename);
  const fixedSource = file ? file.getRaw() : source;

  return { fixedSource, appliedFixes, fixedRules, remainingIssues };
}

/**
 * Validate ABAP source before writing to SAP system.
 *
 * Uses a strict subset of rules focused on correctness (not style).
 * Errors block the write; warnings are advisory.
 */
export function validateBeforeWrite(
  source: string,
  filename: string,
  configOptions?: LintConfigOptions,
): PreWriteResult {
  const config = buildPreWriteConfig(configOptions ?? {});
  const issues = lintAbapSource(source, filename, config);

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');

  // ARC-1-native pre-write semantic hints (filename-gated; advisory only).
  // See `src/lint/pre-write-hints.ts` for the per-type inspection functions.
  if (filename.endsWith('.tabl.astabl')) {
    warnings.push(...inspectTablSource(source));
  }

  return {
    pass: errors.length === 0,
    syntaxVersion: getLintSyntaxVersion(config),
    errors,
    warnings,
  };
}

/** Leading CDS comments: `/* … *\/` blocks, `// …` lines and obsolete `-- …` lines. */
const LEADING_CDS_COMMENTS = /^(?:\s*(?:\/\*[\s\S]*?\*\/|(?:\/\/|--)[^\n]*))+/;

/** Leading single-line annotations and CDS comments before the first DDL keyword. */
const LEADING_CDS_PREAMBLE = /^(?:\s*(?:@[^\n]*|\/\*[\s\S]*?\*\/|(?:\/\/|--)[^\n]*))*/;

/** DDL source keywords (upper case, after the preamble) beyond view definitions and extensions. */
const DDLS_KEYWORDS =
  /^(?:DEFINE\s+(?:ROOT\s+)?(?:CUSTOM\s+ENTITY|ABSTRACT\s+ENTITY)|DEFINE\s+TRANSIENT\s+VIEW|DEFINE\s+HIERARCHY|DEFINE\s+TABLE\s+FUNCTION|EXTEND\s+(?:CUSTOM|ABSTRACT)\s+ENTITY)\b/;

/**
 * Auto-detect the correct filename for ABAP source based on content.
 * abaplint uses the file extension to determine the object type.
 */
export function detectFilename(source: string, objectName: string): string {
  // Strip leading CDS comments (/* … */ blocks, // and -- lines) — no ABAP statement starts with them — then
  // leading ABAP comment lines ("! doc comments, * comments) and blank lines to find the first keyword
  const withoutCdsComments = source.replace(LEADING_CDS_COMMENTS, '');
  const stripped = withoutCdsComments.replace(/^(\s*(["*!].*)?[\r\n]*)*/m, '');
  const upper = stripped.toUpperCase().trimStart();
  let name = objectName.toLowerCase();
  // abaplint compiles a function group's name into a regex; without repetition or alternatives it cannot
  // backtrack (security-model R28). abaplint decodes %3f to "?" and also takes the type from the name.
  if (upper.startsWith('FUNCTION') || name.includes('.fugr')) {
    name = name.replace(/(?:[*+?{|]|%3f)(?=[^/\\]*$)/g, '_');
  }

  // ABAP types — check first keyword
  if (upper.startsWith('CLASS')) return `${name}.clas.abap`;
  if (upper.startsWith('INTERFACE')) return `${name}.intf.abap`;
  if (upper.startsWith('FUNCTION-POOL') || upper.startsWith('FUNCTION')) return `${name}.fugr.abap`;
  if (upper.startsWith('REPORT') || upper.startsWith('PROGRAM')) return `${name}.prog.abap`;

  // CDS/DDL types — check the first structural keyword (may be preceded by annotations and comments)
  // Strip leading single-line annotations and CDS comments to find the actual define/extend/annotate keyword
  const afterAnnotations = upper.replace(LEADING_CDS_PREAMBLE, '').trimStart();
  // DEFINE TABLE FUNCTION is a DDLS; it must be checked before the TABL keyword DEFINE TABLE
  if (DDLS_KEYWORDS.test(afterAnnotations)) return `${name}.ddls.asddls`;
  if (afterAnnotations.startsWith('DEFINE TABLE')) return `${name}.tabl.astabl`;
  if (afterAnnotations.startsWith('DEFINE SERVICE')) return `${name}.srvd.asrvd`;
  if (afterAnnotations.startsWith('ANNOTATE VIEW') || afterAnnotations.startsWith('ANNOTATE ENTITY'))
    return `${name}.ddlx.asddlx`;
  if (
    afterAnnotations.startsWith('DEFINE VIEW') ||
    afterAnnotations.startsWith('DEFINE ROOT VIEW') ||
    afterAnnotations.startsWith('EXTEND VIEW')
  )
    return `${name}.ddls.asddls`;
  // Fallback: source starts with @ but keyword not matched — assume CDS view (most common)
  if (upper.startsWith('@')) return `${name}.ddls.asddls`;

  // BDEF types — behavior definitions
  if (
    upper.startsWith('MANAGED') ||
    upper.startsWith('UNMANAGED') ||
    upper.startsWith('ABSTRACT') ||
    upper.startsWith('PROJECTION;') ||
    upper.startsWith('PROJECTION\n') ||
    upper.startsWith('PROJECTION\r') ||
    upper.startsWith('PROJECTION ')
  )
    return `${name}.bdef.asbdef`;

  // Default to class (enables most rules)
  return `${name}.clas.abap`;
}

/** Map abaplint severity to our severity levels */
function mapSeverity(severity: { toString(): string }): 'error' | 'warning' | 'info' {
  const s = severity.toString().toLowerCase();
  if (s === 'error') return 'error';
  if (s === 'warning') return 'warning';
  return 'info';
}
