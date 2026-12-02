import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const pkg = 'ZIAM',
  name = 'ZASSIGN',
  catalogId = 'ZCAT',
  appId = 'ZAPP';
const config = { ...DEFAULT_CONFIG, systemType: 'btp' as const, allowWrites: true, allowedPackages: [pkg] };
const args = {
  action: 'create',
  type: 'SIA7',
  name,
  package: pkg,
  source: JSON.stringify({ catalogId, appId }),
};
const base = '/sap/bc/adt/aps/cloud/iam/';
const link =
  '<templateLinks><templateLink rel="bucapps" template="/sap/bc/adt/aps/cloud/iam/sia1/$bucapps{?name}"/></templateLinks>';
const discovery = `<service><workspace>${['sia1', 'sia6', 'sia7'].map((t) => `<collection href="${base}${t}"><category term="${t}" scheme="http://www.sap.com/aps/cloud/iam"/>${t === 'sia1' ? link : ''}</collection>`).join('')}</workspace></service>`;
const meta = (type: string, n: string, p: string, content: string) =>
  `<${type.toLowerCase()} type="${type}" name="${n}" description="Link"><packageRef name="${p}"/><content>${content}</content></${type.toLowerCase()}>`;
const assignment = (id: string, app: string) =>
  `<businessCatalogAppAssignmentID>${id}</businessCatalogAppAssignmentID><businessCatalogID>${catalogId}</businessCatalogID><appID>${app}</appID>`;
const oldRow = `<bucapp>${assignment('ZOLD', 'ZOTHER')}</bucapp>`;
const newRow = `<bucapp>${assignment(name, appId)}</bucapp>`;
const contentMime = 'application/vnd.sap.adt.blues.v1+xml';
const listMime = 'application/vnd.sap.adt.iam.bucapps+xml';
interface Variation {
  catalogPackage?: string;
  lockedAppPackage?: string;
  published?: boolean;
  publishesUnderLock?: boolean;
  services?: string;
  template?: boolean;
  lockFailure?: boolean;
  corr?: boolean;
  before?: string;
  after?: string;
  wrongAssignment?: boolean;
  post?: number;
  unlockFailure?: boolean;
}
function backend(v: Variation = {}) {
  const events: string[] = [];
  let posted = false;
  mockFetch.mockImplementation(async (arg, options) => {
    const u = new URL(String(arg)),
      path = u.pathname;
    const reply = (status: number, body: string, mime = 'application/xml') =>
      mockResponse(status, body, { 'x-csrf-token': 'token', 'content-type': mime });
    if (path === '/sap/bc/adt/discovery')
      return reply(200, v.template === false ? discovery.replace(link, '') : discovery);
    if (path === '/sap/bc/adt/core/discovery') return reply(200, '<service/>');
    if (path === '/sap/bc/adt/core/http/systeminformation') return reply(200, '{"userName":"TEST"}');
    if (path === '/sap/bc/adt/system/components')
      return reply(
        200,
        '<feed><entry><id>SAP_BASIS</id><title>921;SAPK;0003;Basis</title></entry><entry><id>SAP_CLOUD</id><title>921</title></entry></feed>',
      );
    if (path === '/sap/bc/adt/packages/ziam')
      return reply(
        200,
        `<package name="${pkg}"><attributes recordChanges="false" packageType="development"/><transport><softwareComponent name="ZLOCAL"/></transport></package>`,
      );
    const obj = path.slice(base.length);
    if (u.searchParams.has('_action')) {
      const action = u.searchParams.get('_action');
      events.push(`${action} ${obj}`);
      if (action === 'LOCK' && obj.startsWith('sia6') && v.lockFailure) return reply(423, 'locked');
      if (action === 'UNLOCK' && obj.startsWith('sia6') && v.unlockFailure) return reply(400, 'failed unlock');
      return reply(200, `<LOCK><LOCK_HANDLE>1</LOCK_HANDLE>${v.corr ? '<CORRNR>TEST</CORRNR>' : ''}</LOCK>`);
    }
    if (obj === 'sia1/zcat')
      return reply(
        200,
        meta(
          'SIA1',
          catalogId,
          v.catalogPackage ?? pkg,
          `<businessCatalogID>${catalogId}</businessCatalogID><publishStatus>${v.published || (v.publishesUnderLock && events.length > 0) ? 'p' : 'u'}</publishStatus>`,
        ),
        contentMime,
      );
    if (obj === 'sia6/zapp')
      return reply(
        200,
        meta(
          'SIA6',
          appId,
          events.length ? (v.lockedAppPackage ?? pkg) : pkg,
          `<appID>${appId}</appID><appType>EXT</appType><services>${v.services ?? ''}</services><auths/><restrictions/>`,
        ),
        contentMime,
      );
    if (obj === 'sia7/zassign')
      return posted
        ? reply(200, meta('SIA7', name, pkg, assignment(name, v.wrongAssignment ? 'ZWRONG' : appId)), contentMime)
        : reply(404, '<exception><type id="ExceptionResourceNotFound"/></exception>');
    if (obj === 'sia1/$bucapps' && u.searchParams.get('name') === catalogId)
      return reply(200, `<bucapps>${posted ? (v.after ?? oldRow + newRow) : (v.before ?? oldRow)}</bucapps>`, listMime);
    if (obj === 'sia7' && options.method === 'POST') {
      expect(u.searchParams.get('_package')).toBe(pkg);
      expect(options.body).toContain(`adtcore:description="${name}"`);
      expect(options.body).toContain(`<sia7:appID>${appId}</sia7:appID>`);
      events.push('create');
      posted = true;
      return reply(v.post ?? 201, '');
    }
    throw new Error(`Unexpected request ${path}`);
  });
  return events;
}
beforeEach(() => vi.resetAllMocks());
const call = (extra = {}) => handleToolCall(createClient(), config, 'SAPWrite', { ...args, ...extra });
describe('local IAM assignment creation', () => {
  it('holds both locks while creating and verifies existing and new catalog members', async () => {
    const events = backend();
    const r = await call();
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(JSON.parse(r.content[0]!.text)).toEqual({ type: 'SIA7', name, package: pkg, catalogId, appId });
    expect(events).toEqual(['LOCK sia1/zcat', 'LOCK sia6/zapp', 'create', 'UNLOCK sia6/zapp', 'UNLOCK sia1/zcat']);
  });
  it('refuses a free-text assignment description before I/O', async () => {
    expect((await call({ description: 'A description SAP cannot return' })).isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it.each([
    undefined,
    '{}',
    '[]',
    'bad',
    JSON.stringify({ catalogId, appId, other: 1 }),
    JSON.stringify({ catalogId: '../Z', appId }),
  ])('validates typed source before I/O', async (source) => {
    const r = await call({ source });
    expect(r.isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it.each([
    [{ catalogPackage: 'ZOTHER' }, 'share the same verified local package'],
    [{ published: true }, 'unpublished status'],
    [{ services: '<entry/>' }, 'empty services, authorizations and restrictions'],
    [{ template: false }, 'does not advertise the catalog membership resource'],
  ] as const)('reports the exact failed parent precondition before locking', async (v, message) => {
    const events = backend(v);
    const result = await call();
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(message);
    expect(events).toEqual([]);
  });
  it.each([
    [{ lockFailure: true }, ['LOCK sia1/zcat', 'LOCK sia6/zapp', 'UNLOCK sia1/zcat']],
    [{ corr: true }, ['LOCK sia1/zcat', 'UNLOCK sia1/zcat']],
    [{ publishesUnderLock: true }, ['LOCK sia1/zcat', 'LOCK sia6/zapp', 'UNLOCK sia6/zapp', 'UNLOCK sia1/zcat']],
    [{ lockedAppPackage: 'ZOTHER' }, ['LOCK sia1/zcat', 'LOCK sia6/zapp', 'UNLOCK sia6/zapp', 'UNLOCK sia1/zcat']],
    [{ before: '<unrecognized/>' }, ['LOCK sia1/zcat', 'LOCK sia6/zapp', 'UNLOCK sia6/zapp', 'UNLOCK sia1/zcat']],
    [{ before: newRow }, ['LOCK sia1/zcat', 'LOCK sia6/zapp', 'UNLOCK sia6/zapp', 'UNLOCK sia1/zcat']],
  ] as const)('unwinds partial acquisitions and refuses stale ownership or an existing member', async (v, expected) => {
    const events = backend(v);
    expect((await call()).isError).toBe(true);
    expect(events).toEqual(expected);
  });
  it.each([
    { after: newRow },
    { after: oldRow },
    { after: oldRow.replace('ZOTHER', 'ZCHANGED') + newRow },
    { wrongAssignment: true },
    { unlockFailure: true },
    { post: 503, unlockFailure: true },
  ])('keeps post failures uncertain and never repeats the create', async (v) => {
    const events = backend(v);
    const r = await call();
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toMatch(/unknown|before retrying|before repeating|verify/i);
    expect(events.filter((e) => e === 'create')).toHaveLength(1);
    expect(events.at(-1)).toBe('UNLOCK sia1/zcat');
  });
});
