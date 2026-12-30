/** SAP_ALLOWED_TRANSPORTS on object writes in single-target mode; tests/unit/adt/http-pinned-write.test.ts covers corrNr. */
import { beforeEach, describe, expect, it } from 'vitest';
import { AdtSafetyError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { safeUpdateSource } = await import('../../../src/adt/crud.js');
const { apiCatalogObjectUrl, deleteApiCatalogObject } = await import('../../../src/adt/api-packages.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const ALLOWED = 'DEVK900001';
const OFF_LIST = 'QASK900001';
// Recording a change needs no permission to manage transports.
const safety = { ...unrestrictedSafetyConfig(), allowedTransports: ['DEVK9*'], allowTransportWrites: false };
const config = { ...DEFAULT_CONFIG, ...safety, lintBeforeWrite: false };
const client = new AdtClient({ baseUrl: 'http://sap:8000', username: 'u', password: 'p', safety });
const uri = '/sap/bc/adt/oo/classes/%2fns%2fzcl_test';
const move = {
  objectUri: uri,
  objectType: 'CLAS/OC',
  objectName: 'ZCL',
  oldPackage: 'ZOLD',
  newPackage: 'ZNEW',
};
const LOCKED = `<DATA><LOCKS><HEADER><TRKORR>${OFF_LIST}</TRKORR></HEADER></LOCKS></DATA>`;
const program = (name: string) => ({ type: 'PROG', name, source: `REPORT ${name.toLowerCase()}.` });

const answer = (body: string) =>
  mockFetch.mockImplementation(async () => mockResponse(200, body, { 'x-csrf-token': 'T' }));
const writes = () =>
  mockFetch.mock.calls
    .filter(([, init]) => ['POST', 'PUT', 'DELETE'].includes(init?.method))
    .map(([url]) => new URL(url));

beforeEach(() => {
  mockFetch.mockReset();
  answer('');
});

describe('single-target object transport ceiling', () => {
  it.each([
    ['SAPWrite', { action: 'create', ...program('ZNEW'), package: 'ZDEV' }],
    ['SAPWrite', { action: 'update', ...program('ZOLD') }],
    ['SAPWrite', { action: 'delete', type: 'CLAS', name: '/NS/ZCL_TEST' }],
    ['SAPWrite', { action: 'delete', type: 'SOD1', name: 'ZAPI' }],
    ['SAPManage', { action: 'create_package', name: 'ZNEW', description: 'new', superPackage: 'ZOLD' }],
    ['SAPManage', { action: 'change_package', ...move }],
    ['SAPManage', { action: 'set_api_state', objectUri: uri }],
    ['SAPGit', { action: 'clone', url: 'https://example.org/repo.git', package: 'ZNEW' }],
    ['SAPGit', { action: 'pull', repoId: '000000000001' }],
  ])('refuses %s %j with an off-list request before any SAP call', async (tool, args) => {
    const result = await handleToolCall(client, config, tool, { ...args, transport: OFF_LIST });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(`'${OFF_LIST}' is blocked by SAP_ALLOWED_TRANSPORTS`);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refuses a whole batch for a later off-list item before any SAP call', async () => {
    const objects = [
      { ...program('ZFIRST'), transport: ALLOWED },
      { ...program('ZNEXT'), transport: OFF_LIST },
    ];
    const result = await handleToolCall(client, config, 'SAPWrite', {
      action: 'batch_create',
      package: 'ZDEV',
      objects,
    });
    expect(result.content[0].text).toContain(OFF_LIST);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(['onprem', 'btp'] as const)(
    'normalizes the default batch request and item overrides on %s',
    async (systemType) => {
      const result = await handleToolCall(client, { ...config, systemType }, 'SAPWrite', {
        action: 'batch_create',
        transport: ' devk900001 ',
        package: 'ZDEV',
        objects: [
          { type: 'CLAS', name: 'ZCL_FIRST', transport: ' devk900002 ' },
          { type: 'CLAS', name: 'ZCL_NEXT' },
        ],
      });
      const createIds = writes()
        .filter((url) => url.pathname.endsWith('/oo/classes'))
        .map((url) => url.searchParams.get('corrNr'));
      expect(createIds, result.content[1]?.text ?? result.content[0]?.text).toEqual(['DEVK900002', 'DEVK900001']);
      expect(result.isError).toBeUndefined();
    },
  );

  it('refuses a padded off-list batch default before creating an entry with an explicit request', async () => {
    const result = await handleToolCall(client, config, 'SAPWrite', {
      action: 'batch_create',
      transport: ' QASK900001 ',
      package: 'ZDEV',
      objects: [{ ...program('ZFIRST'), transport: ALLOWED }, program('ZNEXT')],
    });
    expect(result.content[0].text).toContain(OFF_LIST);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('creates nothing when the create preflight finds an off-list request', async () => {
    answer(LOCKED);
    const objects = [{ ...program('ZFIRST'), transport: ALLOWED }, program('ZNEXT')];
    const result = await handleToolCall(client, config, 'SAPWrite', {
      action: 'batch_create',
      package: 'ZDEV',
      objects,
    });
    expect(JSON.parse(result.content[1].text).batch).toMatchObject({ phase: 'preflight', created: 0, failed: 1 });
    expect(writes().map((url) => url.pathname)).toEqual(['/sap/bc/adt/cts/transportchecks']);
  });

  it.each([undefined, ALLOWED])(
    'unlocks without saving when the lock is off-list (caller request %s)',
    async (given) => {
      answer(`<DATA><LOCK_HANDLE>LH</LOCK_HANDLE><CORRNR>${OFF_LIST}</CORRNR></DATA>`);
      await expect(safeUpdateSource(client.http, safety, uri, `${uri}/source/main`, 'src', given)).rejects.toThrow(
        AdtSafetyError,
      );
      expect(writes().map((url) => url.searchParams.get('_action'))).toEqual(['LOCK', 'UNLOCK']);
    },
  );

  it.each([
    ['create_package', { name: 'ZNEW', description: 'new', superPackage: 'ZOLD', responsible: 'TEST' }, LOCKED],
    ['change_package', move, LOCKED],
    ['change_package', { ...move, transport: ALLOWED }, `<transport>${OFF_LIST}</transport>`],
  ])('SAPManage %s %j stops when SAP names an off-list request', async (action, args, body) => {
    answer(body);
    // Only this user's list is restricted, so the server-wide corrNr check cannot help.
    const user = new AdtClient({ baseUrl: 'http://sap:8000', username: 'u', password: 'p' }).withSafety(safety);
    const result = await handleToolCall(user, config, 'SAPManage', { action, ...args });
    expect(result.content[0].text).toContain(`'${OFF_LIST}' is blocked by SAP_ALLOWED_TRANSPORTS`);
    expect(writes().filter(({ href }) => !/transportchecks|step=preview/.test(href))).toEqual([]);
  });

  it.each([undefined, ALLOWED])('deletes no API catalog locked in an off-list request (caller %s)', async (given) => {
    answer(
      `<checkResponse><object uri="${apiCatalogObjectUrl('SOD1', 'ZAPI')}" isDeletable="true"><lockingTransport><lockingTransport><trkorr>${OFF_LIST}</trkorr></lockingTransport></lockingTransport></object></checkResponse>`,
    );
    await expect(deleteApiCatalogObject(client.http, safety, 'SOD1', 'ZAPI', given)).rejects.toThrow(AdtSafetyError);
    expect(writes().map((url) => url.pathname)).toEqual(['/sap/bc/adt/deletion/check']);
  });

  it('ignores a request passed to a read', async () => {
    const result = await handleToolCall(client, config, 'SAPGit', { action: 'list_repos', transport: OFF_LIST });
    expect(result.content[0].text).not.toContain(OFF_LIST);
  });
});
