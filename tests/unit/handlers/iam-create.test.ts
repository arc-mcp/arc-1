import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { pinnedMutationAllowed } = await import('../../../src/server/multi-target-write-surface.js');
const collection = '/sap/bc/adt/aps/cloud/iam/sia1';
const mime = 'application/vnd.sap.adt.blues.v1+xml';
const name = '/ARC/CAT',
  pkg = 'ZDEMO',
  url = `${collection}/%2Farc%2Fcat`;
const config = { ...DEFAULT_CONFIG, systemType: 'btp' as const, allowWrites: true, allowedPackages: [pkg] };
const args = { action: 'create', type: 'SIA1', name, package: pkg, description: 'A & B' };
const discovery = `<service><workspace><collection href="${collection}"><category term="sia1" scheme="http://www.sap.com/aps/cloud/iam"/></collection></workspace></service>`;
const absent = '<exception><type id="ExceptionResourceNotFound"/></exception>';
const components =
  '<feed><entry><id>SAP_BASIS</id><title>921;SAPK;0003;Basis</title></entry><entry><id>SAP_CLOUD</id><title>921</title></entry></feed>';
const pack = `<package name="${pkg}"><attributes recordChanges="false" packageType="development"/><transport><softwareComponent name="ZLOCAL"/></transport></package>`;
const xml = `<sia1 type="SIA1" name="${name}" description="A &amp; B"><packageRef name="${pkg}"/><content><businessCatalogID>${name}</businessCatalogID></content></sia1>`;
function sap(
  overrides: {
    type?: 'SIA1' | 'SIA6';
    discovery?: string;
    installed?: string;
    pkg?: string;
    existing?: number;
    notFoundBody?: string;
    stored?: string;
    post?: number;
  } = {},
) {
  const posts: string[] = [];
  const term = (overrides.type ?? 'SIA1').toLowerCase();
  mockFetch.mockImplementation(async (arg, options) => {
    const path = new URL(String(arg)).pathname;
    const h = { 'x-csrf-token': 'test' };
    if (path === '/sap/bc/adt/discovery')
      return mockResponse(200, overrides.discovery ?? discovery.replaceAll('sia1', term), h);
    if (path === '/sap/bc/adt/system/components') return mockResponse(200, overrides.installed ?? components, h);
    if (path === '/sap/bc/adt/packages/zdemo') return mockResponse(200, overrides.pkg ?? pack, h);
    if (path === '/sap/bc/adt/core/http/systeminformation') return mockResponse(200, '{"userName":"TEST_USER"}', h);
    if (path === '/sap/bc/adt/core/discovery') return mockResponse(200, '<service/>', h);
    if (path === url.replace('sia1', term)) {
      const code = posts.length ? 200 : (overrides.existing ?? 404);
      return mockResponse(code, code === 200 ? (overrides.stored ?? xml) : (overrides.notFoundBody ?? absent), {
        'content-type': mime,
        ...h,
      });
    }
    if (path === collection.replace('sia1', term) && options.method === 'POST') {
      posts.push(String(options.body));
      return mockResponse(overrides.post ?? 201, '', h);
    }
    throw Error(`Unexpected request ${path}`);
  });
  return posts;
}
beforeEach(() => vi.resetAllMocks());

describe('SAPWrite local IAM business catalog create', () => {
  it.each(['0003', '0004'])('creates and verifies a catalog on SAP_BASIS 921 support package %s', async (sp) => {
    const posts = sap({ installed: components.replace('0003', sp) });
    const r = await handleToolCall(createClient(), config, 'SAPWrite', args);
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(JSON.parse(r.content[0]!.text)).toEqual({ type: 'SIA1', name, package: pkg });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain('adtcore:description="A &amp; B"');
    expect(posts[0]).toContain('adtcore:responsible="TEST_USER"');
  });
  it.each([
    { discovery: '<service><workspace/></service>' },
    { existing: 403 },
    { notFoundBody: '<html><body>Proxy could not find a route</body></html>' },
    { notFoundBody: '<exception><type id="ExceptionResourceNotAvailable"/></exception>' },
    { existing: 200 },
    { installed: components.replace('0003', '0002') },
    { installed: components.replace('0003', '0005') },
    { installed: components.replace('0003', '') },
    { installed: components.replace('921;SAPK;0003', '922;SAPK;0004') },
    { installed: components.replace('SAP_CLOUD', 'OTHER') },
    { installed: components.replace('</feed>', '<entry><id>SAP_ABA</id><title>921</title></entry></feed>') },
    { installed: components.replace('</feed>', '<entry><id>S4CORE</id><title>921</title></entry></feed>') },
    { pkg: pack.replace('recordChanges="false"', 'recordChanges="true"') },
    { pkg: pack.replace('ZLOCAL', 'OTHER') },
    { pkg: pack.slice(0, -3) },
    { installed: `<!DOCTYPE feed>${components}` },
    { pkg: pack.replace('ZDEMO', 'ZOTHER') },
  ])('refuses before POST when a precondition fails', async (overrides) => {
    const posts = sap(overrides);
    expect((await handleToolCall(createClient(), config, 'SAPWrite', args)).isError).toBe(true);
    expect(posts).toHaveLength(0);
  });
  it.each([{ stored: xml.replace('ZDEMO', 'ZOTHER') }, { stored: xml.replace('A &amp; B', 'old') }, { post: 503 }])(
    'reports an uncertain outcome without repeating POST',
    async (overrides) => {
      const posts = sap(overrides);
      const r = await handleToolCall(createClient(), config, 'SAPWrite', args);
      expect(r.isError).toBe(true);
      expect(r.content[0]?.text).toMatch(/unknown|before retrying|before repeating|verify/i);
      expect(posts).toHaveLength(1);
    },
  );
  it.each([
    { package: 'ZOTHER' },
    { transport: 'ABC123' },
    { dryRun: true },
    { source: '<xml/>' },
    { action: 'delete' },
    { name: '../ZCAT' },
    { name: 'Z'.repeat(36) },
    { description: 'x'.repeat(61) },
  ])('rejects unauthorized or out-of-scope input before SAP I/O', async (extra) => {
    const c = createClient();
    const r = await handleToolCall(c.withSafety({ ...c.safety, allowedPackages: [pkg] }), config, 'SAPWrite', {
      ...args,
      ...extra,
    });
    expect(r.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it('denies pinned mutation even with write opt-ins', () => {
    expect(
      pinnedMutationAllowed('SAPWrite', args, {
        ...config,
        ppEnabled: true,
        ppStrict: true,
        multiTargetWrite: {
          target: 'TEST',
          enabled: true,
          allowedPackages: [pkg],
          allowedTransports: [],
          serverAllowedTransports: [],
        },
      }),
    ).toBe(false);
  });
});

const appXml = xml
  .replaceAll('sia1', 'sia6')
  .replaceAll('SIA1', 'SIA6')
  .replaceAll('businessCatalogID', 'appID')
  .replace('</content>', '<appType>EXT</appType><services/><auths/><restrictions/></content>');

describe('SAPWrite local external IAM app', () => {
  it('creates only the empty EXT definition and verifies it', async () => {
    const posts = sap({ type: 'SIA6', stored: appXml });
    const r = await handleToolCall(createClient(), config, 'SAPWrite', { ...args, type: 'SIA6' });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(JSON.parse(r.content[0]!.text)).toEqual({ type: 'SIA6', name, package: pkg });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain(`<sia6:appID>${name}</sia6:appID><sia6:appType>EXT</sia6:appType>`);
  });
  it.each([
    appXml.replace('>EXT<', '>IBS<'),
    appXml.replace('<services/>', '<services><service/></services>'),
    appXml.replace('<auths/>', ''),
  ])('rejects unexpected native app content', async (stored) => {
    const posts = sap({ type: 'SIA6', stored });
    const r = await handleToolCall(createClient(), config, 'SAPWrite', { ...args, type: 'SIA6' });
    expect(r.isError).toBe(true);
    expect(posts).toHaveLength(1);
  });
});
