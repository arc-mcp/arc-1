import { DataResponseBudget } from './data-result-context.js';
import { normalizeRequestPath } from './discovery.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient, AdtResponse } from './http.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { getNestedArray, parseXml } from './xml-parser.js';

export const TRANSACTION_DEFINITION_INCLUDE = 'transaction_definition';
const TRANSACTION_NAME = /^(?:\/[A-Z0-9_]+\/)?[A-Z0-9_][A-Z0-9_-]*$/i;

export function isTransactionName(name: string): boolean {
  return name.length <= 20 && name === name.trim() && TRANSACTION_NAME.test(name);
}

const COLLECTION = '/sap/bc/adt/aps/iam/tran';
const ATOM_SERVICE = 'application/atomsvc+xml';
const BLUES = 'application/vnd.sap.adt.blues.v2+xml';
const JSON_MEDIA = 'application/json';
const SOURCE_REL = 'http://www.sap.com/adt/relations/source';
const VALIDATION_ORIGIN = 'https://arc1.invalid';
const TRANSACTION_TYPES_V1 = new Set([
  'dialogTransaction',
  'ooTransaction',
  'parameterTransaction',
  'reportTransaction',
  'variantTransaction',
]);

function mediaType(response: AdtResponse): string | undefined {
  return response.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
}

function advertisesTransactions(xml: string): boolean {
  const workspaces = getNestedArray(parseXml(xml), 'service', 'workspace');
  return workspaces.some((workspace) =>
    getNestedArray({ workspace }, 'workspace', 'collection').some(
      (collection) =>
        // Discovery can advertise an absolute collection URI. It is only capability evidence.
        normalizeRequestPath(String(collection['@_href'] ?? '')) === COLLECTION &&
        getNestedArray({ collection }, 'collection', 'category').some(
          (category) => category['@_scheme'] === 'http://www.sap.com/wbobj/trant' && category['@_term'] === 'trant',
        ),
    ),
  );
}

function identifiesJsonSource(link: Record<string, unknown>, objectPath: string, sourcePath: string): boolean {
  const href = link['@_href'];
  if (link['@_rel'] !== SOURCE_REL || link['@_type'] !== JSON_MEDIA || typeof href !== 'string') return false;
  const resolved = URL.parse(href, VALIDATION_ORIGIN + objectPath);
  return (
    resolved?.origin === VALIDATION_ORIGIN &&
    !resolved.username &&
    !resolved.password &&
    !resolved.search &&
    !resolved.hash &&
    resolved.pathname.toLowerCase() === sourcePath.toLowerCase()
  );
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function isDefinitionDocument(document: unknown): boolean {
  const definition = record(document);
  const transactionType = record(definition?.generalInformation)?.transactionType;
  return (
    definition?.formatVersion === '1' &&
    record(definition.header) !== undefined &&
    typeof transactionType === 'string' &&
    TRANSACTION_TYPES_V1.has(transactionType)
  );
}

export async function getTransactionDefinition(http: AdtHttpClient, safety: SafetyConfig, name: string) {
  checkOperation(safety, OperationType.Read, 'GetTransactionDefinition');
  if (!isTransactionName(name)) throw new AdtError('A valid transaction code is required.');

  const catalog = await http.get(
    '/sap/bc/adt/discovery',
    { Accept: ATOM_SERVICE },
    { responseBudget: new DataResponseBudget(2 * 1024 * 1024, 'transaction-discovery', true) },
  );
  if (mediaType(catalog) !== ATOM_SERVICE) throw new AdtError('SAP returned an unexpected ADT discovery media type.');
  if (!advertisesTransactions(catalog.body)) {
    throw new AdtError(
      'SAP ADT discovery does not advertise trant for this connection. The native definition is unavailable.',
    );
  }

  const objectPath = `${COLLECTION}/${encodeURIComponent(name.toLowerCase())}`;
  const sourcePath = `${objectPath}/source/main`;
  const options = { responseBudget: new DataResponseBudget(256 * 1024, 'transaction-definition', true) };
  const metadata = await http.get(objectPath, { Accept: BLUES }, options);
  if (mediaType(metadata) !== BLUES) throw new AdtError('SAP returned an unexpected transaction metadata media type.');
  const parsed = parseXml(metadata.body);
  const object = record(parsed.blueSource);
  const objectName = object?.['@_name'];
  if (
    object?.['@_type'] !== 'TRAN/T' ||
    typeof objectName !== 'string' ||
    objectName.toUpperCase() !== name.toUpperCase()
  ) {
    throw new AdtError('SAP did not confirm the requested TRAN/T identity.');
  }
  if (object['@_version'] !== 'active') throw new AdtError('SAP did not confirm an active transaction definition.');

  const packageRef = record(object.packageRef);
  const packageName = packageRef?.['@_name'];
  if (typeof packageName !== 'string' || !packageName)
    throw new AdtError('SAP did not confirm the transaction package.');
  if (
    !getNestedArray(parsed, 'blueSource', 'link').some((link) => identifiesJsonSource(link, objectPath, sourcePath))
  ) {
    throw new AdtError('SAP did not advertise a JSON source link for the requested transaction.');
  }

  // Request the confirmed local object path; never send credentials to a metadata-supplied URL.
  const source = await http.get(sourcePath, { Accept: JSON_MEDIA }, options);
  if (mediaType(source) !== JSON_MEDIA)
    throw new AdtError('SAP returned an unexpected transaction definition media type.');
  let document: unknown;
  try {
    document = JSON.parse(source.body);
  } catch {
    throw new AdtError('SAP returned invalid transaction definition JSON.');
  }
  if (!isDefinitionDocument(document))
    throw new AdtError('SAP returned JSON outside the native transaction definition format.');
  const description = object['@_description'];
  return {
    name: objectName,
    type: 'TRAN/T',
    ...(typeof description === 'string' && description ? { description } : {}),
    package: packageName,
    version: 'active',
    source: source.body,
  };
}
