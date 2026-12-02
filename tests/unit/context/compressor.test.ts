/**
 * Unit tests for the context compression orchestrator.
 */

import { describe, expect, it, vi } from 'vitest';
import { AdtClient } from '../../../src/adt/client.js';
import { CachingLayer } from '../../../src/cache/caching-layer.js';
import { MemoryCache } from '../../../src/cache/memory.js';
import { compressCdsContext, compressContext, inferObjectType } from '../../../src/context/compressor.js';

/** Create a mock AdtClient */
function mockClient(sources: Record<string, string>): AdtClient {
  return {
    getClass: vi.fn(async (name: string) => {
      const src = sources[name.toUpperCase()];
      if (!src) throw new Error(`Class ${name} not found`);
      return src;
    }),
    getInterface: vi.fn(async (name: string) => {
      const src = sources[name.toUpperCase()];
      if (!src) throw new Error(`Interface ${name} not found`);
      return src;
    }),
    getProgram: vi.fn(async (name: string) => {
      const src = sources[name.toUpperCase()];
      if (!src) throw new Error(`Program ${name} not found`);
      return src;
    }),
    getFunction: vi.fn(async (_group: string, name: string) => {
      const src = sources[name.toUpperCase()];
      if (!src) throw new Error(`Function ${name} not found`);
      return src;
    }),
    searchObject: vi.fn(async () => []),
    resolveFunctionGroup: AdtClient.prototype.resolveFunctionGroup,
    http: {},
    safety: {},
  } as unknown as AdtClient;
}

async function waitUntil(assertion: () => boolean, timeoutMs = 250): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (assertion()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for condition');
}

function dependencyClassSource(name: string): string {
  return `CLASS ${name} DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS run.
ENDCLASS.
CLASS ${name} IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.`;
}

describe('compressContext', () => {
  it('never fetches built-in OBJECT while resolving real dependencies recursively', async () => {
    const source = `CLASS zcl_root DEFINITION.
  PUBLIC SECTION.
    DATA generic TYPE REF TO object.
    DATA helper TYPE REF TO zcl_object_helper.
ENDCLASS.
CLASS zcl_root IMPLEMENTATION.
ENDCLASS.`;
    const client = mockClient({
      ZCL_OBJECT_HELPER: `CLASS zcl_object_helper DEFINITION.
  PUBLIC SECTION.
    DATA generic TYPE REF TO OBJECT.
ENDCLASS.
CLASS zcl_object_helper IMPLEMENTATION.
ENDCLASS.`,
    });

    const result = await compressContext(client, source, 'ZCL_ROOT', 'CLAS', 20, 2);

    expect(result.depsResolved).toBe(1);
    expect(result.output).toContain('zcl_object_helper');
    expect(vi.mocked(client.getClass).mock.calls.map(([name]) => name.toUpperCase())).toEqual(['ZCL_OBJECT_HELPER']);
    expect(client.getInterface).not.toHaveBeenCalled();
  });

  it('compresses class with dependencies', async () => {
    const mainSource = `CLASS zcl_order DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mo_item TYPE REF TO zcl_item.
    INTERFACES zif_order.
ENDCLASS.
CLASS zcl_order IMPLEMENTATION.
ENDCLASS.`;

    const itemSource = `CLASS zcl_item DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS get_price RETURNING VALUE(rv) TYPE p.
  PROTECTED SECTION.
    DATA mv_secret TYPE string.
ENDCLASS.
CLASS zcl_item IMPLEMENTATION.
  METHOD get_price. rv = 10. ENDMETHOD.
ENDCLASS.`;

    const intfSource = `INTERFACE zif_order PUBLIC.
  METHODS create.
  METHODS delete.
ENDINTERFACE.`;

    const client = mockClient({
      ZCL_ITEM: itemSource,
      ZIF_ORDER: intfSource,
    });

    const result = await compressContext(client, mainSource, 'zcl_order', 'CLAS');

    expect(result.depsResolved).toBeGreaterThanOrEqual(2);
    expect(result.output).toContain('zcl_item');
    expect(result.output).toContain('zif_order');
    // Contract should have public methods only
    expect(result.output).toContain('get_price');
    expect(result.output).not.toContain('mv_secret');
    // Interface should be fully included
    expect(result.output).toContain('create');
    expect(result.output).toContain('delete');
  });

  it('respects maxDeps limit', async () => {
    const mainSource = `CLASS zcl_test DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA m1 TYPE REF TO zcl_dep1.
    DATA m2 TYPE REF TO zcl_dep2.
    DATA m3 TYPE REF TO zcl_dep3.
ENDCLASS.
CLASS zcl_test IMPLEMENTATION.
ENDCLASS.`;

    const depSource = (name: string) => `CLASS ${name} DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS run.
ENDCLASS.
CLASS ${name} IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.`;

    const client = mockClient({
      ZCL_DEP1: depSource('zcl_dep1'),
      ZCL_DEP2: depSource('zcl_dep2'),
      ZCL_DEP3: depSource('zcl_dep3'),
    });

    const result = await compressContext(client, mainSource, 'zcl_test', 'CLAS', 2);

    // Should resolve at most 2
    expect(result.depsResolved).toBeLessThanOrEqual(2);
  });

  it('reserves the limited slots for literal functions, interface declarations and static calls', async () => {
    const source = `CLASS zcl_root DEFINITION.
  PUBLIC SECTION.
    INTERFACES service_api.
    DATA a TYPE zaaa_guess.
    DATA b TYPE /demo/worker.
    DATA c TYPE module_name.
    METHODS run.
ENDCLASS.
CLASS zcl_root IMPLEMENTATION.
  METHOD run.
    CALL FUNCTION z_dynamic.
    CALL FUNCTION 'MODULE_NAME'.
    /demo/worker=>go( ).
  ENDMETHOD.
ENDCLASS.`;
    const client = mockClient({
      SERVICE_API: 'INTERFACE service_api PUBLIC. METHODS execute. ENDINTERFACE.',
      MODULE_NAME: 'FUNCTION module_name.\n*"  IMPORTING request TYPE i\nENDFUNCTION.',
    });
    vi.spyOn(client, 'resolveFunctionGroup').mockResolvedValue('GROUP');
    const result = await compressContext(client, source, 'ZCL_ROOT', 'CLAS', 3);

    // The variable operand of the dynamic call is not a repository name and never becomes a candidate.
    expect(result).toMatchObject({ depsFound: 4, depsResolved: 2, depsFailed: 1, depsFiltered: 1 });
    expect(result.output).toContain('METHODS execute');
    expect(result.output).toContain('IMPORTING request');
    expect(result.output).toContain('Class /demo/worker not found');
    expect(vi.mocked(client.getClass).mock.calls.map(([name]) => name)).toEqual(['/demo/worker']);
    expect(vi.mocked(client.getInterface).mock.calls.map(([name]) => name)).toEqual(['service_api']);
    expect(vi.mocked(client.resolveFunctionGroup).mock.calls).toEqual([['MODULE_NAME']]);
    expect(vi.mocked(client.getFunction).mock.calls.map(([group, name]) => [group, name])).toEqual([
      ['GROUP', 'MODULE_NAME'],
    ]);
  });

  it.each(['/demo/zif_service', '/demo/yif_service'])(
    'fetches %s as an interface with one lookup slot',
    async (name) => {
      const source = `REPORT zroot. DATA row TYPE za_guess. DATA ref TYPE REF TO ${name}.`;
      const client = mockClient({ [name.toUpperCase()]: `INTERFACE ${name} PUBLIC. METHODS run. ENDINTERFACE.` });
      const result = await compressContext(client, source, 'ZROOT', 'PROG', 1);
      expect(client.getClass).not.toHaveBeenCalled();
      expect(vi.mocked(client.getInterface).mock.calls.map(([candidate]) => candidate)).toEqual([name]);
      expect(result).toMatchObject({ depsFound: 2, depsResolved: 1, depsFailed: 0, depsFiltered: 1 });
      expect(result.output).toContain('METHODS run');
    },
  );

  it('does not look up classes and interfaces declared in the analyzed report', async () => {
    const source = `REPORT zroot.
INTERFACE lif_api.
  CONSTANTS flag TYPE i VALUE 1.
ENDINTERFACE.
CLASS lcl_util DEFINITION.
  PUBLIC SECTION.
    INTERFACES lif_api.
    CLASS-METHODS run.
ENDCLASS.
CLASS lcl_util IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.
DATA ref TYPE REF TO zcl_remote.
START-OF-SELECTION.
  lcl_util=>run( ).`;
    const client = mockClient({ ZCL_REMOTE: dependencyClassSource('zcl_remote') });
    const result = await compressContext(client, source, 'ZROOT', 'PROG', 5);
    expect(result).toMatchObject({ depsFound: 1, depsResolved: 1, depsFailed: 0, depsFiltered: 0 });
    expect(vi.mocked(client.getClass).mock.calls.map(([name]) => name)).toEqual(['zcl_remote']);
    expect(client.getInterface).not.toHaveBeenCalled();
  });

  it('keeps custom collaborators held by reference ahead of SAP exception classes', async () => {
    const source = `CLASS zcl_root DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS run RAISING cx_static_check.
  PRIVATE SECTION.
    DATA mo_repo TYPE REF TO zcl_order_repo.
    DATA mo_calc TYPE REF TO zif_price_calc.
    DATA ms_row TYPE zaaa_row.
ENDCLASS.
CLASS zcl_root IMPLEMENTATION.
  METHOD run.
    TRY. mo_repo->load( ). CATCH cx_root. ENDTRY.
  ENDMETHOD.
ENDCLASS.`;
    const client = mockClient({
      ZCL_ORDER_REPO: dependencyClassSource('zcl_order_repo'),
      ZIF_PRICE_CALC: 'INTERFACE zif_price_calc PUBLIC. METHODS price. ENDINTERFACE.',
    });
    const result = await compressContext(client, source, 'ZCL_ROOT', 'CLAS', 2);
    expect(result).toMatchObject({ depsFound: 5, depsResolved: 2, depsFailed: 0, depsFiltered: 3 });
    expect(vi.mocked(client.getClass).mock.calls.map(([name]) => name)).toEqual(['zcl_order_repo']);
    expect(vi.mocked(client.getInterface).mock.calls.map(([name]) => name)).toEqual(['zif_price_calc']);
  });

  it('spends remaining slots on type guesses in the original custom-first order', async () => {
    const declarations = 'DATA a TYPE alpha. DATA b TYPE zbravo. DATA c TYPE zcharlie.';
    const client = mockClient({ ZBRAVO: dependencyClassSource('zbravo'), WORKER: dependencyClassSource('worker') });
    const run = (body: string) => compressContext(client, `REPORT zroot. ${declarations} ${body}`, 'ZROOT', 'PROG', 2);
    const fetched = () => vi.mocked(client.getClass).mock.calls.map(([name]) => name);

    expect(await run('')).toMatchObject({ depsFound: 3, depsResolved: 1, depsFailed: 1, depsFiltered: 1 });
    expect(fetched()).toEqual(['zbravo', 'zcharlie']);
    vi.mocked(client.getClass).mockClear();
    expect(await run('CALL METHOD worker=>run.')).toMatchObject({ depsFound: 4, depsResolved: 2, depsFailed: 0 });
    expect(fetched()).toEqual(['zbravo', 'worker']);
  });

  it('starts the next dependency as soon as a worker slot frees up', async () => {
    const mainSource = `CLASS zcl_test DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA m1 TYPE REF TO zcl_dep1.
    DATA m2 TYPE REF TO zcl_dep2.
    DATA m3 TYPE REF TO zcl_dep3.
    DATA m4 TYPE REF TO zcl_dep4.
    DATA m5 TYPE REF TO zcl_dep5.
    DATA m6 TYPE REF TO zcl_dep6.
ENDCLASS.
CLASS zcl_test IMPLEMENTATION.
ENDCLASS.`;

    const started: string[] = [];
    const resolvers = new Map<string, () => void>();
    const client = {
      getClass: vi.fn(async (name: string) => {
        const upper = name.toUpperCase();
        started.push(upper);
        await new Promise<void>((resolve) => resolvers.set(upper, resolve));
        return dependencyClassSource(name);
      }),
      getInterface: vi.fn(),
      getFunction: vi.fn(),
      searchObject: vi.fn(),
      http: {},
      safety: {},
    } as unknown as AdtClient;

    const resultPromise = compressContext(client, mainSource, 'zcl_test', 'CLAS', 6);
    await waitUntil(() => started.length === 5);

    resolvers.get('ZCL_DEP1')?.();
    await waitUntil(() => started.includes('ZCL_DEP6'));

    expect(started).toEqual(['ZCL_DEP1', 'ZCL_DEP2', 'ZCL_DEP3', 'ZCL_DEP4', 'ZCL_DEP5', 'ZCL_DEP6']);

    for (const resolve of resolvers.values()) resolve();
    const result = await resultPromise;
    expect(result.depsResolved).toBe(6);
  });

  it('handles fetch failures gracefully', async () => {
    const mainSource = `CLASS zcl_test DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mo TYPE REF TO zcl_missing.
    DATA mi TYPE REF TO zcl_ok.
ENDCLASS.
CLASS zcl_test IMPLEMENTATION.
ENDCLASS.`;

    const client = mockClient({
      ZCL_OK: `CLASS zcl_ok DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS run.
ENDCLASS.
CLASS zcl_ok IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.`,
    });

    const result = await compressContext(client, mainSource, 'zcl_test', 'CLAS');

    // One should succeed, one should fail
    expect(result.depsResolved).toBeGreaterThanOrEqual(1);
    expect(result.depsFailed).toBeGreaterThanOrEqual(1);
    expect(result.output).toContain('Failed dependencies');
    expect(result.output).toContain('zcl_missing');
  });

  it('formats output with stats line', async () => {
    const mainSource = `CLASS zcl_test DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mo TYPE REF TO zcl_dep.
ENDCLASS.
CLASS zcl_test IMPLEMENTATION.
ENDCLASS.`;

    const client = mockClient({
      ZCL_DEP: `CLASS zcl_dep DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS run.
ENDCLASS.
CLASS zcl_dep IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.`,
    });

    const result = await compressContext(client, mainSource, 'zcl_test', 'CLAS');

    expect(result.output).toContain('=== Dependency context for zcl_test');
    expect(result.output).toContain('Stats:');
    expect(result.output).toContain('resolved');
  });

  it('returns empty output for source with no dependencies', async () => {
    const mainSource = `CLASS zcl_standalone DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS run.
ENDCLASS.
CLASS zcl_standalone IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.`;

    const client = mockClient({});

    const result = await compressContext(client, mainSource, 'zcl_standalone', 'CLAS');
    expect(result.depsFound).toBe(0);
    expect(result.depsResolved).toBe(0);
  });

  it('handles depth=2 resolving transitive dependencies', async () => {
    const mainSource = `CLASS zcl_a DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mo TYPE REF TO zcl_b.
ENDCLASS.
CLASS zcl_a IMPLEMENTATION.
ENDCLASS.`;

    const bSource = `CLASS zcl_b DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mo TYPE REF TO zcl_c.
    METHODS run.
ENDCLASS.
CLASS zcl_b IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.`;

    const cSource = `CLASS zcl_c DEFINITION PUBLIC.
  PUBLIC SECTION.
    METHODS deep_method.
ENDCLASS.
CLASS zcl_c IMPLEMENTATION.
  METHOD deep_method. ENDMETHOD.
ENDCLASS.`;

    const client = mockClient({
      ZCL_B: bSource,
      ZCL_C: cSource,
    });

    // depth=1: only zcl_b
    const shallow = await compressContext(client, mainSource, 'zcl_a', 'CLAS', 20, 1);
    expect(shallow.output).toContain('zcl_b');
    expect(shallow.output).not.toContain('deep_method');

    // depth=2: zcl_b + zcl_c
    const deep = await compressContext(client, mainSource, 'zcl_a', 'CLAS', 20, 2);
    expect(deep.output).toContain('zcl_b');
    expect(deep.output).toContain('zcl_c');
    expect(deep.output).toContain('deep_method');
  });

  it.each([false, true])('expands function bodies at depth 2 (cache=%s)', async (cached) => {
    const source =
      "FUNCTION z_root IMPORTING iv_id TYPE string.\nDATA a TYPE zaaa_root.\nCALL FUNCTION '/DEMO/CHILD'.\nENDFUNCTION.";
    const childSource =
      'FUNCTION /demo/child IMPORTING iv_id TYPE string. " Header\n DATA b TYPE zaaa_child.\n zcl_leaf=>run( ).\nENDFUNCTION.';
    const client = mockClient({});
    vi.mocked(client.searchObject).mockResolvedValue([
      {
        objectType: 'FUGR/FF',
        objectName: '/DEMO/OTHER',
        description: '',
        packageName: '$TMP',
        uri: '/sap/bc/adt/functions/groups/wrong/fmodules/%2fdemo%2fother',
      },
      {
        objectType: 'FUGR/FF',
        objectName: '/DEMO/CHILD (Function Module)',
        description: '',
        packageName: '$TMP',
        uri: '/sap/bc/adt/functions/groups/%2fdemo%2fgroup/fmodules/%2fdemo%2fchild',
      },
    ]);
    vi.mocked(client.getFunction).mockResolvedValue({ source: childSource, notModified: false, statusCode: 200 });
    vi.mocked(client.getClass).mockResolvedValue({
      source: dependencyClassSource('zcl_leaf'),
      notModified: false,
      statusCode: 200,
    });
    const cache = cached ? new CachingLayer(new MemoryCache()) : undefined;

    const shallow = await compressContext(client, source, 'Z_ROOT', 'FUNC', 1, 1, undefined, cache);
    expect(shallow.depsResolved).toBe(1);
    expect(shallow.output).not.toContain('zcl_leaf');
    expect(client.getFunction).toHaveBeenCalledWith('/DEMO/GROUP', '/DEMO/CHILD', { ifNoneMatch: undefined });

    const deep = await compressContext(client, source, 'Z_ROOT', 'FUNC', 1, 2, undefined, cache);
    expect(deep.depsResolved).toBe(2);
    expect(deep.depsFailed).toBe(0);
    expect(deep.output).toContain('zcl_leaf');
    expect(deep.output).not.toContain('zcl_leaf=>run');
  });

  it('detects cycles and does not loop infinitely', async () => {
    const aSource = `CLASS zcl_a DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mo TYPE REF TO zcl_b.
ENDCLASS.
CLASS zcl_a IMPLEMENTATION.
ENDCLASS.`;

    const bSource = `CLASS zcl_b DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mo TYPE REF TO zcl_a.
    METHODS run.
ENDCLASS.
CLASS zcl_b IMPLEMENTATION.
  METHOD run. ENDMETHOD.
ENDCLASS.`;

    const client = mockClient({
      ZCL_A: aSource,
      ZCL_B: bSource,
    });

    // Should not hang — cycle detection prevents infinite recursion
    const result = await compressContext(client, aSource, 'zcl_a', 'CLAS', 20, 3);
    expect(result.depsResolved).toBeGreaterThanOrEqual(1);
    // zcl_a is in the seen set from the start, so zcl_b's reference to zcl_a is skipped
    expect(result.output).toContain('zcl_b');
  });
});

describe('inferObjectType', () => {
  it('infers INTF from interface dependency kind', () => {
    expect(inferObjectType({ name: 'ZIF_ORDER', kind: 'interface', line: 1 })).toBe('INTF');
  });

  it('infers FUNC from function_call kind', () => {
    expect(inferObjectType({ name: 'Z_DELIVERY_FM', kind: 'function_call', line: 1 })).toBe('FUNC');
  });

  it('infers INTF from ZIF_ naming convention', () => {
    expect(inferObjectType({ name: 'ZIF_TEST', kind: 'type_ref', line: 1 })).toBe('INTF');
  });

  it('infers INTF from IF_ naming convention', () => {
    expect(inferObjectType({ name: 'IF_SERIALIZABLE', kind: 'type_ref', line: 1 })).toBe('INTF');
  });

  it('infers CLAS from ZCL_ naming convention', () => {
    expect(inferObjectType({ name: 'ZCL_ORDER', kind: 'type_ref', line: 1 })).toBe('CLAS');
  });

  it('infers CLAS from CX_ exception naming', () => {
    expect(inferObjectType({ name: 'ZCX_NOT_FOUND', kind: 'class_ref', line: 1 })).toBe('CLAS');
  });

  it('infers INTF from namespaced interface', () => {
    expect(inferObjectType({ name: '/DMO/IF_FLIGHT', kind: 'type_ref', line: 1 })).toBe('INTF');
  });

  it('infers CLAS from namespaced class', () => {
    expect(inferObjectType({ name: '/DMO/CL_FLIGHT', kind: 'type_ref', line: 1 })).toBe('CLAS');
  });

  it('defaults to CLAS for unknown names', () => {
    expect(inferObjectType({ name: 'SOME_OBJECT', kind: 'type_ref', line: 1 })).toBe('CLAS');
  });
});

// ─── CDS Context ──────────────────────────────────────────────────

/** Create a mock AdtClient for CDS context tests */
function mockCdsClient(sources: {
  ddls?: Record<string, string>;
  tables?: Record<string, string>;
  structures?: Record<string, string>;
}): AdtClient {
  return {
    getDdls: vi.fn(async (name: string) => {
      const src = sources.ddls?.[name.toUpperCase()];
      if (!src) throw new Error(`DDLS ${name} not found`);
      return src;
    }),
    // Model B: getTabl unifies transparent tables and structures (TADIR R3TR TABL).
    // The mock checks both `tables` and `structures` lookup tables in turn.
    getTabl: vi.fn(async (name: string) => {
      const upper = name.toUpperCase();
      const src = sources.tables?.[upper] ?? sources.structures?.[upper];
      if (!src) throw new Error(`TABL ${name} not found`);
      return src;
    }),
    // Kept for backward compatibility with any tests that still use the
    // low-level methods directly.
    getTable: vi.fn(async (name: string) => {
      const src = sources.tables?.[name.toUpperCase()];
      if (!src) throw new Error(`Table ${name} not found`);
      return src;
    }),
    getStructure: vi.fn(async (name: string) => {
      const src = sources.structures?.[name.toUpperCase()];
      if (!src) throw new Error(`Structure ${name} not found`);
      return src;
    }),
    http: {},
    safety: {},
  } as unknown as AdtClient;
}

describe('compressCdsContext', () => {
  it('resolves table dependency from CDS view', async () => {
    const ddlSource = `define view entity ZI_ORDER as select from zsalesorder { key order_id }`;
    const client = mockCdsClient({
      tables: {
        ZSALESORDER: `@EndUserText.label : 'Sales Order'\ndefine table zsalesorder {\n  key order_id : numc10;\n  customer : char10;\n}`,
      },
    });

    const result = await compressCdsContext(client, ddlSource, 'ZI_ORDER');

    expect(result.depsResolved).toBe(1);
    expect(result.output).toContain('zsalesorder');
    expect(result.output).toContain('table');
    expect(result.output).toContain('CDS dependency context for ZI_ORDER');
  });

  it('resolves CDS view dependency (tries getDdls first)', async () => {
    const ddlSource = `
define view entity ZC_ORDER as projection on ZI_ORDER { key OrderId }`;
    const client = mockCdsClient({
      ddls: {
        ZI_ORDER: `define view entity ZI_ORDER as select from zsalesorder { key order_id as OrderId }`,
      },
    });

    const result = await compressCdsContext(client, ddlSource, 'ZC_ORDER');

    expect(result.depsResolved).toBe(1);
    expect(result.output).toContain('ZI_ORDER');
    expect(result.output).toContain('ddls');
  });

  it('starts the next CDS dependency as soon as a worker slot frees up', async () => {
    const ddlSource = `define view entity ZC_ORDER as projection on ZI_DEP1 {
  key order_id,
  association to ZI_DEP2 as _D2 on _D2.ID = order_id,
  association to ZI_DEP3 as _D3 on _D3.ID = order_id,
  association to ZI_DEP4 as _D4 on _D4.ID = order_id,
  association to ZI_DEP5 as _D5 on _D5.ID = order_id,
  association to ZI_DEP6 as _D6 on _D6.ID = order_id
}`;

    const started: string[] = [];
    const resolvers = new Map<string, () => void>();
    const client = {
      getDdls: vi.fn(async (name: string) => {
        const upper = name.toUpperCase();
        started.push(upper);
        await new Promise<void>((resolve) => resolvers.set(upper, resolve));
        return `define view entity ${name} as select from zbase { key id }`;
      }),
      getTabl: vi.fn(),
      http: {},
      safety: {},
    } as unknown as AdtClient;

    const resultPromise = compressCdsContext(client, ddlSource, 'ZC_ORDER', 6);
    await waitUntil(() => started.length === 5);

    resolvers.get('ZI_DEP1')?.();
    await waitUntil(() => started.includes('ZI_DEP6'));

    expect(started).toEqual(['ZI_DEP1', 'ZI_DEP2', 'ZI_DEP3', 'ZI_DEP4', 'ZI_DEP5', 'ZI_DEP6']);

    for (const resolve of resolvers.values()) resolve();
    const result = await resultPromise;
    expect(result.depsResolved).toBe(6);
  });

  it('handles failed dependencies gracefully', async () => {
    const ddlSource = `
define view entity ZI_TEST as select from ztable
  association [0..*] to ZI_MISSING as _Missing on _Missing.Id = $projection.Id
{ key field1, _Missing }`;
    const client = mockCdsClient({
      tables: { ZTABLE: 'define table ztable { key field1 : char10; }' },
    });

    const result = await compressCdsContext(client, ddlSource, 'ZI_TEST');

    expect(result.depsResolved).toBeGreaterThanOrEqual(1);
    expect(result.depsFailed).toBeGreaterThanOrEqual(1);
    expect(result.output).toContain('Failed dependencies');
    expect(result.output).toContain('ZI_MISSING');
  });

  it('respects maxDeps limit', async () => {
    const ddlSource = `
define view entity ZI_TEST as select from ztable1
  inner join ztable2 on ztable1.id = ztable2.id
  inner join ztable3 on ztable1.id = ztable3.id
{ key ztable1.id }`;
    const client = mockCdsClient({
      tables: {
        ZTABLE1: 'define table ztable1 { key id : char10; }',
        ZTABLE2: 'define table ztable2 { key id : char10; }',
        ZTABLE3: 'define table ztable3 { key id : char10; }',
      },
    });

    const result = await compressCdsContext(client, ddlSource, 'ZI_TEST', 2);

    expect(result.depsResolved).toBeLessThanOrEqual(2);
  });

  it('handles depth=2 resolving transitive CDS dependencies', async () => {
    const ddlSourceA = `define view entity ZC_A as projection on ZI_B { key Id }`;
    const ddlSourceB = `define view entity ZI_B as select from ztable { key id as Id }`;
    const client = mockCdsClient({
      ddls: {
        ZI_B: ddlSourceB,
      },
      tables: {
        ZTABLE: 'define table ztable { key id : char10; }',
      },
    });

    // depth=1: only ZI_B resolved as a dependency (ztable not resolved as its own dep)
    const shallow = await compressCdsContext(client, ddlSourceA, 'ZC_A', 20, 1);
    expect(shallow.output).toContain('ZI_B');
    expect(shallow.depsResolved).toBe(1);

    // depth=2: ZI_B + ztable (transitive dep from ZI_B's DDL)
    const deep = await compressCdsContext(client, ddlSourceA, 'ZC_A', 20, 2);
    expect(deep.output).toContain('ZI_B');
    expect(deep.output).toContain('* --- ztable');
    expect(deep.depsResolved).toBe(2);
  });

  it('detects cycles and does not loop infinitely', async () => {
    const ddlSourceA = `define view entity ZI_A as select from ZI_B { key id }`;
    const ddlSourceB = `define view entity ZI_B as select from ZI_A { key id }`;
    const client = mockCdsClient({
      ddls: {
        ZI_A: ddlSourceA,
        ZI_B: ddlSourceB,
      },
    });

    const result = await compressCdsContext(client, ddlSourceA, 'ZI_A', 20, 3);
    expect(result.depsResolved).toBeGreaterThanOrEqual(1);
    expect(result.output).toContain('ZI_B');
  });

  it('formats output with stats line', async () => {
    const ddlSource = `define view entity ZI_TEST as select from ztable { key field1 }`;
    const client = mockCdsClient({
      tables: { ZTABLE: 'define table ztable { key field1 : char10; }' },
    });

    const result = await compressCdsContext(client, ddlSource, 'ZI_TEST');

    expect(result.output).toContain('CDS dependency context for ZI_TEST');
    expect(result.output).toContain('Stats:');
    expect(result.output).toContain('resolved');
    expect(result.objectType).toBe('DDLS');
  });
});
