/**
 * Adobe form objects (SFPF/5F): the XDP layout and the data schema.
 *
 * The form's AFF JSON (data provider, font embedding, …) uses the generic server-driven engine in
 * server-driven.ts. The layout is not part of that source: SAP moves it through server-driven
 * *simple actions* on the object (`CL_SFPF_ACTION_HANDLER_SIMPLE`), live-verified on S/4HANA 2025
 * (SAP_BASIS 816):
 *
 * - POST `<objUrl>/actions/<id>`, Content-Type `…serverdriven.actions.simple.input.v1+xml`
 *   (ST `SADT_SD_ACTION_INPUT`): the object's current AFF JSON as model instance (base64) plus the
 *   blue context `objectUri` / `OBJECT_NAME` / `model_version`. Without the context the handler
 *   returns status OK and no content (it swallows the missing object name).
 * - `download` / `downloadxsd` answer with `genericui:uiInfo/genericui:content` = base64 of the JSON
 *   `{"file":"<base64>"}`. `upload` takes the same JSON as action parameter.
 * - `downloadxsd` calls the deprecated `IF_FP_FDP_API->get_xsd` (v1): element names are upper-case,
 *   unlike the data the form receives (`read_to_xml_v2`, CDS casing).
 * - Eclipse ADT uploads a layout without lock or source save, then activates (communication log).
 *   A source save of an active form needs the metadata PUT after it (updateServerDrivenObjectSource);
 *   without it the inactive version has no layout, and an upload into that version is stored under an
 *   empty form name. uploadFormLayout refuses that state.
 */

import { XMLValidator } from 'fast-xml-parser';
import { AdtApiError, AdtError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import { checkOperation, OperationType, type OperationTypeCode, type SafetyConfig } from './safety.js';
import { getServerDrivenObject, readFormVersion, serverDrivenObjectUrl } from './server-driven.js';
import { escapeXmlAttr, parseXml } from './xml-parser.js';

const ACTION_INPUT_TYPE = 'application/vnd.sap.adt.serverdriven.actions.simple.input.v1+xml';
const ACTION_RESULT_TYPE = 'application/vnd.sap.adt.serverdriven.actions.simple.result.v1+xml';

export type FormVersion = 'active' | 'inactive';

export interface SimpleActionResult {
  status: string;
  shortText?: string;
  longText?: string;
  /** Decoded JSON of `uiInfo/content`, when the action returned content. */
  content?: Record<string, unknown>;
}

function b64(text: string | Buffer): string {
  return (typeof text === 'string' ? Buffer.from(text, 'utf8') : text).toString('base64');
}

function sourceText(source: unknown): string {
  return typeof source === 'string' ? source : JSON.stringify(source);
}

/** Build the action input body (exported for unit tests). */
export function buildSimpleActionInput(
  objUrl: string,
  name: string,
  version: FormVersion,
  modelSource: string,
  parameter?: Record<string, unknown>,
): string {
  const context =
    '<genericui:context>' +
    `<genericui:contextEntry key="objectUri" value="${escapeXmlAttr(objUrl)}"/>` +
    `<genericui:contextEntry key="OBJECT_NAME" value="${escapeXmlAttr(name.toUpperCase())}"/>` +
    `<genericui:contextEntry key="model_version" value="${version}"/>` +
    '</genericui:context>';
  const param = parameter
    ? '<actions:parameter><adtcore:content adtcore:type="application/json" adtcore:encoding="base64">' +
      `${b64(JSON.stringify(parameter))}</adtcore:content></actions:parameter>`
    : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<actions:actionInput xmlns:actions="http://www.sap.com/adt/actions" xmlns:genericui="http://www.sap.com/adt/genericui" xmlns:adtcore="http://www.sap.com/adt/core">' +
    param +
    '<genericui:modelInstance><genericui:source>' +
    `<adtcore:content adtcore:type="application/json" adtcore:encoding="base64">${b64(modelSource)}</adtcore:content>` +
    `</genericui:source>${context}</genericui:modelInstance>${context}</actions:actionInput>`
  );
}

/** Parse an action result (exported for unit tests). */
export function parseSimpleActionResult(xml: string): SimpleActionResult {
  const root = (parseXml(xml).actionResult ?? {}) as Record<string, unknown>;
  const message = (root.message ?? {}) as Record<string, unknown>;
  const text = (v: unknown): string | undefined => {
    if (v == null) return undefined;
    if (typeof v === 'object') {
      const t = (v as Record<string, unknown>)['#text'];
      return t == null ? undefined : String(t);
    }
    return String(v);
  };
  const result: SimpleActionResult = { status: String(root['@_status'] ?? '') };
  const shortText = text(message.shortText);
  const longText = text(message.longText);
  if (shortText) result.shortText = shortText;
  if (longText) result.longText = longText;
  // uiInfo carries schema, configuration and content; only the content holds the action's data.
  const match = /<(?:\w+:)?content>\s*<(?:\w+:)?content[^>]*>([A-Za-z0-9+/=\s]*)<\//.exec(xml);
  if (match?.[1]?.trim()) {
    try {
      result.content = JSON.parse(Buffer.from(match[1].replace(/\s+/g, ''), 'base64').toString('utf8'));
    } catch {
      throw new AdtError('SFPF action returned content that is not base64-encoded JSON.');
    }
  }
  return result;
}

/**
 * Run a server-driven simple action on a form object. The model instance is the object's AFF JSON of
 * the given version, read fresh from SAP.
 */
async function runFormAction(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  actionId: 'download' | 'downloadxsd' | 'upload',
  version: FormVersion,
  operation: OperationTypeCode,
  parameter?: Record<string, unknown>,
): Promise<SimpleActionResult> {
  checkOperation(safety, operation, `SfpfAction:${actionId}`);
  const objUrl = serverDrivenObjectUrl('SFPF', name);
  const object = await getServerDrivenObject(http, safety, 'SFPF', name, version);
  const body = buildSimpleActionInput(objUrl, name, version, sourceText(object.source), parameter);
  const resp = await http.post(
    `${objUrl}/actions/${actionId}`,
    body,
    ACTION_INPUT_TYPE,
    { Accept: ACTION_RESULT_TYPE },
    { retryTransientErrors: false },
  );
  const result = parseSimpleActionResult(resp.body);
  if (result.status !== 'OK') {
    throw new AdtApiError(
      `SFPF ${name}: action "${actionId}" failed: ${[result.shortText, result.longText].filter(Boolean).join(' — ') || result.status}`,
      400,
      objUrl,
    );
  }
  return result;
}

function fileFromResult(name: string, actionId: string, result: SimpleActionResult): Buffer {
  const file = result.content?.file;
  if (typeof file !== 'string' || !file) {
    throw new AdtError(`SFPF ${name}: action "${actionId}" returned no file. Has a layout been uploaded yet?`);
  }
  return Buffer.from(file, 'base64');
}

/** MCP carries XDP as UTF-8 text. Preserve a UTF-8 BOM, and refuse lossy conversions. */
function decodeLayout(bytes: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new AdtError('SFPF layouts must use UTF-8. Convert the XDP before editing it with ARC-1.');
  }
  // BOM-less UTF-16/32 containing ASCII can decode as UTF-8 with interleaved NULs.
  const encoding = /^\uFEFF?<\?xml\s+[^?]*?\bencoding\s*=\s*["']([^"']+)["']/i.exec(text)?.[1];
  if (text.includes('\0') || (encoding && encoding.toUpperCase() !== 'UTF-8')) {
    throw new AdtError('SFPF layouts must use UTF-8. Convert the XDP before editing it with ARC-1.');
  }
  return text;
}

// SAP accepts arbitrary bytes, including an AFF source accidentally sent with include=layout.
// Check the XML envelope only. Designer and ADS remain responsible for XFA semantics.
function checkXdpDocument(xdp: string): void {
  const invalid = new AdtError('Expected an XDP XML document for include="layout". Omit include when saving AFF JSON.');
  if (XMLValidator.validate(xdp) !== true) throw invalid;
  const document = parseXml(xdp, false, true);
  const roots = Object.keys(document).filter((key) => !key.startsWith('?'));
  const root = roots[0] ?? '';
  if (roots.length !== 1 || root.split(':').at(-1) !== 'xdp') throw invalid;
  const ns = root.includes(':') ? `@_xmlns:${root.split(':')[0]}` : '@_xmlns';
  const element = document[root] as Record<string, unknown> | undefined;
  if (element?.[ns] !== 'http://ns.adobe.com/xdp/') throw invalid;
}

/** Read the XDP layout of a form (UTF-8 text). */
export async function getFormLayout(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  version: FormVersion = 'active',
): Promise<string> {
  const result = await runFormAction(http, safety, name, 'download', version, OperationType.Read);
  return decodeLayout(fileFromResult(name, 'download', result));
}

/**
 * Read the XML schema of the form's data provider, as SAP's ADT action delivers it: the deprecated
 * v1 schema with UPPER-CASE element names (the rendered data uses CDS casing).
 */
export async function getFormSchema(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  version: FormVersion = 'active',
): Promise<string> {
  const result = await runFormAction(http, safety, name, 'downloadxsd', version, OperationType.Read);
  return fileFromResult(name, 'downloadxsd', result).toString('utf8');
}

/** Which version an upload must target, or why it must not run. */
export async function resolveUploadVersion(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
): Promise<FormVersion> {
  // An explicit inactive lookup also sees drafts which the developer view can hide.
  if ((await readFormVersion(http, safety, name, 'inactive')) === 'active') return 'active';
  if ((await readFormVersion(http, safety, name, 'active')) === 'active') {
    throw new AdtError(
      `SFPF ${name} has an active version and a pending inactive version. SAP stores a layout uploaded into ` +
        'that inactive version under an empty form name (SAP_BASIS 816). Review the draft first. If ready, use SAPActivate. If activation fails, resolve it in ADT.',
    );
  }
  return 'inactive';
}

/**
 * Upload an XDP layout like Eclipse ADT does: the upload action on the form's current version
 * (no lock, no source save), then a download to confirm SAP stored exactly these bytes.
 * Activate afterwards with SAPActivate. SAP does not validate the XDP on upload or activation.
 */
export async function uploadFormLayout(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string,
  xdp: string,
): Promise<{ version: FormVersion; bytes: number }> {
  checkOperation(safety, OperationType.Update, 'UploadFormLayout');
  const bytes = Buffer.from(xdp, 'utf8');
  if (decodeLayout(bytes) !== xdp) throw new AdtError('SFPF layout contains text that cannot round-trip as UTF-8.');
  checkXdpDocument(xdp);
  const version = await resolveUploadVersion(http, safety, name);
  await runFormAction(http, safety, name, 'upload', version, OperationType.Update, { file: bytes.toString('base64') });
  let stored: Buffer;
  try {
    const result = await runFormAction(http, safety, name, 'download', version, OperationType.Read);
    stored = fileFromResult(name, 'download', result);
  } catch (error) {
    const status = error instanceof AdtApiError ? ` (HTTP ${error.statusCode})` : '';
    throw new AdtError(
      `SFPF ${name}: SAP reported a successful upload, but ARC-1 could not verify the ${version} layout${status}. ` +
        'Read the layout before retrying or activating.',
    );
  }
  if (!stored.equals(bytes)) {
    throw new AdtError(
      `SFPF ${name}: SAP reported the upload as successful, but the ${version} layout read back differs ` +
        `(${stored.length} bytes stored, ${bytes.length} sent). Check the form in ADT.`,
    );
  }
  return { version, bytes: bytes.length };
}
