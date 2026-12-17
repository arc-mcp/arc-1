import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const write = (args: Record<string, unknown>) =>
  handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
    action: 'update',
    type: 'MSAG',
    name: 'ZMSG',
    messages: [{ number: '5', shortText: 'fünf' }],
    ...args,
  });
beforeEach(() => vi.resetAllMocks());

function mockClass(languages = ['EN', 'ES'], savedText = 'fünf', master = 'DE', name = 'ZMSG') {
  const calls: string[] = [];
  const bodies: string[] = [];
  mockFetch.mockImplementation(async (url, opts) => {
    const { pathname, searchParams } = new URL(url);
    const key = searchParams.get('language') ?? 'default';
    const action = searchParams.get('_action');
    let body = '';
    if (action) {
      calls.push(action);
      if (action === 'LOCK') body = '<asx:values><LOCK_HANDLE>LH</LOCK_HANDLE></asx:values>';
    } else if (opts.method === 'PUT') {
      bodies.push(String(opts.body));
      calls.push('PUT');
    } else if (pathname.endsWith(`/messageclass/${encodeURIComponent(name)}`)) {
      if (searchParams.get('all_languages') === 'X') {
        calls.push('all');
        body =
          '<mc:messageClass xmlns:mc="http://www.sap.com/adt/MessageClass">' +
          languages.map((l) => `<mc:languages mc:language="${l}"/>`).join('') +
          '</mc:messageClass>';
      } else {
        calls.push(key);
        const row = (n: string, text: string) =>
          `<mc:messages mc:msgno="${n}" mc:msgtext="${text}" mc:selfexplainatory="false" mc:documented="true"/>`;
        // adtcore:language reports the logon language even on ?language=S.
        body = `<mc:messageClass adtcore:name="${name}" adtcore:masterLanguage="${master}" adtcore:language="EN" adtcore:description="Existing"><adtcore:packageRef adtcore:name="$TMP"/>${bodies.length ? row('005', savedText) : key === 'S' ? row('005', 'cinco') : row('001', 'one')}</mc:messageClass>`;
      }
    }
    return mockResponse(200, body, { 'x-csrf-token': 'T' });
  });
  return { calls, bodies };
}
it('uses the requested original language on create and verifies its first texts under lock', async () => {
  const { calls, bodies } = mockClass();
  const result = await write({ action: 'create', package: '$TMP', language: 'DE', description: 'Original' });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  expect(bodies[0]).toContain('adtcore:language="DE"');
  expect(bodies[0]).toContain('adtcore:masterLanguage="DE"');
  expect(calls.slice(-4)).toEqual(['LOCK', 'PUT', 'D', 'UNLOCK']);
});
it.each([undefined, 'DE'])('preserves a documented number found only in Spanish, language %s', async (language) => {
  const { calls, bodies } = mockClass();
  const result = await write({ language });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  expect(calls.slice(calls.indexOf('LOCK'))).toEqual([
    'LOCK',
    language ? 'D' : 'default',
    'all',
    'E',
    'S',
    'PUT',
    language ? 'D' : 'default',
    'UNLOCK',
  ]);
  expect(bodies[0]).toContain(`adtcore:language="${language ?? 'EN'}"`);
  expect(bodies[0]).toContain('adtcore:masterLanguage="DE"');
  expect(bodies[0]).toContain('mc:selfexplainatory="false" mc:documented="true"');
  expect(bodies[0]).not.toContain('cinco');
});
it('refuses incomplete language coverage before PUT', async () => {
  for (const list of [['XX'], ['EN', 'DE', 'FR', 'IT', 'JA', 'NL', 'PL', 'PT', 'SV']]) {
    const { bodies } = mockClass(list);
    expect((await write({})).isError).toBe(true);
    expect(bodies).toEqual([]);
  }
});
it('does not silently substitute the logon language as master', async () => {
  const { bodies } = mockClass([], 'fünf', '');
  expect((await write({ language: 'DE' })).isError).toBe(true);
  expect(bodies).toEqual([]);
});
it('checks the requested translation even for a brand new number', async () => {
  const { calls, bodies } = mockClass([], 'unchanged');
  const result = await write({ language: 'ES' });
  expect(bodies).toHaveLength(1);
  expect(calls.slice(-3)).toEqual(['PUT', 'S', 'UNLOCK']);
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toMatch(/read.back|verif/i);
});
it.each([
  { language: 'ZZ' },
  { language: 'DE', action: 'delete' },
  { language: 'DE', deleteMessages: ['002'] },
  { language: 'DE', description: 'new' },
  { language: 'DE', type: 'DOMA' },
  { language: 'DE', messages: [] },
  { action: 'batch_create', objects: [{ type: 'MSAG', name: 'ZMSG', language: 'DE' }] },
])('rejects unsupported language usage before I/O %j', async (args) => {
  expect((await write(args)).isError).toBe(true);
  expect(mockFetch).not.toHaveBeenCalled();
});

it('rejects a top-level language on BTP without a network call', async () => {
  const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, systemType: 'btp' }, 'SAPWrite', {
    action: 'update',
    type: 'MSAG',
    name: 'ZMSG',
    language: 'DE',
    messages: [{ number: '001', shortText: 'eins' }],
  });
  expect(result.isError).toBe(true);
  expect(mockFetch).not.toHaveBeenCalled();
});
it('checks the actual package using the requested language before taking a lock', async () => {
  const { calls, bodies } = mockClass();
  const client = createClient();
  const restricted = client.withSafety({ ...client.safety, allowedPackages: ['ZELSE'] });
  const result = await handleToolCall(restricted, DEFAULT_CONFIG, 'SAPWrite', {
    action: 'update',
    type: 'MSAG',
    name: 'ZMSG',
    language: 'DE',
    messages: [{ number: '001', shortText: 'eins' }],
  });
  expect(result.isError).toBe(true);
  expect(calls).toEqual(['D']);
  expect(bodies).toEqual([]);
});
it('can resolve a number in the master language even in a widely translated class', async () => {
  const { calls } = mockClass(['EN', 'DE', 'FR', 'IT', 'JA', 'NL', 'PL', 'PT', 'SV', 'ES'], 'fünf', 'ES');
  const result = await write({ language: 'DE' });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  expect(calls.slice(calls.indexOf('LOCK'))).toEqual(['LOCK', 'D', 'all', 'S', 'PUT', 'D', 'UNLOCK']);
});

it('checks namespaced translations with leading spaces, placeholders and XML entities', async () => {
  const name = '/NS/ZMSG';
  const xml = ' &amp;1 &lt; &quot;test&quot;';
  const { bodies } = mockClass(['ES'], xml, 'DE', name);
  const result = await write({ language: 'DE', name, messages: [{ number: '005', shortText: ' &1 < "test"' }] });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  expect(bodies[0]).toContain(`mc:msgtext="${xml}"`);
});
it.each(['create', 'update', 'batch_create'])('refuses oversized short text before %s', async (action) => {
  const messages = [{ number: '005', shortText: 'a'.repeat(74) }];
  const args =
    action === 'batch_create' ? { objects: [{ type: 'MSAG', name: 'ZMSG', messages }] } : { language: 'DE', messages };
  const result = await write({ action, package: '$TMP', ...args });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain('73');
  expect(mockFetch).not.toHaveBeenCalled();
});
