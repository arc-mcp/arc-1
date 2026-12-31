import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBearerTokenProvider, loadServiceKeyFile } from '../../../src/adt/oauth.js';
import {
  getBtpConnection,
  hasBtpCredentials,
  hasSapCredentials,
  requireSapCredentials,
} from '../../integration/helpers.js';

vi.mock('../../../src/adt/oauth.js', async (original) => ({
  ...(await original<typeof import('../../../src/adt/oauth.js')>()),
  loadServiceKeyFile: vi.fn(),
  createBearerTokenProvider: vi.fn(() => async () => 'browser login'),
}));

const SAP_ENV_KEYS = [
  'TEST_SAP_URL',
  'TEST_SAP_USER',
  'TEST_SAP_PASSWORD',
  'SAP_URL',
  'SAP_USER',
  'SAP_PASSWORD',
] as const;

const originalEnv: Record<string, string | undefined> = Object.fromEntries(
  SAP_ENV_KEYS.map((key) => [key, process.env[key]]),
);

function clearSapEnv(): void {
  for (const key of SAP_ENV_KEYS) {
    delete process.env[key];
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const key of SAP_ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe('integration helpers credential enforcement', () => {
  it('throws when SAP credentials are missing', () => {
    clearSapEnv();

    expect(hasSapCredentials()).toBe(false);
    expect(() => requireSapCredentials()).toThrow(/Integration test setup error/);
  });

  it('accepts TEST_SAP_* credentials', () => {
    clearSapEnv();
    process.env.TEST_SAP_URL = 'http://example.sap.local:50000';
    process.env.TEST_SAP_USER = 'DEVELOPER';
    process.env.TEST_SAP_PASSWORD = 'secret';

    expect(hasSapCredentials()).toBe(true);
    expect(() => requireSapCredentials()).not.toThrow();
  });

  it('accepts SAP_* fallback credentials', () => {
    clearSapEnv();
    process.env.SAP_URL = 'http://example.sap.local:50000';
    process.env.SAP_USER = 'DEVELOPER';
    process.env.SAP_PASSWORD = 'secret';

    expect(hasSapCredentials()).toBe(true);
    expect(() => requireSapCredentials()).not.toThrow();
  });
});

describe('BTP integration target', () => {
  const uaa = { url: 'https://uaa.example', clientid: 'id', clientsecret: 'secret' };
  const inline = JSON.stringify({ url: 'https://abap.example', uaa });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TEST_BTP_SERVICE_KEY', undefined);
    vi.stubEnv('TEST_BTP_SERVICE_KEY_FILE', undefined);
    vi.stubEnv('SAP_BTP_SERVICE_KEY_FILE', undefined);
    vi.stubEnv('TEST_BTP_ACCESS_TOKEN', undefined);
    vi.mocked(loadServiceKeyFile).mockReturnValue({ url: 'https://file.example', uaa, abap: { sapClient: '200' } });
  });

  it.each([
    ['supplied', 'supplied'],
    ['', 'browser login'],
  ])('uses BTP access token %j: %s', async (token, expected) => {
    vi.stubEnv('TEST_BTP_SERVICE_KEY', inline);
    vi.stubEnv('SAP_BTP_SERVICE_KEY_FILE', 'server.json');
    vi.stubEnv('TEST_BTP_ACCESS_TOKEN', token);

    const connection = getBtpConnection();
    expect(connection).toMatchObject({ baseUrl: 'https://abap.example', client: '100' });
    await expect(connection.bearerTokenProvider()).resolves.toBe(expected);
    expect(createBearerTokenProvider).toHaveBeenCalledTimes(token ? 0 : 1);
  });

  it.each([
    ['test.json', undefined, 'test.json'],
    [undefined, 'server.json', 'server.json'],
    ['test.json', 'server.json', 'test.json'],
  ])('selects the test file before the server fallback (%#)', (testFile, serverFile, expected) => {
    vi.stubEnv('TEST_BTP_SERVICE_KEY_FILE', testFile);
    vi.stubEnv('SAP_BTP_SERVICE_KEY_FILE', serverFile);
    expect(hasBtpCredentials()).toBe(true);
    expect(getBtpConnection()).toMatchObject({ baseUrl: 'https://file.example', client: '200' });
    expect(loadServiceKeyFile).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it.each(['', 'preset'])('refuses an HTTP destination before login or token reuse (%#)', (token) => {
    vi.stubEnv('TEST_BTP_ACCESS_TOKEN', token);
    vi.stubEnv('TEST_BTP_SERVICE_KEY', JSON.stringify({ url: 'http://abap.example', uaa }));
    expect(getBtpConnection).toThrow('HTTPS');
    expect(createBearerTokenProvider).not.toHaveBeenCalled();
  });

  it('refuses an inline and a file test key together', () => {
    vi.stubEnv('TEST_BTP_SERVICE_KEY', inline);
    vi.stubEnv('TEST_BTP_SERVICE_KEY_FILE', 'test.json');
    expect(getBtpConnection).toThrow('not both');
  });
});
