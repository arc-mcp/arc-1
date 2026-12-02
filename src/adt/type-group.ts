import { getCurrentContext } from '../server/context.js';
import { DataResponseBudget } from './data-result-context.js';
import { fetchDiscoveryDocument } from './discovery.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient, AdtResponse } from './http.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { TYPE_GROUP_PATH } from './relation-objects.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseXml } from './xml-parser.js';

const METADATA_TYPES = [
  'application/vnd.sap.adt.ddic.typegroups.v3+xml',
  'application/vnd.sap.adt.ddic.typegroups.v2+xml',
];
const COLLECTION = `/sap/bc/adt/${TYPE_GROUP_PATH}`;

type GroupVersion = 'active' | 'inactive' | 'auto';
type GroupMetadata = {
  '@_type'?: string;
  '@_name'?: string;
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

export async function readTypeGroupSource(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  version: GroupVersion,
): Promise<string> {
  checkOperation(safety, OperationType.Read, 'ReadTypeGroupSource');
  // A type pool name has at most five characters; SAP answers a longer one with HTTP 500, not 404.
  // A delivered 750 type group uses the namespace itself (/NS/) as its complete name.
  if (name.length > 30 || !/^(?:[a-z0-9_$]{1,5}|\/[a-z0-9_]+\/[a-z0-9_$]*)$/i.test(name))
    throw new AdtError(
      'TYPE reads a classic type group (TYPE-POOLS), whose name has at most five characters, such as ABAP. ' +
        'Read a Dictionary type with TABL, TTYP, DTEL or DOMA.',
    );
  const signal = getCurrentContext()?.signal;

  const known = http.hasDiscoveryCollection(COLLECTION);
  if (known !== true) {
    // Recheck negative discovery with the calling identity. Never install its result in a shared cache.
    const { map } = await fetchDiscoveryDocument(http, {
      responseBudget: new DataResponseBudget(2 * 1024 * 1024, 'ADT discovery'),
      signal,
    });
    if (map.size ? !map.has(COLLECTION) : known === false) {
      throw new AdtError('SAP does not advertise the type group collection for this connection.');
    }
  }

  const path = `${COLLECTION}/${encodeObjectNameSegment(name.toLowerCase())}`;
  const options = { responseBudget: new DataResponseBudget(4 * 1024 * 1024, 'type-group', true), signal };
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
    const plainSource = group.link?.find(
      (link) =>
        link['@_rel'] === 'http://www.sap.com/adt/relations/source' &&
        link['@_href'] === 'source/main' &&
        link['@_type'] === 'text/plain',
    );
    return { version: actual, sourceTag: plainSource?.['@_etag'] };
  }

  // The native relative link is source/main under the encoded object path.
  const metadata = await getMetadata(version);
  const source = await http.get(
    `${path}/source/main?version=${metadata.version}`,
    { Accept: 'text/plain' },
    { ...options, preserveUtf8Bom: true },
  );
  const text = requireRepresentation(source, ['text/plain']);
  // SAP may serve active text for a vanished draft. Compare tags from the same metadata link on both reads.
  if (metadata.version === 'inactive' && (await getMetadata('inactive')).sourceTag !== metadata.sourceTag)
    throw new AdtError('The inactive type group source changed during the read. Read it again.');
  return text;
}
