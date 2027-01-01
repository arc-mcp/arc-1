/** SAP's explanation of an ATC finding. */

import { decodeHtmlEntities, stripHtmlTags } from './diagnostics.js';
import type { AdtHttpClient } from './http.js';
import { ATC_DOCUMENTATION_PATH, assertCanonicalHostRelativeAdtPath } from './path-safety.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';

/** Read the page a finding links as documentation, as plain text with one line per paragraph. */
export async function getAtcDocumentation(http: AdtHttpClient, safety: SafetyConfig, path: string): Promise<string> {
  checkOperation(safety, OperationType.Read, 'GetAtcDocumentation');
  const response = await http.get(assertCanonicalHostRelativeAdtPath(path, ATC_DOCUMENTATION_PATH), {
    Accept: 'text/html',
  });
  const html = response.body
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?:br|\/(?:p|div|h\d|li|tr|table|pre))\b[^>]*>/gi, '\n');
  return decodeHtmlEntities(stripHtmlTags(html))
    .replace(/\n\s*\n/g, '\n\n')
    .trim();
}
