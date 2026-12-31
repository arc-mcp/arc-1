import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { getToolDefinitions } = await import('../../../src/handlers/tools.js');
const { sanitizeArgs } = await import('../../../src/server/audit.js');
const id = 'DEVK900001';
const config = { ...DEFAULT_CONFIG, systemType: 'onprem' as const, allowWrites: true, allowTransportWrites: true };
const add = { id, action: 'add_attribute', attribute: 'Z_TICKET', value: 'ABC & "one"' };
const modify = { ...add, action: 'modify_attribute', position: '000007' };
const row = (position: string, value = 'ABC &amp; &quot;one&quot;') =>
  `<tm:attributes tm:attribute="Z_TICKET" tm:value="${value}"${position ? ` tm:position="${position}"` : ''}/>`;
const call = (args: Record<string, unknown>, client = createClient()) =>
  handleToolCall(client, config, 'SAPTransport', args);
beforeEach(() => vi.resetAllMocks());

function organizer({
  release = '758',
  cloud = false,
  before = '',
  after = row('000007'),
  echo = row(''),
  number = id,
  action = 'addattribute',
  status = 'D',
  requestId = id,
  type = 'K',
  putStatus = 200,
  verifyStatus = 200,
} = {}) {
  const puts: string[] = [];
  mockFetch.mockImplementation(async (url, options) => {
    const path = new URL(url).pathname;
    let body = '';
    let code = 200;
    if (path.endsWith('/system/components'))
      body = `<feed><entry><id>SAP_BASIS</id><title>${release};SP;00;SAP Basis</title></entry>${cloud ? '<entry><id>SAP_CLOUD</id><title>919;SP;00;SAP Cloud</title></entry>' : ''}</feed>`;
    if (path.endsWith(`/transportrequests/${id}`)) {
      if (options.method === 'PUT') {
        puts.push(String(options.body));
        code = putStatus;
        body = `<tm:root tm:number="${number}" tm:useraction="${action}"><tm:request>${echo}</tm:request></tm:root>`;
      } else {
        if (puts.length) code = verifyStatus;
        body = `<tm:root><tm:request tm:number="${requestId}" tm:status="${status}" tm:type="${type}">${puts.length ? after : before}</tm:request></tm:root>`;
      }
    }
    return mockResponse(code, body, { 'x-csrf-token': 'token' });
  });
  return puts;
}
it('accepts a positionless add echo only after a new matching position is visible', async () => {
  const puts = organizer({ before: row('000006'), after: row('000006') + row('000007') });
  const r = await call(add);
  expect(r.isError, JSON.stringify(r)).toBeFalsy();
  expect(r.content[0].text).toContain('000007');
  expect(puts).toHaveLength(1);
  expect(puts[0]).toContain('tm:useraction="addattribute"');
  expect(puts[0]).toContain(row(''));
  expect(puts[0]).not.toContain('tm:position');
  expect(JSON.stringify(sanitizeArgs(add))).not.toContain('ABC');
});
it('modifies only the selected attribute position and preserves leading zeros', async () => {
  const puts = organizer({ before: row('000007', 'old'), echo: row('000007'), action: 'modifyattribute' });
  const r = await call(modify);
  expect(r.isError, JSON.stringify(r)).toBeFalsy();
  expect(puts[0]).toContain('tm:useraction="modifyattribute"');
  expect(puts[0]).toContain(row('000007'));
});
it.each([
  { number: 'OTHER' },
  { echo: row('', 'wrong') },
  { echo: `<tm:task>${row('')}</tm:task>` },
  { action: 'modifyattribute' },
  { after: '' },
  { after: row('000001') + row('000002') },
  { before: row('000007') },
  { putStatus: 408 },
  { putStatus: 503 },
  { verifyStatus: 403 },
  { after: row('000000') },
])('marks uncertain outcomes without replay %j', async (setup) => {
  const puts = organizer(setup);
  const r = await call(add);
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toMatch(/unverified|verify|unknown/i);
  expect(puts).toHaveLength(1);
});
it.each([
  { release: '750' },
  { release: '' },
  { status: 'R' },
  { type: 'S' },
  { requestId: 'DEVK900002', before: `<tm:task tm:number="${id}"/>` },
  { cloud: true },
  { before: row('000001') + row('000001') },
])('does not PUT unsupported or released requests %j', async (setup) => {
  const puts = organizer(setup);
  expect((await call(add)).isError).toBe(true);
  expect(puts).toHaveLength(0);
});
it('requires the exact position before modifying', async () => {
  const puts = organizer({ before: row('000008') });
  expect((await call(modify)).isError).toBe(true);
  expect(puts).toHaveLength(0);
});
it.each([
  { id: '../test' },
  { attribute: 'z_attr' },
  { attribute: 'Z'.repeat(31) },
  { value: 'x'.repeat(33) },
  { value: ' ' },
  { value: 'a\nb' },
  { value: 'a\u2028b' },
  { value: '\ud800' },
  { value: undefined },
  { position: '000001' },
  { action: 'get' },
  { action: 'modify_attribute' },
  { action: 'modify_attribute', position: '7' },
  { action: 'modify_attribute', position: '000000' },
])('validates before SAP I/O %j', async (extra) => {
  expect((await call({ ...add, ...extra })).isError).toBe(true);
  expect(mockFetch).not.toHaveBeenCalled();
});
it.each([{ allowWrites: false }, { allowTransportWrites: false }, { allowedTransports: ['DEVK900002'] }])(
  'enforces safety before probing release %j',
  async (safety) => {
    const client = createClient();
    expect((await call(add, client.withSafety({ ...client.safety, ...safety }))).isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  },
);
it('requires the transports scope and hides unsupported actions', async () => {
  const r = await handleToolCall(createClient(), config, 'SAPTransport', add, {
    scopes: ['read', 'write'],
    clientId: 'test',
    token: 'test',
  });
  expect(r.isError).toBe(true);
  expect(mockFetch).not.toHaveBeenCalled();
  for (const opts of [{ allowTransportWrites: false }, { allowWrites: false }, { systemType: 'btp' as const }, {}]) {
    const tool = getToolDefinitions({ ...config, ...opts }).find((t) => t.name === 'SAPTransport');
    for (const action of [add.action, modify.action])
      expect(JSON.stringify(tool).includes(action)).toBe(!Object.keys(opts).length);
  }
});
it('reports new positions when CTS reorders repeated attributes after modifying', async () => {
  organizer({
    before: row('000001', 'keep') + row('000007', 'old'),
    echo: row('000007'),
    action: 'modifyattribute',
    after: row('000001') + row('000002', 'keep'),
  });
  const result = await call(modify);
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  expect(result.content[0].text).toContain('000001');
  expect(result.content[0].text).not.toContain('000007');
});
it('does not confirm a changed sibling even if the submitted position matches', async () => {
  organizer({
    before: row('000001', 'keep') + row('000007', 'old'),
    echo: row('000007'),
    action: 'modifyattribute',
    after: row('000007') + row('000002', 'lost'),
  });
  expect((await call(modify)).isError).toBe(true);
});

it('keeps leading zeros in a numeric ticket value', async () => {
  const puts = organizer({ echo: row('', '004711'), after: row('000001', '004711') });
  const r = await call({ ...add, value: '004711' });
  expect(r.isError, JSON.stringify(r)).toBeFalsy();
  expect(puts).toHaveLength(1);
});
it('propagates a definite SAP rejection', async () => {
  const puts = organizer({ putStatus: 400 });
  const r = await call(add);
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toContain('400');
  expect(r.content[0].text).not.toContain('unverified');
  expect(puts).toHaveLength(1);
});
