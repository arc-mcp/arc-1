/**
 * SAPActivate handler — activate single/batch objects, CDS activation ordering, message
 * formatting.
 */

import type { AdtClient } from '../adt/client.js';
import {
  type ActivationResult,
  activate,
  activateBatch,
  publishServiceBinding,
  unpublishServiceBinding,
} from '../adt/devtools.js';
import { AdtError, AdtSafetyError } from '../adt/errors.js';
import {
  ensureServerDrivenSupport,
  getServerDrivenObject,
  isServerDrivenObjectType,
  serverDrivenUnavailableMessage,
} from '../adt/server-driven.js';
import { getTableSettings, tableSettingsParentUrl, tableSettingsUrl } from '../adt/table-settings.js';
import { assertTextElementsService } from '../adt/text-elements.js';
import type { CachingLayer } from '../cache/caching-layer.js';
import { activationDetailMatchesObject } from './activation-results.js';
import { type CacheSecurityContext, invalidateInactiveList } from './cache-security.js';
import { buildCdsActivationDependencyHint } from './cds-hints.js';
import { isTablesEndpointAvailable } from './feature-cache.js';
import { includeActivationUrl, resolveIncludeGroupForMutation } from './include-group.js';
import {
  functionGroupIncludeObjectUrl,
  KNOWN_BASE_TYPES,
  normalizeObjectType,
  objectUrlForType,
} from './object-types.js';
import { inspectServiceBindingPublishFailure } from './publish-failure.js';
import { errorResult, type ToolResult, textResult } from './shared.js';
import { activationTextsForObject, tablActivationDiagnostic } from './tabl-activation-diagnostics.js';
import {
  enforceAllowedPackageForObjectUrl,
  inactiveSyntaxDiagnostic,
  SERVICEBINDING_V2_ACCEPT,
} from './write-helpers.js';

// ─── SAPActivate Handler ─────────────────────────────────────────────

/** Source-text object types whose active /source/main equals the inactive draft byte-for-byte
 *  after activation, so the draft can be promoted into the active cache slot. DDIC/server-driven
 *  and binding (SRVB) types are excluded — they round-trip differently and best-effort capture
 *  would just fall back to plain invalidation anyway. */
const ACTIVATE_PROMOTE_TYPES = new Set([
  'CLAS',
  'INTF',
  'PROG',
  'INCL',
  'FUNC',
  'DDLS',
  'DCLS',
  'BDEF',
  'SRVD',
  'DDLX',
]);

/** Best-effort: read the inactive draft (the about-to-be-active content) BEFORE activation, so it
 *  can be promoted into the active cache after success. Reading the stable draft now — rather than
 *  the post-activation active version — sidesteps the backend read-after-activate consistency lag.
 *  Returns undefined on any failure or empty body (caller then falls back to plain invalidation). */
async function captureDraftForPromotion(
  client: AdtClient,
  type: string,
  objectUrl: string,
): Promise<string | undefined> {
  if (!ACTIVATE_PROMOTE_TYPES.has(type)) return undefined;
  try {
    const { source } = await client.getSourceAtObjectUrl(objectUrl, { version: 'inactive' });
    return typeof source === 'string' && source.trim() !== '' ? source : undefined;
  } catch {
    return undefined;
  }
}

/** Update the cache after a successful activation: promote the captured draft into the active slot
 *  when available, otherwise drop stale entries. Either way mark the object freshly-activated so the
 *  next read isn't masked by the backend's read-after-activate lag (stale active source / sticky
 *  "unactivated draft" note).
 *
 *  The freshness guard + note-suppression are keyed by object (not by user) and the promoted body is
 *  served without SAP revalidation, so they must NOT be shared across identities — a PP reader would
 *  otherwise get another identity's promoted body without SAP's authorization check, or have their
 *  own draft note hidden. Whenever principal propagation is enabled (including API-key calls on the
 *  shared client) activations fall back to plain invalidation. The lag-defeating promotion applies to
 *  single-identity servers (stdio / shared service user / bearer token), which is how the bug
 *  reproduces. */
function applyActivationToCache(
  cachingLayer: CachingLayer | undefined,
  type: string,
  name: string,
  draft: string | undefined,
  multiIdentity: boolean,
): void {
  if (!cachingLayer) return;
  if (multiIdentity) {
    cachingLayer.invalidate(type, name, 'all');
    return;
  }
  if (draft === undefined) cachingLayer.invalidate(type, name, 'all');
  cachingLayer.markActivated(type, name, draft);
}

function textPoolActivationHint(name: string): string {
  return `\nIf ${name} has never been activated, use SAPActivate(type="PROG", name="${name}") to activate its texts.`;
}

function supportsActivationType(type: string): boolean {
  // An omitted type deliberately uses the legacy program route. SHLP only has a metadata reader.
  return type === '' || (type !== 'SHLP' && (KNOWN_BASE_TYPES.has(type) || isServerDrivenObjectType(type)));
}

export async function handleSAPActivate(
  client: AdtClient,
  args: Record<string, unknown>,
  cachingLayer: CachingLayer | undefined,
  cacheSecurity: CacheSecurityContext,
  ppEnabled: boolean,
  minimalErrors = false,
): Promise<ToolResult> {
  const action = String(args.action ?? 'activate');
  const name = String(args.name ?? '');
  const version = String(args.version ?? '0001');
  const explicitServiceType = args.service_type as string | undefined;

  // Resolve the OData service type for publish/unpublish endpoints.
  // Explicit service_type parameter takes precedence; otherwise auto-detect from SRVB metadata.
  async function resolveServiceType(): Promise<'odatav2' | 'odatav4'> {
    if (explicitServiceType === 'odatav4' || explicitServiceType === 'odatav2') return explicitServiceType;
    try {
      const { source: srvbJson } = await client.getSrvb(name);
      const srvb = JSON.parse(srvbJson);
      if (srvb.odataVersion === 'V4') return 'odatav4';
    } catch {
      // If readback fails, fall back to odatav2 (legacy default)
    }
    return 'odatav2';
  }

  // Publish service binding
  if (action === 'publish_srvb') {
    if (!name) {
      return errorResult('Missing required "name" parameter for publish_srvb action.');
    }
    await enforceAllowedPackageForObjectUrl(
      client,
      objectUrlForType('SRVB', name),
      `Publish of service binding '${name}'`,
      SERVICEBINDING_V2_ACCEPT,
    );
    const serviceType = await resolveServiceType();
    const result = await publishServiceBinding(client.http, client.safety, name, version, serviceType);
    if (result.severity === 'ERROR') {
      const inspected = await inspectServiceBindingPublishFailure(client, name, version, serviceType, result);
      if (inspected) return inspected;
      return errorResult(
        `Failed to publish service binding ${name}: ${result.shortText}${result.longText ? ` — ${result.longText}` : ''}`,
      );
    }
    let srvbInfo: string;
    try {
      srvbInfo = (await client.getSrvb(name)).source;
    } catch {
      if (result.severity === 'UNKNOWN') {
        return errorResult(
          `Publish response for ${name} could not be parsed and readback failed — use SAPRead to verify publish status.`,
        );
      }
      return textResult(
        `Successfully published service binding ${name} (readback of binding metadata failed — use SAPRead to verify)`,
      );
    }
    // Verify the published flag from the SRVB readback
    try {
      const srvbData = JSON.parse(srvbInfo);
      if (srvbData.published === false) {
        return errorResult(
          `Publish of service binding ${name} may have failed — binding is still unpublished.\n\n${srvbInfo}`,
        );
      }
    } catch {
      // If we can't parse the readback JSON, fall through — better to return what we have
    }
    if (result.severity === 'UNKNOWN') {
      return textResult(
        `Publish request for ${name} completed but response could not be fully parsed. Verify status below:\n\n${srvbInfo}`,
      );
    }
    return textResult(`Successfully published service binding ${name}.\n\n${srvbInfo}`);
  }

  // Unpublish service binding
  if (action === 'unpublish_srvb') {
    if (!name) {
      return errorResult('Missing required "name" parameter for unpublish_srvb action.');
    }
    await enforceAllowedPackageForObjectUrl(
      client,
      objectUrlForType('SRVB', name),
      `Unpublish of service binding '${name}'`,
      SERVICEBINDING_V2_ACCEPT,
    );
    const serviceType = await resolveServiceType();
    const result = await unpublishServiceBinding(client.http, client.safety, name, version, serviceType);
    if (result.severity === 'ERROR') {
      return errorResult(
        `Failed to unpublish service binding ${name}: ${result.shortText}${result.longText ? ` — ${result.longText}` : ''}`,
      );
    }
    let srvbInfo: string | undefined;
    try {
      srvbInfo = (await client.getSrvb(name)).source;
    } catch {
      // Readback failed — fall through with what we have
    }
    // Verify the published flag from the SRVB readback
    if (srvbInfo) {
      try {
        const srvbData = JSON.parse(srvbInfo);
        if (srvbData.published === true) {
          return errorResult(
            `Unpublish of service binding ${name} may have failed — binding is still published.\n\n${srvbInfo}`,
          );
        }
      } catch {
        // If we can't parse the readback JSON, fall through
      }
    }
    if (result.severity === 'UNKNOWN') {
      return textResult(
        `Unpublish request for ${name} completed but response could not be fully parsed.${srvbInfo ? ` Verify status below:\n\n${srvbInfo}` : ' Use SAPRead to verify status.'}`,
      );
    }
    return textResult(`Successfully unpublished service binding ${name}.${srvbInfo ? `\n\n${srvbInfo}` : ''}`);
  }

  // Batch activation: multiple objects at once (for RAP stacks etc.)
  const type = normalizeObjectType(String(args.type ?? ''));
  const preaudit = args.preaudit !== undefined ? Boolean(args.preaudit) : undefined;
  // Pinned routes keep SAP's preaudit prompt, so activation cannot widen past the requested objects.
  // Internal exact-URI text-pool activation (text-elements.ts) uses preaudit=false and is not reachable here.
  if (preaudit === false && client.safety.multiTargetWrite)
    throw new AdtSafetyError('Multi-target activation requires preaudit.');
  const activateOpts = preaudit !== undefined ? { preaudit } : undefined;
  // Post-activation cache promotion + freshness guard are object-keyed (not user-keyed); disable
  // them whenever several SAP identities share the cache (PP on). See applyActivationToCache.
  const multiIdentity = cacheSecurity.isPerUserClient || ppEnabled;

  if (args.objects && Array.isArray(args.objects)) {
    const requestedObjects = (args.objects as Array<Record<string, unknown>>).map((object) => ({
      type: normalizeObjectType(String(object.type ?? type)),
      name: String(object.name ?? ''),
      group: object.group,
    }));
    const unsupported = requestedObjects.find((object) => !supportsActivationType(object.type));
    if (unsupported) return errorResult(`SAPActivate does not support object type "${unsupported.type}".`);

    // Gate availability once per distinct server-driven type before resolving batch URLs.
    const batchSdoTypes = new Set(requestedObjects.map((object) => object.type).filter(isServerDrivenObjectType));
    if (batchSdoTypes.has('UIPG')) {
      return errorResult('UIPG requires single-object SAPActivate. Pass "type" and "name" instead of "objects".');
    }
    if (batchSdoTypes.has('UIST')) {
      return errorResult('Activate a launchpad space template with SAPActivate(type="UIST", name=...) on its own.');
    }
    const metadataTypes = new Map<string, string>();
    for (const sdoType of batchSdoTypes) {
      const support = await ensureServerDrivenSupport(client.http, client.safety, sdoType);
      if (!support) {
        return errorResult(serverDrivenUnavailableMessage('SAPActivate', sdoType));
      }
      metadataTypes.set(sdoType, support.metadataContentType);
    }
    // Resolve URLs sequentially. For TABL we await the URL resolver so DDIC
    // structures (which live at /sap/bc/adt/ddic/structures/) are addressed
    // correctly; the resolver short-circuits on its in-memory cache.
    // For FUNC the URL needs the parent function-group baked into the path
    // (issue #250); each batch entry must carry `group` or be auto-resolvable
    // by name.
    const objects = await Promise.all(
      requestedObjects.map(async ({ type: objType, name: objName, group: objGroup }) => {
        if (objType === 'REPT') assertTextElementsService(client.http, 'PROG');
        let url: string;
        if (objType === 'TABL/DTT') {
          url = await settingsActivationUrl(client, objName);
        } else if (objType === 'TABL') {
          // Use the write-path resolver: refuses TABL/DT activation on systems
          // that don't expose /sap/bc/adt/ddic/tables/ (NW 7.50/7.51), where
          // activate would hit the wrong endpoint. See issue #285.
          url = await client.resolveTablObjectUrlForWrite(objName, {
            tablesEndpointAvailable: isTablesEndpointAvailable(),
          });
        } else if (objType === 'FUNC') {
          let group = String(objGroup ?? args.group ?? '').trim();
          if (!group) {
            const resolved = cachingLayer
              ? await cachingLayer.resolveFuncGroup(client, objName)
              : await client.resolveFunctionGroup(objName);
            if (!resolved) {
              throw new Error(
                `Cannot resolve function group for FM "${objName}" in batch activate. Provide "group" on each FUNC entry.`,
              );
            }
            group = resolved;
          }
          const groupLc = encodeURIComponent(group.toLowerCase());
          url = `/sap/bc/adt/functions/groups/${groupLc}/fmodules/${encodeURIComponent(objName.toLowerCase())}`;
        } else if (objType === 'INCL') {
          // Omitted group: resolve from the include (fail-closed); a standalone include keeps the flat URL.
          const group = await resolveIncludeGroupForMutation(client, objName, objGroup ?? args.group);
          url = group ? functionGroupIncludeObjectUrl(group, objName) : objectUrlForType(objType, objName);
        } else {
          url = objectUrlForType(objType, objName);
        }
        return { type: objType, name: objName, url };
      }),
    );

    // Enforce the allowedPackages ceiling against each object's REAL package before
    // activating ANY of them — one out-of-allowlist object aborts the whole batch
    // (no partial activation). Fail-closed; no-op when unrestricted. (security audit 2026-06)
    for (const o of objects) {
      await enforceAllowedPackageForObjectUrl(
        client,
        o.type === 'TABL/DTT' ? tableSettingsParentUrl(o.name) : o.url,
        `Activation of ${o.type} '${o.name}'`,
        metadataTypes.get(o.type),
        { includeGroupHint: true },
      );
    }

    // Capture each object's inactive draft before the batch flips them to active.
    const drafts =
      cachingLayer && !multiIdentity
        ? await Promise.all(objects.map((o) => captureDraftForPromotion(client, o.type, o.url)))
        : [];

    const refs = await Promise.all(
      objects.map(async (o) => ({
        name: o.name,
        url: o.type === 'INCL' ? await includeActivationUrl(client, o.url) : o.url,
      })),
    );
    const result = await activateBatch(client.http, client.safety, refs, activateOpts);
    await verifySettingsActivation(client, objects, result);
    await verifyIndexActivation(client, objects, result);
    const names = objects.map((o) => o.name).join(', ');
    const batchStatuses = buildBatchActivationStatuses(objects, result);
    const statusDetails = formatBatchActivationStatuses(batchStatuses);
    const globalMessages = formatActivationMessages({
      ...result,
      details: result.details.filter(
        (detail) => !objects.some((object) => activationDetailMatchesObject(detail.uri, object.url)),
      ),
      // Exclude assigned details before the global formatter sees only the unmatched subset.
      messages: result.messages.filter((message) => !result.details.some((detail) => detail.text === message)),
    });

    if (result.success) {
      for (const [i, object] of objects.entries()) {
        applyActivationToCache(cachingLayer, object.type, object.name, drafts[i], multiIdentity);
      }
      invalidateInactiveList(cachingLayer, client, cacheSecurity);
      const textPools = objects.filter((o) => o.type === 'REPT');
      const summary =
        textPools.length > 0 || result.notExecuted ? 'Activation request completed for' : 'Successfully activated';
      const hints = textPools.map((o) => textPoolActivationHint(o.name)).join('');
      return textResult(`${summary} ${objects.length} objects: ${names}.${statusDetails}${globalMessages}${hints}`);
    }
    // On batch failure enrich with per-object inactive-version syntax errors —
    // only for objects whose activation returned no error details, to avoid duplicating messages.
    // TABL always runs the check on its resolved URL: its activation errors omit the field and line.
    // Each TABL is de-duplicated only against its own activation details. Minimal errors skip it.
    const tablDiagnostics = !minimalErrors;
    const objectsNeedingSyntaxCheck = objects.filter((o, i) =>
      o.type === 'TABL' ? tablDiagnostics : batchStatuses[i].status !== 'error',
    );
    const diagnostics = await Promise.all(
      objectsNeedingSyntaxCheck.map((o) =>
        o.type === 'TABL'
          ? tablActivationDiagnostic(client, o.url, activationTextsForObject(result, o.url))
          : inactiveSyntaxDiagnostic(client, o.type, o.name),
      ),
    );
    const combinedDiag = diagnostics
      .map((d, i) => (d ? `\n[${objectsNeedingSyntaxCheck[i].name}]${d}` : ''))
      .filter(Boolean)
      .join('');
    return errorResult(`Batch activation failed for: ${names}.${statusDetails}${globalMessages}${combinedDiag}`);
  }

  // Single activation (existing behavior). For TABL we use the write-path
  // resolver so transparent-table activations on NW 7.50/7.51 are refused
  // with the SE11 hint instead of silently activating against /structures/
  // (which would not even be the right object). See issue #285.
  // For FUNC the URL needs the parent function group baked into the path
  // (issue #250) — `objectBasePath('FUNC')` deliberately throws so generic
  // builders fail loudly. Auto-resolve the group when omitted.
  if (!supportsActivationType(type)) return errorResult(`SAPActivate does not support object type "${type}".`);
  let objectUrl: string;
  let metadataType: string | undefined;
  if (type === 'REPT') assertTextElementsService(client.http, 'PROG');
  if (type === 'TABL/DTT') {
    objectUrl = await settingsActivationUrl(client, name);
  } else if (type === 'TABL') {
    try {
      objectUrl = await client.resolveTablObjectUrlForWrite(name, {
        tablesEndpointAvailable: isTablesEndpointAvailable(),
      });
    } catch (resolveErr) {
      if (resolveErr instanceof AdtSafetyError) {
        return errorResult(resolveErr.message);
      }
      throw resolveErr;
    }
  } else if (type === 'FUNC') {
    let group = String(args.group ?? '').trim();
    if (!group) {
      const resolved = cachingLayer
        ? await cachingLayer.resolveFuncGroup(client, name)
        : await client.resolveFunctionGroup(name);
      if (!resolved) {
        return errorResult(`Cannot resolve function group for FM "${name}". Provide the "group" parameter explicitly.`);
      }
      group = resolved;
    }
    const groupLc = encodeURIComponent(group.toLowerCase());
    objectUrl = `/sap/bc/adt/functions/groups/${groupLc}/fmodules/${encodeURIComponent(name.toLowerCase())}`;
  } else if (type === 'INCL') {
    // A function-group structural include must be activated through its FUGR
    // URI. Activating the standalone /programs/includes/ alias fails on NW
    // 7.50 ("Select a master program"), while activating the FUGR container
    // can report success without promoting the include on SAP_BASIS 7.58.
    // The structural URI is portable across both releases. Omitted group: resolve it from the
    // include (fail-closed); a standalone include falls back to the generic path.
    const group = await resolveIncludeGroupForMutation(client, name, args.group);
    objectUrl = group ? functionGroupIncludeObjectUrl(group, name) : objectUrlForType(type, name);
  } else if (isServerDrivenObjectType(type)) {
    // A registered path does not prove the target supports activation for this type.
    const support = await ensureServerDrivenSupport(client.http, client.safety, type);
    if (!support) {
      return errorResult(serverDrivenUnavailableMessage('SAPActivate', type));
    }
    metadataType = support.metadataContentType;
    objectUrl = objectUrlForType(type, name);
  } else {
    objectUrl = objectUrlForType(type, name);
  }

  // Enforce the allowedPackages ceiling against the object's REAL package before
  // activating — activation is a write-class state change (inactive draft → active
  // runtime version) and must honor the same package boundary as create/update/delete.
  // Fail-closed; no-op when allowedPackages is unrestricted. (security audit 2026-06)
  // SDO metadata only renders its packageRef under the blues Accept — thread it for SDO types.
  await enforceAllowedPackageForObjectUrl(
    client,
    type === 'TABL/DTT' ? tableSettingsParentUrl(name) : objectUrl,
    `Activation of ${type} '${name}'`,
    metadataType,
    { includeGroupHint: true },
  );

  // Capture the inactive draft before activation flips it to active (see captureDraftForPromotion).
  const draft = cachingLayer && !multiIdentity ? await captureDraftForPromotion(client, type, objectUrl) : undefined;

  const activationUrl = type === 'INCL' ? await includeActivationUrl(client, objectUrl) : objectUrl;
  const result = await activate(client.http, client.safety, activationUrl, { ...activateOpts, name });
  await verifySettingsActivation(client, [{ type, name, url: objectUrl }], result);
  await verifyIndexActivation(client, [{ type, name, url: objectUrl }], result);

  if (result.success) {
    applyActivationToCache(cachingLayer, type, name, draft, multiIdentity);
    invalidateInactiveList(cachingLayer, client, cacheSecurity);
    if (type === 'REPT') {
      return textResult(
        `Text-pool activation requested for ${name}.${formatActivationMessages(result)}${textPoolActivationHint(name)}`,
      );
    }
    const summary = result.notExecuted ? 'Activation request completed for' : 'Successfully activated';
    return textResult(`${summary} ${type} ${name}.${formatActivationMessages(result)}`);
  }
  // On failure, try to enrich with the actual compiler errors from the inactive version —
  // especially useful when SAP returned <ioc:inactiveObjects> with no <msg> detail.
  // Skip when activation already returned error details to avoid duplicating the same messages.
  const hasActivationErrors = result.details.some((d) => d.severity === 'error');
  // TABL activation errors omit the field and line, so its draft check runs even after errors,
  // on the resolved /tables/ or /structures/ URL (the generic URL 404s for structures).
  // Minimal errors hide SAP diagnostics, so the extra TABL check is skipped there. Preaudit can
  // add other objects to the response; only this object's own details may de-duplicate.
  const syntaxDetail =
    type === 'TABL'
      ? minimalErrors
        ? ''
        : await tablActivationDiagnostic(client, objectUrl, activationTextsForObject(result, objectUrl))
      : hasActivationErrors
        ? ''
        : await inactiveSyntaxDiagnostic(client, type, name);
  let activationError = `Activation failed for ${type} ${name}.\n${formatActivationMessages(result)}${syntaxDetail}`;
  if (type === 'DDLS') {
    activationError += `\n\n${await buildCdsActivationDependencyHint(client, name, objectUrl)}`;
  }
  return errorResult(activationError);
}

/** Format activation result messages with structured detail (line numbers, URIs) when available */
function formatActivationMessages(result: ActivationResult): string {
  const errors = result.details.filter((d) => d.severity === 'error');
  const warnings = result.details.filter((d) => d.severity === 'warning');

  const parts: string[] = [];

  if (errors.length > 0) {
    const formatted = errors.map((e) => {
      const prefix = e.line ? `[line ${e.line}] ` : '';
      const suffix = e.uri ? ` (${e.uri})` : '';
      return `- ${prefix}${e.text}${suffix}`;
    });
    parts.push(`Errors:\n${formatted.join('\n')}`);
  }

  if (warnings.length > 0) {
    const formatted = warnings.map((w) => {
      const prefix = w.line ? `[line ${w.line}] ` : '';
      return `- ${prefix}${w.text}`;
    });
    parts.push(`Warnings:\n${formatted.join('\n')}`);
  }

  // Retain info details and flat-only messages even alongside errors/warnings. Structured
  // details already rendered above must not be repeated in the flat fallback.
  const otherMessages = [
    ...new Set([
      ...result.details.filter((detail) => detail.severity === 'info').map((detail) => detail.text),
      ...result.messages.filter((message) => !result.details.some((detail) => detail.text === message)),
    ]),
  ];
  if (otherMessages.length > 0) parts.push(`Messages: ${otherMessages.join('; ')}`);

  return parts.length > 0 ? `\n${parts.join('\n')}` : '';
}

export interface BatchActivationObject {
  type: string;
  name: string;
  url: string;
}

interface BatchActivationObjectStatus {
  type: string;
  name: string;
  status: 'active' | 'requested' | 'warning' | 'error' | 'unknown';
  messages: string[];
}

export function buildBatchActivationStatuses(
  objects: BatchActivationObject[],
  result: ActivationResult,
): BatchActivationObjectStatus[] {
  return objects.map((obj) => {
    const details = result.details.filter((detail) => activationDetailMatchesObject(detail.uri, obj.url));
    const messages = details.map(
      (detail) => `${detail.line ? `[line ${detail.line}] ` : ''}${detail.text}${detail.uri ? ` (${detail.uri})` : ''}`,
    );
    return {
      type: obj.type,
      name: obj.name,
      status: details.some((detail) => detail.severity === 'error')
        ? 'error'
        : !result.success
          ? 'unknown'
          : details.some((detail) => detail.severity === 'warning')
            ? 'warning'
            : obj.type === 'REPT' || result.notExecuted
              ? 'requested'
              : 'active',
      messages,
    };
  });
}

export function formatBatchActivationStatuses(statuses: BatchActivationObjectStatus[]): string {
  if (statuses.length === 0) return '';
  const lines = statuses.flatMap(({ name, type, status, messages }) => {
    const label = `- ${name} (${type}): ${status}`;
    return messages.length ? messages.map((message) => `${label} — ${message}`) : [label];
  });
  return `\n${lines.join('\n')}`;
}

/** New technical settings activate through the table; BTP can otherwise return warnings only. */
async function settingsActivationUrl(client: AdtClient, name: string): Promise<string> {
  if ((await getTableSettings(client.http, client.safety, name)).version === 'new') {
    throw new AdtError(
      `New technical settings require the table's first activation: use SAPActivate(type="TABL", name="${name}").`,
    );
  }
  return tableSettingsUrl(name);
}

async function verifySettingsActivation(
  client: AdtClient,
  objects: Array<{ type: string; name: string; url: string }>,
  result: ActivationResult,
): Promise<void> {
  for (const object of objects.filter((o) => o.type === 'TABL/DTT')) {
    if (result.details.some((d) => d.severity === 'error' && activationDetailMatchesObject(d.uri, object.url)))
      continue;
    let message: string;
    try {
      const settings = await getTableSettings(client.http, client.safety, object.name);
      if (settings.version === 'active') continue;
      message = `Technical settings still report ${settings.version} after activation.`;
    } catch {
      message = 'The technical settings state could not be verified after activation. Read it before retrying.';
    }
    result.success = false;
    result.details.push({ severity: 'error', text: message, uri: object.url });
  }
}

// 758 can return only a warning when unique-index creation fails in the database.
async function verifyIndexActivation(
  client: AdtClient,
  objects: Array<{ type: string; name: string; url: string }>,
  result: ActivationResult,
): Promise<void> {
  for (const object of objects.filter((item) => item.type === 'TABL/DTI')) {
    const relevant = result.details.filter(
      (detail) => !detail.uri || activationDetailMatchesObject(detail.uri, object.url),
    );
    if (relevant.some((detail) => detail.severity === 'error')) continue;
    let message: string;
    if (relevant.some((detail) => detail.severity === 'warning')) {
      message =
        'Index activation returned warnings; database state is unverified. The index may already be active. Inspect it in ADT before retrying.';
    } else {
      try {
        const metadata = await getServerDrivenObject(client.http, client.safety, 'TABL/DTI', object.name);
        if (metadata.version === 'active') continue;
        message = `Index still reports ${metadata.version || 'unknown state'} after activation.`;
      } catch {
        message =
          'Index state could not be verified after activation. Read it before retrying; the index may already be active.';
      }
    }
    result.success = false;
    result.details.push({ severity: 'error', text: message, uri: object.url });
  }
}
