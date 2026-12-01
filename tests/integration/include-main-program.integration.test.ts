import { beforeAll, describe, expect, it, type TestContext } from 'vitest';
import type { AdtClient } from '../../src/adt/client.js';
import { AdtApiError } from '../../src/adt/errors.js';
import type { SyntaxMessage } from '../../src/adt/types.js';
import { findDeepNodes, parseXml } from '../../src/adt/xml-parser.js';
import { handleToolCall } from '../../src/handlers/dispatch.js';
import { DEFAULT_CONFIG } from '../../src/server/types.js';
import { requireOrSkip, SkipReason } from '../helpers/skip-policy.js';
import { getTestClient, requireSapCredentials } from './helpers.js';

// Read-only, SAP-standard includes: MSSY2MON (main program SAPMSSY2), LSPO1F01 (function group SPO1),
// <ICON> (included by many programs). Verified on SAP_BASIS 7.50, 7.58 and 8.16.
describe('INCL syntax check in its main program (#1305)', () => {
  let client: AdtClient;
  beforeAll(() => {
    requireSapCredentials();
    client = getTestClient();
  });
  async function check(args: Record<string, unknown>) {
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SYNTAX',
      objectType: 'INCL',
      ...args,
    });
    expect(result.isError, String(result.content[0]?.text)).not.toBe(true);
    return JSON.parse(String(result.content[0]?.text));
  }
  async function metadata(ctx: TestContext, name: string): Promise<Record<string, unknown>> {
    const body = await client
      .getObjectMetadata(`/sap/bc/adt/programs/includes/${encodeURIComponent(name.toLowerCase())}`)
      .then((response) => response.body)
      .catch((err) => {
        if (err instanceof AdtApiError && err.isNotFound) return undefined;
        throw err;
      });
    requireOrSkip(ctx, body, SkipReason.NO_FIXTURE);
    // A readable include must parse: a broken parser fails here instead of skipping as NO_FIXTURE.
    const include = findDeepNodes(parseXml(body), 'abapInclude')[0];
    expect(include, `abapInclude envelope for ${name}`).toBeDefined();
    return include ?? {};
  }
  const errors = (result: { messages: SyntaxMessage[] }) => result.messages.filter((m) => m.severity === 'error');

  for (const name of ['MSSY2MON', 'LSPO1F01']) {
    it(`checks ${name} and unsaved text in its main program`, async (ctx) => {
      requireOrSkip(ctx, findDeepNodes(await metadata(ctx, name), 'contextRef')[0], SkipReason.NO_FIXTURE);
      const active = await check({ name });
      // SAP standard code: a context-free or structural check would report false errors here.
      expect(active).toMatchObject({ checked: true });
      expect(errors(active)).toEqual([]);
      // No draft exists: the inactive check must match the active one, not report the include as empty.
      const inactive = await check({ name, version: 'inactive' });
      expect(inactive).toMatchObject({ checked: true });
      expect(errors(inactive)).toEqual([]);
      const { source } = await client.getInclude(name);
      const candidate = await check({
        name,
        source: `${source}\nFORM arc1_candidate.\n  arc1_candidate_error.\nENDFORM.`,
      });
      expect(candidate).toMatchObject({ checked: true, hasErrors: true });
      expect(
        errors(candidate).some(
          (m) => /ARC1_CANDIDATE_ERROR/i.test(m.text) && m.uri?.toLowerCase().includes(name.toLowerCase()),
        ),
      ).toBe(true);
    }, 120_000);
  }

  it('names main programs instead of checking <ICON>', async (ctx) => {
    const count = Number((await metadata(ctx, '<ICON>'))['@_contextRefCount'] ?? 0);
    requireOrSkip(ctx, count > 1 ? count : undefined, SkipReason.NO_FIXTURE);
    const result = await check({ name: '<ICON>' });
    expect(result).toMatchObject({
      checked: false,
      hasErrors: true,
      statusText: `Include <ICON> has ${count} main programs`,
    });
    expect(result.messages[0].text).toMatch(/for example (PROG|FUGR|CLAS) /);
  }, 60_000);

  it('keeps not found for an unknown include', async () => {
    const result = await check({ name: 'ZARC1_NO_SUCH_INCL_1305' });
    expect(result).toMatchObject({ checked: false, hasErrors: true });
    expect(result.statusText).toContain('was not found');
  }, 60_000);
});
