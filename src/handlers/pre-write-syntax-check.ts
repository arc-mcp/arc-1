/** Pre-write SAP syntax check (`checkBeforeWrite`) and its outcome notices. */

import type { AdtClient } from '../adt/client.js';
import { syntaxCheck } from '../adt/devtools.js';
import { AdtApiError, AdtResponseLimitError } from '../adt/errors.js';
import type { AdtRequestOptions } from '../adt/http.js';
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
  const note = await preWriteSyntaxCheckNote(client, type, source, objectUrl, config, perCallOverride, requestOptions);
  if (note && perCallOverride === true) state.reported = true;
  return note;
}

async function preWriteSyntaxCheckNote(
  client: Pick<AdtClient, 'http' | 'safety'>,
  type: string,
  source: string,
  objectUrl: string,
  config: ServerConfig,
  perCallOverride: boolean | undefined,
  requestOptions: AdtRequestOptions | undefined,
): Promise<string> {
  const enabled = perCallOverride ?? config.checkBeforeWrite;
  if (!enabled || !source) return '';
  const requested = perCallOverride === true;
  // This note rides a success payload: under ARC1_MINIMAL_ERRORS, and on a multi-target route where
  // dispatch replaces SAP errors with classified codes, SAP and network text is withheld.
  const withhold = config.minimalErrors || !!config.targetId;
  const checkType = canonicalTablType(type.toUpperCase());
  if (!SYNTAX_CHECKABLE_TYPES.has(checkType)) {
    return requested ? syntaxCheckUnconfirmed(`${checkType} source is not syntax-checked before the write`) : '';
  }

  try {
    // A requested check reports "passed", so it asks SAP's answer to prove a check of this object: one
    // well-formed processed abapCheckRun report whose triggeringUri is the sent URI (SAP echoes it as
    // sent, live 7.54 and 7.58) and only E/W/I messages — the same proof as UIAD candidate checks.
    const result = await syntaxCheck(
      client.http,
      client.safety,
      objectUrl,
      { content: source, version: 'active', expectObjectReport: requested },
      requestOptions,
    );
    const errors = result.messages.filter((m) => m.severity === 'error');
    const warnings = result.messages.filter((m) => m.severity === 'warning');
    // Without that proof a requested check still lists the errors and warnings SAP sent, followed by
    // the reason it is not confirmed.
    const status = result.statusText && !withhold ? ` (${firstLine(result.statusText)})` : '';
    const unconfirmed = result.checked
      ? ''
      : syntaxCheckUnconfirmed(`SAP's answer does not confirm a check of this object${status}`);
    if (unconfirmed && (!requested || errors.length + warnings.length === 0)) return requested ? unconfirmed : '';
    if (errors.length === 0 && warnings.length === 0) {
      return requested ? 'Server syntax check passed (checkBeforeWrite=true): SAP reported no errors or warnings.' : '';
    }

    const parts: string[] = [];
    if (errors.length > 0) {
      const lines = errors.map((m) => `  Line ${m.line || '?'}${m.column ? `:${m.column}` : ''}: ${m.text}`).join('\n');
      parts.push(
        `Server syntax check errors (source was still written — activate to confirm whether these resolve once dependencies are in place):\n${lines}`,
      );
    }
    if (warnings.length > 0) {
      const lines = warnings.map((m) => `  Line ${m.line || '?'}: ${m.text}`).join('\n');
      parts.push(`Server syntax check warnings:\n${lines}`);
    }
    if (unconfirmed) parts.push(unconfirmed);
    return parts.join('\n\n');
  } catch (error) {
    if (error instanceof AdtResponseLimitError && error.endpointFamily === 'source-preview') throw error;
    if (!requested) return '';
    const detail =
      error instanceof AdtApiError
        ? withhold
          ? `SAP request failed (status ${error.statusCode})`
          : firstLine(error.message)
        : withhold
          ? 'request failed'
          : firstLine(error instanceof Error ? error.message : String(error));
    return syntaxCheckUnconfirmed(detail);
  }
}

/** The only SAPWrite actions whose handlers call the pre-write check. Some of their paths still skip
 *  it (CLAS include updates, metadata updates, local-class edit_method), so the per-call state, not
 *  this list, decides whether an outcome was reported. */
const PRE_WRITE_CHECK_ACTIONS = new Set(['update', 'edit_method', 'edit_unit', 'add_unit', 'edit_content']);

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
  const reason = PRE_WRITE_CHECK_ACTIONS.has(action)
    ? `this ${action} path does not run the pre-write check`
    : `the pre-write check does not run on ${action}`;
  const notice = `Server syntax check not run (checkBeforeWrite=true): ${reason}.`;
  return { ...result, content: [...result.content, { type: 'text', text: notice }] };
}

/** A timeout can arrive after SAP ran the check, so ARC-1 reports that it could not confirm it. */
function syntaxCheckUnconfirmed(detail: string): string {
  return `Server syntax check not confirmed (checkBeforeWrite=true): ${detail}. ARC-1 cannot confirm that SAP checked this source.`;
}

function firstLine(text: string): string {
  return text.split('\n')[0]!.slice(0, 200);
}
