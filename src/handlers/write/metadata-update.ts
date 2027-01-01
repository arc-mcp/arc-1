/** Full XML replacements must merge the current metadata under the SAP lock. */
import type { AdtClient } from '../../adt/client.js';
import { lockObject, unlockObject, updateObject } from '../../adt/crud.js';
import {
  formatKtdWriteReport,
  type KtdShortText,
  type KtdWriteReport,
  type MessageClassMessage,
  rewriteKtdDocument,
  rewriteServiceBindingXml,
} from '../../adt/ddic-xml.js';
import { checkOperation, OperationType } from '../../adt/safety.js';
import { parseServiceBindingInfo } from '../../adt/service-info.js';
import { logger } from '../../server/logger.js';
import { getCachedFeatures } from '../feature-cache.js';
import { type ToolResult, textResult } from '../shared.js';
import {
  buildCreateXml,
  getMetadataWriteProperties,
  mergeMetadataWriteProperties,
  resolveWriteSystemType,
  SERVICEBINDING_V2_ACCEPT,
  vendorContentTypeForType,
} from '../write-helpers.js';
import type { SapWriteContext } from './context.js';
import { verifySavedMessages } from './message-class.js';

export async function writeMetadataUpdate(ctx: SapWriteContext, existingPackage?: string): Promise<ToolResult> {
  const { client, args, config, type, name, objectUrl, transport, invalidateWrittenObject } = ctx;
  const language = args.language as string | undefined;
  const dryRun = type === 'SKTD' && args.dryRun === true;
  const prepare = async (current: AdtClient) => {
    if (type === 'SKTD') {
      // Omit version: the editable envelope includes pending node changes. An
      // explicit active read would revert them on the next update (2026-09-02).
      const { source: envelope } = await current.getKtd(name);
      const report: KtdWriteReport = { proseHeadings: [] };
      const body = rewriteKtdDocument(
        envelope,
        ctx.hasSource ? ctx.source : undefined,
        args.shortTexts as KtdShortText[] | undefined,
        report,
      );
      const summary = formatKtdWriteReport(envelope, body, report, dryRun);
      return {
        body,
        result: textResult(
          `${dryRun ? `Dry run for ${type} ${name} — nothing was written.` : `Successfully updated ${type} ${name}.`}\n${summary}`,
        ),
      };
    }
    if (type === 'SRVB') {
      checkOperation(current.safety, OperationType.Read, 'GetSRVB');
      const { body: stored } = await current.http.get(objectUrl, { Accept: SERVICEBINDING_V2_ACCEPT });
      const binding = parseServiceBindingInfo(stored, name);
      if (args.version && !binding.services.some((service) => service.serviceVersion === args.version)) {
        throw new Error(
          `SRVB ${name} has no service version ${args.version}. Nothing was written. Add versions in ADT.`,
        );
      }
      if (args.serviceDefinition !== undefined && binding.services.length !== 1) {
        throw new Error('Changing serviceDefinition requires exactly one stored service version. Nothing was written.');
      }
      if (binding.bindingType !== 'ODATA' && (args.odataVersion !== undefined || args.category !== undefined)) {
        throw new Error('Only OData bindings support odataVersion and category. Nothing was written.');
      }
      return {
        body: rewriteServiceBindingXml(stored, args),
        result: textResult(`Successfully updated ${type} ${name}.`),
      };
    }
    const cloud = resolveWriteSystemType(config, current) === 'btp';
    if (cloud && language) throw new Error('MSAG language requires a single on-premise target.');
    const merged = await mergeMetadataWriteProperties(current, type, name, getMetadataWriteProperties(args), cloud);
    const body = buildCreateXml(
      type,
      name,
      String(existingPackage ?? args.package ?? merged._package ?? '$TMP'), // the verified package wins
      String(args.description ?? merged._description ?? name),
      merged,
      config.language,
      config.username || (await current.getEffectiveUser()),
      cloud,
    );
    const messages = type === 'MSAG' ? (merged.messages as MessageClassMessage[]) : [];
    const preserved = language
      ? messages
      : messages.filter((m) => m.selfExplanatory === false || m.documented === true);
    return {
      body,
      preserved,
      masterLanguage: merged._masterLanguage as string | undefined,
      result: textResult(`Successfully updated ${type} ${name}.`),
    };
  };

  // A preview validates the same transformation without reserving a snapshot.
  if (dryRun) return (await prepare(client)).result;
  checkOperation(client.safety, OperationType.Update, 'MetadataUpdate');
  return client.withStatefulSession(async (current) => {
    const lock = await lockObject(current.http, current.safety, objectUrl, 'MODIFY', getCachedFeatures()?.abapRelease);
    let writeAttempted = false;
    try {
      const { body, preserved = [], result, masterLanguage } = await prepare(current);
      writeAttempted = true;
      await updateObject(
        current.http,
        current.safety,
        objectUrl,
        body,
        lock.lockHandle,
        vendorContentTypeForType(type),
        transport ?? (lock.corrNr || undefined),
      );
      const deleted = (args.deleteMessages as string[] | undefined) ?? [];
      if (deleted.length || preserved.length)
        await verifySavedMessages(current, name, deleted, preserved, language, masterLanguage);
      if (deleted.length)
        return textResult(`Successfully updated MSAG ${name}. Deleted messages: ${deleted.join(', ')}.`);
      return result;
    } finally {
      try {
        await unlockObject(current.http, objectUrl, lock.lockHandle);
      } finally {
        if (writeAttempted) {
          try {
            invalidateWrittenObject(type, name);
          } catch {
            logger.warn('Metadata cache invalidation failed after a write attempt.');
          }
        }
      }
    }
  });
}
