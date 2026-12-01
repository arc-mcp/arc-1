import { isServiceConsumptionModelName } from '../adt/service-consumption-model.js';

const READ_FIELDS = new Set(['type', 'name', 'version', 'format', 'force_refresh']);

export function serviceConsumptionModelInputIssue(
  args: Record<string, unknown>,
): { key: string; message: string } | undefined {
  if (!isServiceConsumptionModelName(args.name)) {
    return { key: 'name', message: 'SRVC requires an ABAP repository name of at most 40 characters.' };
  }
  if (args.format === 'editable') {
    return { key: 'format', message: 'SRVC metadata supports format=text or format=structured.' };
  }
  for (const [key, value] of Object.entries(args)) {
    // Some strict clients supply empty values for unrelated optional fields.
    const filler =
      value === false || (Array.isArray(value) && value.length === 0) || (key === 'maxResults' && value === 0);
    if (value !== undefined && !filler && !READ_FIELDS.has(key)) {
      return { key, message: `SRVC metadata does not support ${key}.` };
    }
  }
  return undefined;
}
