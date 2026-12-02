import { XMLValidator } from 'fast-xml-parser';
import { getCurrentContext } from '../server/context.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { IAM_DEFINITION_LABELS, type IamDefinitionType, isIamDefinitionName } from './iam-definition-type.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { RequestAttemptBudget } from './request-attempt-budget.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { normalizeDiscoveryPath, parseXml } from './xml-parser.js';

const CATEGORY_SCHEME = 'http://www.sap.com/aps/cloud/iam';
const MIME = 'application/vnd.sap.adt.blues.v1+xml';
const RESPONSE_LIMIT = 2 * 1024 * 1024;

type Category = { '@_term'?: string; '@_scheme'?: string };
type DiscoveryService = { workspace?: { collection?: { '@_href'?: string; category?: Category | Category[] }[] }[] };
type IamDefinition = {
  '@_type'?: string;
  '@_name'?: string;
  packageRef?: { '@_name'?: string };
  content?: { appType?: string };
};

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
export async function readIamDefinition(
  http: AdtHttpClient,
  safety: SafetyConfig,
  type: IamDefinitionType,
  name: string,
) {
  checkOperation(
    safety,
    OperationType.Read,
    type === 'SIA6' ? 'ReadIamAppDefinition' : 'ReadBusinessCatalogDefinition',
  );
  const label = IAM_DEFINITION_LABELS[type];
  if (!isIamDefinitionName(name)) throw new AdtError(`${type} requires an exact ${label} name.`);
  const term = type.toLowerCase();
  const collectionPath = `/sap/bc/adt/aps/cloud/iam/${term}`;
  const family = type === 'SIA6' ? 'iam-app' : 'iam-catalog';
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
    { ...request, responseBudget: new DataResponseBudget(RESPONSE_LIMIT, `${family}-discovery`, true) },
  );
  const service = parseResponseXml(discovery.body, 'ADT discovery').service as DiscoveryService | undefined;
  if (!Array.isArray(service?.workspace)) throw new AdtError(`Could not verify ${type} support from ADT discovery.`);
  const advertised = service.workspace.some((workspace) =>
    workspace.collection?.some((collection) => {
      if (normalizeDiscoveryPath(collection['@_href'] ?? '') !== collectionPath) return false;
      const categories = Array.isArray(collection.category) ? collection.category : [collection.category];
      return categories.some((category) => category?.['@_term'] === term && category['@_scheme'] === CATEGORY_SCHEME);
    }),
  );
  if (!advertised) throw new AdtError(`${type} is unavailable: SAP does not advertise the ${label} collection.`);

  const response = await http.get(
    `${collectionPath}/${encodeObjectNameSegment(name.toLowerCase())}`,
    { Accept: MIME },
    { ...request, responseBudget: new DataResponseBudget(RESPONSE_LIMIT, `${family}-definition`, true) },
  );
  if (response.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== MIME) {
    throw new AdtError(`Unexpected media type for the ${type} definition.`);
  }
  const object = parseResponseXml(response.body, `the ${type} definition`)[term] as IamDefinition | undefined;
  if (object?.['@_type'] !== type || stringOrNull(object['@_name'])?.toUpperCase() !== name.toUpperCase()) {
    throw new AdtError(`${type} definition identity does not match the requested name and type.`);
  }

  // Keep the XML verbatim so nested fields, namespaces, omission and empty containers survive.
  return {
    type,
    name: object['@_name'],
    package: stringOrNull(object.packageRef?.['@_name']),
    ...(type === 'SIA6' && { appType: stringOrNull(object.content?.appType) }),
    definition: response.body,
  };
}
