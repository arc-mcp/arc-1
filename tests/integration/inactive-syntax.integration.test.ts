import { beforeAll, describe, expect, it } from 'vitest';
import type { AdtClient } from '../../src/adt/client.js';
import { handleToolCall } from '../../src/handlers/dispatch.js';
import { DEFAULT_CONFIG } from '../../src/server/types.js';
import { requireOrSkip, SkipReason } from '../helpers/skip-policy.js';
import { getTestClient, requireSapCredentials } from './helpers.js';

// Read-only: SAP-standard programs have no inactive draft, so an inactive check must match the active one.
describe('inactive syntax check without a draft', () => {
  let client: AdtClient;
  beforeAll(() => {
    requireSapCredentials();
    client = getTestClient();
  });
  async function check(objectType: string, name: string, version: string) {
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SYNTAX',
      objectType,
      name,
      version,
    });
    return JSON.parse(String(result.content[0]?.text));
  }
  it.for([
    ['PROG', 'RSHOWTIM'],
    ['FUGR', 'SPO1'],
  ])('%s %s inactive falls back to the active source', async ([objectType, name], ctx) => {
    const active = await check(objectType, name, 'active');
    expect(active.checked).toBe(true);
    requireOrSkip(ctx, active.hasErrors ? undefined : true, SkipReason.NO_FIXTURE);
    expect(await check(objectType, name, 'inactive')).toMatchObject({ checked: true, hasErrors: false });
  });
});
