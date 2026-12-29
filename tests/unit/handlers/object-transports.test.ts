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
    [
      'SAPManage',
      { action: 'change_package', objectUri: uri, objectType: 'CLAS/OC', objectName: 'ZCL', newPackage: 'Z' },
    ],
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

  it('creates nothing when the create preflight finds an off-list request', async () => {
    answer(`<DATA><LOCKS><HEADER><TRKORR>${OFF_LIST}</TRKORR></HEADER></LOCKS></DATA>`);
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

  it('stops a package move and a catalog deletion that would send an off-list request in the body', async () => {
    answer(`<DATA><LOCKS><HEADER><TRKORR>${OFF_LIST}</TRKORR></HEADER></LOCKS></DATA>`);
    const move = { action: 'change_package', objectUri: uri, objectType: 'CLAS/OC', objectName: 'ZCL' };
    const moved = await handleToolCall(client, config, 'SAPManage', {
      ...move,
      oldPackage: 'ZOLD',
      newPackage: 'ZNEW',
    });
    expect(moved.content[0].text).toContain(OFF_LIST);
    expect(writes().some((url) => url.searchParams.get('step') === 'execute')).toBe(false);

    mockFetch.mockClear();
    answer(
      `<checkResponse><object uri="${apiCatalogObjectUrl('SOD1', 'ZAPI')}" isDeletable="true"><lockingTransport><lockingTransport><trkorr>${OFF_LIST}</trkorr></lockingTransport></lockingTransport></object></checkResponse>`,
    );
    await expect(deleteApiCatalogObject(client.http, safety, 'SOD1', 'ZAPI')).rejects.toThrow(AdtSafetyError);
    expect(writes().map((url) => url.pathname)).toEqual(['/sap/bc/adt/deletion/check']);
  });
});
