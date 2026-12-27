/**
 * SAPWrite actions — update + delete.
 */

import {
  isTextElementObjectType,
  TEXT_ELEMENT_OBJECT_TYPES,
  TEXT_ELEMENT_PARTS,
  type TextElementPart,
} from '../../adt/client.js';
import { deleteObject, lockObject, safeUpdateClassInclude, safeUpdateSource, unlockObject } from '../../adt/crud.js';
import { getBadiEnhancementImplementation } from '../../adt/enhancement-impl.js';
import { AdtApiError } from '../../adt/errors.js';
import { type FmParameter, findFmHeader, spliceFmSignature } from '../../adt/fm-signature.js';
import type { AdtHttpClient } from '../../adt/http.js';
import { checkOperation, OperationType } from '../../adt/safety.js';
import { withActiveTextPoolForDelete } from '../../adt/text-elements.js';
import {
  buildCdsDeleteDependencyHint,
  buildCdsUpdateCrudHint,
  CDS_DEPENDENCY_SENSITIVE_TYPES,
  guardCdsSyntax,
} from '../cds-hints.js';
import { getCachedFeatures } from '../feature-cache.js';
import { resolveFmDescriptionLanguage } from '../function-parameter-language.js';
import { CLASS_WRITE_INCLUDES, canonicalTablType, classIncludeUrl } from '../object-types.js';
import { runPreWriteSyntaxCheck } from '../pre-write-syntax-check.js';
import { errorResult, type ToolResult, textResult } from '../shared.js';
import {
  assertClassMethodLayout,
  isMetadataWriteType,
  mergePreWriteWarnings,
  runPreWriteLint,
  runRapPreflightValidation,
  stripFmParamCommentBlock,
} from '../write-helpers.js';
import type { SapWriteContext } from './context.js';
import {
  checkPreviewCandidate,
  isDryRun,
  previewIncludeReplacement,
  previewReadOptions,
  readEditableForPreview,
  sourcePreviewResult,
} from './dry-run.js';
import { writeMetadataUpdate } from './metadata-update.js';

function isDeleteDependencyError(err: AdtApiError): boolean {
  const clean = AdtApiError.extractCleanMessage(err.responseBody ?? err.message).toLowerCase();
  const body = (err.responseBody ?? '').toLowerCase();
  const diagnostics = err.responseBody ? AdtApiError.extractDdicDiagnostics(err.responseBody) : [];

  if (diagnostics.some((diag) => diag.messageNumber === '039')) return true;

  return /could not be deleted|cannot be deleted|still in use|used by|dependent object|existing reference/.test(
    `${clean}\n${body}`,
  );
}

export async function writeActionUpdate(ctx: SapWriteContext): Promise<ToolResult> {
  const {
    client,
    args,
    config,
    type,
    name,
    source,
    hasSource,
    include,
    transport,
    lintOverride,
    preflightOverride,
    checkOverride,
    objectUrl,
    srcUrl,
    invalidateWrittenObject,
    enforcePackageForExistingObject,
  } = ctx;
  const expectedSourceHash = args.expectedSourceHash as string | undefined;
  const expectedResultHash = args.expectedResultHash as string | undefined;
  // A source preview reads like SAPRead; SKTD keeps its own report-style dry run behind the gate.
  const dryRun = isDryRun(args) && type !== 'SKTD';
  const existingPackage = dryRun ? undefined : await enforcePackageForExistingObject();

  // Keep CLAS local include writes ahead of the generic /source/main fallthrough.
  // If CLAS ever gains separate metadata-update handling, this branch must still
  // win whenever callers pass include=definitions|implementations|macros|testclasses.
  if (args.include !== undefined) {
    if (!include) {
      return errorResult(
        `Invalid CLAS include "${String(args.include)}". Valid values: ${CLASS_WRITE_INCLUDES.join(', ')}.`,
      );
    }
    if (type !== 'CLAS') {
      return errorResult('SAPWrite include is only supported for action="update" with type="CLAS".');
    }
    if (!hasSource) {
      return errorResult('"source" is required when updating a CLAS include.');
    }

    const includeUrl = classIncludeUrl(name, include);
    if (dryRun) return previewIncludeReplacement(ctx, include, includeUrl, source);
    // Auto-initialise the include if it doesn't exist yet. On a fresh class
    // the testclasses (CCAU) include is absent — a content PUT alone fails
    // with HTTP 500 "…CCAU does not have any inactive version". safeUpdateClassInclude
    // probes the include and POST-creates it (under the same lock) before the PUT.
    const { initialized } = await safeUpdateClassInclude(
      client.http,
      client.safety,
      objectUrl,
      classIncludeUrl(name, include),
      source,
      transport,
      getCachedFeatures()?.abapRelease,
      expectedSourceHash,
      expectedResultHash,
    );
    invalidateWrittenObject(type, name);
    const initNote = initialized ? ` (initialised the ${include} include first)` : '';
    return textResult(
      `Successfully updated ${type} ${name} include ${include}${initNote}. Active version remains unchanged until activation; read with SAPRead(version="inactive") to verify the draft.`,
    );
  }

  if (type === 'SKTD' || isMetadataWriteType(type)) {
    return writeMetadataUpdate(ctx, existingPackage);
  }

  assertClassMethodLayout(type, name, source, config);
  const previewSource = dryRun ? await readEditableForPreview(client, srcUrl, expectedSourceHash) : undefined;

  // RAP deterministic preflight validation
  const preflightWarnings = runRapPreflightValidation(
    source,
    type,
    name,
    getCachedFeatures(),
    config.systemType,
    preflightOverride,
  );
  if (preflightWarnings.blocked) return preflightWarnings.result!;

  // CDS pre-write validation: reject unsupported syntax early
  const cdsGuardUpdate = guardCdsSyntax(type, source, getCachedFeatures());
  if (cdsGuardUpdate) return cdsGuardUpdate;

  // FUNC-source sanitization: strip SAPGUI-style parameter comment blocks.
  // SAP rejects PUT-to-source/main with these blocks (HTTP 400 / FUNC_ADT028
  // "Parameter comment blocks are not allowed" — verified live a4h S/4HANA 2023,
  // issue #250). LLMs frequently emit them out of muscle memory because every
  // released FM has one. Strip and warn rather than fail.
  //
  // Issue #252: when `parameters` is supplied as a structured array, splice
  // it into the FM source as ABAP-source-based signature syntax. If `source`
  // is omitted entirely, read the existing source under the lock to preserve the
  // body. The structured clause replaces any existing signature region.
  let effectiveSource = source;
  let fmParamStripWarning: string | undefined;
  const parameters = args.parameters as FmParameter[] | undefined;
  const descriptionLanguage =
    type === 'FUNC' ? await resolveFmDescriptionLanguage(client, String(args.group ?? ''), parameters) : undefined;
  const needsCurrentFunctionSource = type === 'FUNC' && parameters !== undefined && !source.trim();
  const prepareFunctionSource = (baseSource: string): string => {
    if (parameters !== undefined) baseSource = spliceFmSignature(baseSource, name, parameters, descriptionLanguage);
    const stripped = stripFmParamCommentBlock(baseSource);
    if (stripped.wasStripped) {
      fmParamStripWarning =
        'Stripped *"…IMPORTING/EXPORTING…*" parameter comment blocks (SAP rejects them on PUT — pass `parameters` as a structured array instead).';
    }
    return stripped.source;
  };
  if (type === 'FUNC' && !needsCurrentFunctionSource) {
    // Only caller-supplied body text may be wrapped. A fetched source must contain the real FUNCTION envelope.
    const bodyOnly = parameters !== undefined && !findFmHeader(source);
    effectiveSource = prepareFunctionSource(bodyOnly ? `FUNCTION ${name}.\n${source}\nENDFUNCTION.\n` : source);
  }
  if (!needsCurrentFunctionSource && !effectiveSource.trim()) {
    return errorResult(`"source" is required for action="update" on ${type} ${name}; no write was made.`);
  }

  checkPreviewCandidate(args, effectiveSource);
  // Pre-write lint validation (uses sanitized source for FUNC)
  const lintWarnings = runPreWriteLint(effectiveSource, type, name, config, lintOverride);
  if (lintWarnings.blocked) return lintWarnings.result!;

  // Pre-write server-side syntax check (opt-in; never blocks — warnings only).
  let checkNotes = '';
  const checkSource = async (candidate: string, http = client.http): Promise<string> => {
    checkNotes = await runPreWriteSyntaxCheck(
      { http, safety: client.safety },
      type,
      candidate,
      objectUrl,
      config,
      checkOverride,
      dryRun ? previewReadOptions() : undefined,
      ctx.preWriteCheck,
    );
    return candidate;
  };
  // A signature-only FUNC edit derives its replacement from fresh bytes under the lock.
  // A failed read aborts; there is no empty-body fallback or unlocked source read.
  const replacement = needsCurrentFunctionSource
    ? (current: string, session: AdtHttpClient) => {
        const candidate = prepareFunctionSource(current);
        checkPreviewCandidate(args, candidate);
        return checkSource(candidate, session);
      }
    : await checkSource(effectiveSource);

  if (previewSource !== undefined) {
    const current = previewSource;
    const proposed = typeof replacement === 'function' ? await replacement(current, client.http) : replacement;
    const notes = mergePreWriteWarnings(
      preflightWarnings.warnings,
      lintWarnings.warnings,
      checkNotes,
      fmParamStripWarning,
    );
    return sourcePreviewResult({ type, name, current, proposed, notes, expectedResultHash });
  }

  // If safeUpdateSource throws (lock conflict, network error, etc.), checkNotes
  // is intentionally discarded — pre-check warnings only matter when the write succeeded.
  await safeUpdateSource(
    client.http,
    client.safety,
    objectUrl,
    srcUrl,
    replacement,
    transport,
    getCachedFeatures()?.abapRelease,
    expectedSourceHash,
    expectedResultHash,
  );
  invalidateWrittenObject(type, name);
  const msg = `Successfully updated ${type} ${name}.`;
  const cdsUpdateHint = type === 'DDLS' ? await buildCdsUpdateCrudHint(client, name, objectUrl) : undefined;
  const warnings = mergePreWriteWarnings(
    preflightWarnings.warnings,
    lintWarnings.warnings,
    checkNotes,
    cdsUpdateHint,
    fmParamStripWarning,
  );
  return warnings ? textResult(`${msg}\n\n${warnings}`) : textResult(msg);
}

export async function writeActionDelete(ctx: SapWriteContext): Promise<ToolResult> {
  if (ctx.includeProvided) {
    return errorResult(
      'SAPWrite delete operates on the whole object and does not support include=. ' +
        'Omit include= to delete the object, or use action="update" with include= to edit a local include.',
    );
  }
  const { client, type, name, transport, objectUrl, invalidateWrittenObject, enforcePackageForExistingObject } = ctx;
  checkOperation(client.safety, OperationType.Delete, 'DeleteObject');
  await enforcePackageForExistingObject();
  if (type === 'ENHO') {
    const stored = await getBadiEnhancementImplementation(client.http, client.safety, name);
    if (stored.technology !== 'BADI_IMPL') {
      return errorResult(
        `ENHO ${name} was not deleted: expected BADI_IMPL technology, got ${stored.technology || 'unknown'}. ` +
          'SAPWrite deletes only BAdI implementations.',
      );
    }
  }
  let deleteAttempted = false;

  // Lock, delete, unlock pattern (works for all types including SKTD) — auto-propagate lock corrNr if no explicit transport
  try {
    await client.http.withStatefulSession(async (session) => {
      const lock = await lockObject(session, client.safety, objectUrl, 'MODIFY', getCachedFeatures()?.abapRelease);
      const effectiveTransport = transport ?? (lock.corrNr || undefined);
      try {
        const deleteOwner = () => {
          deleteAttempted = true;
          return deleteObject(session, client.safety, objectUrl, lock.lockHandle, effectiveTransport);
        };
        if (type === 'PROG' || type === 'FUGR') {
          await withActiveTextPoolForDelete(session, client.safety, type, name, deleteOwner);
        } else {
          await deleteOwner();
        }
      } finally {
        try {
          await unlockObject(session, objectUrl, lock.lockHandle);
        } catch {
          // Object may already be deleted — unlock failure is expected
        }
      }
    });
  } catch (err) {
    // NW 7.50 can issue a lock handle for an absent DDLS, so LOCK alone is not
    // proof of existence. Confirm with a metadata read after the failed DELETE
    // before overriding generic 404 semantics. This also closes the race between
    // the package-gate metadata read and the mutation sequence.
    if (err instanceof AdtApiError && err.isNotFound && deleteAttempted) {
      try {
        await client.getObjectMetadata(objectUrl);
        err.resourceExistenceAfterDelete = 'exists';
      } catch (probeErr) {
        // Only a 404 from the follow-up probe establishes absence. Authorization,
        // transport, and server failures leave existence unknown and must not turn
        // the original DELETE response into a definite "object not found" claim.
        err.resourceExistenceAfterDelete =
          probeErr instanceof AdtApiError && probeErr.isNotFound ? 'absent' : 'unknown';
      }
    }
    if (err instanceof AdtApiError && CDS_DEPENDENCY_SENSITIVE_TYPES.has(canonicalTablType(type))) {
      const confirmedPostLockNotFound = Boolean(err.isNotFound && err.resourceExistenceAfterDelete === 'exists');
      const inconclusivePostLockNotFound = Boolean(err.isNotFound && err.resourceExistenceAfterDelete === 'unknown');
      const detectedDependency =
        isDeleteDependencyError(err) && (!err.isNotFound || confirmedPostLockNotFound || inconclusivePostLockNotFound);
      const inferredDdlsDependency = canonicalTablType(type) === 'DDLS' && confirmedPostLockNotFound;
      if (detectedDependency || inferredDdlsDependency) {
        const hint = await buildCdsDeleteDependencyHint(client, type, name, objectUrl);
        if (hint) {
          // Attach via extraHint so the LLM-facing formatter renders it after
          // DDIC diagnostics ("what happened → diagnostics → how to fix").
          // Mutating err.message would surface the hint before diagnostics and
          // leak into any other consumer of the same error instance.
          err.extraHint = hint;
        }
      }
    }
    throw err;
  }
  invalidateWrittenObject();
  return textResult(`Deleted ${type} ${name}.`);
}

/** Write one subobject of an object's textpool via the ADT textelements service (CLAS, PROG, FUGR).
 *  `textPart` selects it: symbols (`@MaxLength:NN` then `NNN=text`), selections (a report's
 *  selection texts, `P_PARAM=Label` per line), headings (`listHeader=`, `columnHeader_N=`).
 *  ARC-1 supports only symbols for classes. The client writes and requests text-pool activation.
 *  The client locks, reads, PUTs, reads back, unlocks, then activates; the package gate here checks
 *  the owning object's real package (ctx.objectUrl). Not an ABAP-source write → no lint. */
export async function writeActionEditTextSymbols(ctx: SapWriteContext): Promise<ToolResult> {
  const {
    args,
    client,
    type,
    name,
    source,
    hasSource,
    transport,
    enforcePackageForExistingObject,
    invalidateWrittenObject,
  } = ctx;
  if (!isTextElementObjectType(type)) {
    return errorResult(
      `action edit_text_symbols requires type=${TEXT_ELEMENT_OBJECT_TYPES.join('/')} — got "${type}".`,
    );
  }
  const requestedPart = (args.textPart as string | undefined) ?? 'symbols';
  if (!TEXT_ELEMENT_PARTS.includes(requestedPart as TextElementPart)) {
    return errorResult(`Invalid textPart "${requestedPart}" — valid values: ${TEXT_ELEMENT_PARTS.join(', ')}.`);
  }
  const part = requestedPart as TextElementPart;
  if (type === 'CLAS' && part !== 'symbols') {
    return errorResult(`Only symbols can be written for CLAS; ${part} is read-only in ARC-1.`);
  }
  if (!hasSource) {
    return errorResult(`source is required for edit_text_symbols — the ${part} body, e.g. ${TEXT_PART_EXAMPLE[part]}.`);
  }
  await enforcePackageForExistingObject();
  let result: Awaited<ReturnType<typeof client.writeTextElementPart>>;
  try {
    result = await client.writeTextElementPart(type, name, part, source, transport);
  } finally {
    // A successful PUT can leave a draft even if the subsequent activation fails.
    invalidateWrittenObject();
  }
  if (result.unchanged) {
    return textResult(`No changes: ${part} of ${type} ${name} are already empty and the text pool is active.`);
  }
  const state =
    result.state === 'active'
      ? 'SAP reports the text pool active.'
      : result.state === 'inactive'
        ? 'SAP still reports the text pool inactive.'
        : 'The final text-pool state could not be verified.';
  const ownerHint =
    type === 'PROG' && result.state === 'inactive'
      ? `\nIf ${name} has never been activated, use SAPActivate(type="PROG", name="${name}") to activate these texts.`
      : '';
  const incomplete = result.state === 'unknown' || (type !== 'PROG' && result.state === 'inactive');
  const recovery = incomplete
    ? '\nNo verified automatic repair is available. Check the pool in ADT or involve the user before another write.'
    : '';
  const message = `Updated ${part} of ${type} ${name}; text-pool activation requested. ${state}${result.changes}${ownerHint}${recovery}`;
  return incomplete ? errorResult(message) : textResult(message);
}

/** One-line body example per subobject, used in the missing-source error so the caller can retry
 *  without opening the docs. */
const TEXT_PART_EXAMPLE: Record<TextElementPart, string> = {
  symbols: '"@MaxLength:20\\n001=Label\\n" (one @MaxLength per symbol, blank-line separated)',
  selections: '"P_LGNUM=Warehouse\\nP_WRKST=Work center" (one PARAMETER/SELECT-OPTION per line)',
  headings: '"listHeader=My report\\ncolumnHeader_1=First column"',
};
