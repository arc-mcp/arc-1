import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => vi.fn());
const login = vi.hoisted(() => vi.fn().mockResolvedValue('test'));
const components = vi.hoisted(() => vi.fn());
vi.mock('../../../src/adt/oauth.js', () => ({ loadServiceKeyFile: loaded, createBearerTokenProvider: () => login }));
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
  loaded.mockReturnValue(key);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it('selects the explicit HTTPS key and confirms SAP_CLOUD before MCP setup', async () => {
  components.mockResolvedValue([{ name: 'SAP_CLOUD' }]);
  await expect(run()).rejects.toThrow('Reached MCP setup');
  expect(loaded).toHaveBeenCalledWith('selected.json');
  expect(components).toHaveBeenCalledOnce();
});

it('refuses unverified components before MCP setup', async () => {
  components.mockResolvedValue([{ name: 'SAP_BASIS' }]);
  await expect(run()).rejects.toThrow('SAP_CLOUD');
});

it('does not fall back to a server key', async () => {
  vi.stubEnv('TEST_BTP_SERVICE_KEY_FILE', undefined);
  vi.stubEnv('SAP_BTP_SERVICE_KEY_FILE', 'server.json');
  await expect(run()).rejects.toThrow('TEST_BTP_SERVICE_KEY_FILE');
  expect(loaded).not.toHaveBeenCalled();
});
it('does not print authentication details on preflight failure', async () => {
  login.mockRejectedValueOnce(new Error(key.uaa.url));
  await expect(run()).rejects.toThrow(/^BTP login or component discovery failed\.$/);
  expect(components).not.toHaveBeenCalled();
});
it.each([
  ['HTTP', { ...key, url: 'http://another-tenant.example' }],
  ['embedded credentials', { ...key, uaa: { url: 'https://user@auth.example' } }],
])('refuses %s before browser login', async (_reason, invalid) => {
  loaded.mockReturnValue(invalid);
  await expect(run()).rejects.toThrow('HTTPS');
  expect(login).not.toHaveBeenCalled();
});
