import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import type { AdtClient } from '../../src/adt/client.js';
import { AdtApiError } from '../../src/adt/errors.js';
import type { SyntaxMessage } from '../../src/adt/types.js';
import { findDeepNodes, parseXml } from '../../src/adt/xml-parser.js';
import { handleToolCall } from '../../src/handlers/dispatch.js';
import { DEFAULT_CONFIG } from '../../src/server/types.js';
import { deleteProgramFixture } from '../helpers/program-cleanup.js';
import { requireOrSkip, SkipReason } from '../helpers/skip-policy.js';
import { generateUniqueName } from './crud-harness.js';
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

// 7.50 refused both activations with "Select a master program" until ARC-1 passed ?context=.
describe('INCL activation in its main program', () => {
  const client = getTestClient();
  const main = generateUniqueName('ZARC1_ACTM');
  const include = generateUniqueName('ZARC1_ACTI');
  const call = (tool: string, args: Record<string, unknown>) => handleToolCall(client, DEFAULT_CONFIG, tool, args);
  const created: Array<'INCL' | 'PROG'> = [];
  const ok = async (tool: string, args: Record<string, unknown>) => {
    const result = await call(tool, args);
    expect(result.isError, String(result.content[0]?.text)).not.toBe(true);
  };
  // Register a fixture only once SAP confirms its creation, then write its source.
  const create = async (type: 'INCL' | 'PROG', name: string, source: string) => {
    await ok('SAPWrite', { action: 'create', type, name, package: '$TMP', description: 'ARC-1 include activation' });
    created.push(type);
    await ok('SAPWrite', { action: 'update', type, name, source });
  };
  beforeAll(() => requireSapCredentials());
  afterAll(async () => {
    const failures: string[] = [];
    // Only fixtures this test created; the main program first, since SAP refuses to delete a referenced include.
    for (const type of created.reverse()) {
      try {
        const result =
          type === 'PROG'
            ? await deleteProgramFixture(call, main)
            : await call('SAPWrite', { action: 'delete', type, name: include });
        if (result.isError) failures.push(String(result.content[0]?.text));
      } catch (err) {
        failures.push(String(err));
      }
    }
    expect(failures, 'temporary include fixtures must be deleted').toEqual([]);
  });

  it('activates a new include with its main program, then the include alone', async () => {
    const source = (n: number) => `DATA gv_arc1_${n} TYPE i.`;
    await create('INCL', include, source(1));
    await create('PROG', main, `REPORT ${main.toLowerCase()}.\nINCLUDE ${include.toLowerCase()}.\nWRITE gv_arc1_1.`);
    await ok('SAPActivate', {
      objects: [
        { type: 'INCL', name: include },
        { type: 'PROG', name: main },
      ],
    });
    const active = { version: 'active' } as const;
    expect((await client.getInclude(include, active)).source).toContain('gv_arc1_1');
    expect((await client.getProgram(main, active)).source).toContain('WRITE gv_arc1_1');
    await ok('SAPWrite', { action: 'update', type: 'INCL', name: include, source: `${source(1)}\n${source(2)}` });
    await ok('SAPActivate', { type: 'INCL', name: include });
    expect((await client.getInclude(include, active)).source).toContain('gv_arc1_2');
  }, 180_000);
});
