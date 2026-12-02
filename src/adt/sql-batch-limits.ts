/** Fixed per-request work budgets for freestyle SQL and generated IN-list batches. */

import { AdtSafetyError } from './errors.js';

export const MAX_FREESTYLE_SQL_CHARS = 100_000;
export const MAX_FREESTYLE_SQL_BATCH_STATEMENTS = 128;
export const MAX_FREESTYLE_SQL_BATCH_CHARS = 250_000;

export class SqlRequestLimitError extends AdtSafetyError {
  readonly code = 'SQL_REQUEST_LIMIT_EXCEEDED';

  constructor(reason: string) {
    super(`SQL_REQUEST_LIMIT_EXCEEDED: ${reason} Narrow the query or split the request into smaller calls.`);
    this.name = 'SqlRequestLimitError';
  }
}

export function assertFreestyleSqlCharacterCount(length: number): void {
  if (length > MAX_FREESTYLE_SQL_CHARS) {
    throw new SqlRequestLimitError(`Freestyle SQL exceeds the ${MAX_FREESTYLE_SQL_CHARS}-character input limit.`);
  }
}

export function assertFreestyleSqlLength(sql: string): void {
  assertFreestyleSqlCharacterCount(sql.length);
}

export function assertSqlBatchSize(statementCount: number, totalChars: number): void {
  if (statementCount > MAX_FREESTYLE_SQL_BATCH_STATEMENTS) {
    throw new SqlRequestLimitError(
      `Freestyle SQL expands to more than ${MAX_FREESTYLE_SQL_BATCH_STATEMENTS} statements.`,
    );
  }
  if (totalChars > MAX_FREESTYLE_SQL_BATCH_CHARS) {
    throw new SqlRequestLimitError(
      `Freestyle SQL batch exceeds the ${MAX_FREESTYLE_SQL_BATCH_CHARS}-character analysis limit.`,
    );
  }
}

/** Enforce even for direct AdtClient callers, before parsing or any SAP request. */
export function assertSqlBatchWithinLimit(statements: readonly string[]): void {
  assertSqlBatchSize(statements.length, 0);
  let totalChars = 0;
  for (const statement of statements) {
    assertFreestyleSqlLength(statement);
    totalChars += statement.length;
    assertSqlBatchSize(statements.length, totalChars);
  }
}
