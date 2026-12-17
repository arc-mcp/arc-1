import type { AdtClient } from './client.js';
import { AdtApiError } from './errors.js';
import { detectSystemType } from './features.js';
import type { AdtResponse } from './http.js';
import { checkTransport } from './safety.js';
import { CTS_CONTENT_TYPE_ORGANIZER, getTransport } from './transport.js';
import type { TransportRequest } from './types.js';
import { escapeXmlAttr, getNestedArray, parseXml } from './xml-parser.js';

export type AttributeChange = { id: string; attribute: string; value: string } & (
  | { action: 'add_attribute'; position?: never }
  | { action: 'modify_attribute'; position: string }
);

function attributeValues(request: TransportRequest | null, attribute: string) {
  const values = new Map<string, string>();
  for (const row of request?.attributes ?? []) {
    if (row.attribute !== attribute) continue;
    if (!row.position || !/^(?!000000)\d{6}$/.test(row.position) || values.has(row.position))
      throw new Error('SAP returned missing or duplicate attribute positions. Check the request in SE09.');
    values.set(row.position, row.value);
  }
  return values;
}

function confirmsChange(body: string, change: AttributeChange, action: string): boolean {
  const { root } = parseXml(body, true) as { root?: Record<string, unknown> };
  if (root?.['@_number'] !== change.id || root['@_useraction'] !== action) return false;
  const requests = getNestedArray({ root }, 'root', 'request');
  const [request] = requests;
  if (requests.length !== 1 || (request['@_number'] !== undefined && request['@_number'] !== change.id)) return false;
  const rows = getNestedArray({ request }, 'request', 'attributes');
  return (
    rows.length === 1 &&
    rows[0]['@_attribute'] === change.attribute &&
    rows[0]['@_value'] === change.value &&
    (!change.position || rows[0]['@_position'] === change.position)
  );
}

export async function writeTransportAttribute(client: AdtClient, change: AttributeChange) {
  const { http, safety } = client;
  const { id, attribute, value, position } = change;
  checkTransport(safety, id, change.action, true);
  // 750 dispatches an attribute PUT as a change of owner. Require evidence
  // from SAP, never the local lint release override.
  const components = await client.getInstalledComponents();
  if (detectSystemType(components) !== 'onprem')
    throw new Error('Transport attributes require a verified on-premise system.');
  const basis = components.find((c) => c.name === 'SAP_BASIS')?.release;
  if (!basis || !/^\d{3}$/.test(basis) || Number(basis) < 756)
    throw new Error('Transport attributes require a verified SAP_BASIS 756 or later.');
  const before = await getTransport(http, safety, id);
  if (before?.status !== 'D' || !['K', 'W', 'T'].includes(before.type))
    throw new Error('Expected a modifiable transport request. Tasks are unsupported.');
  const prior = attributeValues(before, attribute);
  if (position && !prior.delete(position))
    throw new Error('No attribute at that position. Check SAPTransport get before modifying.');
  const expected = [...prior.values(), value].sort();
  const action = change.action === 'add_attribute' ? 'addattribute' : 'modifyattribute';
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm" tm:number="${escapeXmlAttr(id)}" tm:useraction="${action}">
  <tm:request><tm:attributes tm:attribute="${escapeXmlAttr(attribute)}" tm:value="${escapeXmlAttr(value)}"${position ? ` tm:position="${escapeXmlAttr(position)}"` : ''}/></tm:request>
</tm:root>`;
  const unknown = `Transport ${id} attribute save unverified. Check SAPTransport get before retrying.`;
  let reply: AdtResponse | undefined;
  try {
    reply = await http.put(
      `/sap/bc/adt/cts/transportrequests/${encodeURIComponent(id)}`,
      body,
      'text/plain',
      { Accept: CTS_CONTENT_TYPE_ORGANIZER },
      { noReplay: true },
    );
    // CTS echoes the old position, then can reorder all entries of this name.
    // Compare the values including multiplicity, then report current positions.
    if (reply.statusCode === 200 && confirmsChange(reply.body, change, action)) {
      const stored = attributeValues(await getTransport(http, safety, id), attribute);
      const actual = [...stored.values()].sort();
      if (actual.length === expected.length && actual.every((v, i) => v === expected[i]))
        return [...stored].filter(([, v]) => v === value).map(([key]) => key);
    }
  } catch (error) {
    if (
      !reply &&
      error instanceof AdtApiError &&
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      error.statusCode !== 408 &&
      error.statusCode !== 429
    )
      throw error;
    throw new Error(unknown, { cause: error });
  }
  throw new Error(unknown);
}
