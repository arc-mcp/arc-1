/**
 * Bounds abaplint's parser for every caller in this process (security-model R28).
 *
 * abaplint tries nested SQL and CDS expressions in exponentially many ways, expands nested macros without a limit
 * and copies an unrecognized statement once per line. A small source could therefore block the server for minutes
 * or exhaust its memory, and abaplint has no option against it. Beyond a limit here, the statement counts as not
 * recognized or the macro call stays unexpanded. A time limit covers what these limits miss.
 * A worker thread is no substitute: running out of memory in one can abort the whole process.
 */
/// <reference path="./abaplint-internals.d.ts" />
import { Registry } from '@abaplint/core';
import { Combi, Expression, failCombinator } from '@abaplint/core/build/src/abap/2_statements/combi.js';
import { ExpandMacros } from '@abaplint/core/build/src/abap/2_statements/expand_macros.js';
import { StatementParser } from '@abaplint/core/build/src/abap/2_statements/statement_parser.js';
import { withTimeLimit } from '../context/time-limit.js';

/** About 1.5 MB of ordinary ABAP. Dense source needs up to 0.5 KB of memory per character. */
const MAX_SOURCE_TOKENS = 300_000;
/** The heaviest statement in 1,255 real files took 73,780 steps; most take a few hundred. */
const MAX_STATEMENT_STEPS = 250_000;
/** Steps for one parse. Real sources need about one step per character. */
const MIN_PARSE_STEPS = 1_000_000;
const PARSE_STEPS_PER_CHAR = 5;
/** Expanded macro text for one source, and the cost of a call that adds none. */
const MAX_MACRO_CHARS = 300_000;
const MACRO_CALL_CHARS = 50;
/** For one parse or one run of the rules. The largest accepted sources need a few seconds. */
const MAX_ANALYSIS_MS = 10_000;

let parseSteps = MIN_PARSE_STEPS;
let statementSteps = MAX_STATEMENT_STEPS;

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

const analyze = <T>(run: () => T) =>
  withTimeLimit(MAX_ANALYSIS_MS, run, () => {
    throw new Error('The source takes too long to analyze. Send a smaller part of it.');
  });

const findIssues = Registry.prototype.findIssues;
Registry.prototype.findIssues = function (...args) {
  return analyze(() => findIssues.apply(this, args));
};

const parse = Registry.prototype.parse;
Registry.prototype.parse = function () {
  let chars = 0;
  let tokens = 0;
  for (const file of this.getFiles()) {
    chars += file.getRaw().length;
    tokens += countTokens(file.getRaw());
  }
  if (tokens > MAX_SOURCE_TOKENS) {
    throw new Error(`The source is too large to analyze: ${tokens} words and symbols, maximum ${MAX_SOURCE_TOKENS}.`);
  }
  parseSteps = MIN_PARSE_STEPS + chars * PARSE_STEPS_PER_CHAR;
  return analyze(() => parse.call(this));
};

const runStatement = Combi.run;
Combi.run = function (...args) {
  statementSteps = Math.min(MAX_STATEMENT_STEPS, parseSteps);
  const before = statementSteps;
  try {
    return runStatement.apply(this, args);
  } finally {
    parseSteps -= before - statementSteps;
  }
};

// The grammar recurses only through named expressions, so counting them bounds every statement.
const runExpression = Expression.prototype.run;
Expression.prototype.run = function (input) {
  statementSteps -= input.length;
  if (statementSteps < 0) failCombinator().run(input);
  return runExpression.call(this, input);
};

// abaplint looks for a second statement after a missing full stop. It builds all these copies at once.
StatementParser.prototype.buildSplits = function* (tokens) {
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i]!.getRow() === tokens[i - 1]!.getRow()) continue;
    parseSteps -= tokens.length;
    if (parseSteps < 0) return;
    yield { first: tokens.slice(0, i), second: tokens.slice(i) };
  }
};

const macroChars = new WeakMap<ExpandMacros, number>();
const expandContents = ExpandMacros.prototype.expandContents;
ExpandMacros.prototype.expandContents = function (name, call) {
  let used = (macroChars.get(this) ?? 0) + MACRO_CALL_CHARS;
  // Same replacements as abaplint, but measured before the text is built.
  let text = (this.macros.getContents(name) ?? []).map((statement) => statement.concatTokens()).join('\n');
  let fits = used + text.length <= MAX_MACRO_CHARS;
  for (const [index, value] of this.buildInput(call).entries()) {
    if (!fits) break;
    const parts = text.split(`&${index + 1}`);
    fits = used + text.length + (parts.length - 1) * value.length <= MAX_MACRO_CHARS;
    if (fits) text = parts.join(value);
  }
  used += fits ? text.length : 0;
  macroChars.set(this, used);
  return fits ? expandContents.call(this, name, call) : [];
};
