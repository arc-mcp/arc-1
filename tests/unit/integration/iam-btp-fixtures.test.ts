import { beforeEach, expect, it } from 'vitest';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from '../handlers/setup-undici-mock.js';

const { IamFixtures } = await import('../../integration/iam-btp-fixtures.js');
const isolated = 'T01@tenant.example';
const preflight = (target: string | undefined, url = 'https://tenant.example') =>
  new IamFixtures(new AdtClient({ baseUrl: url }), []).preflight(url, target);

beforeEach(() => {
  mockFetch.mockReset().mockResolvedValue(mockResponse(200, '{"systemID":"T01","userName":"TESTER"}'));
});

it.each([undefined, 'true', 'T01@other.example'])('rejects IAM target %s before login', async (target) => {
  await expect(preflight(target)).rejects.toThrow('TEST_BTP_IAM_ISOLATED_TARGET');
  expect(mockFetch).not.toHaveBeenCalled();
});

it.each(['invalid', 'http://tenant.example', 'https://user@tenant.example'])(
  'rejects unsafe service URL %s before login',
  async (url) => {
    await expect(preflight(isolated, url)).rejects.toThrow('TEST_BTP_IAM_ISOLATED_TARGET');
    expect(mockFetch).not.toHaveBeenCalled();
  },
);

it('refuses another SAP system even at the confirmed host', async () => {
  await expect(preflight('T02@tenant.example')).rejects.toThrow('system ID');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it('requires a named SAP author even on the confirmed system', async () => {
  mockFetch.mockResolvedValueOnce(mockResponse(200, '{"systemID":"T01"}'));
  await expect(preflight(isolated)).rejects.toThrow('named SAP author');
});

it('accepts the isolated host and system ID confirmed by the current ADT session', async () => {
  await expect(preflight(isolated)).resolves.toBeUndefined();
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
