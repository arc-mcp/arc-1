import { XMLValidator } from 'fast-xml-parser';
import { AdtSafetyError, isNotFoundError } from './errors.js';
import type { AdtHttpClient, AdtRequestOptions } from './http.js';
import { canRetryMiss, readObject, retryCachedMiss } from './object-read.js';
import { checkOperation, OperationType, type SafetyConfig } from './safety.js';
import { parseXml } from './xml-parser.js';

/** Editable reads bypass caches. Ordinary source reads supply their own headers and version. */
export async function readSource(
  http: AdtHttpClient,
  safety: SafetyConfig,
  url: string,
  options?: AdtRequestOptions,
  headers: Record<string, string> = { 'Cache-Control': 'no-cache' },
) {
  const sourceHeaders = Object.keys(headers).length ? headers : undefined;
  checkOperation(safety, OperationType.Read, 'GetSource');
  try {
    return await http.get(url, sourceHeaders, options);
  } catch (error) {
    if (!canRetryMiss(error, options)) throw error;
    // Limit this to ABAP sources. fetchSource also handles metadata, DDIC subtype probes and router errors.
    const pool = /^\/sap\/bc\/adt\/functions\/groups\/[^/?]+\/source\/main(?:\?|$)/.test(url);
    if (!pool && !/^\/sap\/bc\/adt\/(?:oo|programs)\//.test(url)) throw error;
    const match = /^(\/sap\/bc\/adt\/oo\/classes\/([^/?]+))\/includes\/testclasses$/.exec(url);
    if (!match) return retryCachedMiss(error, http, url, sourceHeaders, options);

    // The parent must confirm absence before a versionless miss permits POST-init under the lock.
    const unavailable = new AdtSafetyError(
      'Cannot verify the testclasses include. Check the class name and its include list in SAP.',
    );
    // Neither secondary 404 is evidence for POST-init under the class lock.
    const rejectMiss = (cause: unknown): never => {
      if (isNotFoundError(cause)) throw unavailable;
      throw cause;
    };
    checkOperation(safety, OperationType.Read, 'GetClassMetadata');
    const { body } = await readObject(http, match[1]!, { 'Cache-Control': 'no-cache' }, options).catch(rejectMiss);
    if (XMLValidator.validate(body) !== true) throw unavailable;
    const cls = parseXml(body).abapClass as Record<string, unknown> | undefined;
    const includes = cls?.include;
    if (
      cls?.['@_type'] !== 'CLAS/OC' ||
      String(cls['@_name']).toUpperCase() !== decodeURIComponent(match[2]!).toUpperCase() ||
      !Array.isArray(includes) ||
      !includes.some((i) => i['@_includeType'] === 'main')
    )
      throw unavailable;
    if (!includes.some((i) => i['@_includeType'] === 'testclasses')) throw error;

    checkOperation(safety, OperationType.Read, 'GetClassInclude');
    return retryCachedMiss(error, http, url, sourceHeaders, options).catch(rejectMiss);
  }
}
