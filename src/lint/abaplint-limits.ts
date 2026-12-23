/**
 * abaplint's Registry with limits on its work (security-model R28). Every parse in ARC-1 must use this class.
 *
 * abaplint tries nested SQL and CDS expressions in exponentially many ways, and copies text without a limit for nested
 * macros, chains ("DATA: a, b.") and missing full stops. It has no option against this.
 * A worker thread is no substitute: running out of memory in one can abort the whole process.
 */
import { Registry as AbaplintRegistry, Nodes, type Token } from '@abaplint/core';
// @ts-expect-error internal and without types, so package.json pins the version
import { ExpandMacros } from '@abaplint/core/build/src/abap/2_statements/expand_macros.js';
// @ts-expect-error internal and without types, so package.json pins the version
import { StatementParser } from '@abaplint/core/build/src/abap/2_statements/statement_parser.js';
import { withTimeLimit } from '../context/time-limit.js';

/** Characters of the source, of the copies abaplint makes and of the findings. SAP's largest class needs about half. */
const MAX_COST = 8_000_000;
/** Extra cost of a word or symbol, which becomes several objects, and of a finding with its positions. */
const TOKEN_COST = 20;
const FINDING_COST = 150;
/** One parse or one run of the rules. SAP's largest class found (0.9 MB) takes half a second. */
const MAX_ANALYSIS_MS = 5_000;

/** The analysis was stopped, so nothing is known about the source. Never treat this like a source without findings. */
export class AnalysisLimitError extends Error {
  override name = 'AnalysisLimitError';
}

/** What the running analysis may still use. Other users of abaplint in this process have no limit. */
let budget = Number.POSITIVE_INFINITY;

function spend(cost: number): void {
  budget -= cost;
  if (budget < 0) {
    throw new AnalysisLimitError(
      'The source is too large to analyze, or its macros, chained statements or findings are too many.',
    );
  }
}

function spendText(text: string): void {
  spend(text.length);
  spend(TOKEN_COST * (text.match(/[\w\u0080-\uffff]+|[^\s\w]/g)?.length ?? 0));
}

export class Registry extends AbaplintRegistry {
  override parse() {
    return this.analyze(() => super.parse());
  }

  override findIssues(...args: Parameters<AbaplintRegistry['findIssues']>) {
    return this.analyze(() => {
      const issues = super.findIssues(...args);
      for (const issue of issues) spend(FINDING_COST + issue.getMessage().length);
      return issues;
    });
  }

  private analyze<T>(run: () => T): T {
    const outer = budget;
    budget = MAX_COST;
    try {
      for (const file of this.getFiles()) spendText(file.getRaw());
      const result = withTimeLimit(MAX_ANALYSIS_MS, run, () => {
        throw new AnalysisLimitError(
          'The source takes too long to analyze. Reduce nested expressions and types, and check for a missing full stop.',
        );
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

// A missing full stop: abaplint splits the statement at every line. It keeps all copies at once; one is enough.
StatementParser.prototype.buildSplits = function* (tokens: readonly Token[]) {
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i]!.getRow() !== tokens[i - 1]!.getRow()) yield { first: tokens.slice(0, i), second: tokens.slice(i) };
  }
};

// A chain gets one statement per part, each with its own copy of everything before the colon.
const setChildren = Nodes.StatementNode.prototype.setChildren;
Nodes.StatementNode.prototype.setChildren = function (children) {
  setChildren.call(this, children);
  if (this.getColon()) spendText(this.concatTokens());
  return this;
};

// Same replacements as abaplint, but measured before the text is built.
const expandContents = ExpandMacros.prototype.expandContents;
ExpandMacros.prototype.expandContents = function (name: string, call: Nodes.StatementNode) {
  let text = this.macros
    .getContents(name)
    .map((line: Nodes.StatementNode) => line.concatTokens())
    .join('\n');
  for (const [index, value] of this.buildInput(call).entries()) {
    const parts = text.split(`&${index + 1}`);
    spend(parts.length * value.length);
    text = parts.join(value);
  }
  spendText(text);
  return expandContents.call(this, name, call);
};
