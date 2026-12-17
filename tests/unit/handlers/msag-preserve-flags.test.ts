import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

interface StoredMessage {
  number: string;
  shortText: string;
  selfExplanatory?: boolean;
  documented?: boolean;
}

function renderClassXml(name: string, messages: StoredMessage[], description = 'Stored description') {
  return `<?xml version="1.0" encoding="utf-8"?>
<mc:messageClass xmlns:mc="http://www.sap.com/adt/MessageClass" xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="${name}" adtcore:masterLanguage="EN" adtcore:description="${description}">
  <adtcore:packageRef adtcore:name="$TMP"/>
${messages
  .map((m) => {
    const selfExp = m.selfExplanatory !== undefined ? ` mc:selfexplainatory="${m.selfExplanatory}"` : '';
    const doc = m.documented !== undefined ? ` mc:documented="${m.documented}"` : '';
    return `  <mc:messages mc:msgno="${m.number}" mc:msgtext="${m.shortText}"${selfExp}${doc}/>`;
  })
  .join('\n')}
</mc:messageClass>`;
}

function mockMessageClass(
  name: string,
  beforeMessages: StoredMessage[],
  afterMessages: StoredMessage[] | null = beforeMessages,
  { lockedName = name, savedName = name } = {},
) {
  const encodedPath = `/sap/bc/adt/messageclass/${encodeURIComponent(name)}`;
  const bodies: string[] = [];
  const operations: string[] = [];
  let written = false;

  mockFetch.mockImplementation(async (url, opts) => {
    const parsed = new URL(String(url));
    if (parsed.searchParams.get('_action') === 'LOCK') {
      operations.push('lock');
      return mockResponse(200, '<asx:values><LOCK_HANDLE>LH</LOCK_HANDLE></asx:values>', { 'x-csrf-token': 'T' });
    }
    if (parsed.searchParams.get('_action') === 'UNLOCK') {
      operations.push('unlock');
      return mockResponse(200, '', { 'x-csrf-token': 'T' });
    }
    if (opts?.method === 'PUT' && parsed.pathname === encodedPath) {
      operations.push('put');
      written = true;
      bodies.push(String(opts.body));
      return mockResponse(200, '', { 'x-csrf-token': 'T' });
    }
    if (parsed.searchParams.has('all_languages'))
      return mockResponse(200, '<mc:messageClass><mc:languages mc:language="EN"/></mc:messageClass>', {
        'x-csrf-token': 'T',
      });
    if (parsed.pathname === encodedPath) {
      operations.push('read');
      const rows = written ? afterMessages : beforeMessages;
      if (!rows) return mockResponse(403, 'Unverified response', { 'x-csrf-token': 'T' });
      const xml = renderClassXml(written ? savedName : lockedName, rows);
      return mockResponse(200, xml, { 'x-csrf-token': 'T' });
    }
    return mockResponse(200, '', { 'x-csrf-token': 'T' });
  });
  return { bodies, operations };
}

describe('MSAG preserves selfexplainatory and documented flags on update', () => {
  beforeEach(() => vi.resetAllMocks());

  it('preserves flags for documented messages (including unpadded numbers), defaults new ones, and verifies read-back', async () => {
    const { bodies, operations } = mockMessageClass('ZMSG', [
      { number: '001', shortText: 'Self-exp', selfExplanatory: true, documented: false },
      { number: '002', shortText: 'Documented', selfExplanatory: false, documented: true },
      { number: '003', shortText: 'Non-self-exp', selfExplanatory: false, documented: false },
    ]);

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [
        { number: '2', shortText: 'Documented edited' },
        { number: '03', shortText: 'Non-self-exp edited' },
        { number: '004', shortText: 'Brand new' },
      ],
    });

    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(operations.slice(operations.indexOf('lock'))).toEqual(['lock', 'read', 'read', 'put', 'read', 'unlock']);
    expect(bodies).toHaveLength(1);
    const body = bodies[0]!;
    expect(body).toContain(
      '<mc:messages mc:msgno="2" mc:msgtext="Documented edited" mc:selfexplainatory="false" mc:documented="true"/>',
    );
    expect(body).toContain(
      '<mc:messages mc:msgno="03" mc:msgtext="Non-self-exp edited" mc:selfexplainatory="false" mc:documented="false"/>',
    );
    expect(body).toContain(
      '<mc:messages mc:msgno="004" mc:msgtext="Brand new" mc:selfexplainatory="true" mc:documented="false"/>',
    );
    expect(body).not.toContain('mc:msgno="001"');
  });

  it('preserves flags for namespaced message classes (/NS/ZMSG)', async () => {
    const { bodies } = mockMessageClass('/NS/ZMSG', [
      { number: '001', shortText: 'Long text msg', selfExplanatory: false, documented: true },
    ]);

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: '/NS/ZMSG',
      messages: [{ number: '001', shortText: 'Updated' }],
    });

    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(bodies[0]).toContain(
      '<mc:messages mc:msgno="001" mc:msgtext="Updated" mc:selfexplainatory="false" mc:documented="true"/>',
    );
  });

  it('leaves stored rows out of a description-only update', async () => {
    const { bodies, operations } = mockMessageClass('ZMSG', [
      { number: '001', shortText: 'Long text msg', selfExplanatory: false, documented: true },
    ]);

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      description: 'Updated description',
    });

    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(operations.slice(operations.indexOf('lock'))).toEqual(['lock', 'read', 'put', 'unlock']);
    expect(bodies[0]).toContain('adtcore:description="Updated description"');
    expect(bodies[0]).not.toContain('<mc:messages ');
  });

  it.each([
    ['OTHER', ['001']],
    ['', ['001']],
    ['ZMSG', ['1', '001']],
    ['ZMSG', ['']],
    ['ZMSG', ['0001']],
  ] as const)('refuses ambiguous locked class %s and numbers %j before PUT', async (lockedName, numbers) => {
    const rows = numbers.map((number) => ({ number, shortText: 'Stored' }));
    const { operations } = mockMessageClass('ZMSG', rows, rows, { lockedName });
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [{ number: '1', shortText: 'Edit' }],
    });
    expect(result.isError).toBe(true);
    expect(operations.slice(operations.indexOf('lock'))).toEqual(['lock', 'read', 'unlock']);
  });

  it('never sends the destructive self-explanatory flag for a documented row', async () => {
    const { operations } = mockMessageClass('ZMSG', [
      { number: '001', shortText: 'Stored', selfExplanatory: true, documented: true },
    ]);
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [{ number: '1', shortText: 'Edit' }],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('conflicting flags');
    expect(operations.slice(operations.indexOf('lock'))).toEqual(['lock', 'read', 'unlock']);
  });

  it.each([
    { after: [], error: 'is missing' },
    {
      after: [{ number: '001', shortText: 'Edit', documented: true, selfExplanatory: true }],
      error: 'lost its stored',
    },
  ])('preserves a lone documented flag and checks the edited row ($error)', async ({ after, error }) => {
    const { bodies, operations } = mockMessageClass(
      'ZMSG',
      [{ number: '001', shortText: 'Text', documented: true }],
      after,
    );
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [{ number: '1', shortText: 'Edit' }],
    });
    expect(bodies[0]).toContain('mc:documented="true"');
    expect(bodies[0]).not.toContain('mc:selfexplainatory');
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`Saved MSAG ZMSG, but message 001 ${error}`);
    expect(operations.slice(-3)).toEqual(['put', 'read', 'unlock']);
  });

  it('omits selfexplainatory and documented on update when SAP GET omits them', async () => {
    const { bodies } = mockMessageClass('ZMSG', [{ number: '001', shortText: 'Minimal' }]);

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [{ number: '001', shortText: 'Minimal edited' }],
    });

    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(bodies[0]).toContain('<mc:messages mc:msgno="001" mc:msgtext="Minimal edited"/>');
    expect(bodies[0]).not.toContain('mc:selfexplainatory=');
    expect(bodies[0]).not.toContain('mc:documented=');
  });

  it('refuses duplicate message numbers in messages before PUT and unlocks', async () => {
    const { bodies, operations } = mockMessageClass('ZMSG', [
      { number: '001', shortText: 'Original', selfExplanatory: false, documented: true },
    ]);

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [
        { number: '1', shortText: 'First' },
        { number: '001', shortText: 'Second' },
      ],
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('Duplicate message number 001');
    expect(result.content[0]!.text).toContain('nothing was changed');
    expect(bodies).toHaveLength(0);
    expect(operations.at(-1)).toBe('unlock');
  });

  it('reports an error and unlocks if SAP drops documented/non-self-explanatory flags on save', async () => {
    const { operations } = mockMessageClass(
      'ZMSG',
      [{ number: '002', shortText: 'Documented', selfExplanatory: false, documented: true }],
      [{ number: '002', shortText: 'Documented edited', selfExplanatory: true, documented: false }],
    );

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [{ number: '002', shortText: 'Documented edited' }],
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('lost its stored selfExplanatory/documented flags');
    expect(operations.slice(operations.indexOf('lock'))).toEqual(['lock', 'read', 'put', 'read', 'unlock']);
  });

  it('reports an error and unlocks if SAP omits previously present flags on read-back', async () => {
    const { operations } = mockMessageClass(
      'ZMSG',
      [{ number: '002', shortText: 'Documented', selfExplanatory: false, documented: true }],
      [{ number: '002', shortText: 'Documented edited' }],
    );

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [{ number: '002', shortText: 'Documented edited' }],
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('flags could not be verified after save');
    expect(operations.slice(operations.indexOf('lock'))).toEqual(['lock', 'read', 'put', 'read', 'unlock']);
  });

  it.each(['duplicate', 'forbidden', 'wrong class'])(
    'reports a %s post-save read as saved but unverified and unlocks',
    async (failure) => {
      const row = { number: '001', shortText: 'Text', selfExplanatory: false, documented: true };
      const { operations } = mockMessageClass(
        'ZMSG',
        [row],
        failure === 'duplicate' ? [row, { ...row, number: '1' }] : failure === 'forbidden' ? null : [row],
        { savedName: failure === 'wrong class' ? 'OTHER' : 'ZMSG' },
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
        action: 'update',
        type: 'MSAG',
        name: 'ZMSG',
        messages: [{ number: '1', shortText: 'Edit' }],
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Saved MSAG ZMSG, but could not verify');
      expect(operations.slice(-3)).toEqual(['put', 'read', 'unlock']);
    },
  );

  it('shares a single post-save read-back when both deleting messages and preserving flags', async () => {
    const { bodies, operations } = mockMessageClass(
      'ZMSG',
      [
        { number: '001', shortText: 'Delete me', selfExplanatory: true, documented: false },
        { number: '002', shortText: 'Documented', selfExplanatory: false, documented: true },
      ],
      [{ number: '002', shortText: 'Documented edited', selfExplanatory: false, documented: true }],
    );

    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPWrite', {
      action: 'update',
      type: 'MSAG',
      name: 'ZMSG',
      messages: [{ number: '002', shortText: 'Documented edited' }],
      deleteMessages: ['001'],
    });

    expect(result.isError, JSON.stringify(result)).toBeUndefined();
    expect(result.content[0]!.text).toContain('Deleted messages: 001');
    expect(operations.slice(operations.indexOf('lock'))).toEqual(['lock', 'read', 'put', 'read', 'unlock']);
    expect(bodies[0]).toContain(
      '<mc:messages mc:msgno="002" mc:msgtext="Documented edited" mc:selfexplainatory="false" mc:documented="true"/>',
    );
    expect(bodies[0]).toContain('<mc:deletedmessages mc:msgno="001"/>');
    expect(bodies[0]).not.toContain('<mc:messages mc:msgno="001"');
  });
});
