/** MSAG updates run between the metadata lock and unlock, including read-back. */
import type { AdtClient } from '../../adt/client.js';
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

export function mergeMessageClassUpdate(
  name: string,
  existing: MessageClassInfo,
  changes: MessageClassMessage[] = [],
  deleteMessages: string[] = [],
): MessageClassMessage[] {
  const stored = indexStoredMessages(name, existing);
  const deleted = new Set(deleteMessages);
  const seen = new Set<string>();
  for (const number of deleted) {
    if (!stored.has(number)) throw new Error(`Message ${number} does not exist in ${name}; nothing was changed.`);
  }

  // SAP merges by number. Do not rewrite untouched rows, even for description-only saves.
  return changes.map(({ number, shortText }) => {
    const key = number.padStart(3, '0');
    if (seen.has(key)) throw new Error(`Duplicate message number ${number} in messages; nothing was changed.`);
    if (deleted.has(key))
      throw new Error(`Message ${number} occurs in both messages and deleteMessages; nothing was changed.`);
    seen.add(key);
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
): Promise<void> {
  let saved: Map<string, MessageClassMessage>;
  try {
    saved = indexStoredMessages(name, await client.getMessageClassInfo(name));
  } catch (cause) {
    throw new Error(`Saved MSAG ${name}, but could not verify its messages. Read the class before retrying.`, {
      cause,
    });
  }
  const retained = deleted.filter((number) => saved.has(number));
  if (retained.length) throw new Error(`Saved MSAG ${name}, but messages ${retained.join(', ')} are still present.`);

  for (const expected of preserved) {
    const number = expected.number.padStart(3, '0');
    const actual = saved.get(number);
    const prefix = `Saved MSAG ${name}, but message ${number}`;
    if (!actual) throw new Error(`${prefix} is missing on read-back. Check the class before retrying.`);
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
