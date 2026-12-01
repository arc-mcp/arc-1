import type { AdtClient } from './client.js';
import { DataResponseBudget } from './data-result-context.js';
import { fetchDiscoveryDocument } from './discovery.js';
import { AdtError } from './errors.js';
import { canonicalHostRelativeAdtPath, encodeObjectNameSegment } from './path-safety.js';
import { checkOperation, OperationType } from './safety.js';
import { parseXml } from './xml-parser.js';

const COLLECTION = '/sap/bc/adt/xslt/transformations';
const METADATA_CONTENT_TYPE = 'application/vnd.sap.adt.transformations+xml';
const NATIVE_TYPE = 'XSLT/VT';

type TransformationMetadata = {
  '@_name'?: string;
  '@_type'?: string;
  '@_version'?: string;
  '@_description'?: string;
  '@_transformationType'?: string;
  packageRef?: { '@_name'?: string };
};

/** Read the transformation's metadata and then fetch its XML source as opaque text. */
export async function getTransformation(client: AdtClient, name: string, version?: 'active' | 'inactive') {
  checkOperation(client.safety, OperationType.Read, 'GetTransformation');
  if (!name.trim()) throw new AdtError('SAPRead type=XSLT requires a transformation name.');
  const path = `${COLLECTION}/${encodeObjectNameSegment(name)}`;
  if (!canonicalHostRelativeAdtPath(path, `${COLLECTION}/`, { allowRawEncodedSlash: true })) {
    throw new AdtError('Invalid transformation name.');
  }

  if (client.http.hasDiscoveryCollection(COLLECTION) !== true) {
    const { map } = await fetchDiscoveryDocument(client.http);
    if (map.size > 0 && !map.has(COLLECTION)) {
      throw new AdtError('SAP does not advertise the ADT transformation collection for this connection.');
    }
  }

  const responseBudget = new DataResponseBudget(8 * 1024 * 1024, 'transformation');
  const query = version ? `?version=${version}` : '';
  const response = await client.http.get(`${path}${query}`, { Accept: METADATA_CONTENT_TYPE }, { responseBudget });
  const metadata = parseXml(response.body).transformation as TransformationMetadata | undefined;
  const actualName = metadata?.['@_name'];
  if (actualName?.toUpperCase() !== name.toUpperCase() || metadata?.['@_type'] !== NATIVE_TYPE) {
    throw new AdtError('SAP did not return metadata for the requested transformation.');
  }
  const actualVersion = metadata['@_version'];
  if (actualVersion !== 'active' && actualVersion !== 'inactive') {
    throw new AdtError('SAP transformation metadata did not report an active or inactive version.');
  }
  if (version && actualVersion !== version) {
    throw new AdtError(`Cannot confirm ${version} version of XSLT ${name}: SAP metadata reports ${actualVersion}.`);
  }

  // The native relative link is source/main under the encoded object path.
  const { source } = await client.getSourceAtObjectUrl(path, {
    accept: 'text/plain',
    version,
    responseBudget,
    preserveUtf8Bom: true,
  });
  return {
    name: actualName,
    type: NATIVE_TYPE,
    version: actualVersion,
    package: metadata.packageRef?.['@_name'],
    description: metadata['@_description'],
    transformationType: metadata['@_transformationType'],
    source,
  };
}
