/**
 * Class source lines for ATC findings that SAP links by method (seen on SAP_BASIS 758):
 * `…/source/main#type=CLAS%2FOM;name=<METHOD>;start=<line within the method, 1 = METHOD statement>`.
 * Other class parts, such as the sections, keep line 0.
 */

import { setImmediate } from 'node:timers/promises';
import { listMethods } from '../context/method-surgery.js';
import { getCurrentContext } from '../server/context.js';
import { isActionDenied } from '../server/deny-actions.js';
import type { AtcFinding } from './atc.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtApiError, AdtNetworkError, AdtResponseLimitError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import type { RequestDeadlineOptions } from './http-deadline.js';
import { encodeObjectNameSegment } from './path-safety.js';
import type { SafetyConfig } from './safety.js';
import { readSource } from './source-read.js';

const METHOD_LINK =
  /^\/sap\/bc\/adt\/oo\/classes\/([^/?#]+)\/source\/main(\?[^#]*)?#type=CLAS%2FOM;name=([^;]+);start=(\d+)(?:,\d+)?$/i;
const PARALLEL_READS = 5;
// SAP can return more findings than maximumVerdicts. Bound only the optional source lookups.
const MAX_CLASSES = 100;
const MAX_CLASS_BYTES = 2 * 1024 * 1024;

type FindingLine = Pick<AtcFinding, 'line' | 'lineNote'>;
type MethodLink = { className: string; method: string; start: number; active: boolean };

function parseMethodLink(uri: string): MethodLink | undefined {
  const [, className, query = '', method, start] = METHOD_LINK.exec(uri) ?? [];
  try {
    return className && method
      ? {
          className: decodeURIComponent(className).toUpperCase(),
          method: decodeURIComponent(method).toUpperCase(),
          start: Number(start),
          active: [...new URLSearchParams(query)].every(
            ([key, value]) => key.toLowerCase() !== 'version' || value.toLowerCase() === 'active',
          ),
        }
      : undefined;
  } catch {
    return undefined; // Malformed percent encoding
  }
}

const unknownLine = ({ className, method, start }: MethodLink, reason: string): FindingLine => ({
  line: 0,
  lineNote: `Line ${start} of method ${method} in class ${className}; ${reason}.`,
});

/** The result for a method link that must not be resolved. `object` is the worklist row of the finding. */
export function unresolvableMethodLine(uri: string, object?: Record<string, unknown>): FindingLine | undefined {
  const link = parseMethodLink(uri);
  if (!link) return undefined;
  const type = String(object?.['@_type'] ?? '').trim();
  const name = String(object?.['@_name'] ?? '').trim();
  if (!type || !name) return unknownLine(link, 'the finding has no complete owner identity');
  if (!/^CLAS(?:\/|$)/i.test(type) || name.toUpperCase() !== link.className)
    return unknownLine(link, `the finding belongs to ${type} ${name}`);
  return link.active ? undefined : unknownLine(link, 'the link does not lead to the active version');
}

function locate(link: MethodLink, methods: ReturnType<typeof listMethods>['methods']): FindingLine {
  const found = methods.find(
    ({ name, startLine, containingClass }) =>
      startLine > 0 && name.toUpperCase() === link.method && containingClass?.toUpperCase() === link.className,
  );
  if (!found) return unknownLine(link, 'the method could not be found in its active source');
  const line = found.startLine + link.start - 1;
  return line >= found.startLine && line <= found.endLine
    ? { line }
    : unknownLine(link, `the method has ${found.endLine - found.startLine + 1} lines in its active source`);
}

/** Sets `line`, or `lineNote` if it stays unknown. Reads each class once. Only a cancellation makes this fail. */
export async function resolveMethodLines(
  http: AdtHttpClient,
  safety: SafetyConfig,
  findings: (FindingLine & { uri: string })[],
  options: RequestDeadlineOptions,
): Promise<void> {
  const byClass = new Map<string, { finding: FindingLine; link: MethodLink }[]>();
  for (const finding of findings) {
    const link = finding.lineNote ? undefined : parseMethodLink(finding.uri);
    if (!link) continue;
    if (!byClass.has(link.className)) {
      if (byClass.size >= MAX_CLASSES) {
        Object.assign(finding, unknownLine(link, 'the class limit was reached'));
        continue;
      }
      byClass.set(link.className, []);
    }
    byClass.get(link.className)!.push({ finding, link });
  }

  // Without the long fetch limit of an ATC run: a class read gets the usual 120 seconds.
  const request = { deadline: options.deadline, signal: options.signal ?? getCurrentContext()?.signal };
  // This read must not bypass a denied SAPRead (SAP.read when hyperfocused).
  const denied = safety.denyActions ?? [];
  const isDenied = isActionDenied('SAPRead', 'CLAS', denied) || isActionDenied('SAP', 'read', denied);
  let timedOut = false;
  const read = async (className: string): Promise<{ source: string; failure?: string }> => {
    if (isDenied) return { source: '', failure: 'denied by SAP_DENY_ACTIONS' };
    if (timedOut) return { source: '', failure: 'timeout' };
    try {
      const url = `/sap/bc/adt/oo/classes/${encodeObjectNameSegment(className)}/source/main?version=active`;
      const responseBudget = new DataResponseBudget(MAX_CLASS_BYTES, 'atc-class-source', true);
      return { source: (await readSource(http, safety, url, { ...request, responseBudget })).body };
    } catch (error) {
      if (request.signal?.aborted) throw error;
      if (error instanceof AdtResponseLimitError) return { source: '', failure: 'source size limit' };
      const isTimeout = error instanceof AdtNetworkError && error.isTimeout;
      timedOut ||= isTimeout;
      const reason = error instanceof AdtApiError ? `HTTP ${error.statusCode}` : (error as Error).name;
      return { source: '', failure: isTimeout ? 'timeout' : reason };
    }
  };

  const classes = [...byClass];
  for (let offset = 0; offset < classes.length; offset += PARALLEL_READS) {
    const batch = classes.slice(offset, offset + PARALLEL_READS);
    const results = await Promise.all(batch.map(([className]) => read(className)));
    for (const [index, { source, failure }] of results.entries()) {
      if (!failure) await setImmediate(); // Yield before each synchronous parse.
      request.signal?.throwIfAborted();
      const expired = request.deadline !== undefined && Date.now() >= request.deadline;
      const reason = failure ?? (expired ? 'timeout' : undefined);
      const [className, entries] = batch[index]!;
      const methods = reason ? [] : listMethods(source, className).methods;
      for (const { finding, link } of entries) {
        const result = reason ? unknownLine(link, `its source could not be read (${reason})`) : locate(link, methods);
        Object.assign(finding, result);
      }
    }
  }
}
