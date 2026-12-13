/** Full XML replacements must merge the current metadata under the SAP lock. */
import type { AdtClient } from '../../adt/client.js';
import { lockObject, unlockObject, updateObject } from '../../adt/crud.js';
import {
  formatKtdWriteReport,
  type KtdShortText,
  type KtdWriteReport,
  type MessageClassMessage,
  rewriteKtdDocument,
} from '../../adt/ddic-xml.js';
import { checkOperation, OperationType } from '../../adt/safety.js';
import { logger } from '../../server/logger.js';
import { getCachedFeatures } from '../feature-cache.js';
import { type ToolResult, textResult } from '../shared.js';
import {
  buildCreateXml,
  getMetadataWriteProperties,
  mergeMetadataWriteProperties,
  resolveWriteSystemType,
  vendorContentTypeForType,
} from '../write-helpers.js';
import type { SapWriteContext } from './context.js';

export async function writeMetadataUpdate(ctx: SapWriteContext, existingPackage?: string): Promise<ToolResult> {
  const { client, args, config, type, name, objectUrl, transport, invalidateWrittenObject } = ctx;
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
        verifyPreservedMessages: [] as MessageClassMessage[],
        result: textResult(
          `${dryRun ? `Dry run for ${type} ${name} — nothing was written.` : `Successfully updated ${type} ${name}.`}\n${summary}`,
        ),
      };
    }
    const merged = await mergeMetadataWriteProperties(current, type, name, getMetadataWriteProperties(args));
    const body = buildCreateXml(
      type,
      name,
      String(existingPackage ?? args.package ?? merged._package ?? '$TMP'), // the verified package wins
      String(args.description ?? merged._description ?? name),
      merged,
      config.language,
      config.username || (await current.getEffectiveUser()),
      resolveWriteSystemType(config, current) === 'btp',
    );
    const verifyPreservedMessages = Array.isArray(merged._verifyPreservedMessages)
      ? (merged._verifyPreservedMessages as MessageClassMessage[])
      : [];
    return { body, verifyPreservedMessages, result: textResult(`Successfully updated ${type} ${name}.`) };
  };

  // A preview validates the same transformation without reserving a snapshot.
  if (dryRun) return (await prepare(client)).result;
  checkOperation(client.safety, OperationType.Update, 'MetadataUpdate');
  return client.withStatefulSession(async (current) => {
    const lock = await lockObject(current.http, current.safety, objectUrl, 'MODIFY', getCachedFeatures()?.abapRelease);
    let writeAttempted = false;
    try {
      const { body, verifyPreservedMessages, result } = await prepare(current);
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
      const deleted = args.deleteMessages as string[] | undefined;
      if (deleted?.length || verifyPreservedMessages.length) {
        const saved = await current.getMessageClassInfo(name);
        if (saved.name !== name) throw new Error(`Saved MSAG ${name}, but could not verify its saved messages.`);
        const savedByNumber = new Map(saved.messages.map((message) => [message.number.padStart(3, '0'), message]));
        if (deleted?.length) {
          const retained = deleted.filter((number) => savedByNumber.has(number));
          if (retained.length)
            throw new Error(`Saved MSAG ${name}, but messages ${retained.join(', ')} are still present.`);
        }
        for (const expected of verifyPreservedMessages) {
          const number = expected.number.padStart(3, '0');
          const after = savedByNumber.get(number);
          if (!after) throw new Error(`Saved MSAG ${name}, but message ${number} could not be verified after save.`);
          if (
            (expected.selfExplanatory === false && after.selfExplanatory === true) ||
            (expected.documented === true && after.documented === false)
          ) {
            throw new Error(
              `Saved MSAG ${name}, but message ${number} lost its stored selfExplanatory/documented flags (long text may have been removed).`,
            );
          }
          if (
            (expected.selfExplanatory === false && after.selfExplanatory === undefined) ||
            (expected.documented === true && after.documented === undefined)
          ) {
            throw new Error(
              `Saved MSAG ${name}, but message ${number} selfExplanatory/documented flags could not be verified after save.`,
            );
          }
        }
        if (deleted?.length)
          return textResult(`Successfully updated MSAG ${name}. Deleted messages: ${deleted.join(', ')}.`);
      }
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
