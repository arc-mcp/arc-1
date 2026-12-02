import type { AdtClient } from './client.js';
import { lockObject, unlockObject } from './crud.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtError, AdtSafetyError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { parseIamResponseXml, readIamDefinition } from './iam-definition.js';
import { isIamCustomerName } from './iam-definition-type.js';
import { encodeObjectNameSegment } from './path-safety.js';
import { checkOperation, OperationType } from './safety.js';
import { parseXml } from './xml-parser.js';

export interface IamAssignmentInput {
  catalogId: string;
  appId: string;
}

export function parseIamAssignmentInput(source: unknown): IamAssignmentInput {
  const hint = 'SIA7 source must be a JSON object with exact uppercase customer catalogId and appId.';
  if (typeof source !== 'string' || source.length > 512) throw new AdtError(hint);
  let input: unknown;
  try {
    input = JSON.parse(source);
  } catch {
    throw new AdtError(hint);
  }
  if (
    !input ||
    typeof input !== 'object' ||
    !('catalogId' in input) ||
    !('appId' in input) ||
    Object.keys(input).length !== 2 ||
    !isIamCustomerName(input.catalogId, 35) ||
    !isIamCustomerName(input.appId, 35)
  )
    throw new AdtError(hint);
  return { catalogId: input.catalogId, appId: input.appId };
}

const listPath = '/sap/bc/adt/aps/cloud/iam/sia1/$bucapps';
const listMime = 'application/vnd.sap.adt.iam.bucapps+xml';

async function membership(client: AdtClient, http: AdtHttpClient, catalogId: string) {
  checkOperation(client.safety, OperationType.Read, 'ReadIamCatalogMembership');
  const response = await http.get(
    `${listPath}?name=${encodeURIComponent(catalogId)}`,
    { Accept: listMime },
    {
      responseBudget: new DataResponseBudget(2 * 1024 * 1024, 'iam-catalog-membership', true),
    },
  );
  const doc = parseIamResponseXml(response.body, 'catalog membership');
  if (
    response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== listMime ||
    !Object.hasOwn(doc, 'bucapps')
  )
    throw new AdtError('SAP did not return the catalog membership list.');
  const root = doc.bucapps as { bucapp?: unknown } | '';
  if (
    root !== '' &&
    (typeof root !== 'object' ||
      !root ||
      Array.isArray(root) ||
      Object.keys(root).some((k) => k !== 'bucapp' && !k.startsWith('@_')))
  )
    throw new AdtError('SAP returned unrecognized catalog membership content.');
  const items = root === '' ? undefined : root.bucapp;
  const rows = new Map<string, string>();
  for (const row of items === undefined ? [] : Array.isArray(items) ? items : [items]) {
    const { businessCatalogAppAssignmentID: id, appID: app, businessCatalogID: catalog } = row ?? {};
    if (typeof id !== 'string' || !id || typeof app !== 'string' || !app || catalog !== catalogId || rows.has(id))
      throw new AdtError('SAP returned inconsistent catalog membership.');
    rows.set(id, app);
  }
  return rows;
}

async function requireParents(client: AdtClient, http: AdtHttpClient, refs: IamAssignmentInput, pkg: string) {
  const catalog = await readIamDefinition(http, client.safety, 'SIA1', refs.catalogId, true);
  const app = await readIamDefinition(http, client.safety, 'SIA6', refs.appId);
  if (catalog.package !== pkg || app.package !== pkg)
    throw new AdtSafetyError(
      'The assignment, business catalog and IAM app must share the same verified local package.',
    );
  const catData = (parseXml(catalog.definition).sia1 as { content?: Record<string, unknown> }).content;
  const appData = (parseXml(app.definition).sia6 as { content?: Record<string, unknown> }).content;
  if (catData?.businessCatalogID !== refs.catalogId || appData?.appID !== refs.appId)
    throw new AdtSafetyError('SAP returned different catalog or app content IDs.');
  if (catData.publishStatus !== 'u')
    throw new AdtSafetyError('The business catalog must currently report unpublished status to create an assignment.');
  if (appData.appType !== 'EXT' || !['services', 'auths', 'restrictions'].every((k) => appData[k] === ''))
    throw new AdtSafetyError(
      'Assignment creation requires an external IAM app with empty services, authorizations and restrictions.',
    );
}

async function withLocalLock<T>(
  client: AdtClient,
  http: AdtHttpClient,
  type: 'sia1' | 'sia6',
  name: string,
  work: () => Promise<T>,
) {
  const path = `/sap/bc/adt/aps/cloud/iam/${type}/${encodeObjectNameSegment(name.toLowerCase())}`;
  const lock = await lockObject(http, client.safety, path, 'MODIFY', '921', 'btp');
  if (!lock.lockHandle) throw new AdtSafetyError('SAP did not confirm the IAM object lock.');
  let value: T;
  try {
    if (lock.corrNr) throw new AdtSafetyError('SAP returned a transport for a local IAM object.');
    value = await work();
  } catch (error) {
    // Preserve the SAP failure, including an unknown create outcome, if releasing the lock also fails.
    await unlockObject(http, path, lock.lockHandle).catch(() => undefined);
    throw error;
  }
  await unlockObject(http, path, lock.lockHandle);
  return value;
}

export async function createLocalIamAssignment(
  client: AdtClient,
  name: string,
  pkg: string,
  refs: IamAssignmentInput,
  post: (http: AdtHttpClient) => Promise<void>,
) {
  await requireParents(client, client.http, refs, pkg);
  let accepted = false;
  try {
    await client.http.withStatefulSession(async (session) =>
      withLocalLock(client, session, 'sia1', refs.catalogId, () =>
        withLocalLock(client, session, 'sia6', refs.appId, async () => {
          await requireParents(client, session, refs, pkg);
          const before = await membership(client, session, refs.catalogId);
          if (before.has(name) || [...before.values()].includes(refs.appId))
            throw new AdtError('This assignment ID or IAM app already appears in the catalog.');
          await post(session);
          accepted = true;
          const result = await readIamDefinition(session, client.safety, 'SIA7', name);
          if (
            result.package !== pkg ||
            result.assignmentId !== name ||
            result.catalogId !== refs.catalogId ||
            result.appId !== refs.appId
          )
            throw new AdtError('The stored assignment differs from the requested definition.');
          const after = await membership(client, session, refs.catalogId);
          if (
            after.size !== before.size + 1 ||
            after.get(name) !== refs.appId ||
            [...before].some(([id, app]) => after.get(id) !== app)
          )
            throw new AdtError('The catalog does not confirm the new assignment and its previous members.');
        }),
      ),
    );
  } catch (cause) {
    if (!accepted) throw cause;
    const err =
      cause instanceof AdtError ? cause : new AdtError('Could not verify the IAM assignment or release its locks.');
    err.creationOutcome = 'unknown';
    err.extraHint = 'SAP accepted the assignment. Check the assignment and catalog in ADT before retrying.';
    throw err;
  }
  return { type: 'SIA7', name, package: pkg, ...refs };
}
