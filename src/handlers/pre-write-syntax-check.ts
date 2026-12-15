/** Pre-write SAP syntax check (`checkBeforeWrite`) and its outcome notices. */

import type { AdtClient } from '../adt/client.js';
import { syntaxCheck } from '../adt/devtools.js';
import { AdtApiError, AdtResponseLimitError, AdtSafetyError } from '../adt/errors.js';
import type { AdtRequestOptions } from '../adt/http.js';
import type { SyntaxCheckResult, SyntaxMessage } from '../adt/types.js';
import type { ServerConfig } from '../server/types.js';
import { canonicalTablType } from './object-types.js';
import type { ToolResult } from './shared.js';

/** Types that carry source code that SAP's /checkruns endpoint can meaningfully compile.
 *  Metadata-write types (DOMA/DTEL/MSAG/DEVC/SKTD) have no /source/main artifact. TABL (DDL
 *  source) is checked at the URL the write path resolved (/ddic/tables/ or /ddic/structures/). */
const SYNTAX_CHECKABLE_TYPES = new Set([
  'TABL',
  'PROG',
  'CLAS',
  'INTF',
  'FUNC',
  'FUGR',
  'INCL',
  'DDLS',
  'DCLS',
  'DDLX',
  'BDEF',
  'SRVD',
]);

/** Pre-write SAP server-side syntax check via /checkruns with inline <chkrun:content>.
 *  Sends the proposed source to SAP's compiler without writing. Surfaces errors AND
 *  warnings as informational text appended to the write's success message — never
 *  blocks the write. Rationale: multi-file edits have inter-object dependencies, so
 *  intermediate writes legitimately trip compile errors that resolve once the whole
 *  sequence lands. Real blocking is deferred to SAPActivate, which runs after all
 *  dependencies are in place.
 *
 *  Enabled only by the server setting, the check stays silent unless SAP reports errors or
 *  warnings. When the call passes checkBeforeWrite=true, the outcome is always stated: passed,
 *  errors/warnings, or not confirmed with the reason. A failed check never fails the write. */
export async function runPreWriteSyntaxCheck(
  client: Pick<AdtClient, 'http' | 'safety'>,
  type: string,
  source: string,
  objectUrl: string,
  config: ServerConfig,
  perCallOverride: boolean | undefined,
  requestOptions: AdtRequestOptions | undefined,
  state: PreWriteCheckState,
): Promise<string> {
  if (!(perCallOverride ?? config.checkBeforeWrite) || !source) return '';
  if (!SYNTAX_CHECKABLE_TYPES.has(canonicalTablType(type.toUpperCase()))) return '';

  const requested = perCallOverride === true;
  if (requested) state.reported = true;
  let result: SyntaxCheckResult;
  try {
    result = await syntaxCheck(
      client.http,
      client.safety,
      objectUrl,
      { content: source, version: 'active', expectObjectReport: requested },
      requestOptions,
    );
  } catch (error) {
    if (error instanceof AdtResponseLimitError && error.endpointFamily === 'source-preview') throw error;
    if (!requested) return '';
    // These notes travel on a successful write. Never copy exception messages or response bodies.
    if (error instanceof AdtSafetyError) return syntaxCheckUnconfirmed('blocked by server policy');
    if (error instanceof AdtApiError) return syntaxCheckUnconfirmed(`SAP request failed (status ${error.statusCode})`);
    return syntaxCheckUnconfirmed('request failed');
  }

  if (!requested && !result.checked) return '';
  const errors = result.messages.filter((m) => m.severity === 'error');
  const warnings = result.messages.filter((m) => m.severity === 'warning');
  const parts: string[] = [];
  if (errors.length || warnings.length) {
    if (config.minimalErrors || config.targetId) {
      parts.push(`Server syntax check findings (errors: ${errors.length}, warnings: ${warnings.length}).`);
    } else {
      if (errors.length)
        parts.push(
          'Server syntax check errors (source was still written — activate to confirm whether these resolve once dependencies are in place):\n' +
            formatFindings(errors),
        );
      if (warnings.length) parts.push('Server syntax check warnings:\n' + formatFindings(warnings));
    }
  }
  if (!result.checked) parts.push(syntaxCheckUnconfirmed('SAP did not confirm a check of this object'));
  if (!parts.length && requested)
    return 'Server syntax check passed (checkBeforeWrite=true): SAP reported no errors or warnings.';
  return parts.join('\n\n');
}

function formatFindings(messages: SyntaxMessage[]): string {
  const limit = 10;
  const lines = messages.slice(0, limit).map((m) => {
    const column = m.severity === 'error' && m.column ? `:${m.column}` : '';
    const text = m.text.slice(0, 400).replace(/\s+/g, ' ');
    return `  Line ${m.line || '?'}${column}: ${text}${m.text.length > 400 ? '…' : ''}`;
  });
  if (messages.length > limit) lines.push(`  … ${messages.length - limit} more`);
  return lines.join('\n');
}

/** Per-call record that runPreWriteSyntaxCheck reported an outcome for checkBeforeWrite=true. */
export interface PreWriteCheckState {
  reported: boolean;
}

/** When the call passed checkBeforeWrite=true and no check outcome was reported, say that the check
 *  did not run instead of answering as if the source had been checked. Failed calls are left alone,
 *  except batch_create: its failure still reports the objects it created. The notice is its own
 *  content item, so a JSON result (UIAD, generate, RAP handlers, batch manifest) stays parseable; it is
 *  applied inside the dispatch that a dryRun preview bounds to 64 KiB. */
export function withUnrunCheckNotice(
  action: string,
  perCallOverride: unknown,
  state: PreWriteCheckState,
  result: ToolResult,
): ToolResult {
  if (perCallOverride !== true || state.reported) return result;
  if (result.isError && action !== 'batch_create') return result;
  const notice = `Server syntax check not run (checkBeforeWrite=true) for this ${action} call.`;
  return { ...result, content: [...result.content, { type: 'text', text: notice }] };
}

/** A timeout can arrive after SAP ran the check, so ARC-1 reports that it could not confirm it. */
function syntaxCheckUnconfirmed(detail: string): string {
  return `Server syntax check not confirmed (checkBeforeWrite=true): ${detail}.`;
}
