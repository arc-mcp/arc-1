import { getCurrentContext } from '../server/context.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient, AdtResponse } from './http.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { TYPE_GROUP_PATH } from './relation-objects.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseDiscoveryDocument, parseXml } from './xml-parser.js';

const METADATA_TYPES = [
  'application/vnd.sap.adt.ddic.typegroups.v3+xml',
  'application/vnd.sap.adt.ddic.typegroups.v2+xml',
];
const COLLECTION = `/sap/bc/adt/${TYPE_GROUP_PATH}`;
const DISCOVERY = 'application/atomsvc+xml';
const SOURCE_REL = 'http://www.sap.com/adt/relations/source';

type GroupMetadata = {
  '@_name'?: string;
  '@_type'?: string;
  '@_version'?: string;
  link?: Record<string, string>[];
};

function requireRepresentation(response: AdtResponse, types: string[]) {
  const header = response.headers['content-type'] ?? '';
  if (
    response.statusCode !== 200 ||
    header.includes(',') ||
    !types.includes(header.split(';')[0]!.trim().toLowerCase())
  ) {
    throw new AdtError(`Unexpected SAP type group response. Expected HTTP 200 and ${types.join(' or ')}.`);
  }
  return response.body;
}

type GroupVersion = 'active' | 'inactive' | 'auto';

export async function readTypeGroupSource(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  version: GroupVersion,
): Promise<string> {
  checkOperation(safety, OperationType.Read, 'ReadTypeGroupSource');
  // A delivered 750 type group uses the namespace itself (/NS/) as its complete name.
  if (name.length > 30 || !/^(?:[a-z0-9_$]+|\/[a-z0-9_]+\/[a-z0-9_$]*)$/i.test(name))
    throw new AdtError('TYPE requires an exact ABAP type group name.');
  const path = `${COLLECTION}/${encodeObjectNameSegment(name.toLowerCase())}`;
  const options = {
    responseBudget: new DataResponseBudget(4 * 1024 * 1024, 'type-group', true),
    signal: getCurrentContext()?.signal,
  };

  // Discovery can differ by principal, even on the same target.
  const discovery = await http.get('/sap/bc/adt/discovery', { Accept: DISCOVERY }, options);
  const collections = parseDiscoveryDocument(requireRepresentation(discovery, [DISCOVERY]));
  if (!collections.size) throw new AdtError('Cannot verify type group support from the SAP discovery document.');
  if (!collections.has(COLLECTION)) {
    throw new AdtError('SAP does not advertise the type group collection for this connection.');
  }

  async function getMetadata(requested: GroupVersion) {
    const query = requested === 'auto' ? '' : `?version=${requested}`;
    const properties = await http.get(path + query, { Accept: METADATA_TYPES.join(', ') }, options);
    const group = parseXml(requireRepresentation(properties, METADATA_TYPES)).abapTypeGroup as
      | GroupMetadata
      | undefined;
    if (group?.['@_type'] !== 'TYPE/DG' || group['@_name']?.toUpperCase() !== name.toUpperCase())
      throw new AdtError('SAP did not return the requested TYPE/DG identity.');
    const actual = group['@_version'];
    if ((actual !== 'active' && actual !== 'inactive') || (requested !== 'auto' && actual !== requested))
      throw new AdtError(
        `Cannot confirm ${requested} version of TYPE ${name}. SAP reported ${actual || 'no version'}.`,
      );

    // Both representations can use the same path. Never follow an arbitrary metadata href.
    const link = group.link?.find(
      (link) => link['@_rel'] === SOURCE_REL && link['@_href'] === 'source/main' && link['@_type'] === 'text/plain',
    );
    if (!link) throw new AdtError('SAP type group metadata does not advertise the plain-text source/main link.');
    return { version: actual, sourceEtag: link['@_etag'] };
  }

  const metadata = await getMetadata(version);
  const source = await http.get(
    `${path}/source/main?version=${metadata.version}`,
    { Accept: 'text/plain' },
    { ...options, preserveUtf8Bom: true },
  );
  const text = requireRepresentation(source, ['text/plain']);
  const sourceEtag = source.headers.etag;
  if (metadata.sourceEtag && sourceEtag && metadata.sourceEtag !== sourceEtag)
    throw new AdtError('The type group source changed during the read. Read it again.');
  // SAP may serve active text for ?version=inactive if a draft was just activated or discarded.
  if (metadata.version === 'inactive' && (await getMetadata('inactive')).sourceEtag !== metadata.sourceEtag)
    throw new AdtError('The inactive type group source changed during the read. Read it again.');
  return text;
}
