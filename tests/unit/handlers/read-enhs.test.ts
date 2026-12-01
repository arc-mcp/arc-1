import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { DISCOVERY_WITHOUT_SERVER_DRIVEN, mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { getEnhancementSpotBadis } = await import('../../../src/adt/enhancement-impl.js');
const collection = '/sap/bc/adt/enhancements/enhsxsb';
const accept = 'application/vnd.sap.adt.enh.enhs.v2+xml';
const name = '/NS/ES_SPOT';
const fixture = readFileSync(new URL('../../fixtures/xml/enhancement-spot-siblings.xml', import.meta.url), 'utf8');
const config = { ...DEFAULT_CONFIG, allowWrites: true, allowedPackages: ['*'] };

function clientWithDiscovery() {
  const client = createClient();
  client.http.setDiscoveryMap(new Map([[collection, [accept, 'text/html']]]));
  return client;
}

function reply(body = fixture, mime = accept, status = 200) {
  mockFetch.mockResolvedValue(mockResponse(status, body, { 'content-type': `${mime}; charset=utf-8` }));
}

describe('SAPRead ENHS BAdI enhancement spot metadata', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockFetch.mockRejectedValue(new Error('Unexpected ADT request'));
  });

  it.each(['onprem', 'btp'] as const)(
    'reads active spot metadata and retains filter ownership on %s',
    async (systemType) => {
      reply();
      const result = await handleToolCall(clientWithDiscovery(), { ...config, systemType }, 'SAPRead', {
        type: 'ENHS',
        name: '/ns/es_spot',
        ...(systemType === 'btp' ? { version: 'active' } : {}),
      });
      expect(result.isError, result.content[0]?.text).toBeUndefined();
      expect(JSON.parse(result.content[0]!.text)).toEqual({
        name,
        type: 'ENHS/XSB',
        version: 'active',
        description: 'Example & test spot',
        internal: false,
        package: { name: '/NS/PKG', type: 'DEVC/K', uri: '/sap/bc/adt/packages/%2fns%2fpkg' },
        badiDefinitions: [
          {
            name: '/NS/BADI_ONE',
            description: 'First & filtered',
            singleUse: false,
            interface: { name: '/NS/IF_ONE', type: 'INTF/OI', uri: '/sap/bc/adt/oo/interfaces/%2fns%2fif_one' },
            filters: [
              {
                name: 'COUNTRY',
                type: 'C',
                description: 'Country code',
                check: {
                  type: 'DictionaryCheck',
                  object: {
                    name: '/NS/DTEL_COUNTRY_ONE',
                    type: 'DTEL/DE',
                    uri: '/sap/bc/adt/ddic/dataelements/%2fns%2fdtel_country_one',
                  },
                },
              },
              { name: 'ONLY_ONE', type: 'S' },
            ],
          },
          {
            name: '/NS/BADI_TWO',
            singleUse: true,
            interface: { name: '/NS/IF_TWO', type: 'INTF/OI', uri: '/sap/bc/adt/oo/interfaces/%2fns%2fif_two' },
            fallbackClass: { name: '/NS/CL_TWO', type: 'CLAS/OC', uri: '/sap/bc/adt/oo/classes/%2fns%2fcl_two' },
            filters: [
              {
                name: 'COUNTRY',
                type: 'C',
                check: { type: 'DictionaryCheck', object: { name: '/NS/DTEL_COUNTRY_TWO', type: 'DTEL/DE' } },
              },
            ],
          },
        ],
      });
      expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
        `http://sap:8000${collection}/%2Fns%2Fes_spot?version=active&sap-client=100&sap-language=EN`,
        expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ Accept: accept }) }),
      );
    },
  );

  it('keeps ENHO filter checks in SAP’s raw serialization with each sibling', async () => {
    reply();
    const client = createClient();
    const badis = await getEnhancementSpotBadis(client.http, client.safety, name);
    const checks = [...fixture.matchAll(/<enhs:filterCheck\b[\s\S]*?<\/enhs:filterCheck>/g)].map(([raw]) =>
      raw.replaceAll('enhs:filterCheck', 'enho:filterCheck'),
    );
    expect(checks).toHaveLength(2);
    expect([...badis.get('/NS/BADI_ONE')!.keys()]).toEqual(['COUNTRY', 'ONLY_ONE']);
    expect(badis.get('/NS/BADI_ONE')?.get('COUNTRY')).toEqual({ type: 'C', checkXml: checks[0] });
    expect([...badis.get('/NS/BADI_TWO')!.keys()]).toEqual(['COUNTRY']);
    expect(badis.get('/NS/BADI_TWO')?.get('COUNTRY')).toEqual({ type: 'C', checkXml: checks[1] });
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
      `http://sap:8000${collection}/%2Fns%2Fes_spot?sap-client=100&sap-language=EN`,
      expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ Accept: accept }) }),
    );
  });

  it('returns a capability error before the spot GET when native discovery lacks enhsxsb', async () => {
    mockFetch.mockResolvedValue(
      mockResponse(200, DISCOVERY_WITHOUT_SERVER_DRIVEN, { 'content-type': 'application/atomsvc+xml' }),
    );
    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'ENHS', name });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('does not advertise');
    expect(mockFetch).toHaveBeenCalledExactlyOnceWith('http://sap:8000/sap/bc/adt/discovery', expect.anything());
  });

  it.each([
    [{ version: 'inactive' }, 'active metadata only'],
    [{ action: 'diff' }, 'does not support action'],
    [{ format: 'editable' }, 'Editable source is unsupported'],
    [{ name: '../other' }, 'valid enhancement spot name'],
  ])('refuses %j before ADT I/O', async (options, message) => {
    const result = await handleToolCall(createClient(), config, 'SAPRead', { type: 'ENHS', name, ...options });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(message);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    [fixture, 'text/html', 'did not return ENHS v2 XML'],
    ['<objectData', accept, 'invalid ENHS metadata XML'],
    [fixture.replace('ENHS/XSB', 'ENHS/XB'), accept, 'did not return the requested ENHS/XSB'],
    [fixture.replace('"/NS/ES_SPOT"', '"/NS/OTHER"'), accept, 'did not return the requested ENHS/XSB'],
    [fixture.replace('"active"', '"inactive"'), accept, 'did not confirm an active ENHS version'],
  ])('refuses a response without confirmed active v2 identity (%#)', async (body, mime, message) => {
    reply(body, mime);
    const result = await handleToolCall(clientWithDiscovery(), config, 'SAPRead', { type: 'ENHS', name });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(message);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([403, 404])('preserves SAP object HTTP %s when discovery advertises ENHS', async (status) => {
    reply('Native spot error', 'application/xml', status);
    const result = await handleToolCall(clientWithDiscovery(), config, 'SAPRead', { type: 'ENHS', name });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`status ${status} at`);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('ENHS mutation admission with writes enabled', () => {
  beforeEach(() => vi.resetAllMocks());

  it.each(['ENHS', 'ENHS/XSB'])('refuses direct and batch writes for %s before ADT I/O', async (type) => {
    const spot = { type, name, source: '{}', package: '$TMP', description: 'Synthetic spot' };
    for (const args of [
      { action: 'create', ...spot },
      { action: 'update', type, name, source: '{}' },
      { action: 'delete', type, name },
      { action: 'batch_create', objects: [spot] },
    ]) {
      const result = await handleToolCall(createClient(), config, 'SAPWrite', args);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Invalid arguments for SAPWrite');
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(['ENHS', 'ENHS/XSB'])('refuses single and mixed batch activation for %s before ADT I/O', async (type) => {
    for (const args of [
      { type, name },
      {
        objects: [
          { type: 'DESD', name: 'ZOTHER' },
          { type, name },
        ],
      },
    ]) {
      const result = await handleToolCall(createClient(), config, 'SAPActivate', args);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(`does not support object type "${type}"`);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
