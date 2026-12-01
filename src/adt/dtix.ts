import { DataResponseBudget } from './data-result-context.js';
import { AdtError } from './errors.js';
import type { AdtHttpClient, AdtResponse } from './http.js';
import { canonicalHostRelativeAdtPath, encodeObjectNameSegment } from './path-safety.js';
import { RequestAttemptBudget } from './request-attempt-budget.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseServerDrivenMetadata, parseXml } from './xml-parser.js';

const COLLECTION = '/sap/bc/adt/ddic/dtix/sources';
const METADATA_MIME = 'application/vnd.sap.adt.blues.v1+xml';
const DISCOVERY_MIME = 'application/atomsvc+xml';
const DICTIONARY_SCHEME = 'http://www.sap.com/wbobj/dictionary';
const NAME = /^(?:\/[a-z\d_]+\/)?[a-z][a-z\d_]*$/i;
const DDL_DECLARATION = /\bdefine\s+(?:(?:unique|fuzzy\s+search)\s+)?index\s+([\w/]+)\s+on\s+([\w/]+)(?=\s|\{|$)/i;

interface DiscoveryCollection {
  '@_href'?: string;
  category?: DiscoveryCategory | DiscoveryCategory[];
}

interface DiscoveryCategory {
  '@_term'?: string;
  '@_scheme'?: string;
}

function hasRepresentation(response: AdtResponse, mime: string): boolean {
  return response.statusCode === 200 && response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() === mime;
}

function discoveryCollectionPath(href: string): string | undefined {
  const value = href.trim();
  // An absolute discovery href is a capability hint. Requests use the configured target and fixed paths below.
  const path = /^https?:\/\//i.test(value) ? URL.parse(value)?.pathname : value;
  return canonicalHostRelativeAdtPath(path ?? '')?.replace(/\/$/, '');
}

function supportsDtix(body: string): boolean {
  const { service } = parseXml(body) as { service?: { workspace?: { collection?: DiscoveryCollection[] }[] } };
  if (!service?.workspace?.some((workspace) => workspace.collection?.length)) {
    throw new AdtError('Cannot verify DTIX/DF support: SAP did not return an ADT discovery document.');
  }
  return service.workspace.some((workspace) =>
    workspace.collection?.some(
      ({ '@_href': href, category }) =>
        discoveryCollectionPath(href ?? '') === COLLECTION &&
        (Array.isArray(category) ? category : [category]).some(
          (entry) => entry?.['@_term'] === 'dtixdf' && entry['@_scheme'] === DICTIONARY_SCHEME,
        ),
    ),
  );
}

export async function readDtix(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  version: 'active' | 'inactive' | 'auto',
) {
  if (name.length > 30 || !NAME.test(name)) throw new AdtError('DTIX/DF requires a valid CDS entity index name.');
  if (version === 'inactive') throw new AdtError('DTIX/DF supports active reads only.');

  checkOperation(safety, OperationType.Read, 'ReadDtix');
  const request = {
    // Keep requests on the selected SAP target and bound the read, including discovery.
    attemptBudget: new RequestAttemptBudget(6),
    responseBudget: new DataResponseBudget(4 * 1024 * 1024, 'entity index read', true),
  };
  const discovery = await http.get('/sap/bc/adt/discovery', { Accept: DISCOVERY_MIME }, request);
  if (!hasRepresentation(discovery, DISCOVERY_MIME)) {
    throw new AdtError('Cannot verify DTIX/DF support: SAP did not return ADT discovery XML.');
  }
  if (!supportsDtix(discovery.body)) {
    throw new AdtError('SAPRead type=DTIX/DF requires the native dtixdf category in ADT discovery.');
  }

  const objectPath = `${COLLECTION}/${encodeObjectNameSegment(name.toLowerCase())}`;
  const properties = await http.get(`${objectPath}?version=active`, { Accept: METADATA_MIME }, request);
  const metadata = parseServerDrivenMetadata(properties.body, 'blueSource');
  if (
    !hasRepresentation(properties, METADATA_MIME) ||
    metadata.type !== 'DTIX/DF' ||
    metadata.name.toUpperCase() !== name.toUpperCase() ||
    !metadata.package
  ) {
    throw new AdtError('SAP did not return matching DTIX/DF metadata with a package.');
  }
  if (metadata.version !== 'active') throw new AdtError('SAP did not confirm the requested active DTIX/DF version.');

  // Use the verified native source child. SAP metadata also links HTML and may contain unrelated links.
  const source = await http.get(`${objectPath}/source/main?version=active`, { Accept: 'text/plain' }, request);
  if (!hasRepresentation(source, 'text/plain') || !source.body.trim()) {
    throw new AdtError('SAP did not return plain-text DTIX/DF source.');
  }

  // Ignore literals and comments for identity/owner extraction, and preserve the original DDL.
  const code = source.body.replace(/\/\*[\s\S]*?(?:\*\/|$)|(?:\/\/|--)[^\r\n]*|'(?:''|[^'])*(?:'|$)/g, ' ');
  const declaration = DDL_DECLARATION.exec(code);
  if (!declaration || declaration[1]?.toUpperCase() !== name.toUpperCase() || !NAME.test(declaration[2]!)) {
    throw new AdtError('SAP source does not declare the requested CDS entity index.');
  }
  return {
    type: metadata.type,
    name: metadata.name,
    package: metadata.package,
    version: metadata.version,
    ownerEntity: declaration[2]!,
    source: source.body,
  };
}
