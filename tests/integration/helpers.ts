/**
 * Integration test helpers for ARC-1.
 *
 * Integration tests run against a live SAP system.
 * Missing SAP credentials are treated as a test setup error (hard fail).
 *
 * Credentials (resolved in priority order):
 *   TEST_SAP_URL      > SAP_URL
 *   TEST_SAP_USER     > SAP_USER
 *   TEST_SAP_PASSWORD > SAP_PASSWORD
 *   TEST_SAP_CLIENT   > SAP_CLIENT   (default: 100)
 *   TEST_SAP_LANGUAGE > SAP_LANGUAGE  (default: EN)
 *   TEST_SAP_INSECURE > SAP_INSECURE (default: false)
 *
 * Using TEST_SAP_* lets a running MCP server and integration tests
 * point at different users/systems simultaneously.
 */

import { config } from 'dotenv';
import { AdtClient } from '../../src/adt/client.js';
import { createBearerTokenProvider, loadServiceKeyFile, parseServiceKey } from '../../src/adt/oauth.js';
import { unrestrictedSafetyConfig } from '../../src/adt/safety.js';
import { validateBtpTestKey } from '../helpers/btp-test-key.js';

// Load .env before anything else
config();

/** Check if SAP credentials are configured */
export function hasSapCredentials(): boolean {
  return !!(process.env.TEST_SAP_URL || process.env.SAP_URL);
}

/** Assert SAP credentials are configured; throw with actionable setup message if not. */
export function requireSapCredentials(): void {
  const url = process.env.TEST_SAP_URL || process.env.SAP_URL;
  const user = process.env.TEST_SAP_USER || process.env.SAP_USER;
  const password = process.env.TEST_SAP_PASSWORD || process.env.SAP_PASSWORD;

  if (!url || !user || !password) {
    throw new Error(
      [
        'Integration test setup error: SAP credentials are required.',
        'Set TEST_SAP_URL, TEST_SAP_USER, TEST_SAP_PASSWORD (or SAP_URL, SAP_USER, SAP_PASSWORD).',
      ].join(' '),
    );
  }
}

/** Check if BTP service key is configured (file path or inline JSON) */
export function hasBtpCredentials(): boolean {
  return !!(
    process.env.TEST_BTP_SERVICE_KEY_FILE ||
    process.env.TEST_BTP_SERVICE_KEY ||
    process.env.SAP_BTP_SERVICE_KEY_FILE
  );
}

/**
 * Client options for the BTP test system. TEST_BTP_ACCESS_TOKEN reuses a named-user login (ADT rejects
 * client_credentials tokens); without it the first request opens the browser.
 */
export function getBtpConnection() {
  const inline = process.env.TEST_BTP_SERVICE_KEY;
  const file = process.env.TEST_BTP_SERVICE_KEY_FILE;
  // One of them may come from .env, and some suites write: never guess the system.
  if (inline && file) throw new Error('Set TEST_BTP_SERVICE_KEY or TEST_BTP_SERVICE_KEY_FILE, not both (check .env).');
  const key = validateBtpTestKey(
    inline ? parseServiceKey(inline) : loadServiceKeyFile(file || process.env.SAP_BTP_SERVICE_KEY_FILE || ''),
  );
  const token = process.env.TEST_BTP_ACCESS_TOKEN;
  return {
    baseUrl: key.url,
    client: key.abap?.sapClient || '100',
    language: 'EN',
    bearerTokenProvider: token ? async () => token : createBearerTokenProvider(key),
  };
}

/** Skip reason message */
export const SKIP_REASON = 'No SAP credentials configured (set TEST_SAP_URL or SAP_URL in .env)';

/**
 * Create an ADT client configured for integration tests.
 *
 * @param languageOverride - optional SAP language to use instead of the env
 *   default (e.g. 'DE' for the issue #343 master-language round-trip test).
 */
export function getTestClient(languageOverride?: string): AdtClient {
  requireSapCredentials();

  const url = process.env.TEST_SAP_URL || process.env.SAP_URL || '';
  const username = process.env.TEST_SAP_USER || process.env.SAP_USER || '';
  const password = process.env.TEST_SAP_PASSWORD || process.env.SAP_PASSWORD || '';
  const client = process.env.TEST_SAP_CLIENT || process.env.SAP_CLIENT || '100';
  const language = languageOverride || process.env.TEST_SAP_LANGUAGE || process.env.SAP_LANGUAGE || 'EN';
  const insecure = (process.env.TEST_SAP_INSECURE || process.env.SAP_INSECURE) === 'true';
  const disableSaml = (process.env.TEST_SAP_DISABLE_SAML || process.env.SAP_DISABLE_SAML) === 'true';

  return new AdtClient({
    baseUrl: url,
    username,
    password,
    client,
    language,
    insecure,
    disableSaml,
    safety: unrestrictedSafetyConfig(),
  });
}
