import { XMLValidator } from 'fast-xml-parser';
import { getCurrentContext } from '../server/context.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { RequestAttemptBudget } from './request-attempt-budget.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseXml } from './xml-parser.js';

const COLLECTION = '/sap/bc/adt/aps/cloud/iam/sia6';
const CATEGORY_SCHEME = 'http://www.sap.com/aps/cloud/iam';
const MIME = 'application/vnd.sap.adt.blues.v1+xml';
const RESPONSE_LIMIT = 2 * 1024 * 1024;

type Category = { '@_term'?: string; '@_scheme'?: string };
type DiscoveryService = { workspace?: { collection?: { '@_href'?: string; category?: Category | Category[] }[] }[] };
type IamApp = {
  '@_type'?: string;
  '@_name'?: string;
  packageRef?: { '@_name'?: string };
  content?: { appType?: string };
};

export function isIamAppName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 120 && /^(?:\/[a-z0-9_]+\/)?[a-z0-9_$-]+$/i.test(name);
}

function parseResponseXml(body: string, subject: string): Record<string, unknown> {
  if (/<!DOCTYPE|<!ENTITY/i.test(body) || XMLValidator.validate(body) !== true) {
    throw new AdtError(`Invalid XML in ${subject}.`);
  }
  return parseXml(body);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Read the active definition in one object GET. The HTML relation is an alternate view of the same URI. */
export async function readIamAppDefinition(http: AdtHttpClient, safety: SafetyConfig, name: string) {
  checkOperation(safety, OperationType.Read, 'ReadIamAppDefinition');
  if (!isIamAppName(name)) throw new AdtError('SIA6 requires an exact IAM app name.');
  const request = {
    signal: getCurrentContext()?.signal,
    deadline: Date.now() + 15_000,
    attemptBudget: new RequestAttemptBudget(4),
    retryTransientErrors: false,
  };

  // Use the caller's discovery document so absence and a failed discovery request stay distinct.
  const discovery = await http.get(
    '/sap/bc/adt/discovery',
    { Accept: 'application/atomsvc+xml' },
    { ...request, responseBudget: new DataResponseBudget(RESPONSE_LIMIT, 'iam-app-discovery', true) },
  );
  const service = parseResponseXml(discovery.body, 'ADT discovery').service as DiscoveryService | undefined;
  if (!Array.isArray(service?.workspace)) throw new AdtError('Could not verify SIA6 support from ADT discovery.');
  const advertised = service.workspace.some((workspace) =>
    workspace.collection?.some((collection) => {
      if (collection['@_href'] !== COLLECTION) return false;
      const categories = Array.isArray(collection.category) ? collection.category : [collection.category];
      return categories.some((category) => category?.['@_term'] === 'sia6' && category['@_scheme'] === CATEGORY_SCHEME);
    }),
  );
  if (!advertised) throw new AdtError('SIA6 is unavailable: SAP does not advertise the IAM app collection.');

  const response = await http.get(
    `${COLLECTION}/${encodeObjectNameSegment(name.toLowerCase())}`,
    { Accept: MIME },
    { ...request, responseBudget: new DataResponseBudget(RESPONSE_LIMIT, 'iam-app-definition', true) },
  );
  if (response.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== MIME) {
    throw new AdtError('Unexpected media type for the SIA6 definition.');
  }
  const app = parseResponseXml(response.body, 'the SIA6 definition').sia6 as IamApp | undefined;
  if (app?.['@_type'] !== 'SIA6' || stringOrNull(app['@_name'])?.toUpperCase() !== name.toUpperCase()) {
    throw new AdtError('SIA6 definition identity does not match the requested name and type.');
  }

  // Keep the XML verbatim so nested fields, namespaces, omission and empty containers survive.
  return {
    type: 'SIA6',
    name: app['@_name'],
    package: stringOrNull(app.packageRef?.['@_name']),
    appType: stringOrNull(app.content?.appType),
    definition: response.body,
  };
}
