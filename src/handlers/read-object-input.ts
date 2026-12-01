import { enhancementSpotInputIssue } from './enhancement-spot-input.js';
import { searchHelpInputIssue } from './search-help-input.js';
import { serviceConsumptionModelInputIssue } from './service-consumption-model-input.js';

export const SAPREAD_INPUT_CHECKS = new Map([
  ['SHLP', searchHelpInputIssue],
  ['SRVC', serviceConsumptionModelInputIssue],
  ['ENHS', enhancementSpotInputIssue],
]);
