import type { AdtClient } from './client.js';
import { postCreate } from './create-request.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtApiError, AdtError, AdtSafetyError, extractExceptionType } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { createLocalIamAssignment, parseIamAssignmentInput } from './iam-assignment-create.js';
import { parseIamResponseXml, readIamDefinition } from './iam-definition.js';
import { isIamCustomerName, type LocalIamCreateType } from './iam-definition-type.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { checkOperation, checkPackage, OperationType } from './safety.js';
import { getSystemInformationUser } from './system-information.js';
import { escapeXmlAttr, parseInstalledComponents, parseXml } from './xml-parser.js';

const mime = 'application/vnd.sap.adt.blues.v1+xml';
const packageMime = 'application/vnd.sap.adt.packages.v2+xml';
const budget = () => new DataResponseBudget(2 * 1024 * 1024, 'iam-create', true);

async function requireLocalPackage(client: AdtClient, name: string) {
  checkOperation(client.safety, OperationType.Read, 'CheckLocalIamPackage');
  const path = `/sap/bc/adt/packages/${encodeObjectNameSegment(name.toLowerCase())}`;
  const response = await client.http.get(path, { Accept: packageMime }, { responseBudget: budget() });
  const pkg = parseIamResponseXml(response.body, 'the IAM destination package').package as
    | {
        '@_name'?: string;
        attributes?: { '@_recordChanges'?: string; '@_packageType'?: string };
        transport?: { softwareComponent?: { '@_name'?: string } };
      }
    | undefined;
  if (
    pkg?.['@_name'] !== name ||
    pkg.attributes?.['@_packageType'] !== 'development' ||
    pkg.attributes?.['@_recordChanges'] !== 'false' ||
    pkg.transport?.softwareComponent?.['@_name'] !== 'ZLOCAL'
  )
    throw new AdtSafetyError(
      'IAM creation requires a verified ZLOCAL development package with change recording disabled.',
    );
}

async function requireQualifiedRelease(client: AdtClient) {
  checkOperation(client.safety, OperationType.Read, 'CheckIamCreateRelease');
  const response = await client.http.get(
    '/sap/bc/adt/system/components',
    { Accept: 'application/atom+xml;type=feed' },
    { responseBudget: budget() },
  );
  parseIamResponseXml(response.body, 'the installed SAP components');
  const installed = parseInstalledComponents(response.body);
  if (
    !installed.some(
      (c) => c.name === 'SAP_BASIS' && c.release === '921' && (c.spLevel === '0003' || c.spLevel === '0004'),
    ) ||
    !installed.some((c) => c.name === 'SAP_CLOUD') ||
    installed.some((c) => c.name === 'SAP_ABA' || c.name.startsWith('S4'))
  )
    throw new AdtSafetyError('IAM creation is qualified on BTP ABAP Environment SAP_BASIS 921 SP03 or SP04 only.');
}

/** No user-provided XML, transport, publish action or implicit retry of a failed create. */
export async function createLocalIamObject(
  client: AdtClient,
  type: LocalIamCreateType,
  name: string,
  pkg: string,
  description: string,
  source?: unknown,
) {
  checkOperation(client.safety, OperationType.Create, 'CreateLocalIamObject');
  if (client.safety.multiTargetWrite) throw new AdtSafetyError('IAM creation requires a single-target connection.');
  if (!isIamCustomerName(name, type === 'SIA7' ? 40 : 35) || !isIamCustomerName(pkg, 30))
    throw new AdtError('Supply an exact uppercase customer object name and an explicit development package.');
  if (description.length > 60 || /[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(description))
    throw new AdtError('IAM description must be single-line XML text of at most 60 characters.');

  const refs = type === 'SIA7' ? parseIamAssignmentInput(source) : undefined;
  const term = type.toLowerCase();
  const collection = `/sap/bc/adt/aps/cloud/iam/${term}`;
  const url = `${collection}/${encodeObjectNameSegment(name.toLowerCase())}`;
  await checkPackage(client.safety, pkg, client.getPackageHierarchyResolver());
  try {
    await readIamDefinition(client.http, client.safety, type, name);
    throw new AdtError(`${type} ${name} already exists. Choose a new name.`);
  } catch (e) {
    if (
      !(
        e instanceof AdtApiError &&
        e.statusCode === 404 &&
        e.path === url &&
        extractExceptionType(e.responseBody ?? '') === 'ExceptionResourceNotFound'
      )
    )
      throw e;
  }
  await requireQualifiedRelease(client);
  await requireLocalPackage(client, pkg);
  const user = await getSystemInformationUser(client.http, client.safety);
  if (!user) throw new AdtSafetyError('SAP did not confirm the current authoring identity.');
  const language = escapeXmlAttr(client.http.language ?? 'EN');
  const content = refs
    ? `<sia7:businessCatalogAppAssignmentID>${escapeXmlAttr(name)}</sia7:businessCatalogAppAssignmentID>` +
      `<sia7:businessCatalogID>${escapeXmlAttr(refs.catalogId)}</sia7:businessCatalogID><sia7:appID>${escapeXmlAttr(refs.appId)}</sia7:appID>`
    : type === 'SIA1'
      ? `<sia1:businessCatalogID>${escapeXmlAttr(name)}</sia1:businessCatalogID>`
      : `<sia6:appID>${escapeXmlAttr(name)}</sia6:appID><sia6:appType>EXT</sia6:appType>`;
  const body = `<${term}:${term} xmlns:${term}="http://www.sap.com/iam/${term}" xmlns:adtcore="http://www.sap.com/adt/core"
    adtcore:type="${type}" adtcore:name="${escapeXmlAttr(name)}" adtcore:masterLanguage="${language}" adtcore:language="${language}"
    adtcore:responsible="${escapeXmlAttr(user)}" adtcore:description="${escapeXmlAttr(refs ? name : description)}">
    <adtcore:packageRef adtcore:name="${escapeXmlAttr(pkg)}"/>
    <${term}:content>${content}</${term}:content>
  </${term}:${term}>`;
  const post = async (http: AdtHttpClient) => {
    checkOperation(client.safety, OperationType.Create, 'CreateLocalIamObject');
    try {
      await postCreate(http, `${collection}?_package=${encodeURIComponent(pkg)}`, body, mime, undefined, {
        responseBudget: budget(),
      });
    } catch (e) {
      if (e instanceof AdtError && !(e instanceof AdtApiError)) e.creationOutcome = 'unknown';
      throw e;
    }
  };
  if (refs) return createLocalIamAssignment(client, name, pkg, refs, post);
  await post(client.http);
  try {
    const result = await readIamDefinition(client.http, client.safety, type, name);
    const stored = parseXml(result.definition)[term] as {
      '@_description'?: string;
      content?: Record<string, unknown>;
    };
    const content = stored.content;
    const matches =
      type === 'SIA1'
        ? content?.businessCatalogID === name
        : content?.appID === name &&
          content.appType === 'EXT' &&
          ['services', 'auths', 'restrictions'].every((key) => content[key] === '');
    if (result.package !== pkg || !matches || (description && stored['@_description'] !== description))
      throw new AdtError(`The stored ${type} definition differs from the requested identity, package or content.`);
    return { type, name, package: pkg };
  } catch (cause) {
    const error = cause instanceof AdtError ? cause : new AdtError('IAM object verification failed.');
    error.creationOutcome = 'unknown';
    error.extraHint = 'SAP accepted the create request. Read the object in SAPRead or ADT before retrying.';
    throw error;
  }
}
