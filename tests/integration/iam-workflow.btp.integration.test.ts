/** Opt-in end-to-end tests on a named-user BTP tenant. See docs/dev-guide.md. */

import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdtClient } from '../../src/adt/client.js';
import { createBearerTokenProvider, loadServiceKeyFile } from '../../src/adt/oauth.js';
import { defaultSafetyConfig } from '../../src/adt/safety.js';
import { startHttpServer } from '../../src/server/http.js';
import { createServer } from '../../src/server/server.js';
import { DEFAULT_CONFIG, type ServerConfig } from '../../src/server/types.js';
import { validateBtpTestKey } from '../helpers/btp-test-key.js';
import { type Fixture, IamFixtures } from './iam-btp-fixtures.js';
import { withIamProcesses } from './iam-btp-processes.js';

const enabled =
  process.env.npm_lifecycle_event === 'test:e2e:btp:iam' || process.env.TEST_BTP_IAM_WRITE_TESTS === 'true';
const nonce = () => `ZARC1_I${randomBytes(6).toString('hex').toUpperCase()}`;
const response = async (client: Client, tool: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 150_000 });
  const first = r.content as { type: string; text: string }[];
  expect(first[0]?.type).toBe('text');
  return { error: r.isError === true, text: first[0]!.text };
};
async function success(client: Client, tool: string, args: Record<string, unknown>) {
  const r = await response(client, tool, args);
  expect(r.error, r.text).toBe(false);
  return JSON.parse(r.text);
}
async function raceCreates(author: Client, other: Client, requests: Record<string, unknown>[]) {
  // Let both clients settle before the test releases its fixtures, also on a transport failure.
  const outcomes = await Promise.allSettled(
    requests.map((args, index) => response(index === 0 ? author : other, 'SAPWrite', args)),
  );
  const results = outcomes.map((outcome) => {
    if (outcome.status === 'rejected') throw outcome.reason;
    return outcome.value;
  });
  expect(
    results.filter((result) => !result.error),
    results.map((result) => result.text).join(' / '),
  ).toHaveLength(1);
  const winner = results.findIndex((result) => !result.error);
  return { winner, refusal: results[1 - winner]!.text };
}
const writeArgs = (f: Fixture, pkg: string, extra: Record<string, unknown> = {}) => ({
  action: 'create',
  type: f.type,
  name: f.name,
  package: pkg,
  ...extra,
});
const ids = (c: Fixture, a: Fixture) => ({ source: JSON.stringify({ catalogId: c.name, appId: a.name }) });
const triple = (f: Fixture, c: Fixture, a: Fixture) => ({
  businessCatalogAppAssignmentID: f.name,
  businessCatalogID: c.name,
  appID: a.name,
});

const describeIam = enabled ? describe : describe.skip;
describeIam('BTP IAM through authenticated Streamable HTTP MCP', () => {
  let server: Server;
  let fixtures: IamFixtures;
  let connection: { url: string; client: string; token: () => Promise<string> };
  let pkg: string, other: string;
  const author = new Client({ name: 'iam-author', version: '1' });
  const concurrent = new Client({ name: 'iam-second-author-session', version: '1' });
  const localOnly = new Client({ name: 'iam-default-developer', version: '1' });
  const reader = new Client({ name: 'iam-reader', version: '1' });
  beforeAll(async () => {
    pkg = process.env.TEST_BTP_IAM_PACKAGE ?? '';
    other = process.env.TEST_BTP_IAM_OTHER_PACKAGE ?? '';
    if (!pkg || !other || pkg === other) throw new Error('Provide two distinct project-owned local IAM test packages.');
    const key = validateBtpTestKey(loadServiceKeyFile(process.env.TEST_BTP_SERVICE_KEY_FILE ?? ''));
    if (process.env.TEST_BTP_IAM_ISOLATED_HOST !== new URL(key.url).host)
      throw new Error(
        'This suite makes SAP publish every unpublished catalog of the system. If nobody else works there, set TEST_BTP_IAM_ISOLATED_HOST to the host in the service key.',
      );
    const preset = process.env.TEST_BTP_ACCESS_TOKEN;
    const token = preset ? async () => preset : createBearerTokenProvider(key);
    const client = key.abap?.sapClient ?? '100';
    connection = { url: key.url, client, token };
    const packages = [pkg, other];
    fixtures = new IamFixtures(
      new AdtClient({
        baseUrl: key.url,
        client,
        language: 'EN',
        bearerTokenProvider: token,
        safety: { ...defaultSafetyConfig(), allowWrites: true, allowedPackages: packages },
      }),
      packages,
    );
    await fixtures.preflight();
    const developerKey = randomBytes(24).toString('hex');
    const authorKey = randomBytes(24).toString('hex'),
      readKey = randomBytes(24).toString('hex');
    const config: ServerConfig = {
      ...DEFAULT_CONFIG,
      url: key.url,
      client,
      systemType: 'btp',
      httpAddr: '127.0.0.1:0',
      transport: 'http-streamable',
      allowWrites: true,
      allowedPackages: packages,
      cacheMode: 'none',
      apiKeys: [
        { key: authorKey, profile: 'admin' },
        { key: developerKey, profile: 'developer' },
        { key: readKey, profile: 'viewer' },
      ],
    };
    server = await startHttpServer(() => createServer(config, { bearerTokenProvider: token }), config);
    if (!server.listening) await once(server, 'listening');
    const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
    for (const [sdk, credential] of [
      [author, authorKey],
      [concurrent, authorKey],
      [reader, readKey],
      [localOnly, developerKey],
    ] as const)
      await sdk.connect(
        new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }),
      );
  }, 160_000);
  afterAll(async () => {
    try {
      await fixtures?.cleanup();
    } finally {
      try {
        await Promise.all([author.close(), concurrent.close(), reader.close(), localOnly.close()]);
      } finally {
        if (server?.listening)
          await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      }
    }
  }, 240_000);

  // First, because SAP publishes every catalog of the system soon after any catalog is published or deleted.
  // The explicit publication waits for that run. No later test deletes a catalog, so theirs stay unpublished.
  it('refuses an assignment to a published catalog', async () => {
    const n = nonce(),
      app = await fixtures.reserve('SIA6', `${n}_EXT`),
      cat = await fixtures.reserve('SIA1', `${n}_BC`),
      link = await fixtures.reserve('SIA7', `${n}_BC_0001`);
    for (const f of [app, cat])
      await success(author, 'SAPWrite', writeArgs(f, pkg, { description: 'ARC-1 disposable IAM test' }));
    await fixtures.publishEmpty(cat);
    const published = await response(author, 'SAPWrite', writeArgs(link, pkg, ids(cat, app)));
    expect(published.error).toBe(true);
    expect(published.text).toMatch(/unpublished status/i);
    expect(await fixtures.read(link)).toBeNull();
    expect(await fixtures.members(cat)).toEqual([]);
  }, 240_000);

  it('creates two links and preserves both triples across independent readers', async () => {
    const n = nonce();
    const first = await fixtures.reserve('SIA6', `${n}_A_EXT`),
      second = await fixtures.reserve('SIA6', `${n}_B_EXT`);
    const cat = await fixtures.reserve('SIA1', `${n}_BC`);
    const one = await fixtures.reserve('SIA7', `${n}_BC_0001`),
      two = await fixtures.reserve('SIA7', `${n}_BC_0002`);
    for (const f of [first, second, cat])
      await success(author, 'SAPWrite', writeArgs(f, pkg, { description: 'ARC-1 disposable IAM test' }));
    for (const [link, app] of [
      [one, first],
      [two, second],
    ] as const) {
      expect(await success(author, 'SAPWrite', writeArgs(link, pkg, ids(cat, app)))).toMatchObject({
        name: link.name,
        catalogId: cat.name,
        appId: app.name,
        package: pkg,
      });
    }
    const rows = await fixtures.members(cat);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining(triple(one, cat, first)),
        expect.objectContaining(triple(two, cat, second)),
      ]),
    );
    for (const f of [first, second, cat, one, two]) {
      const raw = await fixtures.read(f);
      expect(raw).toBeTruthy();
      const read = await success(reader, 'SAPRead', { type: f.type, name: f.name, version: 'active' });
      expect(read).toMatchObject({ type: f.type, name: f.name, package: pkg, definition: raw!.xml });
    }
    for (const f of [first, cat, one]) {
      const inactive = await response(reader, 'SAPRead', { type: f.type, name: f.name, version: 'inactive' });
      expect(inactive.error).toBe(true);
      expect(inactive.text).toContain('active definition only');
    }
    const activate = await response(author, 'SAPActivate', { type: one.type, name: one.name });
    expect(activate.error).toBe(true);
    expect(activate.text).toContain('does not support object type');
    const before = (await fixtures.read(one))!.xml;
    const existing = await response(concurrent, 'SAPWrite', writeArgs(one, pkg, ids(cat, second)));
    expect(existing.error).toBe(true);
    expect(existing.text).toMatch(/already exists/i);
    expect((await fixtures.read(one))?.xml).toBe(before);
    expect(await fixtures.members(cat)).toEqual(rows);
  }, 360_000);

  it('gives simultaneous same-name app creates one winner and preserves the winning package and description', async () => {
    const f = await fixtures.reserve('SIA6', `${nonce()}_EXT`, [pkg, other]);
    const requests = [
      writeArgs(f, pkg, { description: 'First candidate' }),
      writeArgs(f, other, { description: 'Second candidate' }),
    ];
    const { winner, refusal } = await raceCreates(author, concurrent, requests);
    const stored = (await fixtures.read(f))!.object;
    expect(stored.packageRef['@_name']).toBe(requests[winner]!.package);
    expect(stored['@_description']).toBe(winner === 0 ? 'First candidate' : 'Second candidate');
    expect(stored.content).toMatchObject({ appID: f.name, appType: 'EXT', services: '', auths: '', restrictions: '' });

    // On 921 SP04 both requests can pass the absence check. Only one matches the stored app.
    if (refusal.startsWith('The stored SIA6 definition differs from the requested identity, package or content.')) {
      expect(refusal).toContain('Create completion is unconfirmed.');
      expect(refusal).toContain('SAP accepted the create request. Read the object in SAPRead or ADT before retrying.');
    } else {
      expect(refusal).toMatch(/already exist|duplicate/i);
    }
  }, 180_000);

  it('serializes competing assignment IDs for the same catalog and app', async () => {
    const n = nonce(),
      app = await fixtures.reserve('SIA6', `${n}_EXT`),
      cat = await fixtures.reserve('SIA1', `${n}_BC`);
    const choices = [await fixtures.reserve('SIA7', `${n}_BC_0001`), await fixtures.reserve('SIA7', `${n}_BC_0002`)];
    for (const f of [app, cat])
      await success(author, 'SAPWrite', writeArgs(f, pkg, { description: 'ARC-1 disposable IAM test' }));
    const { winner, refusal } = await raceCreates(
      author,
      concurrent,
      choices.map((f) => writeArgs(f, pkg, ids(cat, app))),
    );
    expect(refusal).toMatch(/is locked|lock to be released|being edited|already appears|already assigned/i);
    const rows = await fixtures.members(cat);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(triple(choices[winner]!, cat, app));
    expect(await fixtures.read(choices[1 - winner]!)).toBeNull();
    expect((await fixtures.read(choices[winner]!))?.object.content).toMatchObject(triple(choices[winner]!, cat, app));
  }, 240_000);

  it('round-trips the packaged CLI and stdio server against native SAP', async () => {
    const prefix = `${nonce()}_`;
    const app = await fixtures.reserve('SIA6', `${prefix.padEnd(31, 'A')}_EXT`);
    const cat = await fixtures.reserve('SIA1', `${prefix.padEnd(32, 'C')}_BC`);
    const link = await fixtures.reserve('SIA7', `${cat.name}_0001`);
    expect([app.name.length, cat.name.length, link.name.length]).toEqual([35, 35, 40]);
    const description = 'ARC-1 "fixture" & <QA>';
    await withIamProcesses(
      connection.url,
      connection.client,
      await connection.token(),
      [pkg, other],
      async (stdio, cli) => {
        expect(await cli('SAPWrite', writeArgs(app, pkg, { description }))).toMatchObject({
          name: app.name,
          package: pkg,
        });
        expect((await fixtures.read(app))?.object['@_description']).toBe(description);
        await success(stdio, 'SAPWrite', writeArgs(cat, pkg, { description }));
        expect((await fixtures.read(cat))?.object['@_description']).toBe(description);
        await success(stdio, 'SAPWrite', writeArgs(link, pkg, ids(cat, app)));
        const raw = await fixtures.read(link);
        const read = await cli('SAPRead', { type: link.type, name: link.name });
        expect(read).toMatchObject({
          assignmentId: link.name,
          catalogId: cat.name,
          appId: app.name,
          package: pkg,
          definition: raw!.xml,
        });
        const rows = await fixtures.members(cat);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject(triple(link, cat, app));
      },
    );
  }, 360_000);

  it('denies viewer writes, cross-package links and native lock contention', async () => {
    const n = nonce(),
      app = await fixtures.reserve('SIA6', `${n}_EXT`),
      cat = await fixtures.reserve('SIA1', `${n}_BC`);
    const outsideApp = await fixtures.reserve('SIA6', `${n}_OTHER_EXT`, [other]);
    const link = await fixtures.reserve('SIA7', `${n}_BC_0001`, [pkg, other]);
    const list = await reader.listTools();
    expect(list.tools.map((t) => t.name)).not.toContain('SAPWrite');
    const denied = await response(reader, 'SAPWrite', writeArgs(app, pkg, { description: 'Denied viewer write' }));
    expect(denied.error).toBe(true);
    expect(denied.text).toMatch(/scope|permission|not available|not allowed|unknown tool/i);
    const outsideProfile = await response(
      localOnly,
      'SAPWrite',
      writeArgs(app, pkg, { description: 'Blocked developer package' }),
    );
    expect(outsideProfile.error).toBe(true);
    expect(outsideProfile.text).toContain('blocked by safety configuration');
    expect(await fixtures.read(app)).toBeNull();
    await success(author, 'SAPWrite', writeArgs(outsideApp, other, { description: 'Second local package' }));
    for (const f of [app, cat])
      await success(author, 'SAPWrite', writeArgs(f, pkg, { description: 'ARC-1 disposable IAM test' }));
    const args = writeArgs(link, pkg, ids(cat, app));
    const wrong = await response(author, 'SAPWrite', writeArgs(link, pkg, ids(cat, outsideApp)));
    expect(wrong.error).toBe(true);
    expect(wrong.text).toContain('share the same verified local package');
    expect(await fixtures.read(link)).toBeNull();
    expect(await fixtures.members(cat)).toEqual([]);
    await fixtures.locked(app, async () => {
      const blocked = await response(concurrent, 'SAPWrite', args);
      expect(blocked.error).toBe(true);
      expect(blocked.text).toMatch(/is locked|being edited/i);
      expect(blocked.text).toContain('ADT editor holding the lock');
      expect(blocked.text).not.toMatch(/SM12|SE80/);
      expect(await fixtures.read(link)).toBeNull();
    });
    // The failed app lock must release the catalog lock before another session can acquire it.
    await fixtures.locked(cat, async () => expect(await fixtures.members(cat)).toEqual([]));
  }, 360_000);
});
