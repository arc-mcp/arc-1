import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtSafetyError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import type { CachingLayer } from '../../../src/cache/caching-layer.js';
import { DEFAULT_CONFIG, type ServerConfig } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const { SAPWriteSchema, SAPWriteSchemaBtp } = await import('../../../src/handlers/schemas.js');
const { handleSAPWrite } = await import('../../../src/handlers/write.js');
const transportModule = await import('../../../src/adt/transport.js');
const writeHelpers = await import('../../../src/handlers/write-helpers.js');
const config = { ...DEFAULT_CONFIG, lintBeforeWrite: false };
const program = (name: string) => ({ type: 'PROG', name, source: `REPORT ${name.toLowerCase()}.` });
const ok = () => mockResponse(200, '<asx:values><LOCK_HANDLE>LH</LOCK_HANDLE></asx:values>', { 'x-csrf-token': 'T' });

function creates() {
  return mockFetch.mock.calls.filter(
    ([url, options]) => options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/programs/programs',
  );
}

function run(
  objects: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
  cache?: CachingLayer,
  overrides: Partial<ServerConfig> = {},
) {
  return handleToolCall(
    createClient(),
    { ...config, ...overrides },
    'SAPWrite',
    {
      action: 'batch_create',
      package: '$TMP',
      objects,
      ...extra,
    },
    undefined,
    undefined,
    cache,
  );
}

describe('batch preflight and persisted outcomes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
    resetCachedFeatures();
    mockFetch.mockImplementation(() => Promise.resolve(ok()));
  });

  it.each([
    ['mixed-case name', { type: 'PROG', name: 'Zbad' }],
    ['function-group structural include', { type: 'INCL', name: 'LZGROUPTOP' }],
    ['invalid AFF header', { type: 'PROG', name: 'ZBAD', description: 'x'.repeat(100) }],
    ['duplicate entry', program('ZFIRST')],
  ])('rejects a later %s before creating the first object', async (_label, invalid) => {
    const result = await run([program('ZFIRST'), invalid]);
    expect(result.isError).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(mockFetch.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(0);
    expect(result.content[0].text).toContain('preflight');
  });

  it('retains schema rejection of an empty name before mutation', async () => {
    const result = await run([program('ZFIRST'), { type: 'PROG', name: ' ' }]);
    expect(result.isError).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(result.content[0].text).toContain('objects.1.name');
  });

  it.each(['create', 'batch_create'])('%s skips CTS checks for every local $ package', async (action) => {
    const probe = vi.spyOn(transportModule, 'getTransportInfo').mockRejectedValue(new Error('Must not be called'));
    const result = await handleToolCall(createClient(), config, 'SAPWrite', {
      action,
      package: '$ZLOCAL',
      ...(action === 'create' ? program('ZFIRST') : { objects: [program('ZFIRST')] }),
    });
    expect(result.isError).toBeFalsy();
    expect(probe).not.toHaveBeenCalled();
    expect(creates()).toHaveLength(1);
  });

  it.each(['create', 'batch_create'])(
    '%s fails closed on transport authorization and safety refusals',
    async (action) => {
      for (const status of [401, 403]) {
        mockFetch.mockImplementation((url) =>
          Promise.resolve(
            new URL(String(url)).pathname.includes('/cts/transportchecks')
              ? mockResponse(status, 'PRIVATE_TRANSPORT_DETAIL', { 'x-csrf-token': 'T' })
              : ok(),
          ),
        );
        const result = await handleToolCall(createClient(), { ...config, minimalErrors: true }, 'SAPWrite', {
          action,
          package: 'ZTRANSPORTED',
          ...(action === 'create' ? program('ZFIRST') : { objects: [program('ZFIRST')] }),
        });
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result)).not.toContain('PRIVATE_TRANSPORT_DETAIL');
        expect(creates()).toHaveLength(0);
        if (action === 'batch_create')
          expect(JSON.parse(result.content[1].text).batch).toMatchObject({ phase: 'preflight', created: 0 });
      }
      vi.spyOn(transportModule, 'getTransportInfo').mockRejectedValue(new AdtSafetyError('Transport check denied'));
      const result = await handleToolCall(createClient(), config, 'SAPWrite', {
        action,
        package: 'ZTRANSPORTED',
        ...(action === 'create' ? program('ZFIRST') : { objects: [program('ZFIRST')] }),
      });
      expect(result.isError).toBe(true);
      expect(creates()).toHaveLength(0);
    },
  );

  it('reports global activation messages once, outside per-object diagnostics', async () => {
    mockFetch.mockImplementation((url, options) =>
      Promise.resolve(
        options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation'
          ? mockResponse(
              200,
              '<chkl:messages xmlns:chkl="http://www.sap.com/abapxml/checklist"><msg type="E" severity="error" shortText="Activation was cancelled."/></chkl:messages>',
              { 'x-csrf-token': 'T' },
            )
          : ok(),
      ),
    );
    const result = await run([program('ZFIRST'), program('ZSECOND')], { activateAtEnd: true });
    expect(result.content[0].text.match(/Activation was cancelled\./g)).toHaveLength(1);
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.results.every((entry: { error: string }) => !entry.error.includes('Activation was cancelled.'))).toBe(
      true,
    );
  });

  it('caps large human diagnostics while retaining all manifest entries', async () => {
    vi.spyOn(writeHelpers, 'buildCreateXml').mockImplementation(() => {
      throw new Error('x'.repeat(4000));
    });
    const result = await run(Array.from({ length: 100 }, (_, index) => program(`ZFAIL${index}`)));
    expect(result.content[0].text.length).toBeLessThan(8000);
    expect(result.content[0].text).toContain('summary truncated');
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.results).toHaveLength(100);
    expect(batch.failed).toBe(100);
    expect(batch.results[99].error.length).toBeLessThan(2100);
  });

  it('checks enabled source lint across the entire batch before creating', async () => {
    const result = await handleToolCall(createClient(), { ...config, lintBeforeWrite: true }, 'SAPWrite', {
      action: 'batch_create',
      package: '$TMP',
      objects: [program('ZFIRST'), { type: 'PROG', name: 'ZBAD', source: 'REPORT zbad. DATA lv TYPE.' }],
    });
    expect(result.isError).toBe(true);
    expect(creates()).toHaveLength(0);
  });

  it('reports all preflight failures for callers that enter the handler directly', async () => {
    const objects = [program('ZFIRST'), { type: 'PROG', name: 'Zbad' }, { type: 'UIAD', name: 'ZUIAD' }];
    const result = await handleSAPWrite(
      createClient(),
      { action: 'batch_create', package: '$TMP', objects },
      config,
      undefined,
      { isPerUserClient: false },
    );
    expect(result.content[0].text).toContain('Zbad');
    expect(result.content[0].text).toContain('ZUIAD');
    expect(creates()).toHaveLength(0);
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.failed).toBe(2);
    expect(batch.results[1].error).toContain('uppercase');
    expect(batch.results[1].error).toContain('ZBAD');
    expect(batch.results[2].error).toContain('does not support');
  });

  it.each([
    [
      { type: 'TABL', name: 'ZTABLE' },
      { type: 'TABL/DS', name: 'ZTABLE' },
    ],
    [
      { type: 'PROG', name: 'ZCODE' },
      { type: 'INCL', name: 'ZCODE' },
    ],
    [
      { type: 'FUNC', name: 'ZFUNC', group: 'ZGROUP1' },
      { type: 'FUNC', name: 'ZFUNC', group: 'ZGROUP2' },
    ],
    [
      { type: 'CLAS', name: 'ZSAME' },
      { type: 'INTF', name: 'ZSAME' },
    ],
    [
      { type: 'INTF', name: 'ZSAME' },
      { type: 'CLAS', name: 'ZSAME' },
    ],
  ])('rejects duplicate repository identities across aliases/containers', async (first, second) => {
    const result = await run([first, second]);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Duplicate object');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('allows distinct DDLS and BDEF objects sharing a name', async () => {
    const result = await run([
      { type: 'DDLS', name: 'ZSAME' },
      { type: 'BDEF', name: 'ZSAME' },
    ]);
    expect(result.isError).toBeUndefined();
  });

  it.each([false, true])('constructs all metadata bodies before mutation (minimalErrors=%s)', async (minimalErrors) => {
    const original = writeHelpers.buildCreateXml;
    vi.spyOn(writeHelpers, 'buildCreateXml').mockImplementation((...args) => {
      if (args[1] === 'ZSECOND') throw new Error('Invalid metadata shape');
      return original(...args);
    });
    const result = await run([program('ZFIRST'), program('ZSECOND')], {}, undefined, { minimalErrors });
    expect(result.content[0].text).toContain('Invalid metadata shape');
    expect(creates()).toHaveLength(0);
  });

  // SAP truncates a longer MSAG name to 20 characters and creates an empty class under that name.
  it.each(['create', 'batch_create'])(
    '%s refuses an MSAG name over 20 characters before any SAP call',
    async (action) => {
      const msag = { type: 'MSAG', name: `Z${'M'.repeat(20)}` };
      const result = await handleToolCall(createClient(), config, 'SAPWrite', {
        action,
        package: '$TMP',
        ...(action === 'create' ? msag : { objects: [msag] }),
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('MSAG names must be at most 20 characters. Nothing was created.');
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it.each(['create', 'batch_create'])('%s still creates an MSAG with a 20-character name', async (action) => {
    const msag = { type: 'MSAG', name: `Z${'M'.repeat(19)}` };
    const result = await handleToolCall(createClient(), config, 'SAPWrite', {
      action,
      package: '$TMP',
      ...(action === 'create' ? msag : { objects: [msag] }),
    });
    expect(result.isError).toBeFalsy();
    expect(
      mockFetch.mock.calls.some(
        ([url, options]) => options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/messageclass',
      ),
    ).toBe(true);
  });

  it('rejects a later MSAG transport lookup failure before creating the first object', async () => {
    mockFetch.mockImplementation((url) => {
      if (new URL(String(url)).pathname.includes('/cts/transportrequests/')) {
        return Promise.resolve(mockResponse(403, 'PRIVATE_TRANSPORT_OWNER', { 'x-csrf-token': 'T' }));
      }
      return Promise.resolve(ok());
    });
    const result = await run(
      [program('ZFIRST'), { type: 'MSAG', name: 'ZMESSAGES', transport: 'A4HK900001' }],
      {},
      undefined,
      { minimalErrors: true },
    );
    expect(result.isError).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(JSON.stringify(result)).not.toContain('PRIVATE_TRANSPORT_OWNER');
    expect(JSON.parse(result.content[1].text).batch.phase).toBe('preflight');
  });

  it.each([0, 1, 2])('preserves exact confirmed/skipped counts when create %i fails', async (index) => {
    const objects = [program('ZFIRST'), program('ZSECOND'), program('ZTHIRD')];
    mockFetch.mockImplementation((url, options) => {
      if (
        options?.method === 'POST' &&
        new URL(String(url)).pathname === '/sap/bc/adt/programs/programs' &&
        String(options.body).includes(objects[index].name)
      ) {
        return Promise.resolve(mockResponse(500, 'create failed', { 'x-csrf-token': 'T' }));
      }
      return Promise.resolve(ok());
    });
    const result = await run(objects);
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch).toMatchObject({
      created: index,
      completed: index,
      creationUnknown: 1,
      failed: 1,
      skipped: 2 - index,
    });
    expect(creates()).toHaveLength(index + 1);
  });

  it('keeps invalidation scoped to the propagated user on a failed write', async () => {
    mockFetch.mockImplementation((_url, options) =>
      options?.method === 'PUT'
        ? Promise.resolve(mockResponse(500, 'failed', { 'x-csrf-token': 'T' }))
        : Promise.resolve(ok()),
    );
    const cache = { invalidate: vi.fn(), inactiveLists: { invalidate: vi.fn() } } as unknown as CachingLayer;
    const auth = { token: 'test', clientId: 'client', scopes: ['write'], extra: { userName: 'ALICE' } };
    const result = await handleToolCall(
      createClient(),
      config,
      'SAPWrite',
      {
        action: 'batch_create',
        package: '$TMP',
        objects: [program('ZFIRST')],
      },
      auth,
      undefined,
      cache,
      true,
    );
    expect(result.isError).toBe(true);
    expect(cache.inactiveLists.invalidate).toHaveBeenCalledWith('client:userName:ALICE');
    expect(cache.inactiveLists.invalidate).not.toHaveBeenCalledWith('admin');
  });

  it('bounds both runtime schemas and dispatch to 100 entries', async () => {
    const objects = Array.from({ length: 101 }, (_, index) => ({ type: 'INTF', name: `ZIF_BOUND_${index}` }));
    for (const schema of [SAPWriteSchema, SAPWriteSchemaBtp]) {
      expect(schema.safeParse({ action: 'batch_create', objects }).success).toBe(false);
      expect(schema.safeParse({ action: 'batch_create', objects: objects.slice(0, 100) }).success).toBe(true);
    }
    expect((await run(objects)).isError).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('retains confirmed creation and marks an uncertain create separately from skipped entries', async () => {
    mockFetch.mockImplementation((url, options) => {
      if (
        options?.method === 'POST' &&
        new URL(String(url)).pathname === '/sap/bc/adt/programs/programs' &&
        String(options.body).includes('ZSECOND')
      ) {
        return Promise.resolve(mockResponse(500, 'Program already exists', { 'x-csrf-token': 'T' }));
      }
      return Promise.resolve(ok());
    });
    const result = await run([program('ZFIRST'), program('ZSECOND'), program('ZTHIRD')]);
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch).toMatchObject({ created: 1, creationUnknown: 1, completed: 1, failed: 1, skipped: 1 });
    expect(batch.results[1]).toMatchObject({ creation: 'unknown', write: 'not_attempted', failedPhase: 'create' });
    expect(batch.results[2]).toMatchObject({ creation: 'not_attempted', status: 'skipped' });
    expect(creates()).toHaveLength(2);
  });

  it.each(['PROG', 'TTYP'])(
    'keeps a %s shell after PUT failure and hides wrapped SAP details in both blocks',
    async (type) => {
      mockFetch.mockImplementation((_url, options) => {
        if (options?.method === 'PUT')
          return Promise.resolve(mockResponse(500, 'PRIVATE_SAP_DETAIL', { 'x-csrf-token': 'T' }));
        return Promise.resolve(ok());
      });
      const first =
        type === 'PROG'
          ? program('ZFIRST')
          : { type: 'TTYP', name: 'ZFIRST', rowType: 'SFLIGHT', rowTypeKind: 'structure' };
      const result = await run([first, program('ZSECOND')], {}, undefined, { minimalErrors: true });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain('PRIVATE_SAP_DETAIL');
      expect(result.content[0].text).toContain('ARC1_MINIMAL_ERRORS');
      const { batch } = JSON.parse(result.content[1].text);
      expect(batch.results[0]).toMatchObject({
        creation: 'confirmed',
        write: 'unknown',
        activation: 'not_attempted',
        failedPhase: 'write',
      });
    },
  );

  it('does not report success after an unassigned terminal activation error', async () => {
    mockFetch.mockImplementation((url, options) => {
      if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation') {
        return Promise.resolve(
          mockResponse(
            200,
            '<chkl:messages xmlns:chkl="http://www.sap.com/abapxml/checklist"><msg type="E" severity="error" shortText="PRIVATE_UNASSIGNED_ERROR"/></chkl:messages>',
            { 'x-csrf-token': 'T' },
          ),
        );
      }
      return Promise.resolve(ok());
    });
    const result = await run([program('ZFIRST'), program('ZSECOND')], { activateAtEnd: true }, undefined, {
      minimalErrors: true,
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain('PRIVATE_UNASSIGNED_ERROR');
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.completed).toBe(0);
    expect(batch.results.every((entry: { activation: string }) => entry.activation === 'unknown')).toBe(true);
  });

  it('matches activation error URIs at object boundaries and leaves unreported objects unknown', async () => {
    mockFetch.mockImplementation((url, options) => {
      if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation') {
        return Promise.resolve(
          mockResponse(
            200,
            '<chkl:messages xmlns:chkl="http://www.sap.com/abapxml/checklist"><msg type="E" severity="error" shortText="Specific failure" uri="/sap/bc/adt/programs/programs/ZFIRST2/source/main#start=1,1"/></chkl:messages>',
            { 'x-csrf-token': 'T' },
          ),
        );
      }
      return Promise.resolve(ok());
    });
    const result = await run([program('ZFIRST'), program('ZFIRST2')], { activateAtEnd: true });
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.results[0].activation).toBe('unknown');
    expect(batch.results[0].error).not.toContain('Specific failure');
    expect(batch.results[0].error).toContain('without an object-specific error');
    expect(batch.results[1].error).toContain('Specific failure');
    expect(batch.results[1].activation).toBe('failed');
  });

  it('preserves deferred activation of only the successfully written subset', async () => {
    let activated = '';
    mockFetch.mockImplementation((url, options) => {
      const path = new URL(String(url)).pathname;
      if (options?.method === 'PUT' && path.includes('ZSECOND'))
        return Promise.resolve(mockResponse(500, 'write failed', { 'x-csrf-token': 'T' }));
      if (options?.method === 'POST' && path === '/sap/bc/adt/activation') activated = String(options.body);
      return Promise.resolve(ok());
    });
    const result = await run([program('ZFIRST'), program('ZSECOND'), program('ZTHIRD')], { activateAtEnd: true });
    expect(activated).toContain('ZFIRST');
    expect(activated).not.toContain('ZSECOND');
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.results[0]).toMatchObject({ status: 'success', activation: 'confirmed' });
    expect(batch.results[1]).toMatchObject({ creation: 'confirmed', activation: 'not_attempted' });
    expect(batch.results[2].status).toBe('skipped');
  });

  it('invalidates canonical TABL cache entries after failed activation', async () => {
    mockFetch.mockImplementation((url, options) => {
      if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation')
        return Promise.resolve(mockResponse(500, 'failed', { 'x-csrf-token': 'T' }));
      return Promise.resolve(ok());
    });
    const cache = { invalidate: vi.fn(), inactiveLists: { invalidate: vi.fn() } } as unknown as CachingLayer;
    await run([{ type: 'TABL/DS', name: 'ZSTRUCT' }], {}, cache);
    expect(cache.invalidate).toHaveBeenCalledWith('TABL', 'ZSTRUCT', 'all');
  });

  it('reports a created draft when its activation fails and invalidates its cache', async () => {
    mockFetch.mockImplementation((url, options) => {
      if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation') {
        return Promise.resolve(
          mockResponse(
            200,
            '<chkl:messages xmlns:chkl="http://www.sap.com/abapxml/checklist"><msg type="E" severity="error" shortText="Unknown type"/></chkl:messages>',
            { 'x-csrf-token': 'T' },
          ),
        );
      }
      return Promise.resolve(ok());
    });
    const cache = { invalidate: vi.fn(), inactiveLists: { invalidate: vi.fn() } } as unknown as CachingLayer;
    const result = await run([program('ZFIRST'), program('ZSECOND')], {}, cache);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('created 1/2');
    expect(result.content[0].text).toContain('remain');
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.results[0]).toMatchObject({ creation: 'confirmed', write: 'confirmed', activation: 'failed' });
    expect(batch.results[1]).toMatchObject({ status: 'skipped', creation: 'not_attempted' });
    expect(cache.invalidate).toHaveBeenCalledWith('PROG', 'ZFIRST', 'all');
    expect(cache.inactiveLists.invalidate).toHaveBeenCalled();
  });

  it('preserves both created objects after a terminal activation transport error', async () => {
    mockFetch.mockImplementation((url, options) => {
      if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation') {
        return Promise.resolve(mockResponse(500, 'Backend publication-free test failure', { 'x-csrf-token': 'T' }));
      }
      return Promise.resolve(ok());
    });
    const result = await run([program('ZFIRST'), program('ZSECOND')], { activateAtEnd: true });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('created 2/2');
    const { batch } = JSON.parse(result.content[1].text);
    expect(batch.results).toHaveLength(2);
    for (const entry of batch.results) {
      expect(entry).toMatchObject({
        creation: 'confirmed',
        write: 'confirmed',
        activation: 'unknown',
        failedPhase: 'activate',
      });
    }
  });

  it('keeps successful batches in their existing single text block', async () => {
    const result = await run([program('ZFIRST'), program('ZSECOND')]);
    expect(result.isError).toBeUndefined();
    expect(result.content).toHaveLength(1);
    expect(result.content[0].text).toContain('Batch created 2 objects');
  });

  describe('same-batch FUGR and child FUNC preflight', () => {
    const clientWithPackages = (allowedPackages: string[]) =>
      createClient().withSafety({ ...unrestrictedSafetyConfig(), allowedPackages });

    function fugrGets(groupPath = '/sap/bc/adt/functions/groups/zfg_batch') {
      return mockFetch.mock.calls.filter(
        ([url, options]) => (options?.method ?? 'GET') === 'GET' && new URL(String(url)).pathname === groupPath,
      );
    }

    it('creates a FUGR and child FUNC in one batch without querying SAP for the not-yet-created group', async () => {
      mockFetch.mockImplementation((url, options) => {
        const path = new URL(String(url)).pathname;
        if ((options?.method ?? 'GET') === 'GET' && path === '/sap/bc/adt/functions/groups/zfg_batch') {
          return Promise.resolve(mockResponse(404, 'Not Found', { 'x-csrf-token': 'T' }));
        }
        return Promise.resolve(ok());
      });
      const result = await handleToolCall(clientWithPackages(['$TMP', 'ZPKG']), config, 'SAPWrite', {
        action: 'batch_create',
        package: '$TMP',
        objects: [
          { type: 'FUGR', name: 'ZFG_BATCH', package: 'ZPKG', transport: 'A4HK900001' },
          {
            type: 'FUNC',
            name: 'ZFM_BATCH',
            group: 'ZFG_BATCH',
            transport: 'A4HK900001',
            source: 'FUNCTION zfm_batch.\nENDFUNCTION.',
          },
        ],
      });
      expect(result.isError).toBeUndefined();
      expect(fugrGets()).toHaveLength(0);
      expect(result.content[0].text).toContain('ZFG_BATCH (FUGR) ✓ [ZPKG]');
      expect(result.content[0].text).toContain('ZFM_BATCH (FUNC) ✓ [ZPKG]');
      const fugrPost = mockFetch.mock.calls.find(
        ([url, options]) =>
          options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/functions/groups',
      );
      const funcPost = mockFetch.mock.calls.find(
        ([url, options]) =>
          options?.method === 'POST' &&
          new URL(String(url)).pathname === '/sap/bc/adt/functions/groups/zfg_batch/fmodules',
      );
      expect(fugrPost).toBeDefined();
      expect(funcPost).toBeDefined();
    });

    it('supports slash-form FUGR/F + FUGR/FF and top-level group inheritance', async () => {
      const result = await run(
        [
          { type: 'FUGR/F', name: 'ZFG_SLASH' },
          { type: 'FUGR/FF', name: 'ZFM_SLASH' },
        ],
        { group: 'ZFG_SLASH' },
      );
      expect(result.isError).toBeUndefined();
      expect(fugrGets('/sap/bc/adt/functions/groups/zfg_slash')).toHaveLength(0);
    });

    it('matches planned FUGR case-insensitively including namespaced names', async () => {
      const result = await run([
        { type: 'FUGR', name: '/NS/ZFG_NS', package: '$TMP' },
        { type: 'FUNC', name: '/NS/ZFM_NS', group: '/ns/zfg_ns', package: '$tmp' },
      ]);
      expect(result.isError).toBeUndefined();
      expect(fugrGets('/sap/bc/adt/functions/groups/%2Fns%2Fzfg_ns')).toHaveLength(0);
      const funcPost = mockFetch.mock.calls.find(
        ([url, options]) =>
          options?.method === 'POST' &&
          new URL(String(url)).pathname === '/sap/bc/adt/functions/groups/%2Fns%2Fzfg_ns/fmodules',
      );
      expect(String(funcPost?.[1]?.body ?? '')).toContain('adtcore:name="/NS/ZFG_NS"');
    });

    it('inherits configured FUGR original language for FUNC parameter descriptions without SAP GET', async () => {
      const result = await run(
        [
          { type: 'FUGR', name: 'ZFG_LANG' },
          {
            type: 'FUNC',
            name: 'ZFM_LANG',
            group: 'ZFG_LANG',
            parameters: [{ kind: 'importing', name: 'IV_TEXT', type: 'STRING', description: 'Input text' }],
          },
        ],
        {},
        undefined,
        { language: 'DE' },
      );
      expect(result.isError).toBeUndefined();
      expect(fugrGets('/sap/bc/adt/functions/groups/zfg_lang')).toHaveLength(0);
      const sourcePut = mockFetch.mock.calls.find(
        ([url, options]) =>
          options?.method === 'PUT' &&
          new URL(String(url)).pathname === '/sap/bc/adt/functions/groups/zfg_lang/fmodules/zfm_lang/source/main',
      );
      expect(String(sourcePut?.[1]?.body ?? '')).toContain(
        '<p class="shorttext synchronized" lang="de">Input text</p>',
      );
    });

    it('rejects FUNC parameter descriptions when configured language is not a two-letter code', async () => {
      const result = await run(
        [
          { type: 'FUGR', name: 'ZFG_BADLANG' },
          {
            type: 'FUNC',
            name: 'ZFM_BADLANG',
            group: 'ZFG_BADLANG',
            parameters: [{ kind: 'importing', name: 'IV_TEXT', type: 'STRING', description: 'Input text' }],
          },
        ],
        {},
        undefined,
        { language: 'ENGLISH' },
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('original language');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('rejects a FUNC that precedes its planned FUGR with an ordering error and zero SAP calls', async () => {
      const result = await run([
        {
          type: 'FUNC',
          name: 'ZFM_EARLY',
          group: 'ZFG_LATE',
          parameters: [{ kind: 'importing', name: 'IV_IN', type: 'STRING', description: 'Desc' }],
        },
        { type: 'FUGR', name: 'ZFG_LATE' },
      ]);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('list the FUGR before its FUNC entries');
      expect(mockFetch).not.toHaveBeenCalled();
      const { batch } = JSON.parse(result.content[1].text);
      expect(batch).toMatchObject({ phase: 'preflight', created: 0, failed: 1, skipped: 1 });
      expect(batch.results[0].failedPhase).toBe('preflight');
    });

    it('rejects an explicit FUNC package mismatch against the planned FUGR even under minimalErrors', async () => {
      const result = await handleToolCall(
        clientWithPackages(['$TMP', 'ZOTHER']),
        { ...config, minimalErrors: true },
        'SAPWrite',
        {
          action: 'batch_create',
          objects: [
            { type: 'FUGR', name: 'ZFG_PKG', package: '$TMP' },
            { type: 'FUNC', name: 'ZFM_PKG', group: 'ZFG_PKG', package: 'ZOTHER' },
          ],
        },
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('inherits package "$TMP"');
      expect(result.content[0].text).toContain('requested package "ZOTHER" does not match');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('enforces package allowlist on both planned FUGR and inherited FUNC before mutation', async () => {
      const result = await handleToolCall(clientWithPackages(['$TMP']), config, 'SAPWrite', {
        action: 'batch_create',
        objects: [
          { type: 'FUGR', name: 'ZFG_DENIED', package: 'ZFORBIDDEN' },
          { type: 'FUNC', name: 'ZFM_DENIED', group: 'ZFG_DENIED' },
        ],
      });
      expect(result.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
      const { batch } = JSON.parse(result.content[1].text);
      expect(batch).toMatchObject({ phase: 'preflight', created: 0, failed: 2 });
    });

    it('skips child FUNC when planned FUGR create fails on SAP under restricted allowlist', async () => {
      mockFetch.mockImplementation((url, options) => {
        if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/functions/groups') {
          return Promise.resolve(mockResponse(409, 'Function group already exists', { 'x-csrf-token': 'T' }));
        }
        return Promise.resolve(ok());
      });
      const result = await handleToolCall(clientWithPackages(['$TMP']), config, 'SAPWrite', {
        action: 'batch_create',
        objects: [
          { type: 'FUGR', name: 'ZFG_EXISTS', package: '$TMP' },
          { type: 'FUNC', name: 'ZFM_SKIPPED', group: 'ZFG_EXISTS' },
        ],
      });
      expect(result.isError).toBe(true);
      const { batch } = JSON.parse(result.content[1].text);
      expect(batch.results[0]).toMatchObject({ status: 'failed', failedPhase: 'create' });
      expect(batch.results[1]).toMatchObject({ status: 'skipped', creation: 'not_attempted' });
      expect(mockFetch.mock.calls.some(([url]) => new URL(String(url)).pathname.includes('/fmodules'))).toBe(false);
    });

    it('rejects duplicate FUGR entries in preflight without querying SAP for child FUNC', async () => {
      const result = await run([
        { type: 'FUGR', name: 'ZFG_DUP', package: '$TMP' },
        { type: 'FUGR', name: 'ZFG_DUP', package: '$TMP' },
        { type: 'FUNC', name: 'ZFM_DUP', group: 'ZFG_DUP' },
      ]);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Duplicate object');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('probes the planned FUGR URI for transport preflight when only FUGR carries an explicit transport', async () => {
      let checkedUri = '';
      mockFetch.mockImplementation((url, options) => {
        if (new URL(String(url)).pathname.includes('/cts/transportchecks')) {
          checkedUri = String(options?.body ?? '');
          return Promise.resolve(
            mockResponse(
              200,
              '<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><RESULT>S</RESULT><RECORDING>X</RECORDING><DEVCLASS>ZPKG</DEVCLASS><OPERATION>I</OPERATION></DATA></asx:values></asx:abap>',
              { 'x-csrf-token': 'T' },
            ),
          );
        }
        return Promise.resolve(ok());
      });
      const result = await handleToolCall(clientWithPackages(['ZPKG']), config, 'SAPWrite', {
        action: 'batch_create',
        objects: [
          { type: 'FUGR', name: 'ZFG_TR', package: 'ZPKG', transport: 'A4HK900001' },
          { type: 'FUNC', name: 'ZFM_TR', group: 'ZFG_TR' },
        ],
      });
      expect(result.isError).toBe(true);
      expect(checkedUri).toContain('<URI>/sap/bc/adt/functions/groups/ZFG_TR</URI>');
      expect(checkedUri).not.toContain('/fmodules/');
      expect(result.content[0].text).toContain('requires a transport number');
    });

    it('handles mixed batches with both a planned FUGR and an existing SAP FUGR', async () => {
      mockFetch.mockImplementation((url, options) => {
        const path = new URL(String(url)).pathname;
        if ((options?.method ?? 'GET') === 'GET' && path === '/sap/bc/adt/functions/groups/zfg_existing') {
          return Promise.resolve(
            mockResponse(
              200,
              '<group:abapFunctionGroup xmlns:adtcore="http://www.sap.com/adt/core" adtcore:masterLanguage="EN"><adtcore:packageRef adtcore:name="$TMP"/></group:abapFunctionGroup>',
              { 'x-csrf-token': 'T' },
            ),
          );
        }
        if ((options?.method ?? 'GET') === 'GET' && path === '/sap/bc/adt/functions/groups/zfg_new') {
          return Promise.resolve(mockResponse(404, 'Not Found', { 'x-csrf-token': 'T' }));
        }
        return Promise.resolve(ok());
      });
      const result = await run([
        { type: 'FUGR', name: 'ZFG_NEW' },
        { type: 'FUNC', name: 'ZFM_NEW', group: 'ZFG_NEW' },
        { type: 'FUNC', name: 'ZFM_OLD', group: 'ZFG_EXISTING' },
      ]);
      expect(result.isError).toBeUndefined();
      expect(fugrGets('/sap/bc/adt/functions/groups/zfg_new')).toHaveLength(0);
      expect(fugrGets('/sap/bc/adt/functions/groups/zfg_existing')).toHaveLength(1);
    });

    it('supports multiple FUNC entries under one planned FUGR with activateAtEnd=true', async () => {
      let activationBody = '';
      mockFetch.mockImplementation((url, options) => {
        if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation') {
          activationBody = String(options.body ?? '');
        }
        return Promise.resolve(ok());
      });
      const result = await run(
        [
          { type: 'FUGR', name: 'ZFG_MULTI' },
          { type: 'FUNC', name: 'ZFM_MULTI_1', group: 'ZFG_MULTI' },
          { type: 'FUNC', name: 'ZFM_MULTI_2', group: 'ZFG_MULTI' },
        ],
        { activateAtEnd: true },
      );
      expect(result.isError).toBeUndefined();
      expect(fugrGets('/sap/bc/adt/functions/groups/zfg_multi')).toHaveLength(0);
      expect(activationBody).toContain('ZFG_MULTI');
      expect(activationBody).toContain('ZFM_MULTI_1');
      expect(activationBody).toContain('ZFM_MULTI_2');
    });

    it('activates FUGR before each child FUNC in order when activateAtEnd is false', async () => {
      const activationBodies: string[] = [];
      mockFetch.mockImplementation((url, options) => {
        if (options?.method === 'POST' && new URL(String(url)).pathname === '/sap/bc/adt/activation') {
          activationBodies.push(String(options.body ?? ''));
        }
        return Promise.resolve(ok());
      });
      const result = await run([
        { type: 'FUGR', name: 'ZFG_SEQ' },
        { type: 'FUNC', name: 'ZFM_SEQ_1', group: 'ZFG_SEQ' },
        { type: 'FUNC', name: 'ZFM_SEQ_2', group: 'ZFG_SEQ' },
      ]);
      expect(result.isError).toBeUndefined();
      expect(activationBodies).toHaveLength(3);
      expect(activationBodies[0]).toContain('ZFG_SEQ');
      expect(activationBodies[1]).toContain('ZFM_SEQ_1');
      expect(activationBodies[2]).toContain('ZFM_SEQ_2');
    });

    it('rejects mixed-case FUGR name without querying SAP for child FUNC', async () => {
      const result = await run([
        { type: 'FUGR', name: 'Zfg_Bad' },
        { type: 'FUNC', name: 'ZFM_BAD', group: 'ZFG_BAD' },
      ]);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('uppercase');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('still requires explicit group on FUNC even when a FUGR is present in the same batch', async () => {
      const result = await run([
        { type: 'FUGR', name: 'ZFG_ONLY' },
        { type: 'FUNC', name: 'ZFM_NOGRP' },
      ]);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('requires "group"');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('allows non-two-letter configured language when FUNC parameters omit descriptions, and defaults blank language to en', async () => {
      const noDesc = await run(
        [
          { type: 'FUGR', name: 'ZFG_NODESC' },
          {
            type: 'FUNC',
            name: 'ZFM_NODESC',
            group: 'ZFG_NODESC',
            parameters: [{ kind: 'importing', name: 'IV_IN', type: 'STRING' }],
          },
        ],
        {},
        undefined,
        { language: 'ENGLISH' },
      );
      expect(noDesc.isError).toBeUndefined();

      mockFetch.mockClear();
      const blankLang = await run(
        [
          { type: 'FUGR', name: 'ZFG_DEFAULT_LANG' },
          {
            type: 'FUNC',
            name: 'ZFM_DEFAULT_LANG',
            group: 'ZFG_DEFAULT_LANG',
            parameters: [{ kind: 'importing', name: 'IV_IN', type: 'STRING', description: 'Fallback EN' }],
          },
        ],
        {},
        undefined,
        { language: '' },
      );
      expect(blankLang.isError).toBeUndefined();
      const sourcePut = mockFetch.mock.calls.find(
        ([url, options]) =>
          options?.method === 'PUT' &&
          new URL(String(url)).pathname ===
            '/sap/bc/adt/functions/groups/zfg_default_lang/fmodules/zfm_default_lang/source/main',
      );
      expect(String(sourcePut?.[1]?.body ?? '')).toContain(
        '<p class="shorttext synchronized" lang="en">Fallback EN</p>',
      );
    });

    it('enforces pinned multi-target package and CTS policy on same-batch FUGR + FUNC', async () => {
      const pinnedClient = createClient().withSafety({
        ...unrestrictedSafetyConfig(),
        allowedPackages: ['$TMP', 'ZPKG'],
        multiTargetWrite: {
          enabled: true,
          target: 'DEV/400',
          allowedPackages: ['$TMP'],
          allowedTransports: ['A4HK900001'],
          serverAllowedTransports: ['A4HK900001'],
        },
      });
      const deniedPkg = await handleToolCall(pinnedClient, config, 'SAPWrite', {
        action: 'batch_create',
        objects: [
          { type: 'FUGR', name: 'ZFG_PIN_DENY', package: 'ZPKG', transport: 'A4HK900001' },
          { type: 'FUNC', name: 'ZFM_PIN_DENY', group: 'ZFG_PIN_DENY', transport: 'A4HK900001' },
        ],
      });
      expect(deniedPkg.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();

      let checkedUri = '';
      mockFetch.mockImplementation((url, options) => {
        if (new URL(String(url)).pathname.includes('/cts/transportchecks')) {
          checkedUri = String(options?.body ?? '');
          return Promise.resolve(
            mockResponse(
              200,
              '<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><RESULT>S</RESULT><RECORDING>X</RECORDING><DEVCLASS>ZPKG</DEVCLASS><OPERATION>I</OPERATION></DATA></asx:values></asx:abap>',
              { 'x-csrf-token': 'T' },
            ),
          );
        }
        return Promise.resolve(ok());
      });
      const pinnedZpkg = createClient().withSafety({
        ...unrestrictedSafetyConfig(),
        allowedPackages: ['ZPKG'],
        multiTargetWrite: {
          enabled: true,
          target: 'DEV/400',
          allowedPackages: ['ZPKG'],
          allowedTransports: ['A4HK900001'],
          serverAllowedTransports: ['A4HK900001'],
        },
      });
      const deniedCts = await handleToolCall(pinnedZpkg, config, 'SAPWrite', {
        action: 'batch_create',
        objects: [
          { type: 'FUGR', name: 'ZFG_PIN_TR', package: 'ZPKG', transport: 'A4HK900001' },
          { type: 'FUNC', name: 'ZFM_PIN_TR', group: 'ZFG_PIN_TR' },
        ],
      });
      expect(deniedCts.isError).toBe(true);
      expect(checkedUri).toContain('<URI>/sap/bc/adt/functions/groups/ZFG_PIN_TR</URI>');
      expect(deniedCts.content[0].text).toContain('requires a transport number');
    });
  });
});
