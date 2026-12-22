// abaplint ships no types for these files. ARC-1 pins its version because it relies on them.
declare module '@abaplint/core/build/src/abap/2_statements/combi.js' {
  interface Matcher {
    run(input: readonly unknown[]): unknown[];
  }
  export function str(word: string): Matcher;
  export function regex(pattern: RegExp): Matcher;
  export function tok(type: { name: string }): Matcher;
}
declare module '@abaplint/core/build/src/abap/2_statements/expand_macros.js' {
  interface Statement {
    concatTokens(): string;
  }
  export class ExpandMacros {
    macros: { getContents(name: string): Statement[] | undefined };
    expandContents(name: string, call: Statement): Statement[];
    buildInput(call: Statement): string[];
  }
}
declare module '@abaplint/core/build/src/abap/2_statements/statement_parser.js' {
  import type { Token } from '@abaplint/core';
  export class StatementParser {
    buildSplits(tokens: readonly Token[]): Iterable<{ first: Token[]; second: Token[] }>;
  }
}
