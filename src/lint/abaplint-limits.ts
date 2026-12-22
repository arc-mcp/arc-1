/**
 * abaplint's Registry with limits on its work (security-model R28). Every parse in ARC-1 must use this class.
 *
 * abaplint tries nested SQL and CDS expressions in exponentially many ways, expands nested macros without a limit,
 * and copies an unrecognized statement once per line and the start of a chain ("DATA: a, b.") once per part. A small
 * source could therefore block the server for minutes or exhaust its memory, and abaplint has no option against it.
 * The hooks below act only while this class works.
 * A worker thread is no substitute: running out of memory in one can abort the whole process.
 */
/// <reference path="./abaplint-internals.d.ts" />
import { Registry as AbaplintRegistry, Nodes } from '@abaplint/core';
import { ExpandMacros } from '@abaplint/core/build/src/abap/2_statements/expand_macros.js';
import { StatementParser } from '@abaplint/core/build/src/abap/2_statements/statement_parser.js';
import { withTimeLimit } from '../context/time-limit.js';

/** About 1.5 MB of ordinary ABAP. Dense source needs up to 0.5 KB of memory per character. */
const MAX_SOURCE_TOKENS = 300_000;
/** What one parse may copy for macros, chains and missing full stops. SAP's largest use found needs a tenth. */
const MAX_COPIES = 50_000_000;
/** A copied word costs 1; new text costs more, because it also takes memory. */
const COPIED_CHAR = 10;
const COPIED_TOKEN = 100;
const MACRO_CALL = 500;
/** Text of all findings, with their positions. Real sources need up to 800,000. */
const MAX_FINDINGS_CHARS = 10_000_000;
const FINDING_CHARS = 150;
/** One parse or one run of the rules. SAP's largest class found (0.9 MB) takes half a second. */
const MAX_ANALYSIS_MS = 5_000;

/** The analysis was stopped, so nothing is known about the source. Never treat this like a source without findings. */
export class AnalysisLimitError extends Error {
  override name = 'AnalysisLimitError';
}

/** Copies left for the running analysis. Undefined while other code in this process uses abaplint. */
let budget: number | undefined;

function spend(cost: number): void {
  if (budget === undefined) return;
  budget -= cost;
  if (budget < 0) {
    throw new AnalysisLimitError(
      'The source is too complex to analyze. Reduce macros and chained statements, and check for a missing full stop.',
    );
  }
}

export class Registry extends AbaplintRegistry {
  override parse() {
    return this.analyze(() => super.parse());
  }

  override findIssues(...args: Parameters<AbaplintRegistry['findIssues']>) {
    const issues = this.analyze(() => super.findIssues(...args));
    const chars = issues.reduce((sum, issue) => sum + FINDING_CHARS + issue.getMessage().length, 0);
    if (chars > MAX_FINDINGS_CHARS) {
      throw new AnalysisLimitError(`The source has too many findings to return: ${issues.length}.`);
    }
    return issues;
  }

  private analyze<T>(run: () => T): T {
    let tokens = 0;
    for (const file of this.getFiles()) tokens += countTokens(file.getRaw());
    if (tokens > MAX_SOURCE_TOKENS) {
      throw new AnalysisLimitError(
        `The source is too large to analyze: ${tokens} words and symbols, maximum ${MAX_SOURCE_TOKENS}.`,
      );
    }
    const outer = budget;
    budget = MAX_COPIES;
    try {
      const result = withTimeLimit(MAX_ANALYSIS_MS, run, () => {
        throw new AnalysisLimitError('The source takes too long to analyze. Reduce nested expressions and types.');
      });
      spend(0); // abaplint catches some errors of its syntax check, so ask again.
      return result;
    } catch (err) {
      // Out of stack: how deep it gets depends on the caller, so this says nothing about the source either.
      if (err instanceof RangeError) throw new AnalysisLimitError('The source is nested too deeply to analyze.');
      throw err;
    } finally {
      budget = outer;
    }
  }
}

/** Words plus punctuation characters, counted without building them. */
function countTokens(source: string): number {
  let tokens = 0;
  let inWord = false;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    const word =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95 ||
      code > 127;
    if (word ? !inWord : code > 32) tokens++;
    inWord = word;
  }
  return tokens;
}

// abaplint looks for a second statement after a missing full stop. It builds all these copies at once.
const buildSplits = StatementParser.prototype.buildSplits;
StatementParser.prototype.buildSplits = function (tokens) {
  return budget === undefined ? buildSplits.call(this, tokens) : splitLazily(tokens);
};
function* splitLazily<T extends { getRow(): number }>(tokens: readonly T[]) {
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i]!.getRow() === tokens[i - 1]!.getRow()) continue;
    spend(tokens.length);
    yield { first: tokens.slice(0, i), second: tokens.slice(i) };
  }
}

// A chain gets one statement per part, each with its own copy of everything before the colon.
const setChildren = Nodes.StatementNode.prototype.setChildren;
Nodes.StatementNode.prototype.setChildren = function (children) {
  if (budget !== undefined && this.getColon()) {
    let chars = 0;
    for (const child of children) chars += child.getFirstToken().getStr().length;
    spend(chars * COPIED_CHAR + children.length * COPIED_TOKEN);
  }
  return setChildren.call(this, children);
};

// ABAP has the placeholders &1 to &9, but abaplint searches the grown text for every further argument, too.
const buildInput = ExpandMacros.prototype.buildInput;
ExpandMacros.prototype.buildInput = function (call) {
  const input = buildInput.call(this, call);
  return budget === undefined ? input : input.slice(0, 9);
};

const expandContents = ExpandMacros.prototype.expandContents;
ExpandMacros.prototype.expandContents = function (name, call) {
  if (budget !== undefined) {
    // Same replacements as abaplint, but measured before the text is built.
    let text = (this.macros.getContents(name) ?? []).map((statement) => statement.concatTokens()).join('\n');
    for (const [index, value] of this.buildInput(call).entries()) {
      const parts = text.split(`&${index + 1}`);
      const length = text.length + (parts.length - 1) * value.length;
      if (length * COPIED_CHAR > budget) spend(length * COPIED_CHAR);
      text = parts.join(value);
    }
    spend(MACRO_CALL + text.length * COPIED_CHAR + countTokens(text) * COPIED_TOKEN);
  }
  return expandContents.call(this, name, call);
};
