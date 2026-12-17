/** MSAG updates run between the metadata lock and unlock, including read-back. */

import type { AdtClient } from '../../adt/client.js';
import { getMessageLanguages } from '../../adt/message-class.js';
import type { MessageClassInfo, MessageClassMessage } from '../../adt/types.js';

// A missing or ambiguous identity must never turn a documented message into a new row.
function indexStoredMessages(name: string, stored: MessageClassInfo): Map<string, MessageClassMessage> {
  if (stored.name !== name) throw new Error(`Could not confirm the identity of MSAG ${name}.`);
  const rows = new Map<string, MessageClassMessage>();
  for (const row of stored.messages) {
    const key = row.number.padStart(3, '0');
    if (!/^\d{1,3}$/.test(row.number) || rows.has(key))
      throw new Error(`SAP returned invalid or duplicate message numbers for MSAG ${name}.`);
    rows.set(key, row);
  }
  return rows;
}

// T100U is shared across languages. A number missing in this view can still
// have a long text. Even omitting both flags can reset SELFDEF on insert.
export async function mergeMessageClassUpdate(
  client: AdtClient,
  name: string,
  existing: MessageClassInfo,
  changes: MessageClassMessage[] = [],
  deleteMessages: string[] = [],
  { language, cloud }: { language?: string; cloud: boolean },
): Promise<MessageClassMessage[]> {
  const stored = indexStoredMessages(name, existing);
  if (!cloud && !/^[A-Z0-9]{2}$/.test(existing.masterLanguage ?? ''))
    throw new Error('SAP did not return the MSAG master language. Nothing was changed.');
  const deleted = new Set(deleteMessages);
  const seen = new Set<string>();
  for (const number of deleted) {
    if (!stored.has(number)) throw new Error(`Message ${number} does not exist in ${name}; nothing was changed.`);
  }

  for (const { number } of changes) {
    const key = number.padStart(3, '0');
    if (seen.has(key)) throw new Error(`Duplicate message number ${number} in messages; nothing was changed.`);
    if (deleted.has(key))
      throw new Error(`Message ${number} occurs in both messages and deleteMessages; nothing was changed.`);
    seen.add(key);
  }

  const missing = new Set([...seen].filter((n) => !stored.has(n)));
  if (!cloud && missing.size) {
    const others = (await getMessageLanguages(client.http, client.safety, name)).filter((l) => l !== language);
    // Look in the original language first when adding a translation.
    const master = others.indexOf(existing.masterLanguage ?? '');
    if (master > 0) others.unshift(...others.splice(master, 1));
    for (const [index, other] of others.entries()) {
      if (index === 8) throw new Error('Too many MSAG languages to verify missing numbers safely. Use SE91.');
      const view = await client.getMessageClassInfo(name, other);
      const rows = indexStoredMessages(name, view);
      if (!rows.size || view.masterLanguage !== existing.masterLanguage)
        throw new Error('Could not verify the translated MSAG messages. Nothing was changed.');
      for (const [key, row] of rows) {
        if (!missing.delete(key)) continue;
        if (row.selfExplanatory === undefined || row.documented === undefined)
          throw new Error(`MSAG ${name} message ${key} has unknown translation flags. Nothing was changed.`);
        stored.set(key, row);
      }
      if (!missing.size) break;
    }
  }

  // SAP merges by number. Do not rewrite untouched rows.
  return changes.map(({ number, shortText }) => {
    const key = number.padStart(3, '0');
    const current = stored.get(key);
    // On 754 a self-explanatory PUT can delete the long text even if documented is true.
    if (current?.selfExplanatory && current.documented)
      throw new Error(
        `MSAG ${name} message ${key} has conflicting flags. Check its long text in SAP. Nothing was changed.`,
      );
    return current
      ? { number, shortText, selfExplanatory: current.selfExplanatory, documented: current.documented }
      : { number, shortText, selfExplanatory: true, documented: false };
  });
}

export async function verifySavedMessages(
  client: AdtClient,
  name: string,
  deleted: string[],
  preserved: MessageClassMessage[],
  language?: string,
  masterLanguage?: string,
): Promise<void> {
  let saved: Map<string, MessageClassMessage>;
  let view: MessageClassInfo;
  try {
    view = await client.getMessageClassInfo(name, language);
    saved = indexStoredMessages(name, view);
  } catch (cause) {
    throw new Error(`Saved MSAG ${name}, but could not verify its messages. Read the class before retrying.`, {
      cause,
    });
  }
  if (masterLanguage && view.masterLanguage !== masterLanguage)
    throw new Error(
      `Saved MSAG ${name}, but could not confirm the original language ${masterLanguage}. Check SAP before retrying.`,
    );
  const retained = deleted.filter((number) => saved.has(number));
  if (retained.length) throw new Error(`Saved MSAG ${name}, but messages ${retained.join(', ')} are still present.`);

  for (const expected of preserved) {
    const number = expected.number.padStart(3, '0');
    const actual = saved.get(number);
    const prefix = `Saved MSAG ${name}, but message ${number}`;
    if (!actual) throw new Error(`${prefix} is missing on read-back. Check the class before retrying.`);
    if (language && actual.shortText !== expected.shortText.trimEnd())
      throw new Error(`${prefix} text in ${language} differs on read-back. Check SAP before retrying.`);
    if (expected.selfExplanatory !== false && expected.documented !== true) continue;
    if (actual.selfExplanatory === true || (expected.documented === true && actual.documented === false)) {
      throw new Error(`${prefix} lost its stored selfExplanatory/documented flags (long text may have been removed).`);
    }
    if (
      (expected.selfExplanatory === false && actual.selfExplanatory === undefined) ||
      (expected.documented === true && actual.documented === undefined)
    ) {
      throw new Error(`${prefix} selfExplanatory/documented flags could not be verified after save.`);
    }
  }
}
