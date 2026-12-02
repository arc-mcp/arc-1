/**
 * Live contract probe for the experimental data-source blocklist.
 *
 * Verified fixtures:
 * - DEMO_CDS_SUMDIST -> SCARR + SPFLI on SAP_BASIS 750 and 758
 * - DEMO_CDS_UNION and DEMO_CDS_UNION_VE have extensions; DEMO_CDS_UNION_NESTING_VE does not
 *   on SAP_BASIS 758/816
 * - SCARR data preview is bound on the 758 target; the available 750 endpoint is unbound
 * - BSEG is a cluster table in RFBLG on non-HANA ECC 750 SP23 (principal propagation, 2026-09-26);
 *   cluster cases skip when the target has no active BSEG cluster fixture
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdtClient } from '../../src/adt/client.js';
import { parseBlockedDataSourcesCsv } from '../../src/adt/data-source-name.js';
import { DataSourcePolicyError } from '../../src/adt/data-source-policy.js';
import { fetchDiscoveryDocument } from '../../src/adt/discovery.js';
import { AdtApiError } from '../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../src/adt/safety.js';
import { SkipReason, skipTest } from '../helpers/skip-policy.js';
import { getTestClient, requireSapCredentials } from './helpers.js';

describe('experimental data-source blocklist live contract', () => {
  let client: AdtClient;
  let basisRelease = 0;
  let dataPreviewAvailable = false;
  let bsegClusterContainer = '';

  beforeAll(async () => {
    requireSapCredentials();
    client = getTestClient();
    const [{ map }, components] = await Promise.all([
      fetchDiscoveryDocument(client.http),
      client.getInstalledComponents(),
    ]);
    client.http.setDiscoveryMap(map);
    basisRelease = Number.parseInt(components.find((component) => component.name === 'SAP_BASIS')?.release ?? '0', 10);
    try {
      await client.runQuery('SELECT CARRID FROM SCARR', 1);
      dataPreviewAvailable = true;
    } catch (error) {
      if (!(error instanceof AdtApiError && error.statusCode === 404)) throw error;
    }
    if (dataPreviewAvailable) {
      const { rows } = await client.runQuery(
        "SELECT TABCLASS, SQLTAB FROM DD02L WHERE TABNAME = 'BSEG' AND AS4LOCAL = 'A'",
        2,
      );
      if (rows.length === 1 && rows[0]?.TABCLASS?.trim() === 'CLUSTER') bsegClusterContainer = rows[0].SQLTAB!.trim();
    }
  });

  const requireClusterFixture = (ctx: Parameters<typeof skipTest>[0]): void => {
    if (!bsegClusterContainer) {
      skipTest(ctx, `${SkipReason.NO_FIXTURE}: BSEG is not an active cluster table on this target`);
    }
  };

  afterEach(() => vi.restoreAllMocks());

  const withBlocked = (names: string[]): AdtClient =>
    client.withSafety({ ...unrestrictedSafetyConfig(), blockedDataSources: names });

  it('denies an exact direct table before any SAP HTTP call', async () => {
    const strict = withBlocked(['SCARR']);
    const getSpy = vi.spyOn(strict.http, 'get');
    const postSpy = vi.spyOn(strict.http, 'post');

    await expect(strict.runQuery('SELECT CARRID FROM SCARR')).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: ['SCARR'],
    });
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it.each(['SCARR', 'SPFLI', 'USR02'])('enforces every entry of a multi-table setting for %s', async (name) => {
    const strict = withBlocked(parseBlockedDataSourcesCsv(' scarr, SPFLI,usr02 '));
    const getSpy = vi.spyOn(strict.http, 'get');
    const postSpy = vi.spyOn(strict.http, 'post');

    await expect(strict.runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: [name],
      matchedSource: name,
    });
    await expect(strict.runTableQuery(name, { maxRows: 1 })).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: [name],
      matchedSource: name,
    });
    await expect(strict.getTableContents(name, 1)).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: [name],
      matchedSource: name,
    });
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('preflights all joined and batched sources with a multi-table setting', async () => {
    const strict = withBlocked(parseBlockedDataSourcesCsv('USR02,SPFLI,PA0002'));
    const getSpy = vi.spyOn(strict.http, 'get');
    const postSpy = vi.spyOn(strict.http, 'post');

    await expect(
      strict.runQuery('SELECT * FROM SCARR AS a INNER JOIN SPFLI AS b ON a~CARRID = b~CARRID', 1),
    ).rejects.toMatchObject({ code: 'DATA_SOURCE_BLOCKED', sourcePath: ['SPFLI'] });
    await expect(
      strict.runQueryBatch(['SELECT CARRID FROM SCARR', 'SELECT CARRID FROM SPFLI'], 1),
    ).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: ['SPFLI'],
    });
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('uses the live release-specific dependency graph to deny a transitive CDS table', async () => {
    const strict = withBlocked(['SPFLI']);

    await expect(strict.runQuery('SELECT * FROM DEMO_CDS_SUMDIST')).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: ['DEMO_CDS_SUMDIST', 'SPFLI'],
    });
  });

  it('denies a transitive match when several tables are blocked', async () => {
    const strict = withBlocked(parseBlockedDataSourcesCsv('USR02,SCARR,SPFLI'));
    const postSpy = vi.spyOn(strict.http, 'post');
    await expect(strict.runQuery('SELECT * FROM DEMO_CDS_SUMDIST', 1)).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: ['DEMO_CDS_SUMDIST', 'SCARR'],
      matchedSource: 'SCARR',
    });
    expect(postSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['DEMO_CDS_CURR_CONV', 'TCURR'],
    ['DEMO_CDS_UNIT_CONVERSION', 'T006'],
  ])('refuses %s because its active CDS source has an implicit dependency', async (name, blockedSource) => {
    const strict = withBlocked([blockedSource]);
    const postSpy = vi.spyOn(strict.http, 'post');
    await expect(strict.runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      sourcePath: [name],
      reason: expect.stringContaining('implicit data dependencies'),
    });
    expect(postSpy).not.toHaveBeenCalled();
  });

  it.for([
    ['DEMO_CDS_GET_NUMERIC_VALUE', 'TCURX'],
    ['DEMO_CDS_CURR_TO_DEC', 'TCURX'],
    ['DEMO_CDS_DECIMAL_SHIFT', 'TCURX'],
    ['DEMO_CDS_TIMEZONE_FUNCTIONS', 'TTZCU'],
  ] as const)(
    'refuses the live %s implicit-data function under a blocked customizing table',
    async ([name, blockedSource], ctx) => {
      if (basisRelease < 758) {
        skipTest(ctx, `${SkipReason.NO_FIXTURE}: implicit-data CDS demos are not verified before SAP_BASIS 758`);
      }
      const strict = withBlocked([blockedSource]);
      const postSpy = vi.spyOn(strict.http, 'post');
      await expect(strict.runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
        code: 'DATA_LINEAGE_UNRESOLVED',
        reason: expect.stringContaining('implicit data dependencies'),
      });
      expect(postSpy).not.toHaveBeenCalled();
    },
  );

  it('refuses a live CDS scalar function whose AMDP body is outside the SQL graph', async (ctx) => {
    if (basisRelease < 758) {
      skipTest(ctx, `${SkipReason.NO_FIXTURE}: CDS scalar-function demo is not verified before SAP_BASIS 758`);
    }
    const strict = withBlocked(['USR02']);
    const postSpy = vi.spyOn(strict.http, 'post');
    await expect(strict.runQuery('SELECT * FROM DEMO_CDS_SCALAR_USE', 1)).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('unverified function DEMO_CDS_SCALAR_HELLOWORLD'),
    });
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('refuses a live extended CDS view before a data POST', async () => {
    const strict = withBlocked(['USR02']);
    const postSpy = vi.spyOn(strict.http, 'post');
    await expect(strict.runQuery('SELECT * FROM DEMO_CDS_ORIGINAL_VIEW', 1)).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('extension outside the SQL graph'),
    });
    expect(postSpy).not.toHaveBeenCalled();
  });

  it.each([
    [
      'currency conversion',
      "SELECT currency_conversion( amount = PRICE, source_currency = CURRENCY, target_currency = 'USD', exchange_rate_date = '20240101' ) FROM DEMO_PRICES",
    ],
    ['system time zone', "SELECT abap_system_timezone( client = MANDT ) FROM T000 WHERE MANDT = '001'"],
  ])('refuses direct SQL %s before any SAP request', async (_, sql) => {
    const strict = withBlocked(['TCURR', 'TTZCU']);
    const getSpy = vi.spyOn(strict.http, 'get');
    const postSpy = vi.spyOn(strict.http, 'post');
    await expect(strict.runQuery(sql, 1)).rejects.toMatchObject({ code: 'DATA_SQL_UNSUPPORTED' });
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('expands the live DDIC replacement object or refuses unavailable catalog access', async () => {
    const strict = withBlocked(['SCARR']);
    await expect(strict.runTableQuery('DEMO_SUMDIST')).rejects.toMatchObject(
      dataPreviewAvailable
        ? {
            code: 'DATA_SOURCE_BLOCKED',
            sourcePath: ['DEMO_SUMDIST', 'DEMO_CDS_SUDI', 'DEMO_CDS_SUMDIST', 'SCARR'],
          }
        : { code: 'DATA_POLICY_UNAVAILABLE', sourcePath: ['DEMO_SUMDIST'] },
    );
  });

  it('allows an unrelated table only when the catalog endpoint is available', async () => {
    const strict = withBlocked(parseBlockedDataSourcesCsv('USR02,PA0002,BUT000'));
    if (!dataPreviewAvailable) {
      await expect(strict.runQuery('SELECT CARRID FROM SCARR')).rejects.toMatchObject({
        code: 'DATA_POLICY_UNAVAILABLE',
        sourcePath: ['SCARR'],
      });
      return;
    }
    const result = await strict.runQuery('SELECT CARRID FROM SCARR');
    expect(result.columns).toContain('CARRID');
  });

  it('allows a reviewed table-independent SQL function on a supported preview endpoint', async (ctx) => {
    if (!dataPreviewAvailable) {
      skipTest(ctx, `${SkipReason.BACKEND_UNSUPPORTED}: freestyle data preview returns 404 on this target`);
    }
    const result = await withBlocked(['USR02', 'PA0002']).runQuery('SELECT lower( CARRID ) FROM SCARR', 1);
    expect(result.columns).toHaveLength(1);
    expect(result.rows).toHaveLength(1);
  });

  it('restores zero-analysis behavior when the list is empty', async (ctx) => {
    if (!dataPreviewAvailable) {
      skipTest(ctx, `${SkipReason.BACKEND_UNSUPPORTED}: freestyle data preview returns 404 on this target`);
    }
    const off = withBlocked([]);
    const searchSpy = vi.spyOn(off, 'searchObject');
    const result = await off.runQuery('SELECT CARRID FROM SCARR');
    expect(result.columns).toContain('CARRID');
    expect(searchSpy).not.toHaveBeenCalled();
  });

  it('refuses an access-controlled standard view whose DCL predicate lineage is unproven', async (ctx) => {
    if (basisRelease < 752) {
      skipTest(ctx, `${SkipReason.NO_FIXTURE}: this standard CDS fixture is not verified on the pre-752 test target`);
    }
    const strict = withBlocked(['USR02']);
    const postSpy = vi.spyOn(strict.http, 'post');
    await expect(strict.runTableQuery('I_BUSINESSPARTNER', { maxRows: 1 })).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      reason: expect.stringContaining('access-control predicate lineage'),
    });
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('denies a blocked table reached through the access-controlled standard view', async (ctx) => {
    if (basisRelease < 752) {
      skipTest(ctx, `${SkipReason.NO_FIXTURE}: this standard CDS fixture is not verified on the pre-752 test target`);
    }
    const strict = withBlocked(['BUT000']);
    await expect(strict.runTableQuery('I_BUSINESSPARTNER', { maxRows: 1 })).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: ['I_BUSINESSPARTNER', 'BUT000'],
    });
  });

  it('fails closed on a live CDS table-function graph', async (ctx) => {
    if (basisRelease < 752) {
      skipTest(ctx, `${SkipReason.NO_FIXTURE}: this standard CDS fixture is not verified on the pre-752 test target`);
    }
    const strict = withBlocked(['USR02']);
    await expect(strict.runTableQuery('CdsFrwk_flight_booking', { maxRows: 1 })).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
    });
  });

  // Read-only standard demos captured on A4H 758 SP02 for #912; pre-758 fixtures are not verified.
  describe.each([
    ['DEMO_CDS_SPFLI_ENTITY', 'CARRID', ['DEMO_CDS_SPFLI_ENTITY', 'SPFLI'], false],
    ['DEMO_MANAGED_ROOT_WAS', 'KEY_FIELD', ['DEMO_MANAGED_ROOT_WAS', 'DEMO_TAB_ROOT_3'], false],
    [
      'DEMO_MANAGED_ROOT_PROJ',
      'KEY_FIELD',
      ['DEMO_MANAGED_ROOT_PROJ', 'DEMO_MANAGED_ROOT_WAS', 'DEMO_TAB_ROOT_3'],
      false,
    ],
    ['DEMO_CDS_ASSOCIATION_VE', 'CARRIER', ['DEMO_CDS_ASSOCIATION_VE', 'SCARR'], false],
    [
      'DEMO_CDS_PV_PARENT',
      'ID',
      ['DEMO_CDS_PV_PARENT', 'DEMO_CDS_PV_CHILD', 'DEMO_CDS_VIEW_CHILD', 'DEMO_DDIC_TYPES'],
      true,
    ],
  ] as const)('view-entity lineage: %s', (name, column, sourcePath, extended) => {
    const requireViewEntityFixture = (ctx: Parameters<typeof skipTest>[0]): void => {
      if (basisRelease < 758) {
        skipTest(ctx, `${SkipReason.NO_FIXTURE}: these CDS demos are not verified on the pre-758 test target`);
      }
    };

    it('checks the freestyle query with an unrelated blocklist', async (ctx) => {
      requireViewEntityFixture(ctx);
      if (extended) {
        const strict = withBlocked(['USR02']);
        const postSpy = vi.spyOn(strict.http, 'post');
        await expect(strict.runQuery(`SELECT ${column} FROM ${name}`, 1)).rejects.toMatchObject({
          code: 'DATA_LINEAGE_UNRESOLVED',
          reason: expect.stringContaining('extension outside the SQL graph'),
        });
        expect(postSpy).not.toHaveBeenCalled();
        return;
      }
      const result = await withBlocked(['USR02']).runQuery(`SELECT ${column} FROM ${name}`, 1);
      expect(result.columns).toEqual([column]);
    });

    it('denies the terminal table before sending a data POST', async (ctx) => {
      requireViewEntityFixture(ctx);
      const strict = withBlocked([sourcePath.at(-1)!]);
      const postSpy = vi.spyOn(strict.http, 'post');
      await expect(strict.runQuery(`SELECT ${column} FROM ${name}`, 1)).rejects.toMatchObject({
        code: 'DATA_SOURCE_BLOCKED',
        sourcePath,
      });
      expect(postSpy).not.toHaveBeenCalled();
    });
  });

  // Shipped CDS set-operation demos captured and read-only tested on SAP_BASIS 758 SP02.
  describe.each([
    ['DEMO_CDS_UNION', 'DEMO_JOIN2', ['C1', 'C2', 'C3', 'C4'], true],
    ['DEMO_CDS_UNION_VE', 'DEMO_JOIN2', ['C1', 'C2', 'C3', 'C4'], true],
    ['DEMO_CDS_UNION_NESTING_VE', 'DEMO_DBTAB_CHILD', ['KEY_FIELD', 'CHAR_FIELD'], false],
  ] as const)('CDS set-operation lineage: %s', (name, blockedSource, columns, extended) => {
    let fixtureAvailable = false;

    beforeAll(async () => {
      if (basisRelease < 758) return;
      const hits = await client.searchObject(name, 10);
      fixtureAvailable = ['DDLS/DF', 'STOB/DO'].every((type) =>
        hits.some((hit) => hit.objectName.toUpperCase() === name && hit.objectType === type),
      );
    });

    const requireSetOperationFixture = (ctx: Parameters<typeof skipTest>[0]): void => {
      if (basisRelease < 758) {
        skipTest(ctx, `${SkipReason.NO_FIXTURE}: these CDS set-operation demos are not verified before SAP_BASIS 758`);
      }
      if (!fixtureAvailable) {
        skipTest(ctx, `${SkipReason.NO_FIXTURE}: CDS set-operation demo ${name} is unavailable on this target`);
      }
    };

    it('checks the view with an unrelated blocklist', async (ctx) => {
      requireSetOperationFixture(ctx);
      if (extended) {
        const strict = withBlocked(['USR02']);
        const postSpy = vi.spyOn(strict.http, 'post');
        await expect(strict.runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
          code: 'DATA_LINEAGE_UNRESOLVED',
          reason: expect.stringContaining('extension outside the SQL graph'),
        });
        expect(postSpy).not.toHaveBeenCalled();
        return;
      }
      if (!dataPreviewAvailable) {
        skipTest(ctx, `${SkipReason.BACKEND_UNSUPPORTED}: freestyle data preview returns 404 on this target`);
      }
      const result = await withBlocked(['USR02']).runQuery(`SELECT * FROM ${name}`, 1);
      expect(result.columns).toEqual(columns);
    });

    it('denies a blocked operand before sending a data POST', async (ctx) => {
      requireSetOperationFixture(ctx);
      const strict = withBlocked([blockedSource]);
      const postSpy = vi.spyOn(strict.http, 'post');
      await expect(strict.runQuery(`SELECT * FROM ${name}`, 1)).rejects.toMatchObject({
        code: 'DATA_SOURCE_BLOCKED',
        sourcePath: [name, blockedSource],
      });
      expect(postSpy).not.toHaveBeenCalled();
    });
  });

  it.for([
    ['SAPQuery', (c: AdtClient) => c.runQuery('SELECT * FROM DEMO_ANALYTICAL_QUERY', 1)],
    ['TABLE_QUERY', (c: AdtClient) => c.runTableQuery('DEMO_ANALYTICAL_QUERY', { maxRows: 1 })],
    ['TABLE_CONTENTS', (c: AdtClient) => c.getTableContents('DEMO_ANALYTICAL_QUERY', 1)],
  ] as const)('denies the live analytical query before a %s data POST', async ([_, call], ctx) => {
    if (basisRelease < 758) {
      skipTest(ctx, `${SkipReason.NO_FIXTURE}: analytical query demo is not verified on the pre-758 test target`);
    }
    const strict = withBlocked(['USR02']);
    const postSpy = vi.spyOn(strict.http, 'post');
    await expect(call(strict)).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      sourcePath: ['DEMO_ANALYTICAL_QUERY'],
      reason: 'dependency DEMO_ANALYTICAL_QUERY is not active in the database',
    });
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('allows a live cluster table whose physical container is not blocked', async (ctx) => {
    requireClusterFixture(ctx);
    const strict = withBlocked(['USR02']);
    const result = await strict.runTableQuery('BSEG', { columns: ['BUKRS'], maxRows: 1 });
    expect(result.columns).toEqual(['BUKRS']);
  });

  it('denies a live cluster table through its blocked physical container', async (ctx) => {
    requireClusterFixture(ctx);
    const strict = withBlocked([bsegClusterContainer]);
    await expect(strict.runTableQuery('BSEG', { columns: ['BUKRS'], maxRows: 1 })).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      sourcePath: ['BSEG', bsegClusterContainer],
      matchedSource: bsegClusterContainer,
    });
  });

  it('keeps the live physical container itself unresolved', async (ctx) => {
    requireClusterFixture(ctx);
    const strict = withBlocked(['USR02']);
    await expect(strict.runQuery(`SELECT BUKRS FROM ${bsegClusterContainer}`, 1)).rejects.toMatchObject({
      code: 'DATA_LINEAGE_UNRESOLVED',
      sourcePath: [bsegClusterContainer],
    });
  });

  it('authorizes an IN-list chunked request once', async (ctx) => {
    if (!dataPreviewAvailable) {
      skipTest(ctx, `${SkipReason.BACKEND_UNSUPPORTED}: freestyle data preview returns 404 on this target`);
    }
    const strict = withBlocked(['USR02']);
    const searchSpy = vi.spyOn(strict, 'searchObject');
    await strict.runQueryBatch(
      [
        "SELECT CARRID FROM SCARR WHERE CARRID IN ('AA','AB')",
        "SELECT CARRID FROM SCARR WHERE CARRID IN ('LH','UA')",
        "SELECT CARRID FROM SCARR WHERE CARRID IN ('SQ','JL')",
      ],
      50,
    );
    // One resolution for the whole logical request, not one per chunk.
    expect(searchSpy).toHaveBeenCalledTimes(1);
  });

  it('refuses ABAP comments and unsupported SQL before any SAP call', async () => {
    const strict = withBlocked(['USR02']);
    const postSpy = vi.spyOn(strict.http, 'post');
    for (const sql of ['SELECT * FROM SCARR " c', 'SELECT SINGLE * FROM SCARR', 'SELECT * FROM (lv)']) {
      await expect(strict.runQuery(sql)).rejects.toMatchObject({ code: 'DATA_SQL_UNSUPPORTED' });
    }
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('returns a typed denial with an operator action and no SQL or data values', async () => {
    const strict = withBlocked(['SCARR']);
    let error: unknown;
    try {
      await strict.runTableQuery('SCARR', { where: [{ field: 'CARRID', op: '=', value: 'secret-marker' }] });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DataSourcePolicyError);
    expect(String(error)).toContain('request denied before data execution');
    expect(String(error)).toContain('Operator action:');
    expect(String(error)).not.toContain('secret-marker');
  });
});
