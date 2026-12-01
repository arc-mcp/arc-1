import { XMLValidator } from 'fast-xml-parser';
import { DataResponseBudget } from './data-result-context.js';
import { fetchDiscoveryDocument } from './discovery.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { canonicalAdtObjectUri } from './path-safety.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { getNestedArray, parseXml } from './xml-parser.js';

const COLLECTION = '/sap/bc/adt/enhancements/enhsxsb';
const CONTENT_TYPE = 'application/vnd.sap.adt.enh.enhs.v2+xml';
const SPOT_NAME = /^(?:\/[A-Z0-9_]+\/)?[A-Z0-9_]+$/i;

export function isEnhancementSpotName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const name = value.trim();
  return name.length <= 30 && SPOT_NAME.test(name);
}

/** ENHO needs SAP's unversioned document and the bytes of its filter-check elements. */
export function getEnhancementSpotDocument(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  version?: 'active',
) {
  checkOperation(safety, OperationType.Read, 'GetEnhancementSpot');
  const path = `${COLLECTION}/${encodeURIComponent(name.toLowerCase())}`;
  return http.get(
    version ? `${path}?version=${version}` : path,
    { Accept: CONTENT_TYPE },
    version ? { responseBudget: new DataResponseBudget(2 * 1024 * 1024, 'ENHS metadata') } : undefined,
  );
}

type XmlRecord = Record<string, unknown>;

function node(value: unknown): XmlRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as XmlRecord) : undefined;
}

function attribute(value: unknown, key: string): string | undefined {
  const field = node(value)?.[`@_${key}`];
  return typeof field === 'string' && field !== '' ? field : undefined;
}

function bool(value: XmlRecord | undefined, key: string): boolean | undefined {
  const field = attribute(value, key);
  if (field === 'true') return true;
  if (field === 'false') return false;
  return undefined;
}

function reference(value: unknown) {
  const name = attribute(value, 'name');
  const type = attribute(value, 'type');
  const uri = canonicalAdtObjectUri(attribute(value, 'uri') ?? '');
  return name ? { name, type, uri: uri ?? undefined } : undefined;
}

function parseFilter(filter: XmlRecord) {
  const name = attribute(filter, 'filterName');
  const type = attribute(filter, 'filterType');
  if (!name || !type) throw new AdtError('ENHS metadata contains a filter without a name or type.');
  const check = node(filter.filterCheck);
  return {
    name,
    type,
    description: attribute(filter, 'shorttext'),
    onlyConstantValues: bool(filter, 'onlyConstantFilterValues'),
    check:
      filter.filterCheck === undefined
        ? undefined
        : {
            type: attribute(check, 'type')?.split(':').pop(),
            object: reference(check?.checkObject),
          },
  };
}

function parseDefinition(definition: XmlRecord) {
  const name = attribute(definition, 'name');
  if (!name) throw new AdtError('ENHS metadata contains a BAdI definition without a name.');
  return {
    name,
    description: attribute(definition, 'shorttext'),
    interface: reference(definition.interface),
    fallbackClass: reference(definition.defaultClass),
    singleUse: bool(definition, 'singleUse'),
    useFallbackClass: bool(definition, 'useFallbackClass'),
    filterLimitation: bool(definition, 'filterLimitation'),
    documentationId: attribute(definition, 'documentationId'),
    contextMode: attribute(definition, 'contextMode'),
    amdp: bool(definition, 'amdp'),
    internalUse: bool(definition, 'internalUse'),
    customLogicRegistered: bool(definition, 'customLogicRegistered'),
    filters: getNestedArray(definition, 'filters', 'filter').map(parseFilter),
  };
}

export async function readActiveEnhancementSpot(http: AdtHttpClient, safety: SafetyConfig, name: string) {
  checkOperation(safety, OperationType.Read, 'GetEnhancementSpot');
  if (!isEnhancementSpotName(name)) throw new AdtError('ENHS requires a valid enhancement spot name.');
  const known = http.hasDiscoveryCollection(COLLECTION);
  if (known !== true) {
    // Recheck negative discovery with the calling identity. Never install its result in a shared cache.
    const { map } = await fetchDiscoveryDocument(http, {
      responseBudget: new DataResponseBudget(2 * 1024 * 1024, 'ADT discovery'),
    });
    if (map.size ? !map.has(COLLECTION) : known === false) {
      throw new AdtError(
        'SAPRead ENHS is unavailable: SAP discovery does not advertise the BAdI enhancement spot service.',
      );
    }
  }

  const expectedName = name.trim().toUpperCase();
  const response = await getEnhancementSpotDocument(http, safety, expectedName, 'active');
  if (response.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== CONTENT_TYPE) {
    throw new AdtError('SAP did not return ENHS v2 XML metadata.');
  }
  if (XMLValidator.validate(response.body) !== true) throw new AdtError('SAP returned invalid ENHS metadata XML.');
  const spot = node(parseXml(response.body).objectData);
  if (attribute(spot, 'type') !== 'ENHS/XSB' || attribute(spot, 'name') !== expectedName) {
    throw new AdtError('SAP did not return the requested ENHS/XSB enhancement spot.');
  }
  if (attribute(spot, 'version') !== 'active') throw new AdtError('SAP did not confirm an active ENHS version.');
  const technology = node(node(spot?.contentSpecific)?.badiTechnology);
  return {
    name: expectedName,
    type: 'ENHS/XSB',
    version: 'active',
    description: attribute(spot, 'description'),
    package: reference(spot?.packageRef),
    internal: bool(node(spot?.contentCommon), 'internal'),
    badiDefinitions: technology
      ? getNestedArray(technology, 'badiDefinitions', 'badiDefinition').map(parseDefinition)
      : [],
  };
}
