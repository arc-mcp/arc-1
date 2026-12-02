import { XMLValidator } from 'fast-xml-parser';
import { getCurrentContext } from '../server/context.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { IAM_DEFINITIONS, type IamDefinitionType, isIamDefinitionName } from './iam-definition-type.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { RequestAttemptBudget } from './request-attempt-budget.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { normalizeDiscoveryPath, parseXml } from './xml-parser.js';

const CATEGORY_SCHEME = 'http://www.sap.com/aps/cloud/iam';
const MIME = 'application/vnd.sap.adt.blues.v1+xml';
const RESPONSE_LIMIT = 2 * 1024 * 1024;

type Category = { '@_term'?: string; '@_scheme'?: string };
type Template = { '@_rel'?: string; '@_template'?: string };
type DiscoveryCollection = {
  '@_href'?: string;
  category?: Category | Category[];
  templateLinks?: { templateLink?: Template | Template[] };
};
type DiscoveryService = { workspace?: { collection?: DiscoveryCollection[] }[] };
type IamDefinition = {
  '@_type'?: string;
  '@_name'?: string;
  packageRef?: { '@_name'?: string };
  content?: { appType?: string; businessCatalogAppAssignmentID?: string; businessCatalogID?: string; appID?: string };
};

export function parseIamResponseXml(body: string, subject: string): Record<string, unknown> {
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
  requireCatalogMembership = false,
) {
  const { label, operation, family } = IAM_DEFINITIONS[type];
  checkOperation(safety, OperationType.Read, operation);
  if (!isIamDefinitionName(name)) throw new AdtError(`${type} requires an exact ${label} name.`);
  const term = type.toLowerCase();
  const collectionPath = `/sap/bc/adt/aps/cloud/iam/${term}`;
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
  const service = parseIamResponseXml(discovery.body, 'ADT discovery').service as DiscoveryService | undefined;
  if (!Array.isArray(service?.workspace)) throw new AdtError(`Could not verify ${type} support from ADT discovery.`);
  const available = service.workspace
    .flatMap((ws) => ws.collection ?? [])
    .filter((collection) => {
      if (normalizeDiscoveryPath(collection['@_href'] ?? '') !== collectionPath) return false;
      const categories = Array.isArray(collection.category) ? collection.category : [collection.category];
      return categories.some((category) => category?.['@_term'] === term && category['@_scheme'] === CATEGORY_SCHEME);
    });
  if (!available.length) throw new AdtError(`${type} is unavailable: SAP does not advertise the ${label} collection.`);
  if (
    requireCatalogMembership &&
    !available.some((collection) => {
      const links = collection.templateLinks?.templateLink;
      return (Array.isArray(links) ? links : [links]).some(
        (link) =>
          link?.['@_rel'] === 'bucapps' && link['@_template'] === '/sap/bc/adt/aps/cloud/iam/sia1/$bucapps{?name}',
      );
    })
  )
    throw new AdtError('SAP does not advertise the catalog membership resource.');

  const response = await http.get(
    `${collectionPath}/${encodeObjectNameSegment(name.toLowerCase())}`,
    { Accept: MIME },
    { ...request, responseBudget: new DataResponseBudget(RESPONSE_LIMIT, `${family}-definition`, true) },
  );
  if (response.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== MIME) {
    throw new AdtError(`Unexpected media type for the ${type} definition.`);
  }
  const object = parseIamResponseXml(response.body, `the ${type} definition`)[term] as IamDefinition | undefined;
  if (object?.['@_type'] !== type || stringOrNull(object['@_name'])?.toUpperCase() !== name.toUpperCase()) {
    throw new AdtError(`${type} definition identity does not match the requested name and type.`);
  }

  if (type === 'SIA7') {
    const assignmentId = stringOrNull(object.content?.businessCatalogAppAssignmentID);
    const catalogId = stringOrNull(object.content?.businessCatalogID);
    const appId = stringOrNull(object.content?.appID);
    if (assignmentId?.toUpperCase() !== name.toUpperCase() || !catalogId || !appId)
      throw new AdtError('SIA7 definition has missing or inconsistent assignment IDs.');
    return {
      type,
      name: object['@_name'],
      package: stringOrNull(object.packageRef?.['@_name']),
      assignmentId,
      catalogId,
      appId,
      definition: response.body,
    };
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
