import { IAM_DEFINITION_LABELS, isIamDefinitionName, isIamDefinitionType } from '../adt/iam-definition-type.js';
import { enhancementSpotInputIssue } from './enhancement-spot-input.js';
import { pcfnReadInputIssue } from './object-types.js';
import { searchHelpInputIssue } from './search-help-input.js';
import { serviceConsumptionModelInputIssue } from './service-consumption-model-input.js';

const TYPE_GROUP_FIELDS = new Set([
  'type',
  'name',
  'version',
  'format',
  'grep',
  'lineStart',
  'lineEnd',
  'force_refresh',
]);

function typeGroupInputIssue(args: Record<string, unknown>) {
  if (args.format !== undefined && args.format !== 'text')
    return { key: 'format', message: 'TYPE returns plain ABAP source. Omit format or use text.' };
  for (const [key, value] of Object.entries(args)) {
    const filler =
      value === false || (Array.isArray(value) && value.length === 0) || (key === 'maxResults' && value === 0);
    if (value !== undefined && !filler && !TYPE_GROUP_FIELDS.has(key))
      return { key, message: `Type group source reads do not support ${key}.` };
  }
  return undefined;
}

export const SAPREAD_INPUT_CHECKS = new Map([
  ['SHLP', searchHelpInputIssue],
  ['SRVC', serviceConsumptionModelInputIssue],
  ['TYPE', typeGroupInputIssue],
  ['ENHS', enhancementSpotInputIssue],
]);

export function readObjectNameIssue(type: string, name: string | undefined) {
  if (isIamDefinitionType(type) && !isIamDefinitionName(name)) {
    return { key: 'name', message: `${type} requires an exact ${IAM_DEFINITION_LABELS[type]} name.` };
  }
  return pcfnReadInputIssue(type, name);
}
