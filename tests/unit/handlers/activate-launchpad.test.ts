import { beforeEach, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue(mockResponse(404, ''));
});

it.each([
  {
    type: 'UIST/TOP',
    name: 'ZEXAMPLE_SPACE',
    guidance: 'SAPActivate(type="UIST", name=...) on its own',
  },
  {
    type: 'UIPG/TYP',
    name: 'ZEXAMPLE_PAGE',
    guidance: 'UIPG requires single-object SAPActivate',
  },
])('refuses a mixed activation batch with $type before any SAP request', async ({ type, name, guidance }) => {
  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPActivate', {
    action: 'activate',
    objects: [
      { type: 'PROG', name: 'ZEXAMPLE_PROGRAM' },
      { type, name },
    ],
  });

  expect(result.isError).toBe(true);
  expect(result.content[0]?.text).toContain(guidance);
  expect(mockFetch).not.toHaveBeenCalled();
});
