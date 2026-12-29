/** SAP-native business log output, retaining native authorization and errors. */
import { readApplicationLog } from '../adt/application-log.js';
import type { AdtClient } from '../adt/client.js';
import { DataSourcePolicyError } from '../adt/data-source-policy.js';
import { internalOperationDenial } from '../adt/internal-data-operations.js';
import { checkOperation, OperationType } from '../adt/safety.js';
import { ApplicationLogInputSchema } from './application-log-input.js';
import { isBtpSystem } from './feature-cache.js';
import { errorResult, type ToolResult, textResult, toolJson } from './shared.js';

export async function handleApplicationLog(
  client: AdtClient,
  raw: unknown,
  minimalErrors: boolean,
): Promise<ToolResult> {
  checkOperation(client.safety, OperationType.Query, 'ReadApplicationLog');
  if (isBtpSystem()) return errorResult('Application log reads are not qualified for BTP ABAP.');
  const input = ApplicationLogInputSchema.parse(raw);
  try {
    return textResult(toolJson(await readApplicationLog(client, input)));
  } catch (error) {
    if (error instanceof DataSourcePolicyError)
      return errorResult(internalOperationDenial('application_log', error, minimalErrors));
    throw error;
  }
}
