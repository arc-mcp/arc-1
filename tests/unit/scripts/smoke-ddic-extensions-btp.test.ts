import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { loadKey, login, components } = vi.hoisted(() => ({
  loadKey: vi.fn(),
  login: vi.fn().mockResolvedValue('test'),
  components: vi.fn(),
}));
vi.mock('../../../src/adt/oauth.js', () => ({ loadServiceKeyFile: loadKey, createBearerTokenProvider: () => login }));
vi.mock('../../../src/adt/client.js', () => ({
  AdtClient: class {
    getInstalledComponents = components;
  },
}));
vi.mock('../../../src/server/server.js', () => ({
  createServer: () => {
    throw new Error('Reached MCP setup');
  },
}));
vi.mock('../../../src/server/logger.js', () => ({ initLogger: vi.fn() }));

const key = { url: 'https://another-tenant.example', uaa: { url: 'https://auth.example' } };
const run = () => import('../../../scripts/smoke-ddic-extensions-btp.js');

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('TEST_BTP_SERVICE_KEY_FILE', 'selected.json');
  vi.stubEnv('TEST_BTP_ACCESS_TOKEN', '');
  loadKey.mockReturnValue(key);
  components.mockResolvedValue([{ name: 'SAP_CLOUD' }]);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(['', 'supplied'])('verifies SAP_CLOUD before MCP setup with token %j', async (token) => {
  vi.stubEnv('TEST_BTP_ACCESS_TOKEN', token);
  await expect(run()).rejects.toThrow('Reached MCP setup');
  expect(loadKey).toHaveBeenCalledWith('selected.json');
  expect(login).toHaveBeenCalledTimes(token ? 0 : 1);
  expect(components).toHaveBeenCalledOnce();
});

it.each([
  [{ ...key, url: 'http://abap.example' }, 'supplied'],
  [{ ...key, url: 'https://user:password@abap.example' }, ''],
  [{ ...key, uaa: { url: 'http://auth.example' } }, ''],
  [{ ...key, uaa: { url: 'https://user@auth.example' } }, 'supplied'],
  [{ ...key, url: 'malformed' }, ''],
] as const)('rejects unsafe endpoints before login or SAP requests (%#)', async (invalid, token) => {
  vi.stubEnv('TEST_BTP_ACCESS_TOKEN', token);
  loadKey.mockReturnValue(invalid);
  await expect(run()).rejects.toThrow(/^Expected HTTPS endpoints without embedded credentials\.$/);
  expect(login).not.toHaveBeenCalled();
  expect(components).not.toHaveBeenCalled();
});

it('requires an explicit test key', async () => {
  vi.stubEnv('TEST_BTP_SERVICE_KEY_FILE', undefined);
  await expect(run()).rejects.toThrow('TEST_BTP_SERVICE_KEY_FILE');
  expect(loadKey).not.toHaveBeenCalled();
});

it('refuses other systems before MCP setup', async () => {
  components.mockResolvedValue([{ name: 'SAP_BASIS' }]);
  await expect(run()).rejects.toThrow('SAP_CLOUD');
});

it('reports a login failure without the OAuth response', async () => {
  login.mockRejectedValueOnce(new Error('OAuth token exchange failed (400): private response'));
  await expect(run()).rejects.toThrow(/^BTP browser login failed \(HTTP 400\)\.$/);
  expect(components).not.toHaveBeenCalled();
});

it('reports a rejected token without the SAP response', async () => {
  vi.stubEnv('TEST_BTP_ACCESS_TOKEN', 'supplied');
  const { AdtApiError } = await import('../../../src/adt/errors.js');
  components.mockRejectedValueOnce(new AdtApiError('private response', 401, '/sap/bc/adt/system/components'));
  await expect(run()).rejects.toThrow(/^BTP component discovery failed \(HTTP 401\)\.$/);
});
