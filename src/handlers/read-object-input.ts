import { isIamAppName } from '../adt/iam-app-name.js';
import { enhancementSpotInputIssue } from './enhancement-spot-input.js';
import { pcfnReadInputIssue } from './object-types.js';
import { searchHelpInputIssue } from './search-help-input.js';
import { serviceConsumptionModelInputIssue } from './service-consumption-model-input.js';

export const SAPREAD_INPUT_CHECKS = new Map([
  ['SHLP', searchHelpInputIssue],
  ['SRVC', serviceConsumptionModelInputIssue],
  ['ENHS', enhancementSpotInputIssue],
]);

export function readObjectNameIssue(type: string, name: string | undefined) {
  if (type === 'SIA6' && !isIamAppName(name)) {
    return { key: 'name', message: 'SIA6 requires an exact IAM app name.' };
  }
  return pcfnReadInputIssue(type, name);
}
