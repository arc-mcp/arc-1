/** Native package and function group trees; never used as write-authorization evidence. */
import { XMLValidator } from 'fast-xml-parser';
import { getCurrentContext } from '../server/context.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtApiError, AdtError } from './errors.js';
import type { AdtHttpClient, AdtRequestOptions } from './http.js';
import { throwIfRequestCancelled } from './http-deadline.js';
import { DIRECT_PACKAGE_NAME, DIRECT_PACKAGE_TYPE } from './package-contents.js';
import { canonicalHostRelativeAdtPath } from './path-safety.js';
import { RequestAttemptBudget } from './request-attempt-budget.js';
import { clampUrlLimit } from './result-limits.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import type { FunctionGroupStructure } from './types.js';
import { parseXml } from './xml-parser.js';

export interface TreeObject {
  type: string;
  name: string;
  uri: string;
}
interface Folder {
  type: string;
  id: string;
}
const invalid = () => new AdtError('Invalid native repository tree response; no listing was returned.');
const ambiguous = () =>
  new AdtError(
    'SAP returned no package-tree evidence. The package may be empty, missing or inaccessible. ' +
      'Verify the exact package name in SAP ADT; this response cannot establish an empty package.',
  );

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
function rows(value: unknown, key: string): Record<string, unknown>[] {
  if (value === '') return [];
  const container = record(value);
  if (!Object.hasOwn(container, key)) throw invalid();
  return (Array.isArray(container[key]) ? container[key] : [container[key]]).map(record);
}
function scalar(value: unknown, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) throw invalid();
  return value;
}
function parseTree(xml: string, root: boolean) {
  if (XMLValidator.validate(xml) !== true || /<!DOCTYPE/i.test(xml)) throw invalid();
  const values = record(record(parseXml(xml).abap).values).DATA;
  if (!Array.isArray(values) || values.length !== 1) throw invalid();
  const data = record(values[0]);
  const objects: TreeObject[] = [];
  let loadErrors = 0;
  for (const node of rows(data.TREE_CONTENT, 'SEU_ADT_REPOSITORY_OBJ_NODE')) {
    const name = scalar(node.OBJECT_NAME);
    const uri = scalar(node.OBJECT_URI, true);
    // On 816 the name is a localized error message. Validate it but never return it.
    if (!root && node.OBJECT_TYPE === '' && uri === '') {
      loadErrors++;
      continue;
    }
    const type = scalar(node.OBJECT_TYPE);
    if (!DIRECT_PACKAGE_TYPE.test(type) || (!root && type === 'DEVC/K')) throw invalid();
    if (uri && !canonicalHostRelativeAdtPath(uri, '/sap/bc/adt/', { allowRawEncodedSlash: true })) throw invalid();
    objects.push({ type, name, uri });
  }
  // Expansion OBJECT_TYPES contains object IDs too; only root IDs may drive a request.
  const folders = root
    ? rows(data.OBJECT_TYPES, 'SEU_ADT_OBJECT_TYPE_INFO').map((node): Folder => {
        const type = scalar(node.OBJECT_TYPE);
        const id = scalar(node.NODE_ID);
        if (!DIRECT_PACKAGE_TYPE.test(type) || !/^\d{6}$/.test(id) || id === '000000') throw invalid();
        return { type, id };
      })
    : [];
  // An expansion echoes the type of every folder it loaded; this attributes the load errors.
  const loadedTypes = new Set<string>();
  if (loadErrors) {
    for (const node of rows(data.OBJECT_TYPES, 'SEU_ADT_OBJECT_TYPE_INFO')) {
      const type = scalar(node.OBJECT_TYPE);
      if (!DIRECT_PACKAGE_TYPE.test(type)) throw invalid();
      loadedTypes.add(type);
    }
  }
  return { objects, folders, loadErrors, loadedTypes };
}

function repositoryTreeReader(http: AdtHttpClient, type: 'DEVC/K' | 'FUGR/F', name: string) {
  const request: AdtRequestOptions = {
    // Function groups keep the normal per-request timeout: 7.50 systems can be slow.
    deadline: type === 'DEVC/K' ? Date.now() + 10_000 : undefined,
    signal: getCurrentContext()?.signal,
    responseBudget: new DataResponseBudget(2 * 1024 * 1024, type === 'DEVC/K' ? 'package-browser' : 'function-group'),
    attemptBudget: new RequestAttemptBudget(8),
    retryTransientErrors: false,
  };
  const encoded = encodeURIComponent(name.toUpperCase());
  const path =
    '/sap/bc/adt/repository/nodestructure' +
    `?parent_type=${encodeURIComponent(type)}&parent_name=${encoded}&parent_tech_name=${encoded}&withShortDescriptions=false`;
  return async (ids?: string[]) => {
    throwIfRequestCancelled(request);
    const body =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA>' +
      (ids ?? ['000000']).map((id) => `<TV_NODEKEY>${id}</TV_NODEKEY>`).join('') +
      '</DATA></asx:values></asx:abap>';
    const response = await http.post(
      path,
      body,
      'application/vnd.sap.as+xml; charset=UTF-8; dataname=null',
      { Accept: 'application/vnd.sap.as+xml' },
      request,
    );
    throwIfRequestCancelled(request);
    const root = ids === undefined;
    const tree = root && !response.body.trim() ? undefined : parseTree(response.body, root);
    throwIfRequestCancelled(request);
    if (!tree || (root && !tree.objects.length && !tree.folders.length)) {
      // A real group lists at least its includes. An empty package cannot be distinguished from a missing one.
      if (type === 'FUGR/F') throw new AdtApiError(`Function group ${name} not found`, 404, path);
      throw ambiguous();
    }
    return tree;
  };
}

/** Expand only the module and include folders. An unfiltered tree also maps local classes (#1496). */
export async function readFunctionGroupTree(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
): Promise<FunctionGroupStructure> {
  checkOperation(safety, OperationType.Read, 'GetFunctionGroup');
  const read = repositoryTreeReader(http, 'FUGR/F', name);
  const root = await read();
  const folders = root.folders.filter(({ type }) => type === 'FUGR/FF' || type === 'FUGR/I');
  if (!folders.some((f) => f.type === 'FUGR/I') || new Set(folders.map((f) => f.type)).size !== folders.length)
    throw invalid();
  const ids = folders.map(({ id }) => id);
  // FUGR/I and PROG/I can share a key (758/816). Never open the classes folder.
  if (root.folders.some((folder) => folder.type === 'FUGR/PL' && ids.includes(folder.id))) throw invalid();
  const { objects, loadErrors } = await read(ids);
  if (loadErrors || folders.some((folder) => !objects.some((o) => o.type === folder.type))) throw invalid();
  return {
    name,
    functions: objects.filter((o) => o.type === 'FUGR/FF').map((o) => o.name),
    includes: objects.filter((o) => o.type === 'FUGR/I').map((o) => o.name),
  };
}

export async function getDirectPackageContents(
  http: AdtHttpClient,
  safety: SafetyConfig,
  packageName: string,
  maxResults?: number,
  objectType?: string,
) {
  checkOperation(safety, OperationType.Read, 'GetPackage');
  if (!DIRECT_PACKAGE_NAME.test(packageName))
    throw new AdtError('Direct package browsing requires an exact package name (1–30 characters).');
  if (objectType !== undefined && !DIRECT_PACKAGE_TYPE.test(objectType))
    throw new AdtError('Use an exact advertised package folder type, for example CLAS/OC.');
  const read = repositoryTreeReader(http, 'DEVC/K', packageName);
  const root = await read();
  if (objectType && !root.folders.some((folder) => folder.type === objectType)) {
    throw new AdtError(
      `Package folder ${objectType} is not advertised. Available types: ${[...new Set(root.folders.map((folder) => folder.type))].join(', ') || 'none'}.`,
    );
  }
  const ids: string[] = [];
  for (const folder of root.folders) {
    if (folder.type === 'DEVC/K' || (objectType && folder.type !== objectType)) continue;
    if (!ids.includes(folder.id) && ids.length < 16) ids.push(folder.id);
  }
  const unexpandedTypes = [
    ...new Set(
      root.folders
        .filter((folder) => folder.type !== 'DEVC/K' && !ids.includes(folder.id))
        .map((folder) => folder.type),
    ),
  ];
  const expansion = ids.length ? await read(ids) : undefined;
  const expanded = expansion?.objects ?? [];
  let failedTypes: string[] = [];
  if (expansion?.loadErrors) {
    // Match folders, not object types (e.g. AMSD/TYP contains AMSD/ASD). Never guess which folder failed.
    const selected = new Set(root.folders.filter((folder) => ids.includes(folder.id)).map((folder) => folder.type));
    if (selected.size !== ids.length) throw invalid();
    failedTypes = [...selected].filter((type) => !expansion.loadedTypes.has(type));
    if (failedTypes.length !== expansion.loadErrors || (failedTypes.length === ids.length && expanded.length)) {
      throw invalid();
    }
  }
  if (!ids.length && !root.objects.length) throw ambiguous();
  if (ids.length && !expanded.length) {
    if (!failedTypes.length) throw invalid();
    throw new AdtError(
      `SAP could not load package folder ${failedTypes.join(', ')}; no listing was returned. ` +
        'Other advertised folders can still be selected with objectType.',
    );
  }
  const unique = new Map<string, TreeObject>();
  for (const object of [...(!objectType || objectType === 'DEVC/K' ? root.objects : []), ...expanded]) {
    unique.set(JSON.stringify([object.type, object.name, object.uri]), object);
  }
  const effectiveLimit = clampUrlLimit(maxResults, 200);
  const objects = [...unique.values()].slice(0, effectiveLimit);
  const limitReached = objects.length >= effectiveLimit;
  return {
    objects,
    listing: {
      scope: 'direct' as const,
      coverage: 'adt-nodestructure' as const,
      completeness: 'unknown' as const,
      total: null,
      returned: objects.length,
      effectiveLimit,
      limitReached,
      possiblyTruncated: limitReached || unexpandedTypes.length > 0 || failedTypes.length > 0,
      unexpandedTypes,
      failedTypes,
      note:
        'Direct package contents only; subpackages are not visited. Descriptions are omitted. ' +
        'This is not a complete inventory or snapshot. Narrow with an advertised objectType; maxResults only caps returned entries.' +
        (failedTypes.length ? ` SAP could not load the following folders: ${failedTypes.join(', ')}.` : ''),
    },
  };
}
