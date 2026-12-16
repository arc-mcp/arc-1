import { XMLValidator } from 'fast-xml-parser';
import { AdtApiError, AdtSafetyError, isNotFoundError } from './errors.js';
import type { AdtHttpClient, AdtRequestOptions } from './http.js';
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
    if (!(error instanceof AdtApiError && error.notFoundMayBeReplayed)) throw error;
    const match = /^(\/sap\/bc\/adt\/oo\/classes\/([^/?]+))\/includes\/testclasses$/.exec(url);
    if (!match) throw error;

    // 7.50 can replay the probe's 404 for a minute after CCAU creation. Don't seed
    // the same negative cache at ?version=inactive before the include exists.
    const unavailable = new AdtSafetyError(
      'Cannot verify the testclasses include. Check the class name. If it exists, retry the read in about a minute.',
    );
    // Neither secondary 404 is evidence for POST-init under the class lock.
    const rejectMiss = (cause: unknown): never => {
      if (isNotFoundError(cause)) throw unavailable;
      throw cause;
    };
    checkOperation(safety, OperationType.Read, 'GetClassMetadata');
    const { body } = await http.get(match[1]!, { 'Cache-Control': 'no-cache' }, options).catch(rejectMiss);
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
    return http.get(`${url}?version=inactive`, sourceHeaders, options).catch(rejectMiss);
  }
}
