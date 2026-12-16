/**
 * Live arc-1/embed checks: the host supplies the test user's Basic header per call; ARC-1 holds
 * no credentials. Missing SAP credentials fail the suite (docs/testing-skip-policy.md).
 *
 * Run: npm run test:integration -- tests/integration/embed.integration.test.ts
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { createAdtToolHost } from '../../src/embed/index.js';
import { requireSapCredentials } from './helpers.js';

function liveHost(id: string) {
  const user = process.env.TEST_SAP_USER || process.env.SAP_USER || '';
  const password = process.env.TEST_SAP_PASSWORD || process.env.SAP_PASSWORD || '';
  const authorization = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  return createAdtToolHost({
    id,
    url: process.env.TEST_SAP_URL || process.env.SAP_URL || '',
    client: process.env.TEST_SAP_CLIENT || process.env.SAP_CLIENT || '100',
    language: process.env.TEST_SAP_LANGUAGE || process.env.SAP_LANGUAGE || 'EN',
    insecure: (process.env.TEST_SAP_INSECURE || process.env.SAP_INSECURE) === 'true',
    requestHeaders: async () => ({ Authorization: authorization }),
  });
}

const READ_CLASS = { type: 'CLAS', name: 'CL_ABAP_CHAR_UTILITIES' };

describe('arc-1/embed live', () => {
  beforeAll(() => requireSapCredentials());

  it("reads a class and runs a search with the caller's own header", async () => {
    const host = await liveHost('embed-live-1');
    try {
      const read = await host.callTool('SAPRead', READ_CLASS, { user: 'embed-it' });
      expect(read.isError).not.toBe(true);
      expect(JSON.stringify(read.content)).toMatch(/cl_abap_char_utilities/i);

      const search = await host.callTool('SAPSearch', { query: 'CL_ABAP_CHAR_UTIL*' }, { user: 'embed-it' });
      expect(search.isError).not.toBe(true);
      expect(JSON.stringify(search.content)).toContain('CL_ABAP_CHAR_UTILITIES');
    } finally {
      await host.close();
    }
  });

  it('runs parallel reads through two hosts on the same system', async () => {
    const hosts = await Promise.all([liveHost('embed-live-a'), liveHost('embed-live-b')]);
    try {
      const results = await Promise.all(
        [...hosts, ...hosts].map((host, i) => host.callTool('SAPRead', READ_CLASS, { user: `embed-it-${i}` })),
      );
      expect(results.map((result) => result.isError)).not.toContain(true);
    } finally {
      await Promise.all(hosts.map((host) => host.close()));
    }
  });
});
