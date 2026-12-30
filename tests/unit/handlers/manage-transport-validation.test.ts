import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

describe('SAPManage transport validation through handleToolCall', () => {
  const client = (allowedTransports = ['A4HK900123']) =>
    createClient().withSafety({
      ...unrestrictedSafetyConfig(),
      allowedPackages: ['$TMP'],
      allowedTransports,
    });

  beforeEach(() => mockFetch.mockReset());

  it('rejects FLP write with transport before calling SAP and warns against retrying without transport', async () => {
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPManage', {
      action: 'flp_create_catalog',
      domainId: 'ZCAT',
      title: 'Test Catalog',
      transport: 'A4HK900123',
    });

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('Invalid arguments for SAPManage:');
    expect(text).toContain('"transport": transport is not supported for flp_create_catalog');
    expect(text).toContain('ARC-1 cannot select a transport request for FLP writes');
    expect(text).toContain('ask the user to confirm');
    expect(text).toContain('before retrying without transport');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['empty string', ''],
    ['whitespace', '   '],
    ['null', null],
  ])('still accepts %s transport on non-transport actions via stripLlmEmptyValues', async (_label, transport) => {
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPManage', {
      action: 'features',
      transport,
    });

    expect(result.isError).toBeUndefined();
  });

  const unreleased = readFileSync(new URL('../../fixtures/xml/api-release-unreleased.xml', import.meta.url), 'utf-8');
  const released = unreleased
    .replace('ars:state="NOT_RELEASED"', 'ars:state="RELEASED"')
    .replace('ars:useInSAPCloudPlatform="false"', 'ars:useInSAPCloudPlatform="true"');
  const classMeta =
    '<abapClass xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:packageRef adtcore:name="$TMP"/></abapClass>';
  const args = { action: 'set_api_state', objectUri: '/sap/bc/adt/oo/classes/zcl_test', transport: '  A4HK900123  ' };

  it.each([
    { allowedTransports: ['A4HK900123'], lookup: true },
    { allowedTransports: ['*'], lookup: false },
    { allowedTransports: [], lookup: false },
  ])(
    'normalizes the API request and only looks up locks for restrictive lists ($allowedTransports)',
    async ({ allowedTransports, lookup }) => {
      mockFetch
        .mockResolvedValueOnce(mockResponse(200, classMeta, { 'x-csrf-token': 'T' }))
        .mockResolvedValueOnce(mockResponse(200, unreleased));
      if (lookup)
        mockFetch.mockResolvedValueOnce(
          mockResponse(
            200,
            '<DATA><RESULT>S</RESULT><LOCKS><HEADER><TRKORR>A4HK900123</TRKORR></HEADER></LOCKS></DATA>',
          ),
        );
      mockFetch.mockResolvedValueOnce(mockResponse(200, released)).mockResolvedValueOnce(mockResponse(200, released));
      const result = await handleToolCall(client(allowedTransports), DEFAULT_CONFIG, 'SAPManage', args);
      expect(result.isError).toBeUndefined();
      expect(mockFetch.mock.calls.filter(([url]) => String(url).includes('/transportchecks'))).toHaveLength(
        lookup ? 1 : 0,
      );
      const putCall = mockFetch.mock.calls.find((call) => call[1]?.method === 'PUT');
      expect(String(putCall?.[0])).toContain('?request=A4HK900123');
      expect(String(putCall?.[0])).not.toContain('%20');
    },
  );

  it.each([
    { scenario: 'conflicting locks', xml: unreleased, ids: ['A4HK900123', 'QASK900001'] },
    {
      scenario: 'aliased XML namespace',
      xml: unreleased.replaceAll('adtcore:', 'core:').replaceAll('xmlns:adtcore=', 'xmlns:core='),
      ids: ['QASK900001'],
    },
  ])('refuses an unsafe API release before PUT with $scenario', async ({ xml, ids }) => {
    const locks = ids
      .map((id) => `<LOCK_HOLDER><REQ_HEADER><TRKORR>${id}</TRKORR></REQ_HEADER></LOCK_HOLDER>`)
      .join('');
    mockFetch
      .mockResolvedValueOnce(mockResponse(200, classMeta, { 'x-csrf-token': 'T' }))
      .mockResolvedValueOnce(mockResponse(200, xml))
      .mockResolvedValue(mockResponse(200, `<DATA><RESULT>S</RESULT><LOCKS>${locks}</LOCKS></DATA>`));
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPManage', args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/SAP_ALLOWED_TRANSPORTS|ambiguous/i);
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/transportchecks'))).toBe(true);
    expect(mockFetch.mock.calls.some(([, init]) => init.method === 'PUT')).toBe(false);
  });

  it('requires the selected API contract to identify its own transport object under a restrictive list', async () => {
    const missing = unreleased.replace(/<ars:transportObject[^>]*\/>/, '');
    mockFetch
      .mockResolvedValueOnce(mockResponse(200, classMeta, { 'x-csrf-token': 'T' }))
      .mockResolvedValueOnce(mockResponse(200, missing));
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPManage', args);
    expect(result.content[0].text).toContain('unique transport object for API contract C1');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('refuses an inconclusive transport check under a restrictive list', async () => {
    mockFetch
      .mockResolvedValueOnce(mockResponse(200, classMeta, { 'x-csrf-token': 'T' }))
      .mockResolvedValueOnce(mockResponse(200, unreleased))
      .mockResolvedValueOnce(mockResponse(200, '<DATA/>'));
    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPManage', args);
    expect(result.content[0].text).toContain('did not confirm the API release transport check');
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('applies the caller transport rule to direct API release updates', async () => {
    await expect(client().setApiReleaseState(args.objectUri, { transport: 'QASK900001' })).rejects.toThrow(
      /SAP_ALLOWED_TRANSPORTS/,
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
