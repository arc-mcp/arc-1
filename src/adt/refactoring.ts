/**
 * ADT Refactoring API — change package assignment and the evaluation of a symbol rename.
 *
 * Change package moves ABAP objects between packages via the ADT refactoring endpoint.
 * Two-step flow: preview (validate + discover transport) then execute.
 *
 * Endpoint: POST /sap/bc/adt/refactorings
 *   - Preview: ?step=preview&rel=http://www.sap.com/adt/relations/refactoring/changepackage
 *   - Execute: ?step=execute
 *
 * Preview uses "wrapped" XML (outer changePackageRefactoring element).
 * Execute uses "unwrapped" XML (just genericRefactoring element).
 */

import type { AdtHttpClient } from './http.js';
import { checkObjectTransport, checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { escapeXmlAttr, findDeepNodes, parseXml } from './xml-parser.js';

/** Parameters for a change-package refactoring operation */
export interface ChangePackageParams {
  /** ADT URI of the object (e.g., "/sap/bc/adt/ddic/ddl/sources/zarc1_test") */
  objectUri: string;
  /** ADT object type (e.g., "DDLS/DF", "CLAS/OC", "PROG/P") */
  objectType: string;
  /** Object name (e.g., "ZARC1_TEST") */
  objectName: string;
  /** Current package (e.g., "$TMP") */
  oldPackage: string;
  /** Target package (e.g., "Z_MY_PACKAGE") */
  newPackage: string;
  /** Optional transport request number */
  transport?: string;
  /** Object description (defaults to "ABAP Object") */
  description?: string;
}

/** Result of a change-package operation */
export interface ChangePackageResult {
  /** Transport used for the move (if any) */
  transport?: string;
}

const NS_CHANGEPACKAGE = 'http://www.sap.com/adt/refactoring/changepackagerefactoring';
const NS_GENERIC = 'http://www.sap.com/adt/refactoring/genericrefactoring';
const NS_ADTCORE = 'http://www.sap.com/adt/core';

/** Build the inner genericRefactoring XML fragment (shared by preview and execute) */
function buildGenericRefactoringInner(params: ChangePackageParams): string {
  const desc = escapeXmlAttr(params.description ?? 'ABAP Object');
  const transport = params.transport ?? '';
  return [
    `<generic:title>Change Package</generic:title>`,
    `<generic:adtObjectUri>${escapeXmlAttr(params.objectUri)}</generic:adtObjectUri>`,
    `<generic:affectedObjects>`,
    `<generic:affectedObject`,
    ` adtcore:description="${desc}"`,
    ` adtcore:name="${escapeXmlAttr(params.objectName)}"`,
    ` adtcore:packageName="${escapeXmlAttr(params.oldPackage)}"`,
    ` adtcore:type="${escapeXmlAttr(params.objectType)}"`,
    ` adtcore:uri="${escapeXmlAttr(params.objectUri)}">`,
    `<generic:userContent/>`,
    `<generic:changePackageDelta>`,
    `<generic:newPackage>${escapeXmlAttr(params.newPackage)}</generic:newPackage>`,
    `</generic:changePackageDelta>`,
    `</generic:affectedObject>`,
    `</generic:affectedObjects>`,
    `<generic:transport>${escapeXmlAttr(transport)}</generic:transport>`,
    `<generic:ignoreSyntaxErrorsAllowed>false</generic:ignoreSyntaxErrorsAllowed>`,
    `<generic:ignoreSyntaxErrors>false</generic:ignoreSyntaxErrors>`,
    `<generic:userContent/>`,
  ].join('');
}

/**
 * Build "wrapped" preview XML.
 * Root: <changepackage:changePackageRefactoring> with inner <generic:genericRefactoring>.
 */
export function buildPreviewXml(params: ChangePackageParams): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<changepackage:changePackageRefactoring`,
    ` xmlns:adtcore="${NS_ADTCORE}"`,
    ` xmlns:generic="${NS_GENERIC}"`,
    ` xmlns:changepackage="${NS_CHANGEPACKAGE}">`,
    `<changepackage:oldPackage>${escapeXmlAttr(params.oldPackage)}</changepackage:oldPackage>`,
    `<changepackage:newPackage>${escapeXmlAttr(params.newPackage)}</changepackage:newPackage>`,
    `<generic:genericRefactoring>`,
    buildGenericRefactoringInner(params),
    `</generic:genericRefactoring>`,
    `<changepackage:userContent/>`,
    `</changepackage:changePackageRefactoring>`,
  ].join('');
}

/**
 * Build "unwrapped" execute XML.
 * Root: <generic:genericRefactoring> (no changePackageRefactoring wrapper).
 */
export function buildExecuteXml(params: ChangePackageParams): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<generic:genericRefactoring`,
    ` xmlns:generic="${NS_GENERIC}"`,
    ` xmlns:adtcore="${NS_ADTCORE}">`,
    buildGenericRefactoringInner(params),
    `</generic:genericRefactoring>`,
  ].join('');
}

/** Extract transport value from preview response XML */
export function parsePreviewResponse(xml: string): { transport?: string } {
  const match = xml.match(/<generic:transport>([^<]*)<\/generic:transport>/);
  if (!match) {
    // Try without namespace prefix (SAP may strip them)
    const fallback = xml.match(/<transport>([^<]*)<\/transport>/);
    const value = fallback?.[1]?.trim();
    return { transport: value || undefined };
  }
  const value = match[1]?.trim();
  return { transport: value || undefined };
}

const PREVIEW_URL =
  '/sap/bc/adt/refactorings?step=preview&rel=http://www.sap.com/adt/relations/refactoring/changepackage';
const EXECUTE_URL = '/sap/bc/adt/refactorings?step=execute';

/**
 * Move an ABAP object to a different package via the ADT refactoring API.
 *
 * Two-step flow:
 * 1. Preview: validates the operation, returns server-assigned transport (if any)
 * 2. Execute: performs the actual TADIR change
 */
export async function changePackage(
  http: AdtHttpClient,
  safety: SafetyConfig,
  params: ChangePackageParams,
): Promise<ChangePackageResult> {
  checkOperation(safety, OperationType.Update, 'ChangePackage');

  // Step 1: Preview
  const previewXml = buildPreviewXml(params);
  const previewResp = await http.post(PREVIEW_URL, previewXml, 'application/*', { Accept: 'application/*' });
  const preview = parsePreviewResponse(previewResp.body);

  // Merge transport: explicit param > preview response > empty
  const effectiveTransport = params.transport || preview.transport || '';
  for (const id of [params.transport, preview.transport]) if (id) checkObjectTransport(safety, id); // sent in the body
  const executeParams = { ...params, transport: effectiveTransport };

  // Step 2: Execute
  const executeXml = buildExecuteXml(executeParams);
  await http.post(EXECUTE_URL, executeXml, 'application/*', { Accept: 'application/*' });

  return { transport: effectiveTransport || undefined };
}

/** One place where a rename changes the name. ADT coordinates: line from 1, column from 0, end exclusive. */
export interface RenameEdit {
  uri: string;
  type: string;
  name: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface RenameEvaluation {
  oldName: string;
  edits: RenameEdit[];
}

const RENAME_URL = '/sap/bc/adt/refactorings?step=evaluate&rel=http://www.sap.com/adt/relations/refactoring/rename';
const RANGE = /#start=(\d+),(\d+);end=(\d+),(\d+)/;

/** Ask SAP which places a rename of the symbol at the cursor has to change. The preview and execute steps are not used. */
export async function evaluateRename(
  http: AdtHttpClient,
  safety: SafetyConfig,
  sourceUrl: string,
  line: number,
  column: number,
): Promise<RenameEvaluation> {
  checkOperation(safety, OperationType.Intelligence, 'EvaluateRename');
  const target = `${sourceUrl.split('#')[0]}#start=${line},${column};end=${line},${column}`;
  const resp = await http.post(`${RENAME_URL}&uri=${encodeURIComponent(target)}`, undefined, 'application/*', {
    Accept: 'application/*',
  });
  const root = findDeepNodes(parseXml(resp.body), 'renameRefactoring')[0];
  if (!root) throw new Error('SAP returned no rename evaluation.');
  const edits = findDeepNodes(root, 'affectedObject').flatMap((object) =>
    findDeepNodes(object, 'textReplaceDelta').map((delta): RenameEdit => {
      const range = RANGE.exec(String(delta.rangeFragment ?? ''))
        ?.slice(1)
        .map(Number);
      // A dropped place would make the list look complete.
      if (!range) throw new Error(`SAP returned a rename position ARC-1 cannot read: ${delta.rangeFragment}`);
      const [startLine, startColumn, endLine, endColumn] = range as [number, number, number, number];
      return {
        uri: String(object['@_uri'] ?? ''),
        type: String(object['@_type'] ?? ''),
        name: String(object['@_name'] ?? ''),
        line: startLine,
        column: startColumn,
        endLine,
        endColumn,
      };
    }),
  );
  return { oldName: String(root.oldName ?? ''), edits };
}
