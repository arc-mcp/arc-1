import { DataResponseBudget } from './data-result-context.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseDiscoveryObject, parseXml } from './xml-parser.js';

const COLLECTION = '/sap/bc/adt/businessservices/consmodels';
const PROPERTIES_MEDIA_TYPE = 'application/vnd.sap.adt.businessservices.serviceconsumptionmodel.v6+xml';
const CONSUMER_MODES = new Map([
  ['01', 'OData'],
  ['02', 'Web Service'],
  ['03', 'RFC'],
  ['04', 'HTTP'],
]);

export function isServiceConsumptionModelName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 40 && /^(?:\/[A-Z0-9_]+\/)?[A-Z0-9_]+$/i.test(name);
}

function mediaType(value: string | undefined): string | undefined {
  return value?.split(';', 1)[0]?.trim().toLowerCase();
}

function attributes(value: unknown): (key: string) => string | undefined {
  const node = value as Record<string, unknown> | undefined;
  return (key) => {
    const field = node?.[`@_${key}`];
    return typeof field === 'string' && field.trim() ? field : undefined;
  };
}

function xmlBoolean(value: string | undefined): boolean | undefined {
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

/** Read the v6 properties using the calling SAP identity. Source and file relations are separate. */
export async function getServiceConsumptionModel(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  version?: 'active' | 'inactive',
) {
  if (!isServiceConsumptionModelName(name)) {
    throw new AdtError('SRVC requires an ABAP repository name of at most 40 characters.');
  }
  checkOperation(safety, OperationType.Read, 'FetchDiscovery');
  const responseBudget = new DataResponseBudget(8 * 1024 * 1024, 'service-consumption-model', true);
  const discovery = await http.get('/sap/bc/adt/discovery', { Accept: 'application/atomsvc+xml' }, { responseBudget });
  const document = parseXml(discovery.body);
  if (!Object.hasOwn(document, 'service'))
    throw new AdtError('SAP returned an invalid ADT discovery document for SRVC.');
  const accepts = parseDiscoveryObject(document).get(COLLECTION);
  // SAP can omit POST media types for display-only users. Let the guarded GET establish v6 support.
  if (!accepts || (accepts.length > 0 && !accepts.some((accept) => mediaType(accept) === PROPERTIES_MEDIA_TYPE))) {
    throw new AdtError(
      'This SAP system does not advertise v6 Service Consumption Model (SRVC) metadata in ADT discovery.',
    );
  }

  checkOperation(safety, OperationType.Read, 'GetServiceConsumptionModel');
  const query = version ? `?version=${version}` : '';
  const response = await http.get(
    `${COLLECTION}/${encodeURIComponent(name)}${query}`,
    { Accept: PROPERTIES_MEDIA_TYPE },
    { responseBudget },
  );
  if (mediaType(response.headers['content-type']) !== PROPERTIES_MEDIA_TYPE) {
    throw new AdtError('SAP did not return the v6 SRVC properties media type.');
  }

  const root = parseXml(response.body).serviceConsumptionModel as Record<string, unknown> | undefined;
  const property = attributes(root);
  const modelName = property('name');
  const type = property('type');
  const modelPackage = attributes(root?.packageRef)('name');
  const returnedVersion = property('version');
  if (modelName?.toUpperCase() !== name.toUpperCase() || type !== 'SRVC/SVM' || !modelPackage) {
    throw new AdtError(
      `SAP returned invalid SRVC properties for ${name}. Expected the requested model and its package.`,
    );
  }
  if (version && returnedVersion !== version) {
    throw new AdtError(
      `Cannot confirm ${version} version of SRVC ${name}: SAP metadata reports ${returnedVersion ?? 'no version'}. ` +
        'Use version="auto" for the available developer view.',
    );
  }
  if (!returnedVersion) throw new AdtError(`SAP omitted the SRVC repository version for ${name}.`);

  const consumer = attributes(root?.consDetails);
  const consumerModeCode = consumer('consType');
  const consumerObject = { name: consumer('consObjName'), type: consumer('consObjType') };
  const source = attributes(root?.sourceDetails);
  const sourceDetails = {
    name: source('sourceName'),
    namespace: source('sourceNamespace'),
    type: source('sourceType'),
    version: source('sourceVersion'),
  };

  return {
    name: modelName,
    type,
    package: modelPackage,
    description: property('description'),
    version: returnedVersion,
    consumerMode: consumerModeCode ? CONSUMER_MODES.get(consumerModeCode) : undefined,
    consumerModeCode,
    consumerObject: consumerObject.name || consumerObject.type ? consumerObject : undefined,
    sourceDetails: Object.values(sourceDetails).some(Boolean) ? sourceDetails : undefined,
    inactiveSupport: xmlBoolean(property('inactiveSupport')),
    neverActivated: xmlBoolean(property('neverActivated')),
  };
}
