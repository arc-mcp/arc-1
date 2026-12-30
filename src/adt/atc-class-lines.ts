/**
 * Class source lines for ATC findings that SAP links by class part instead (seen on SAP_BASIS 758):
 * `…/source/main#type=CLAS%2FOM;name=<METHOD>;start=<line, 1 = METHOD statement>`, and the same for the protected
 * (OSO) and private (OSI) section.
 */

import { getCurrentContext } from '../server/context.js';
import { isActionDenied } from '../server/deny-actions.js';
import type { AtcFinding } from './atc.js';
import { DataResponseBudget } from './data-result-context.js';
import { AdtNetworkError } from './errors.js';
import type { AdtHttpClient } from './http.js';
import type { RequestDeadlineOptions } from './http-deadline.js';
import type { SafetyConfig } from './safety.js';
import { readSource } from './source-read.js';

const PART_LINK =
  /^(\/sap\/bc\/adt\/oo\/classes\/(?:\w|%2F)+\/source\/main)(?:\?version=active)?#type=CLAS%2F(?:OM;name=((?:[^;%]|%[0-7][\da-f])+)|(OSO|OSI);name=[^;]+)(?:;start=(\d+)(?:,\d+)?)?$/i;
/**
 * First line of a method implementation or section. What follows the name tells it from a variable called `method`.
 * A declaration that does not start its line cannot be identified reliably.
 */
const PART =
  /^[ \t]*(?:METHOD\s+!?([^\s."]+)(?:\s*(?:[."]|##)|\s+BY\b)|(PROTECTED|PRIVATE)\s+SECTION\b|END(METHOD|CLASS)\b)/gim;
const PARALLEL_READS = 5;
const MAX_CLASS_BYTES = 2 * 1024 * 1024;

type PartRange = { first: number; last: number };

function partLines(source: string) {
  const lines = new Map<string, PartRange | undefined>();
  let current: PartRange | undefined;
  let line = 1;
  let offset = 0;
  for (const { index, 1: method, 2: section, 3: end } of source.matchAll(PART)) {
    line += source.slice(offset, index).split('\n').length - 1;
    offset = index;
    // ENDMETHOD belongs to the method. ENDCLASS and the next section are outside the part.
    if (current) current.last = end?.toUpperCase() === 'METHOD' ? line : line - 1;
    if (end) {
      current = undefined;
      continue;
    }
    const key = method?.toUpperCase() ?? `${section!.toUpperCase()} SECTION`;
    current = { first: line, last: line };
    // A second declaration with the same name makes the target ambiguous.
    lines.set(key, lines.has(key) ? undefined : current);
  }
  return lines;
}

/** Sets `line` of such findings; it stays 0 if the class cannot be read. Only a cancellation makes this fail. */
export async function resolveClassLines(
  http: AdtHttpClient,
  safety: SafetyConfig,
  findings: Pick<AtcFinding, 'uri' | 'line'>[],
  options: RequestDeadlineOptions,
): Promise<void> {
  // This read must not bypass a denied SAPRead (SAP.read when hyperfocused).
  const denied = safety.denyActions ?? [];
  if (isActionDenied('SAPRead', 'CLAS', denied) || isActionDenied('SAP', 'read', denied)) return;

  const bySource = new Map<string, { finding: Pick<AtcFinding, 'line'>; part: string; start: number }[]>();
  for (const finding of findings) {
    const [, url, method, section, rawStart = '1'] = PART_LINK.exec(finding.uri) ?? [];
    const start = Number(rawStart);
    if (!url || !Number.isSafeInteger(start) || start < 1) continue;
    const part = method
      ? decodeURIComponent(method).toUpperCase()
      : `${section!.toUpperCase() === 'OSO' ? 'PROTECTED' : 'PRIVATE'} SECTION`;
    const entries = bySource.get(url) ?? [];
    entries.push({ finding, part, start });
    bySource.set(url, entries);
  }

  // Without the long fetch limit of an ATC run: a class read gets the usual 120 seconds.
  const request = { deadline: options.deadline, signal: options.signal ?? getCurrentContext()?.signal };
  const queue = [...bySource];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        const responseBudget = new DataResponseBudget(MAX_CLASS_BYTES, 'atc-class-source', true);
        const source = await readSource(http, safety, `${next[0]}?version=active`, { ...request, responseBudget });
        request.signal?.throwIfAborted();
        if (request.deadline !== undefined && Date.now() >= request.deadline) return;
        const lines = partLines(source.body);
        for (const { finding, part, start } of next[1]) {
          const range = lines.get(part);
          if (range && start <= range.last - range.first + 1) finding.line = range.first + start - 1;
        }
      } catch (error) {
        if (request.signal?.aborted) throw error;
        if (error instanceof AdtNetworkError && error.isTimeout) queue.length = 0; // SAP is slow; keep the ATC result.
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_READS }, work));
}
