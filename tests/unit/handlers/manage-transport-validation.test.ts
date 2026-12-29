import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

describe('SAPManage transport validation through handleToolCall', () => {
  const client = () =>
    createClient().withSafety({
      ...unrestrictedSafetyConfig(),
      allowedPackages: ['$TMP'],
      allowedTransports: ['A4HK900123'],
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

  it('trims transport whitespace in set_api_state before building the ADT request URL', async () => {
    const unreleased = readFileSync(new URL('../../fixtures/xml/api-release-unreleased.xml', import.meta.url), 'utf-8');
    const released = unreleased
      .replace('ars:state="NOT_RELEASED"', 'ars:state="RELEASED"')
      .replace('ars:useInSAPCloudPlatform="false"', 'ars:useInSAPCloudPlatform="true"');
    const classMeta =
      '<abapClass xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:packageRef adtcore:name="$TMP"/></abapClass>';

    mockFetch
      .mockResolvedValueOnce(mockResponse(200, classMeta, { 'x-csrf-token': 'T' }))
      .mockResolvedValueOnce(mockResponse(200, unreleased))
      .mockResolvedValueOnce(
        mockResponse(200, '<DATA><LOCKS><HEADER><TRKORR>A4HK900123</TRKORR></HEADER></LOCKS></DATA>'),
      )
      .mockResolvedValueOnce(mockResponse(200, released))
      .mockResolvedValueOnce(mockResponse(200, released));

    const result = await handleToolCall(client(), DEFAULT_CONFIG, 'SAPManage', {
      action: 'set_api_state',
      objectUri: '/sap/bc/adt/oo/classes/zcl_test',
      transport: '  A4HK900123  ',
    });

    expect(result.isError).toBeUndefined();
    const putCall = mockFetch.mock.calls.find((call) => call[1]?.method === 'PUT');
    expect(String(putCall?.[0])).toContain('?request=A4HK900123');
    expect(String(putCall?.[0])).not.toContain('%20');
  });
});
