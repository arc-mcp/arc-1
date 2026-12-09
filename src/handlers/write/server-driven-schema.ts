import type { AdtClient } from '../../adt/client.js';
import { DataResponseBudget } from '../../adt/data-result-context.js';
import { checkAgainstObjectSchema, getObjectSchema } from '../../adt/object-schema.js';
import { serverDrivenSchemaCheck } from '../../adt/server-driven.js';
import { errorResult, type ToolResult } from '../shared.js';

// Measured APLO v1 schemas were about 2.5 KiB. Leave room for schema growth and negotiation responses.
const APLO_SCHEMA_LIMIT_BYTES = 64 * 1024;

/** Return a note for the successful write, or the tool error which stops it. */
export async function checkServerDrivenSourceSchema(
  client: AdtClient,
  operation: { type: string; action: string; name: string },
  schemaUrl: string,
  json: unknown,
): Promise<string | ToolResult> {
  const { type, action, name } = operation;
  const schemaCheck = serverDrivenSchemaCheck(type);
  if (!schemaCheck) return '';
  const responseBudget =
    type === 'APLO' ? new DataResponseBudget(APLO_SCHEMA_LIMIT_BYTES, 'object-schema', true) : undefined;
  const schema = await getObjectSchema(client.http, client.safety, schemaUrl, responseBudget);
  if (schema === undefined) {
    if (schemaCheck === 'full') {
      return errorResult(`SAP's source schema for ${type} is unavailable. Nothing was written.`);
    }
    return `\nSAP's schema for ${type} could not be read; values SAP does not accept may have been dropped. Read the source back to compare.`;
  }
  const problems = checkAgainstObjectSchema(schema, json, schemaCheck === 'full');
  if (!problems.length) return '';
  return errorResult(
    `SAPWrite ${action} for ${type} ${name}: the source does not match SAP's schema for this object. Nothing was written.\n- ${problems.join('\n- ')}`,
  );
}
