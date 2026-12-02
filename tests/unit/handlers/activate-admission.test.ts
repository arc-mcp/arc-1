import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

describe('SAPActivate type admission', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockFetch.mockImplementation(() => Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' })));
  });

  it.each(['XSLT', 'XSLT/VT', 'SHLP/DH', 'SIA1', 'SIA6', 'SIA7'])(
    'refuses single activation of %s before ADT I/O',
    async (type) => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', { type, name: 'ZTEST' });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('does not support object type');
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it.each(['XSLT', 'XSLT/VT', 'SHLP/DH', 'SIA1', 'SIA6', 'SIA7'])(
    'refuses a batch containing %s before discovery or lookup',
    async (type) => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', {
        objects: [
          { type: 'DESD', name: 'ZSDO' },
          { type: 'INCL', name: 'LZFGTOP' },
          { type, name: 'ZTEST' },
        ],
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('does not support object type');
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it('passes supported types including a transaction to the mixed activation batch', async () => {
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', {
      objects: [
        { type: 'DESD', name: 'ZSDO' },
        { type: 'TRAN/T', name: 'ZTRAN' },
        { type: 'CLAS/OC', name: 'ZCL_TEST' },
      ],
    });

    expect(result.isError).toBeUndefined();
    const activation = mockFetch.mock.calls.find(
      ([url, request]) => String(url).includes('/activation?') && request?.method === 'POST',
    );
    expect(String(activation?.[1]?.body)).toContain('/sap/bc/adt/ddic/desd/ZSDO');
    expect(String(activation?.[1]?.body)).toContain('/sap/bc/adt/vit/wb/object_type/trant/object_name/ZTRAN');
    expect(String(activation?.[1]?.body)).toContain('/sap/bc/adt/oo/classes/ZCL_TEST');
  });

  it('preserves the single-object program lookup when type is omitted', async () => {
    const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', { name: 'ZREPORT' });

    expect(result.isError).toBeUndefined();
    const activation = mockFetch.mock.calls.find(
      ([url, request]) => String(url).includes('/activation?') && request?.method === 'POST',
    );
    expect(String(activation?.[1]?.body)).toContain('/sap/bc/adt/programs/programs/ZREPORT');
  });
});
