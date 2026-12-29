import type { AdtClient } from '../../adt/client.js';
import { AdtApiError, AdtSafetyError } from '../../adt/errors.js';
import { checkOperation, checkPackage, OperationType } from '../../adt/safety.js';
import {
  createServerDrivenObject,
  ensureServerDrivenSupport,
  serverDrivenObjectUrl,
  serverDrivenUnavailableMessage,
  updateServerDrivenObjectSource,
} from '../../adt/server-driven.js';
import {
  checkUiadSemantics,
  needsUiadPackageContext,
  parseUiadSource,
  type UiadValidation,
  uiadValidationSummary,
  validateUiadSource,
} from '../../adt/uiad.js';
import type { CachingLayer } from '../../cache/caching-layer.js';
import type { ServerConfig } from '../../server/types.js';
import { type CacheSecurityContext, invalidateInactiveList } from '../cache-security.js';
import { getCachedFeatures } from '../feature-cache.js';
import { errorResult, type ToolResult, toolJson } from '../shared.js';
import { enforceAllowedPackageForObjectUrl } from '../write-helpers.js';
import type { PreWriteCheckState } from './context.js';
import { resolveCreateTransport } from './create-transport.js';

/** UIAD is saved active and has a candidate-check protocol distinct from other SDOs. */
export async function writeUiad(
  client: AdtClient,
  action: 'create' | 'update',
  name: string,
  args: Record<string, unknown>,
  config: ServerConfig,
  cachingLayer: CachingLayer | undefined,
  cacheSecurity: CacheSecurityContext,
  preWriteCheck: PreWriteCheckState,
): Promise<ToolResult> {
  const create = action === 'create';
  checkOperation(client.safety, create ? OperationType.Create : OperationType.Update, 'WriteUIAD');
  const support = await ensureServerDrivenSupport(client.http, client.safety, 'UIAD');
  if (!support) return errorResult(serverDrivenUnavailableMessage('SAPWrite', 'UIAD'));
  const uri = serverDrivenObjectUrl('UIAD', name);
  const pkg = String(args.package ?? '$TMP');
  if (create) await checkPackage(client.safety, pkg, client.getPackageHierarchyResolver());
  else
    await enforceAllowedPackageForObjectUrl(client, uri, `Operations on UIAD '${name}'`, support.metadataContentType);

  const source = typeof args.source === 'string' ? args.source : '';
  if (!create && !source.trim()) return errorResult('SAPWrite update for UIAD requires source (complete AFF JSON).');
  let parsed: ReturnType<typeof parseUiadSource> | undefined;
  if (source.trim()) {
    try {
      parsed = parseUiadSource(source);
    } catch {
      return errorResult(
        'UIAD source must be a valid AFF JSON object (maximum 1 MiB, bounded nesting) with a supported header.abapLanguageVersion. No object was changed.',
      );
    }
  }
  let validation: UiadValidation = { schema: 'notRun', semantic: 'notRun', configuration: 'notRun', issues: [] };
  if (parsed) validation = await validateUiadSource(client.http, client.safety, uri, source, parsed.value, create);
  // The result's validation.semantic states SAP's candidate check, so checkBeforeWrite=true needs no notice.
  if (validation.check && args.checkBeforeWrite === true) preWriteCheck.reported = true;
  const manifest: {
    type: 'UIAD';
    name: string;
    action: string;
    metadata: 'notAttempted' | 'unknown' | 'created' | 'existing';
    source: 'notAttempted' | 'unknown' | 'saved';
    unlockFailed?: boolean;
  } = {
    type: 'UIAD',
    name,
    action,
    metadata: create ? 'notAttempted' : 'existing',
    source: 'notAttempted',
  };
  const response = (
    isError: boolean,
    status: string,
    message: string,
    detail?: Record<string, unknown>,
  ): ToolResult => ({
    ...(isError ? { isError: true } : {}),
    content: [
      {
        type: 'text',
        text: toolJson({
          status,
          message,
          ...manifest,
          validation: uiadValidationSummary(validation, config.minimalErrors),
          ...detail,
        }),
      },
    ],
  });
  if (validation.configuration === 'readonly')
    return response(
      true,
      'blocked',
      'SAP marks this UIAD read-only. For a deployment-generated descriptor, edit manifest.json and redeploy the app; use a separately created editable descriptor for independent tiles. No mutation was attempted.',
    );
  const recheck =
    create &&
    parsed &&
    (getCachedFeatures()?.abapRelease ?? config.abapRelease) === '816' &&
    needsUiadPackageContext(parsed, validation);
  if (validation.schema === 'failed' || (validation.semantic === 'failed' && !recheck))
    return response(
      true,
      'blocked',
      'UIAD candidate validation found errors. Correct the submitted source and try again. No mutation was attempted.',
    );

  let transport = args.transport as string | undefined;
  if (create && !transport && client.safety.multiTargetWrite?.enabled) {
    const resolved = await resolveCreateTransport(client, uri, pkg, true);
    if (resolved.error) return errorResult(resolved.error);
    transport = resolved.transport;
  }
  try {
    if (create) {
      manifest.metadata = 'unknown';
      await createServerDrivenObject(client.http, client.safety, 'UIAD', name, {
        package: pkg,
        description: String(args.description ?? name),
        transport,
        languageVersion: parsed?.languageVersion,
      });
      manifest.metadata = 'created';
      if (recheck) {
        // The first report cannot authorize a save. Even an unavailable second check stops here.
        validation = { ...validation, check: undefined, semantic: 'unavailable' };
        await enforceAllowedPackageForObjectUrl(
          client,
          uri,
          `Operations on UIAD '${name}'`,
          support.metadataContentType,
        );
        validation = { ...validation, ...(await checkUiadSemantics(client.http, client.safety, uri, source)) };
        if (validation.semantic !== 'passed')
          return response(
            true,
            'failed',
            'SAP did not confirm the UI5 reference after metadata creation. No source was written. Read the retained UIAD before updating or deleting it.',
          );
      }
    }
    if (parsed) {
      await updateServerDrivenObjectSource(client.http, client.safety, 'UIAD', name, source, {
        transport,
        onSourceWrite: (state) => {
          manifest.source = state === 'attempted' ? 'unknown' : 'saved';
        },
        onUnlockFailure: () => {
          manifest.unlockFailed = true;
        },
      });
    }
    return response(
      false,
      create ? 'created' : 'updated',
      parsed
        ? 'UIAD source saved. See validation for warnings or unavailable preflight checks.'
        : 'UIAD metadata created without source validation. Read the object and supply its complete AFF JSON to finish it.',
    );
  } catch (error) {
    if (error instanceof AdtSafetyError && error.creationOutcome) {
      manifest.metadata = error.creationOutcome === 'confirmed' ? 'created' : 'unknown';
      return response(true, 'failed', error.message);
    }
    const failure =
      config.minimalErrors || (error instanceof AdtApiError && [401, 403].includes(error.statusCode))
        ? 'SAP rejected or could not confirm the operation.'
        : error instanceof AdtApiError
          ? error.responseBody
            ? AdtApiError.extractCleanMessage(error.responseBody).slice(0, 1500)
            : `SAP request failed (HTTP ${error.statusCode}).`
          : 'The operation could not be confirmed. Check the server logs for the original failure.';
    const recovery =
      manifest.source === 'saved'
        ? 'SAP confirmed the source save, but cleanup failed. Inspect the object and lock state before further edits.'
        : manifest.metadata === 'created'
          ? 'Metadata creation was confirmed. Read the retained UIAD before repairing it with update or explicitly deleting it.'
          : manifest.metadata === 'unknown'
            ? 'Metadata creation outcome is unknown. Read the UIAD to establish whether it exists before retrying create.'
            : 'The update failed. Read the existing UIAD to establish its current source state before retrying.';
    return response(
      true,
      'failed',
      recovery + (manifest.unlockFailed ? ' Unlock failed; a SAP lock may remain.' : ''),
      {
        failure,
        ...(error instanceof AdtApiError ? { httpStatus: error.statusCode } : {}),
      },
    );
  } finally {
    if (manifest.metadata === 'created' || manifest.metadata === 'unknown' || manifest.source !== 'notAttempted') {
      cachingLayer?.invalidate('UIAD', name, 'all');
      invalidateInactiveList(cachingLayer, client, cacheSecurity);
    }
  }
}
