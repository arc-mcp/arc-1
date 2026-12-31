import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBtpConnection, hasSapCredentials, requireSapCredentials } from '../../integration/helpers.js';

vi.mock('../../../src/adt/oauth.js', async (original) => ({
  ...(await original<typeof import('../../../src/adt/oauth.js')>()),
  createBearerTokenProvider: () => async () => 'browser login',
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

  it.each([
    ['supplied', 'supplied'],
    ['', 'browser login'],
  ])('uses BTP access token %j: %s', async (token, expected) => {
    const uaa = { url: 'https://uaa.example', clientid: 'id', clientsecret: 'secret' };
    vi.stubEnv('TEST_BTP_SERVICE_KEY', JSON.stringify({ url: 'https://abap.example', uaa }));
    vi.stubEnv('TEST_BTP_ACCESS_TOKEN', token);

    const connection = getBtpConnection();
    expect(connection).toMatchObject({ baseUrl: 'https://abap.example', client: '100' });
    await expect(connection.bearerTokenProvider()).resolves.toBe(expected);
  });
});
