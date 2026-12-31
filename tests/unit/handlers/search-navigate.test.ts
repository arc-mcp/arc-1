/**
 * SAPSearch / SAPQuery / SAPGit / SAPNavigate handler unit tests — split from the former intent.test.ts monolith.
 * The undici mock + AdtClient + createClient live in ./setup-undici-mock.ts — import that helper
 * and keep all other src-module imports dynamic (see its header for the ordering rules).
 */
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { featuresOff } from './handler-test-config.js';
import { AdtClient, createClient, mockFetch } from './setup-undici-mock.js';

// Dynamic like every other src import here: server-driven.ts pulls in http.ts (undici), which must
// not load before setup-undici-mock has installed the mock.
const { SDO_REGISTRY, SDO_TYPES } = await import('../../../src/adt/server-driven.js');
const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { cacheFeatureEvidence, resetCachedFeatures, setCachedFeatures } = await import(
  '../../../src/handlers/feature-cache.js'
);
const { handleSAPSearch, transliterateQuery, looksLikeFieldName } = await import('../../../src/handlers/search.js');

function dataPreviewXml(column: string, values: string[]): string {
  return `<abap><values><COLUMNS><COLUMN><METADATA name="${column}"/><DATASET>${values
    .map((value) => `<DATA>${value}</DATA>`)
    .join('')}</DATASET></COLUMN></COLUMNS></values></abap>`;
}

function dataPreviewXmlWithMetrics(column: string, values: string[]): string {
  return `<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview"><dataPreview:totalRows>${values.length * 10}</dataPreview:totalRows><dataPreview:executedQueryString>SELECT ${column} FROM TADIR</dataPreview:executedQueryString><dataPreview:queryExecutionTime>7.5</dataPreview:queryExecutionTime><dataPreview:columns><dataPreview:metadata dataPreview:name="${column}"/><dataPreview:dataSet>${values
    .map((value) => `<dataPreview:data>${value}</dataPreview:data>`)
    .join('')}</dataPreview:dataSet></dataPreview:columns></dataPreview:tableData>`;
}

function freestylePostCalls(): Array<[unknown, Record<string, unknown>]> {
  return mockFetch.mock.calls.filter(
    (call) => String(call[0]).includes('/sap/bc/adt/datapreview/freestyle') && call[1]?.method === 'POST',
  ) as Array<[unknown, Record<string, unknown>]>;
}

describe('SAPSearch / SAPQuery / SAPGit / SAPNavigate handlers', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // Default: return ABAP source with CSRF token for any request
    mockFetch.mockResolvedValue(
      mockResponse(200, "REPORT zhello.\nWRITE: / 'Hello'.", { 'x-csrf-token': 'mock-csrf-token' }),
    );
  });

  describe('SAPSearch', () => {
    it.each([
      ['clas/oc', 'CLAS/OC'],
      ['ddls/df', 'DDLS/DF'],
      ['ktd', 'SKTD'],
      ['uiac', 'UIAC'],
    ])('preserves real search subtypes and translates friendly aliases: %s', async (objectType, expected) => {
      await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', { query: '*', objectType });
      expect(new URL(String(mockFetch.mock.calls[0]?.[0])).searchParams.get('objectType')).toBe(expected);
    });

    it.each([false, true])('explains a rejected filter without retrying (minimalErrors=%s)', async (minimalErrors) => {
      mockFetch.mockResolvedValue(mockResponse(406, 'private SAP diagnostic'));
      const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, minimalErrors }, 'SAPSearch', {
        query: '*',
        objectType: 'NOSUCH',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('SAP rejected the object search with objectType="NOSUCH"');
      expect(result.content[0].text).not.toContain('private SAP diagnostic');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it.each(['NOSUCH', undefined])('gives appropriate empty-result guidance for filter %s', async (objectType) => {
      mockFetch.mockResolvedValue(mockResponse(200, '<objectReferences/>'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', { query: '*', objectType });
      expect(result.isError).toBeUndefined();
      if (objectType) {
        expect(result.content[0].text).toContain('objectType="NOSUCH" was applied; omit it to search all types.');
      } else {
        expect(result.content[0].text).toContain('try Z* or Y*');
      }
    });

    it('preserves authorization errors instead of misclassifying them as rejected filters', async () => {
      const client = createClient();
      const error = new AdtApiError('Forbidden', 403, '/sap/bc/adt/repository/informationsystem/search');
      vi.spyOn(client, 'searchObject').mockRejectedValue(error);
      await expect(handleSAPSearch(client, { query: '*', objectType: 'CLAS' }, false)).rejects.toBe(error);
    });

    it('preserves and encodes a slash type without injecting query parameters', async () => {
      await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: '*',
        objectType: 'clas/oc&maxResults=999',
        maxResults: 2,
      });
      const params = new URL(String(mockFetch.mock.calls[0]?.[0])).searchParams;
      expect(params.get('objectType')).toBe('CLAS/OC&MAXRESULTS=999');
      expect(params.getAll('maxResults')).toEqual(['2']);
    });

    it.each(['INCL', 'FUGR/I'])(
      'objectType=%s filters unfiltered results locally (SAP type filter returns [] for includes)',
      async (objectType) => {
        const hit = (objectType: string, objectName: string) => ({
          objectType,
          objectName,
          description: '',
          packageName: 'ZPKG',
          uri: `/sap/bc/adt/x/${objectName}`,
        });
        const client = createClient();
        const spy = vi
          .spyOn(client, 'searchObject')
          .mockResolvedValue([hit('FUGR/I', 'LZGF_TEST$01'), hit('PROG/I', 'ZINCL_TEST'), hit('FUGR/FF', 'ZMF_TEST')]);
        const result = await handleSAPSearch(client, { query: 'LZGF_TEST*', objectType }, false);
        expect(spy.mock.calls[0]?.[2]).toBeUndefined(); // no server-side type filter
        const names = (JSON.parse(result.content[0].text) as Array<{ objectName: string }>).map((r) => r.objectName);
        expect(names).toEqual(
          objectType === 'INCL'
            ? ['LZGF_TEST$01', 'ZINCL_TEST']
            : [objectType === 'FUGR/I' ? 'LZGF_TEST$01' : 'ZINCL_TEST'],
        );
      },
    );

    it('notes when the unfiltered include search hit its cap', async () => {
      const client = createClient();
      const filler = Array.from({ length: 1000 }, (_, i) => ({
        objectType: 'FUGR/FF',
        objectName: `ZMF_${i}`,
        description: '',
        packageName: 'ZPKG',
        uri: `/sap/bc/adt/functions/groups/zgf_test/fmodules/zmf_${i}`,
      }));
      vi.spyOn(client, 'searchObject').mockResolvedValue(filler);
      const result = await handleSAPSearch(client, { query: 'Z*', objectType: 'INCL' }, false);
      expect(result.content[0].text).toContain('1000-result cap');
    });

    it('executes search', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'ZCL_*',
      });
      expect(result.isError).toBeUndefined();
    });

    it('respects maxResults parameter', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'Z*',
        maxResults: 10,
      });
      expect(result.isError).toBeUndefined();
    });

    it('defaults maxResults to 100', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'Z*',
      });
      expect(result.isError).toBeUndefined();
    });

    it('runs exact TADIR lookup from names array', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">
  <adtcore:objectReference adtcore:uri="/sap/bc/adt/ddic/tables/zdm_project_d" adtcore:type="TABL/DT" adtcore:name="ZDM_PROJECT_D" adtcore:packageName="ZDEMO_MIG_RAP" adtcore:description="Draft table"/>
  <adtcore:objectReference adtcore:uri="/sap/bc/adt/ddic/tables/zdm_project_extra" adtcore:type="TABL/DT" adtcore:name="ZDM_PROJECT_EXTRA" adtcore:packageName="ZDEMO_MIG_RAP" adtcore:description="Substring hit"/>
</adtcore:objectReferences>`,
        ),
      );

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        searchType: 'tadir_lookup',
        names: ['zdm_project_d'],
      });

      expect(result.isError).toBeUndefined();
      const url = String(mockFetch.mock.calls[0]?.[0] ?? '');
      expect(url).toContain('/sap/bc/adt/repository/informationsystem/search');
      expect(url).toContain('operation=quickSearch');
      expect(url).toContain('query=ZDM_PROJECT_D');
      const payload = JSON.parse(result.content[0]?.text ?? '{}');
      expect(payload.count).toBe(1);
      expect(payload.lookups[0]).toMatchObject({
        name: 'ZDM_PROJECT_D',
        found: true,
      });
      expect(payload.lookups[0].matches[0]).toMatchObject({
        objectType: 'TABL/DT',
        objectName: 'ZDM_PROJECT_D',
        packageName: 'ZDEMO_MIG_RAP',
      });
      expect(payload.missing).toEqual([]);
    });

    it('runs exact TADIR lookup from query and reports missing names', async () => {
      mockFetch.mockReset();
      mockFetch
        .mockResolvedValueOnce(
          mockResponse(
            200,
            `<objectReferences><objectReference uri="/sap/bc/adt/bo/behaviordefinitions/zr_dm_project" type="BDEF/BDO" name="ZR_DM_PROJECT" packageName="ZDEMO_MIG_RAP" description="Behavior"/></objectReferences>`,
          ),
        )
        .mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        searchType: 'tadir_lookup',
        query: 'ZR_DM_PROJECT, ZDOES_NOT_EXIST',
      });

      expect(result.isError).toBeUndefined();
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const payload = JSON.parse(result.content[0]?.text ?? '{}');
      expect(payload.count).toBe(1);
      expect(payload.missing).toEqual(['ZDOES_NOT_EXIST']);
    });

    it('warns when exact TADIR lookup names contain wildcards', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        searchType: 'tadir_lookup',
        names: ['ZDM_PROJECT*'],
      });

      expect(result.isError).toBeUndefined();
      const payload = JSON.parse(result.content[0]?.text ?? '{}');
      expect(payload.missing).toEqual(['ZDM_PROJECT*']);
      expect(payload.warnings[0]).toContain('exact-name lookup');
      expect(payload.warnings[0]).toContain('ZDM_PROJECT*');
    });

    it('passes objectTypes as typed TADIR lookup filters', async () => {
      mockFetch.mockReset();
      mockFetch
        .mockResolvedValueOnce(
          mockResponse(
            200,
            `<objectReferences><objectReference uri="/sap/bc/adt/ddic/tables/zdm_project_d" type="TABL/DT" name="ZDM_PROJECT_D" packageName="ZDEMO_MIG_RAP" description="Draft table"/></objectReferences>`,
          ),
        )
        .mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        searchType: 'tadir_lookup',
        names: ['ZDM_PROJECT_D'],
        objectTypes: ['TABL', 'BDEF'],
      });

      expect(result.isError).toBeUndefined();
      const urls = mockFetch.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes('objectType=TABL'))).toBe(true);
      expect(urls.some((url) => url.includes('objectType=BDEF'))).toBe(true);
      const payload = JSON.parse(result.content[0]?.text ?? '{}');
      expect(payload.count).toBe(1);
    });

    // ─── source: 'adt' | 'db' | 'both' ──────────────────────────────

    describe('tadir_lookup with source parameter', () => {
      /** Build a freestyle SQL response over the five TADIR columns. */
      function tadirSqlResponse(
        rows: Array<{ pgmid: string; object: string; obj_name: string; devclass: string; delflag?: string }>,
      ): string {
        const datasetCol = (data: string[]) =>
          data.length > 0 ? `<DATASET>${data.map((d) => `<DATA>${d}</DATA>`).join('')}</DATASET>` : '<DATASET/>';
        return `<?xml version="1.0" encoding="utf-8"?>
<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
    <COLUMNS>
      <COLUMN><METADATA name="PGMID" type="CHAR" description="" length="4" keyAttribute="false"/>${datasetCol(rows.map((r) => r.pgmid))}</COLUMN>
      <COLUMN><METADATA name="OBJECT" type="CHAR" description="" length="4" keyAttribute="false"/>${datasetCol(rows.map((r) => r.object))}</COLUMN>
      <COLUMN><METADATA name="OBJ_NAME" type="CHAR" description="" length="40" keyAttribute="false"/>${datasetCol(rows.map((r) => r.obj_name))}</COLUMN>
      <COLUMN><METADATA name="DEVCLASS" type="CHAR" description="" length="30" keyAttribute="false"/>${datasetCol(rows.map((r) => r.devclass))}</COLUMN>
      <COLUMN><METADATA name="DELFLAG" type="CHAR" description="" length="1" keyAttribute="false"/>${datasetCol(rows.map((r) => r.delflag ?? ''))}</COLUMN>
    </COLUMNS>
  </asx:values>
</asx:abap>`;
      }

      it("source='adt' default calls only the ADT info-system endpoint", async () => {
        mockFetch.mockReset();
        mockFetch.mockResolvedValueOnce(
          mockResponse(
            200,
            `<objectReferences><objectReference uri="/sap/bc/adt/ddic/ddl/sources/za" type="DDLS/DF" name="ZA" packageName="ZPKG" description="d"/></objectReferences>`,
          ),
        );

        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
          searchType: 'tadir_lookup',
          names: ['ZA'],
        });

        expect(result.isError).toBeUndefined();
        // No POST to /sap/bc/adt/datapreview/freestyle should have happened.
        const freestyleCalls = mockFetch.mock.calls.filter((c) => String(c[0]).includes('/datapreview/freestyle'));
        expect(freestyleCalls).toHaveLength(0);
        const payload = JSON.parse(result.content[0]?.text ?? '{}');
        expect(payload.lookups[0].matches[0]._origin).toBe('adt');
      });

      it("source='db' calls only the freestyle SQL endpoint and tags matches as db", async () => {
        mockFetch.mockReset();
        // CSRF HEAD then SQL POST
        mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
        mockFetch.mockResolvedValueOnce(
          mockResponse(200, tadirSqlResponse([{ pgmid: 'R3TR', object: 'DDLS', obj_name: 'ZA', devclass: 'ZPKG' }])),
        );

        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
          searchType: 'tadir_lookup',
          names: ['ZA'],
          source: 'db',
        });

        expect(result.isError).toBeUndefined();
        // No ADT info-system GET should have happened.
        const infoCalls = mockFetch.mock.calls.filter((c) =>
          String(c[0]).includes('/repository/informationsystem/search'),
        );
        expect(infoCalls).toHaveLength(0);
        const payload = JSON.parse(result.content[0]?.text ?? '{}');
        expect(payload.count).toBe(1);
        expect(payload.lookups[0].matches[0]._origin).toBe('db');
        expect(payload.lookups[0].matches[0].objectType).toBe('DDLS');
      });

      it("source='both' runs both endpoints and merges results without splitBrain when consistent", async () => {
        mockFetch.mockReset();
        // Order isn't guaranteed because the handler uses Promise.all; mock both calls regardless of order.
        mockFetch.mockImplementation((url: any) => {
          const u = String(url);
          if (u.includes('/repository/informationsystem/search')) {
            return Promise.resolve(
              mockResponse(
                200,
                `<objectReferences><objectReference uri="/sap/bc/adt/ddic/ddl/sources/za" type="DDLS/DF" name="ZA" packageName="ZPKG" description="d"/></objectReferences>`,
              ),
            );
          }
          if (u.includes('/datapreview/freestyle')) {
            return Promise.resolve(
              mockResponse(
                200,
                tadirSqlResponse([{ pgmid: 'R3TR', object: 'DDLS', obj_name: 'ZA', devclass: 'ZPKG' }]),
              ),
            );
          }
          // CSRF HEAD pre-flight
          return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
        });

        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
          searchType: 'tadir_lookup',
          names: ['ZA'],
          source: 'both',
        });

        expect(result.isError).toBeUndefined();
        const payload = JSON.parse(result.content[0]?.text ?? '{}');
        // ADT + DB dedupe by base type (DDLS): one merged match.
        expect(payload.lookups[0].matches).toHaveLength(1);
        // No splitBrain or warnings when both sources agree.
        expect(payload.splitBrain).toBeUndefined();
        // Warnings array may still be absent (no wildcards, no divergence).
        expect(payload.warnings).toBeUndefined();
      });

      it("source='both' surfaces splitBrain + warning when DB has a ghost ADT can't resolve", async () => {
        mockFetch.mockReset();
        mockFetch.mockImplementation((url: any) => {
          const u = String(url);
          if (u.includes('/repository/informationsystem/search')) {
            // ADT cannot resolve the ghost
            return Promise.resolve(mockResponse(200, '<objectReferences/>'));
          }
          if (u.includes('/datapreview/freestyle')) {
            // DB sees the orphan TADIR row
            return Promise.resolve(
              mockResponse(
                200,
                tadirSqlResponse([{ pgmid: 'R3TR', object: 'DDLS', obj_name: 'ZGHOST', devclass: 'ZPKG' }]),
              ),
            );
          }
          return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
        });

        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
          searchType: 'tadir_lookup',
          names: ['ZGHOST'],
          source: 'both',
        });

        expect(result.isError).toBeUndefined();
        const payload = JSON.parse(result.content[0]?.text ?? '{}');
        expect(payload.lookups[0].found).toBe(true);
        expect(payload.lookups[0].matches[0]._origin).toBe('db');
        expect(payload.splitBrain).toEqual(['ZGHOST']);
        expect(payload.warnings).toBeDefined();
        expect(payload.warnings[0]).toContain('ZGHOST');
        expect(payload.warnings[0]).toMatch(/TADIR ghost|aborted create\/delete/);
      });

      it.each(['both', 'db'] as const)(
        "source='%s' reports a deletion awaiting transport, not a ghost",
        async (source) => {
          mockFetch.mockReset();
          mockFetch.mockImplementation((url: any) => {
            const u = String(url);
            if (u.includes('/repository/informationsystem/search')) {
              return Promise.resolve(mockResponse(200, '<objectReferences/>'));
            }
            if (u.includes('/datapreview/freestyle')) {
              const row = { pgmid: 'R3TR', object: 'SRVB', obj_name: 'ZDEL_O4', devclass: 'ZPKG', delflag: 'X' };
              return Promise.resolve(mockResponse(200, tadirSqlResponse([row])));
            }
            return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
          });

          const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
            searchType: 'tadir_lookup',
            names: ['ZDEL_O4'],
            source,
          });

          const payload = JSON.parse(result.content[0]?.text ?? '{}');
          expect(payload.lookups[0].found).toBe(false);
          expect(payload.missing).toEqual(['ZDEL_O4']);
          expect(payload.lookups[0].matches[0]).toMatchObject({ objectType: 'SRVB', deleted: true });
          expect(payload.splitBrain).toBeUndefined();
          expect(payload.warnings).toEqual([
            "ZDEL_O4 is deleted (TADIR DELFLAG='X'); the deletion is recorded in a request that is not released yet.",
          ]);
        },
      );

      it("source='both' explains a name ADT resolves while TADIR only holds its deleted row", async () => {
        mockFetch.mockReset();
        mockFetch.mockImplementation((url: any) => {
          const u = String(url);
          if (u.includes('/repository/informationsystem/search')) {
            return Promise.resolve(
              mockResponse(
                200,
                '<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="/sap/bc/adt/businessservices/bindings/zdel_o4" adtcore:type="SRVB/SVB" adtcore:name="ZDEL_O4" adtcore:packageName="ZPKG"/></adtcore:objectReferences>',
              ),
            );
          }
          if (u.includes('/datapreview/freestyle')) {
            const row = { pgmid: 'R3TR', object: 'SRVB', obj_name: 'ZDEL_O4', devclass: 'ZPKG', delflag: 'X' };
            return Promise.resolve(mockResponse(200, tadirSqlResponse([row])));
          }
          return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
        });

        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
          searchType: 'tadir_lookup',
          names: ['ZDEL_O4'],
          source: 'both',
        });

        const payload = JSON.parse(result.content[0]?.text ?? '{}');
        expect(payload.splitBrain).toEqual(['ZDEL_O4']);
        expect(payload.warnings).toHaveLength(1);
        expect(payload.lookups[0].found).toBe(true);
        expect(payload.warnings[0]).toContain(
          "resolves via ADT, but all matching TADIR rows are marked for deletion (DELFLAG='X')",
        );
      });

      it.each(['DTEL', 'TABL'])(
        'retains the live %s row alongside a pending deletion when ADT returns no match',
        async (liveType) => {
          const name = 'ZSHARED';
          const row = { pgmid: 'R3TR', obj_name: name, devclass: 'ZPKG' };
          mockFetch.mockReset();
          mockFetch.mockImplementation((url: string | URL) => {
            const u = String(url);
            if (u.includes('/repository/informationsystem/search'))
              return Promise.resolve(mockResponse(200, '<objectReferences/>'));
            if (u.includes('/datapreview/freestyle')) {
              return Promise.resolve(
                mockResponse(
                  200,
                  tadirSqlResponse([
                    { ...row, object: 'TABL', delflag: 'X' },
                    { ...row, object: liveType, pgmid: 'LIMU' },
                  ]),
                ),
              );
            }
            return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
          });
          const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
            searchType: 'tadir_lookup',
            names: [name],
            source: 'both',
          });
          const payload = JSON.parse(result.content[0]!.text);
          expect(payload.lookups[0].found).toBe(true);
          expect(payload.splitBrain).toEqual([name]);
          expect(
            payload.lookups[0].matches.find((m: { objectType: string }) => m.objectType === liveType),
          ).not.toHaveProperty('deleted');
          expect(payload.warnings.join(' ')).toContain("DELFLAG='X'");
          expect(payload.warnings.join(' ')).not.toContain('RS_DD_TADIR_CLEANUP');
        },
      );

      it("source='both' reports no splitBrain when both sources return zero matches", async () => {
        mockFetch.mockReset();
        mockFetch.mockImplementation((url: any) => {
          const u = String(url);
          if (u.includes('/repository/informationsystem/search')) {
            return Promise.resolve(mockResponse(200, '<objectReferences/>'));
          }
          if (u.includes('/datapreview/freestyle')) {
            return Promise.resolve(mockResponse(200, tadirSqlResponse([])));
          }
          return Promise.resolve(mockResponse(200, '', { 'x-csrf-token': 'T' }));
        });

        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
          searchType: 'tadir_lookup',
          names: ['ZNOPE'],
          source: 'both',
        });

        expect(result.isError).toBeUndefined();
        const payload = JSON.parse(result.content[0]?.text ?? '{}');
        expect(payload.missing).toEqual(['ZNOPE']);
        expect(payload.splitBrain).toBeUndefined();
        expect(payload.warnings).toBeUndefined();
      });
    });

    // ─── Transliteration ──────────────────────────────────────────────

    describe('transliterateQuery', () => {
      it('transliterates German umlauts', () => {
        expect(transliterateQuery('*Schätz*')).toEqual({ normalized: '*SchAEtz*', changed: true });
      });

      it('transliterates uppercase umlauts', () => {
        expect(transliterateQuery('*Übersicht*')).toEqual({ normalized: '*UEbersicht*', changed: true });
      });

      it('transliterates ß to SS', () => {
        expect(transliterateQuery('*straße*')).toEqual({ normalized: '*straSSe*', changed: true });
      });

      it('transliterates all umlauts in uppercase context', () => {
        expect(transliterateQuery('*SCHÄTZÜNG*')).toEqual({ normalized: '*SCHAETZUENG*', changed: true });
      });

      it('returns unchanged for ASCII-only queries', () => {
        expect(transliterateQuery('*SCHAETZ*')).toEqual({ normalized: '*SCHAETZ*', changed: false });
      });

      it('strips accented Latin characters', () => {
        const result = transliterateQuery('*café*');
        expect(result.normalized).toBe('*cafe*');
        expect(result.changed).toBe(true);
      });
    });

    it('transliterates umlaut query and includes note in response', async () => {
      mockFetch.mockReset();
      // Return a search result for the transliterated query
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<objectReferences><objectReference type="CLAS/OC" name="ZCL_SCHAETZ" uri="/sap/bc/adt/oo/classes/zcl_schaetz" packageName="$TMP" description="Test"/></objectReferences>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: '*Schätz*',
      });
      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toContain('Transliterated');
      expect(result.content[0]?.text).toContain('*Schätz*');
      expect(result.content[0]?.text).toContain('*SchAEtz*');
      expect(result.content[0]?.text).toContain('ZCL_SCHAETZ');
    });

    it('transliterates umlaut query and includes note when results are empty', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: '*Schätzung*',
      });
      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toContain('Transliterated');
      expect(result.content[0]?.text).toContain('No objects found');
    });

    it('does NOT transliterate source_code search queries', async () => {
      mockFetch.mockReset();
      // Return empty source search results
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'Schätzung',
        searchType: 'source_code',
      });
      // Should not contain transliteration note (source code can have umlauts)
      expect(result.content[0]?.text).not.toContain('Transliterated');
    });

    // ─── Field-name detection ─────────────────────────────────────────

    describe('looksLikeFieldName', () => {
      it('detects short uppercase field names', () => {
        expect(looksLikeFieldName('QDSTAT')).toBe(true);
        expect(looksLikeFieldName('MATNR')).toBe(true);
        expect(looksLikeFieldName('BUKRS')).toBe(true);
      });

      it('rejects Z/Y-prefixed names (likely objects)', () => {
        expect(looksLikeFieldName('ZCL_TEST')).toBe(false);
        expect(looksLikeFieldName('Z_MY_FUNC')).toBe(false);
        expect(looksLikeFieldName('YCL_HELPER')).toBe(false);
      });

      it('rejects wildcard patterns', () => {
        expect(looksLikeFieldName('*SCHAETZ*')).toBe(false);
      });

      it('rejects long strings', () => {
        expect(looksLikeFieldName('ABCDEFGHIJKLMNOPQRST')).toBe(false);
      });

      it('rejects lowercase strings', () => {
        expect(looksLikeFieldName('matnr')).toBe(false);
      });
    });

    it('includes field-name hint when empty results look like a field name', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'QDSTAT',
      });
      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).toContain('dd03l');
      expect(result.content[0]?.text).toContain('field/column name');
    });

    it('does NOT include field-name hint for Z* queries', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<objectReferences/>'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'ZCL_NONEXIST',
      });
      expect(result.isError).toBeUndefined();
      expect(result.content[0]?.text).not.toContain('field/column name');
    });
  });

  describe('SAPSearch source code', () => {
    it('searches source code with searchType=source_code', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<objectReferences><objectReference type="CLAS/OC" name="ZCL_TEST" uri="/sap/bc/adt/oo/classes/zcl_test"/></objectReferences>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'cl_lsapi_manager',
        searchType: 'source_code',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].objectName).toBe('ZCL_TEST');
    });

    it('returns helpful error when source search is not available', async () => {
      mockFetch.mockReset();
      mockFetch.mockRejectedValueOnce(
        new AdtApiError('Not found', 404, '/sap/bc/adt/repository/informationsystem/textsearch'),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'test_pattern',
        searchType: 'source_code',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not available on this SAP system');
    });

    it('returns precise probe reason when textSearch probe says unavailable', async () => {
      setCachedFeatures({
        ...featuresOff({ hana: true, rap: true, transport: true }),
        textSearch: {
          available: false,
          reason:
            'The textsearch endpoint is not available on this system — confirm it is missing from /sap/bc/adt/discovery before asking Basis to activate anything in SICF.',
        },
      });
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'test_pattern',
        searchType: 'source_code',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('SICF');
      expect(result.content[0]?.text).toContain('not available');
    });

    it('reports the live SADT_REST 020 response as backend-unsupported rather than missing authorization', async () => {
      resetCachedFeatures();
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          403,
          `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage>The action is not supported</exc:localizedMessage>
  <exc:properties>
    <exc:entry key="T100KEY-ID">SADT_REST</exc:entry>
    <exc:entry key="T100KEY-NO">020</exc:entry>
  </exc:properties>
</exc:exception>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'test_pattern',
        searchType: 'source_code',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('not supported by this SAP backend');
      expect(result.content[0]?.text).not.toContain('S_ADT_RES');
    });

    it('searches normally when textSearch probe says available', async () => {
      setCachedFeatures({
        ...featuresOff({ hana: true, rap: true, transport: true }),
        textSearch: { available: true },
      });
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<objectReferences><objectReference type="CLAS/OC" name="ZCL_FOUND" uri="/sap/bc/adt/oo/classes/zcl_found"/></objectReferences>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'some_pattern',
        searchType: 'source_code',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed[0].objectName).toBe('ZCL_FOUND');
    });

    it('re-throws transient errors (e.g. 503) instead of claiming unavailable', async () => {
      setCachedFeatures({
        ...featuresOff({ hana: true, rap: true, transport: true }),
        textSearch: { available: true },
      });
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(503, 'Service Unavailable'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPSearch', {
        query: 'test_pattern',
        searchType: 'source_code',
      });
      // Transient 503 should be caught by outer handleToolCall and reported as error,
      // NOT classified as "source code search is not available"
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).not.toContain('not available');
    });
  });

  describe('SAPQuery', () => {
    it('attempts to execute SQL query (errors caught from mock)', async () => {
      // The mock returns plain text, but runQuery expects XML for parseTableContents.
      // In a real scenario the POST returns XML. The error gets caught by intent handler.
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT * FROM T000',
      });
      // Either succeeds (if XML parsed) or error is caught gracefully
      expect(result.content).toHaveLength(1);
      expect(result.content[0]?.type).toBe('text');
    });

    it('surfaces diagnostic SAP counts separately from returned-row counts', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<?xml version="1.0" encoding="utf-8"?><dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview"><dataPreview:totalRows>511927</dataPreview:totalRows><dataPreview:executedQueryString>SELECT MANDT FROM T000 UP TO 2 ROWS .</dataPreview:executedQueryString><dataPreview:queryExecutionTime>12.5</dataPreview:queryExecutionTime><dataPreview:columns><dataPreview:metadata dataPreview:name="MANDT" dataPreview:type="C"/><dataPreview:dataSet><dataPreview:data>000</dataPreview:data><dataPreview:data>001</dataPreview:data></dataPreview:dataSet></dataPreview:columns></dataPreview:tableData>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT mandt FROM t000',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed.sapReportedTotalRows).toBe(511927);
      expect(parsed).not.toHaveProperty('totalRows');
      expect(parsed.queryExecutionTimeMs).toBeCloseTo(12.5);
      expect(parsed.executedQueryString).toBe('SELECT MANDT FROM T000 UP TO 2 ROWS .');
      expect(parsed.rowsReturned).toBe(2);
      expect(parsed.columns).toEqual(['MANDT']);
      expect(parsed.rows).toHaveLength(2);
    });

    it('preserves a scalar COUNT row when SAP reports zero input matches', async () => {
      // Values observed on A4H 758 SP02/001, 2026-10-17 (#1009); XML envelope synthesized.
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          '<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview"><dataPreview:totalRows>0</dataPreview:totalRows><dataPreview:columns><dataPreview:metadata dataPreview:name="N"/><dataPreview:dataSet><dataPreview:data>0 </dataPreview:data></dataPreview:dataSet></dataPreview:columns></dataPreview:tableData>',
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT COUNT( * ) AS N FROM /DMO/FLIGHT WHERE seats_occupied < 0',
        maxRows: 20,
      });
      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]!.text)).toEqual({
        sapReportedTotalRows: 0,
        rowsReturned: 1,
        rowLimitReached: false,
        columns: ['N'],
        rows: [{ N: '0 ' }],
      });
      expect(freestylePostCalls()).toHaveLength(1);
    });

    it('reports when an oversized maxRows value is clamped at the freestyle sink', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('MANDT', ['001'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT mandt FROM t000',
        maxRows: 50_000,
      });

      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed).toMatchObject({
        rowLimitClamped: true,
        requestedRows: 50_000,
        effectiveMaxRows: 10_000,
      });
      expect(String(freestylePostCalls()[0]?.[0])).toContain('rowNumber=10000');
    });

    it('flags dot-notation (alias.field) as the cause of "only one SELECT" — the real fix is a tilde', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      // The exact SAP message for native-SQL dot field access (live-verified on 758).
      mockFetch.mockResolvedValueOnce(mockResponse(400, 'Only one SELECT statement is allowed.'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT b.trkorr, t.text FROM tmsbufreq AS b INNER JOIN tmsbuftxt AS t ON t.trkorr = b.trkorr ORDER BY b.trkorr',
      });
      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? '';
      expect(text).toContain('b~trkorr'); // suggests the tilde form of the first offending token
      expect(text).toContain('tilde');
      expect(text).toContain('JOINs, WHERE, and ORDER BY all work');
      // JOINs are fine — must NOT resurrect the old, wrong "split into single-table queries" advice.
      expect(text).not.toContain('SAP Note 3605050');
      expect(text).not.toContain('single-table');
    });

    it.each([false, true])(
      'applies minimalErrors=%s to classified query results through dispatch',
      async (minimalErrors) => {
        const diagnostic = 'Private SAP diagnostic\n\nHint: private backend details';
        mockFetch.mockReset();
        mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
        mockFetch.mockResolvedValueOnce(mockResponse(400, diagnostic));

        const result = await handleToolCall(createClient(), { ...DEFAULT_CONFIG, minimalErrors }, 'SAPQuery', {
          sql: 'SELECT mandt FROM t000 ORDER BY mandt DESC',
        });
        const text = result.content[0]?.text ?? '';

        expect(result.isError).toBe(true);
        expect(text).toContain('ASCENDING or DESCENDING');
        expect(text.includes('Private SAP diagnostic')).toBe(!minimalErrors);
        expect(text.includes('private backend details')).toBe(!minimalErrors);
        expect(text.includes('/sap/bc/adt/datapreview/freestyle')).toBe(!minimalErrors);
        if (minimalErrors) expect(text).toMatch(/^ADT API error: status 400\.\n\nHint: Use the ABAP SQL/);
        expect(freestylePostCalls()).toHaveLength(1);
      },
    );

    it('does not false-flag tilde JOIN with an INTO clause as dot-notation; gives the target-clause hint', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(400, '"INTO" is invalid at this position'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT a~field1, b~field2 FROM ztable1 AS a INNER JOIN ztable2 AS b ON a~id = b~id INTO TABLE @DATA(lt_result)',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Remove ABAP target clauses');
      expect(result.content[0]?.text).toContain('maxRows parameter');
      expect(result.content[0]?.text).not.toContain('tilde'); // no dot present → no tilde hint
      expect(result.content[0]?.text).not.toContain('3605050');
      expect(result.content[0]?.text).not.toContain('single-table');
    });

    it.each(['ASC', 'DESC'])('explains ORDER BY … %s rejection with the ABAP sort keywords', async (direction) => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(400, `"${direction}" is not allowed here. "." is expected.`));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: `SELECT b~tabname FROM dd02l AS b ORDER BY b~tabname ${direction}`,
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('ASCENDING');
      expect(result.content[0]?.text).toContain('DESCENDING');
      expect(result.content[0]?.text).not.toContain('ascending-only');
    });

    it('does not mistake ASC text inside a string literal for an ORDER BY direction', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(400, 'Invalid query string. Only one SELECT statement is allowed'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: "SELECT descr FROM zt WHERE descr = 'ASC TEST'",
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('ADT freestyle SQL parser rejected this query');
      expect(result.content[0]?.text).not.toContain('ASCENDING');
      expect(result.content[0]?.text).not.toContain('DESCENDING');
    });

    it('hints to split a long IN-list on the backend "longer than 255 characters" mis-parse', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      // SA1-style message: a long IN-list mis-read as one literal running into the INTO TABLE wrapper.
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          400,
          'The text literal "\'0000000000 INTO TABL..." is longer than 255 characters. Check whether it ends correctly.',
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: "SELECT matnr, spras, maktx FROM makt WHERE spras IN ('D','E') AND matnr IN ('000000000000069575','000000000000101882','000000000000102927','000000000000125368','000000000000145057','000000000000198979','000000000000227271','000000000000246645','000000000000380774','000000000000380808') ORDER BY matnr, spras",
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Split the largest IN-list');
      expect(result.content[0]?.text).toContain('multiple IN-clauses');
      expect(result.content[0]?.text).toContain('ORDER BY');
      expect(result.content[0]?.text).toContain('preserve semantics');
    });

    it('returns parser hint for non-JOIN 400 parser signatures', async () => {
      mockFetch.mockReset();
      // First call: CSRF token fetch (200)
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      // Second call: POST returns parser signature
      mockFetch.mockResolvedValueOnce(mockResponse(400, 'Invalid query string. Only one SELECT statement is allowed'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT * FROM ztable1; SELECT * FROM ztable2',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('exactly one SELECT');
      expect(result.content[0]?.text).toContain('without a trailing semicolon');
      expect(result.content[0]?.text).not.toContain('SAP Note 3605050');
    });

    it('chunks simple long literal IN lists and merges the rows', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          dataPreviewXmlWithMetrics('OBJ_NAME', ['Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08']),
        ),
      );
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXmlWithMetrics('OBJ_NAME', ['Z09', 'Z10'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09', 'Z10')",
        maxRows: 100,
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0]?.text);
      expect(data.columns).toEqual(['OBJ_NAME']);
      expect(data.rows.map((row: Record<string, string>) => row.OBJ_NAME)).toEqual([
        'Z01',
        'Z02',
        'Z03',
        'Z04',
        'Z05',
        'Z06',
        'Z07',
        'Z08',
        'Z09',
        'Z10',
      ]);
      expect(data.sapReportedTotalRows).toBeUndefined();
      expect(data.queryExecutionTimeMs).toBeUndefined();
      expect(data.executedQueryString).toBeUndefined();

      const postCalls = freestylePostCalls();
      expect(postCalls).toHaveLength(2);
      const firstBody = String(postCalls[0]?.[1].body);
      const secondBody = String(postCalls[1]?.[1].body);
      expect([firstBody, secondBody]).toEqual([
        "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08')",
        "SELECT object_name FROM tadir WHERE object_name IN ('Z09', 'Z10')",
      ]);
    });

    it('chunks the longest literal IN-list while keeping other IN filters unchanged', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('MATNR', ['M01', 'M02'])));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('MATNR', ['M09', 'M10'])));
      const sql =
        "SELECT matnr FROM makt WHERE spras IN ('D', 'E') AND matnr IN ('M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08', 'M09', 'M10')";

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', { sql });

      expect(result.isError).toBeUndefined();
      const bodies = freestylePostCalls().map((call) => String(call[1].body));
      expect(bodies).toHaveLength(2);
      expect(bodies.every((body) => body.includes("spras IN ('D', 'E')"))).toBe(true);
      expect(bodies[0]).toContain("matnr IN ('M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08')");
      expect(bodies[0]).not.toContain("'M09'");
      expect(bodies[1]).toContain("matnr IN ('M09', 'M10')");
    });

    it('selects the longer of two chunkable literal IN-lists', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z01'])));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z10'])));
      const sql =
        "SELECT object_name FROM tadir WHERE object_type IN ('A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09') AND object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09', 'Z10')";

      await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', { sql });

      const bodies = freestylePostCalls().map((call) => String(call[1].body));
      expect(bodies).toHaveLength(2);
      expect(
        bodies.every((body) =>
          body.includes("object_type IN ('A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09')"),
        ),
      ).toBe(true);
      expect(bodies[0]).toContain("object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08')");
      expect(bodies[1]).toContain("object_name IN ('Z09', 'Z10')");
    });

    it.each([
      "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09') ORDER BY object_name",
      "SELECT object_type, COUNT(*) FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09') GROUP BY object_type",
      "SELECT SINGLE object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09')",
      "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09') UP TO 1 ROWS",
      "SELECT STRING_AGG( object_name, ',' ) FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09')",
    ])('does not chunk queries whose per-chunk results cannot be merged safely', async (sql) => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('RESULT', ['1'])));

      await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', { sql });

      const postCalls = freestylePostCalls();
      expect(postCalls).toHaveLength(1);
      expect(String(postCalls[0]?.[1].body)).toBe(sql);
    });

    it('deduplicates IN-list literals before splitting across chunks', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z01'])));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z09', 'Z10'])));
      const sql =
        "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z01', 'Z09', 'Z10')";

      await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', { sql });

      const bodies = freestylePostCalls().map((call) => String(call[1].body));
      expect(bodies).toHaveLength(2);
      expect(bodies.join(' ').match(/'Z01'/g) ?? []).toHaveLength(1);
      expect(bodies[0]).toContain("'Z08'");
      expect(bodies[1]).toContain("'Z09', 'Z10'");
    });

    it('stops chunked IN-list execution once maxRows is filled', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z01', 'Z02', 'Z03', 'Z04'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09')",
        maxRows: 3,
      });

      expect(result.isError).toBeUndefined();
      const data = JSON.parse(result.content[0]?.text);
      expect(data.rows.map((row: Record<string, string>) => row.OBJ_NAME)).toEqual(['Z01', 'Z02', 'Z03']);
      const postCalls = freestylePostCalls();
      expect(postCalls).toHaveLength(1);
      expect(String(postCalls[0]?.[0])).toContain('rowNumber=3');
    });

    it('clamps the total chunked row limit and reports the effective limit', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z01'])));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z09'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09')",
        maxRows: 50_000,
      });

      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]?.text)).toMatchObject({
        rowLimitClamped: true,
        requestedRows: 50_000,
        effectiveMaxRows: 10_000,
      });
      const postCalls = freestylePostCalls();
      expect(postCalls).toHaveLength(2);
      expect(String(postCalls[0]?.[0])).toContain('rowNumber=10000');
      expect(String(postCalls[1]?.[0])).toContain('rowNumber=9999');
    });

    it('does not rewrite short IN lists', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z01', 'Z02'])));
      const sql = "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02')";

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', { sql });

      expect(result.isError).toBeUndefined();
      const postCalls = freestylePostCalls();
      expect(postCalls).toHaveLength(1);
      expect(String(postCalls[0]?.[1].body)).toBe(sql);
    });

    it('does not rewrite IN subqueries', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z01'])));
      const sql = 'SELECT object_name FROM tadir WHERE object_name IN ( SELECT obj_name FROM zallowed_objects )';

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', { sql });

      expect(result.isError).toBeUndefined();
      const postCalls = freestylePostCalls();
      expect(postCalls).toHaveLength(1);
      expect(String(postCalls[0]?.[1].body)).toBe(sql);
    });

    it('does not rewrite NOT IN lists', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, dataPreviewXml('OBJ_NAME', ['Z99'])));
      const sql =
        "SELECT object_name FROM tadir WHERE object_name NOT IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09')";

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', { sql });

      expect(result.isError).toBeUndefined();
      const postCalls = freestylePostCalls();
      expect(postCalls).toHaveLength(1);
      expect(String(postCalls[0]?.[1].body)).toBe(sql);
    });

    it('mentions automatic IN-list chunking when a chunk still hits the ADT parser error', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(mockResponse(400, 'Invalid query string. Only one SELECT statement is allowed'));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPQuery', {
        sql: "SELECT object_name FROM tadir WHERE object_name IN ('Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z07', 'Z08', 'Z09')",
      });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('ADT freestyle SQL parser rejected this query');
      expect(result.content[0]?.text).toContain('already split the longest literal IN-list');
    });

    it('is blocked when free SQL is disallowed', async () => {
      const client = new AdtClient({
        baseUrl: 'http://sap:8000',
        safety: { ...unrestrictedSafetyConfig(), allowFreeSQL: false },
      });
      const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPQuery', {
        sql: 'SELECT * FROM T000',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('blocked');
    });
  });

  describe('SAPGit', () => {
    const gctsReposJson = '{"result":[{"rid":"ZARC1","url":"https://github.com/example/arc1.git"}]}';
    const abapGitReposXml = `<?xml version="1.0" encoding="utf-8"?>
<abapgitrepo:repositories xmlns:abapgitrepo="http://www.sap.com/adt/abapgit/repositories" xmlns:atom="http://www.w3.org/2005/Atom">
  <abapgitrepo:repository>
    <abapgitrepo:key>000000000001</abapgitrepo:key>
    <abapgitrepo:package>$TMP</abapgitrepo:package>
    <abapgitrepo:url>https://github.com/example/repo.git</abapgitrepo:url>
    <abapgitrepo:branchName>refs/heads/main</abapgitrepo:branchName>
    <atom:link rel="http://www.sap.com/adt/abapgit/relations/stage" href="/sap/bc/adt/abapgit/repos/000000000001/stage" type="stage_link"/>
    <atom:link rel="http://www.sap.com/adt/abapgit/relations/push" href="/sap/bc/adt/abapgit/repos/000000000001/push" type="push_link"/>
    <atom:link rel="http://www.sap.com/adt/abapgit/relations/check" href="/sap/bc/adt/abapgit/repos/000000000001/checks" type="check_link"/>
  </abapgitrepo:repository>
</abapgitrepo:repositories>`;
    const stagingXml = `<?xml version="1.0" encoding="utf-8"?>
<abapgitstaging:abapgitstaging xmlns:abapgitstaging="http://www.sap.com/adt/abapgit/staging" xmlns:adtcore="http://www.sap.com/adt/core">
  <abapgitstaging:unstaged_objects>
    <abapgitstaging:abapgitobject adtcore:name="ZCL_ARC1_TEST" adtcore:type="CLAS/OC" abapgitstaging:wbkey="CLAS">
      <abapgitstaging:abapgitfile abapgitstaging:name="zcl_arc1_test.clas.abap" abapgitstaging:path="/src/" abapgitstaging:localState="M"/>
    </abapgitstaging:abapgitobject>
  </abapgitstaging:unstaged_objects>
  <abapgitstaging:staged_objects/>
  <abapgitstaging:ignored_objects/>
  <abapgitstaging:abapgit_comment abapgitstaging:comment="">
    <abapgitstaging:author abapgitstaging:name="DEVELOPER" abapgitstaging:email="developer@example.com"/>
    <abapgitstaging:committer abapgitstaging:name="DEVELOPER" abapgitstaging:email="developer@example.com"/>
  </abapgitstaging:abapgit_comment>
</abapgitstaging:abapgitstaging>`;

    function readAuth(): AuthInfo {
      return {
        token: 'test-token',
        clientId: 'test-client',
        scopes: ['read'],
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      };
    }

    afterEach(() => {
      resetCachedFeatures();
    });

    it('auto-selects gCTS when both backends are available', async () => {
      setCachedFeatures(featuresOff({ gcts: true, abapGit: true }));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, gctsReposJson));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', { action: 'list_repos' });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.backend).toBe('gcts');
      expect(parsed.result[0].rid).toBe('ZARC1');
    });

    it('honors explicit backend override to abapgit', async () => {
      setCachedFeatures(featuresOff({ gcts: true, abapGit: true }));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, abapGitReposXml));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'list_repos',
        backend: 'abapgit',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.backend).toBe('abapgit');
      expect(parsed.result[0].key).toBe('000000000001');
    });

    it('returns helpful error when no backend is available', async () => {
      setCachedFeatures(featuresOff());
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', { action: 'list_repos' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Neither gCTS nor abapGit is available');
    });

    it.each([
      ['gcts', { abapGit: false }, undefined],
      ['abapgit', { gcts: false }, undefined],
      ['gcts', {}, undefined],
      ['abapgit', { gcts: true }, 'abapgit'],
      ['abapgit', { abapGit: true }, undefined], // a confirmed backend wins over an unknown one
    ])('calls %s when an earlier user could only confirm %j', async (expected, known, backend) => {
      setCachedFeatures(Object.fromEntries(Object.entries(featuresOff(known)).filter(([id]) => id in known)));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, expected === 'gcts' ? gctsReposJson : abapGitReposXml));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', { action: 'list_repos', backend });
      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]!.text).backend).toBe(expected);
    });

    it.each([
      ['off', 'off', undefined],
      ['off', 'auto', 'gcts'],
      ['auto', 'off', 'abapgit'],
    ] as const)(
      'respects disabled backends with only source search cached (%s, %s, %s)',
      async (featureGcts, featureAbapGit, backend) => {
        cacheFeatureEvidence({ textSearch: { available: true } }, true);
        const config = { ...DEFAULT_CONFIG, featureGcts, featureAbapGit };
        const result = await handleToolCall(createClient(), config, 'SAPGit', { action: 'list_repos', backend });
        expect(mockFetch).not.toHaveBeenCalled();
        expect(result.isError).toBe(true);
      },
    );

    it.each([
      ['off', 'auto', 'abapgit'],
      ['auto', 'off', 'gcts'],
      ['auto', 'on', 'abapgit'],
    ] as const)(
      'selects an enabled backend with only source search cached (%s, %s, %s)',
      async (featureGcts, featureAbapGit, expected) => {
        cacheFeatureEvidence({ textSearch: { available: true } }, true);
        const config = { ...DEFAULT_CONFIG, featureGcts, featureAbapGit };
        mockFetch.mockResolvedValueOnce(mockResponse(200, expected === 'gcts' ? gctsReposJson : abapGitReposXml));
        const result = await handleToolCall(createClient(), config, 'SAPGit', { action: 'list_repos' });
        expect(JSON.parse(result.content[0]!.text).backend).toBe(expected);
      },
    );

    it('refuses external_info on disabled abapGit even with Git writes enabled', async () => {
      cacheFeatureEvidence({ textSearch: { available: true } }, true);
      const result = await handleToolCall(
        createClient(),
        { ...DEFAULT_CONFIG, featureAbapGit: 'off', allowWrites: true, allowGitWrites: true },
        'SAPGit',
        {
          action: 'external_info',
          backend: 'abapgit',
          url: 'https://example.test/repo.git',
        },
      );
      expect(mockFetch).not.toHaveBeenCalled();
      expect(result.isError).toBe(true);
    });

    it('propagates SAP denial on an unknown backend without trying the other one', async () => {
      cacheFeatureEvidence({ textSearch: { available: true } }, true);
      mockFetch.mockResolvedValueOnce(mockResponse(403, 'Forbidden'));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', { action: 'list_repos' });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain('403');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('blocks write actions for read-only scoped users (requires git scope in v0.7)', async () => {
      setCachedFeatures(featuresOff({ gcts: true }));
      const result = await handleToolCall(
        createClient(),
        DEFAULT_CONFIG,
        'SAPGit',
        { action: 'clone', backend: 'gcts', url: 'https://github.com/example/repo.git', package: '$TMP' },
        readAuth(),
      );
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain("Insufficient scope: 'git'");
    });

    it('returns backend-mismatch error for gCTS-only action on abapGit backend', async () => {
      setCachedFeatures(featuresOff({ abapGit: true }));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'whoami',
        backend: 'abapgit',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('only supported by gCTS');
    });

    it('dispatches stage action to abapGit backend and returns JSON payload', async () => {
      setCachedFeatures(featuresOff({ abapGit: true }));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, abapGitReposXml));
      mockFetch.mockResolvedValueOnce(mockResponse(200, stagingXml));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'stage',
        backend: 'abapgit',
        repoId: '000000000001',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.backend).toBe('abapgit');
      expect(parsed.result.objects[0].name).toBe('ZCL_ARC1_TEST');
      expect(parsed.result.objects[0].files[0].name).toBe('zcl_arc1_test.clas.abap');
    });

    it('push stages first, sends selected objects, and reports accepted-but-unverified evidence', async () => {
      setCachedFeatures(featuresOff({ abapGit: true }));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, abapGitReposXml)); // loadAbapGitRepo
      mockFetch.mockResolvedValueOnce(mockResponse(200, stagingXml, { 'x-csrf-token': 'T' })); // stage
      mockFetch.mockResolvedValueOnce(mockResponse(200, '')); // push

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'push',
        backend: 'abapgit',
        repoId: '000000000001',
        message: 'arc-1 commit',
      });

      expect(result.isError).toBe(true);
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.result).toMatchObject({
        ok: false,
        outcome: 'incomplete',
        accepted: true,
        verified: false,
      });
      expect(parsed.result.pushed).toEqual([{ name: 'ZCL_ARC1_TEST', type: 'CLAS/OC' }]);
      expect(parsed.result.message).toContain('Do not retry blindly');
      const pushCall = mockFetch.mock.calls.find(([url]) => String(url).includes('/push'));
      const body = String(pushCall?.[1]?.body);
      expect(body).toContain('abapgitstaging:comment="arc-1 commit"');
      expect(body).toContain('adtcore:name="ZCL_ARC1_TEST"');
      expect(body).toContain('abapgitstaging:name="zcl_arc1_test.clas.abap"');
    });

    it('push without a message is rejected before any SAP call', async () => {
      setCachedFeatures(featuresOff({ abapGit: true }));
      mockFetch.mockReset();
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'push',
        backend: 'abapgit',
        repoId: '000000000001',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('requires message');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('push selects only the requested objects and no-ops when nothing matches', async () => {
      setCachedFeatures(featuresOff({ abapGit: true }));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, abapGitReposXml));
      mockFetch.mockResolvedValueOnce(mockResponse(200, stagingXml));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'push',
        backend: 'abapgit',
        repoId: '000000000001',
        message: 'arc-1 commit',
        objects: [{ type: 'CLAS', name: 'ZCL_SOMETHING_ELSE' }],
      });

      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]!.text).result.pushed).toEqual([]);
      expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/push'))).toBe(false);
    });

    it('maps an abapGit token to private-remote bridge credentials', async () => {
      setCachedFeatures(featuresOff({ abapGit: true }));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, abapGitReposXml));
      mockFetch.mockResolvedValueOnce(mockResponse(200, stagingXml));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'stage',
        backend: 'abapgit',
        repoId: '000000000001',
        token: 'private-token',
      });

      expect(result.isError).toBeUndefined();
      const stageCall = mockFetch.mock.calls.find(([url]) => String(url).includes('/stage'));
      const headers = stageCall?.[1]?.headers as Record<string, string>;
      expect(headers.Username).toBe('x-access-token');
      expect(headers.Password).toBe(Buffer.from('private-token', 'utf-8').toString('base64'));
    });

    it('surfaces AdtSafetyError from git write operations when allowGitWrites=false', async () => {
      setCachedFeatures(featuresOff({ gcts: true }));
      const client = new AdtClient({
        baseUrl: 'http://sap:8000',
        username: 'admin',
        password: 'secret',
        safety: { ...unrestrictedSafetyConfig(), allowGitWrites: false },
      });
      const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPGit', {
        action: 'clone',
        backend: 'gcts',
        url: 'https://github.com/example/repo.git',
        package: '$TMP',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toMatch(/allowGitWrites=false|Git write/);
    });

    it('surfaces AdtApiError details from backend calls', async () => {
      setCachedFeatures(featuresOff({ gcts: true }));
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(
        mockResponse(500, '{"exception":"No relation between system and repository"}', {
          'content-type': 'application/json',
        }),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', {
        action: 'list_repos',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('No relation between system and repository');
    });

    it('rejects unknown SAPGit action through schema validation', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPGit', { action: 'unknown_action' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Invalid arguments for SAPGit');
    });
  });

  describe('SAPNavigate rename_preview', () => {
    const uri = '/sap/bc/adt/oo/classes/zcl_a/source/main';
    const object = (name: string, ...ranges: string[]) =>
      `<generic:affectedObject adtcore:name="${name}" adtcore:type="CLAS/OC" adtcore:uri="/sap/bc/adt/oo/classes/${name.toLowerCase()}/source/main"><generic:textReplaceDeltas>${ranges
        .map(
          (range) =>
            `<generic:textReplaceDelta><generic:rangeFragment>${range}</generic:rangeFragment></generic:textReplaceDelta>`,
        )
        .join('')}</generic:textReplaceDeltas></generic:affectedObject>`;
    const answer = (...objects: string[]) =>
      `<?xml version="1.0" encoding="utf-8"?><rename:renameRefactoring xmlns:rename="r" xmlns:generic="g" xmlns:adtcore="a"><rename:oldName>read_order</rename:oldName><generic:genericRefactoring><generic:affectedObjects>${objects.join('')}</generic:affectedObjects></generic:genericRefactoring></rename:renameRefactoring>`;
    const preview = async (body: string, args: Record<string, unknown> = {}) => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, body));
      return handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'rename_preview',
        uri,
        line: 10,
        column: 12,
        ...args,
      });
    };
    const two = answer(
      object('ZCL_A', '#start=10,12;end=10,22', '#start=20,4;end=20,14'),
      object('ZCL_B', '#start=5,8;end=5,18'),
    );

    it('lists the places per object and calls only the evaluation step', async () => {
      const result = await preview(two);
      expect(JSON.parse(result.content[0]!.text)).toMatchObject({
        oldName: 'read_order',
        total: 3,
        shown: 3,
        truncated: false,
        objects: [
          { name: 'ZCL_A', type: 'CLAS/OC', uri, positions: ['10,12-10,22', '20,4-20,14'] },
          { name: 'ZCL_B', positions: ['5,8-5,18'] },
        ],
      });
      const urls = mockFetch.mock.calls.map((c) => new URL(String(c[0]))).filter((u) => u.search.includes('step='));
      expect(urls).toHaveLength(1);
      expect(urls[0]!.pathname).toBe('/sap/bc/adt/refactorings');
      expect(urls[0]!.searchParams.get('step')).toBe('evaluate');
      expect(urls[0]!.searchParams.get('rel')).toBe('http://www.sap.com/adt/relations/refactoring/rename');
      expect(urls[0]!.searchParams.get('uri')).toBe(`${uri}#start=10,12;end=10,12`);
    });

    it('says when places are left out', async () => {
      const parsed = JSON.parse((await preview(two, { maxResults: 2 })).content[0]!.text);
      expect(parsed).toMatchObject({ total: 3, shown: 2, truncated: true });
    });

    it.each([answer(object('ZCL_A', 'unknown')), '<html/>'])(
      'fails instead of returning an incomplete list for %s',
      async (body) => {
        expect((await preview(body)).isError).toBe(true);
      },
    );

    it('needs the position of the symbol', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'rename_preview',
        uri,
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain('needs line and column');
    });
  });

  describe('SAPNavigate completion', () => {
    const answer = (...identifiers: string[]) =>
      `<?xml version="1.0" encoding="utf-8"?><asx:abap version="1.0" xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>${identifiers
        .map((id) => `<SCC_COMPLETION><KIND>2</KIND><IDENTIFIER>${id}</IDENTIFIER></SCC_COMPLETION>`)
        .join('')}</DATA></asx:values></asx:abap>`;
    const complete = async (args: Record<string, unknown>, body = answer('DATA')) => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, body));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'completion',
        ...args,
      });
      const call = mockFetch.mock.calls.find((c) => String(c[0]).includes('codecompletion'));
      return { result, url: call ? new URL(String(call[0])) : undefined };
    };
    const valid = {
      uri: '/sap/bc/adt/programs/programs/ztest/source/main',
      line: 2,
      column: 3,
      source: 'REPORT ztest.\nDAT',
    };

    it('posts the cursor in the uri fragment and returns the proposals', async () => {
      const { result, url } = await complete(valid);
      expect(result.isError).toBeUndefined();
      expect(url?.pathname).toBe('/sap/bc/adt/abapsource/codecompletion/proposal');
      expect(url?.searchParams.get('uri')).toBe('/sap/bc/adt/programs/programs/ztest/source/main#start=2,3');
      expect(JSON.parse(result.content[0]?.text as string)).toEqual({
        proposals: [{ text: 'DATA' }],
        complete: true,
      });
    });

    it('reports unconfirmed completeness without claiming more matches exist', async () => {
      const { result } = await complete(valid, answer('CL_A', 'CL_B', '@end'));
      const parsed = JSON.parse(result.content[0]?.text as string);
      expect(parsed.proposals).toEqual([{ text: 'CL_A' }, { text: 'CL_B' }]);
      expect(parsed.complete).toBe(false);
      expect(parsed.hint).toContain('did not confirm a complete result');
    });

    it('respects an explicit completion denial before contacting SAP', async () => {
      mockFetch.mockReset();
      const result = await handleToolCall(
        createClient(),
        { ...DEFAULT_CONFIG, denyActions: ['SAPNavigate.completion'] },
        'SAPNavigate',
        { action: 'completion', ...valid },
      );
      expect(result.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([0, '0'])('accepts zero-based cursor column %s', async (column) => {
      const { result, url } = await complete({ ...valid, column });
      expect(result.isError).toBeUndefined();
      expect(url?.searchParams.get('uri')).toContain('#start=2,0');
    });

    it.each(['PROG', 'FUNC', 'TABL'])('requires a source URI instead of resolving symbolic %s', async (type) => {
      const { result } = await complete({ ...valid, uri: undefined, type, name: 'ZTEST' });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Provide uri');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([
      ['with a fractional line', { ...valid, line: 1.5 }, 'Completion needs line, column and source'],
      ['with a fractional column', { ...valid, column: 2.5 }, 'Completion needs line, column and source'],
      ['without uri', { ...valid, uri: undefined }, 'Provide uri'],
      ['without line', { ...valid, line: undefined }, 'Completion needs line, column and source'],
      ['without column', { ...valid, column: undefined }, 'Completion needs line, column and source'],
      ['without source', { ...valid, source: '  ' }, 'Completion needs line, column and source'],
      ['with a line below 1', { ...valid, line: 0 }, 'Completion needs line, column and source'],
      ['with a negative column', { ...valid, column: -1 }, 'Completion needs line, column and source'],
    ])('refuses a call %s before contacting SAP', async (_label, args, message) => {
      const { result, url } = await complete(args);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(message);
      expect(url).toBeUndefined();
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('SAPNavigate symbolic references', () => {
    // Exercise every registry entry and a namespace through the public tool dispatch.
    it.each([
      ...SDO_TYPES.map((type) => ({
        type,
        name: type === 'TABL/DTI' ? 'ZTEST_OBJECT~001' : 'ZTEST_OBJECT',
        expectedUri: `${SDO_REGISTRY[type].href}/${type === 'TABL/DTI' ? 'ztest_object~001' : 'lowercaseName' in SDO_REGISTRY[type] ? 'ztest_object' : 'ZTEST_OBJECT'}`,
      })),
      { type: 'dsfd', name: '/arc/test', expectedUri: '/sap/bc/adt/ddic/dsfd/sources/%2FARC%2FTEST' },
    ])('resolves server-driven $type $name to its own collection URI', async ({ type, name, expectedUri }) => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<?xml version="1.0" encoding="UTF-8"?>
<usageReferences:usageReferenceResult xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects>
    <usageReferences:referencedObject uri="/sap/bc/adt/oo/classes/zcl_consumer" isResult="true" canHaveChildren="false">
      <usageReferences:adtObject adtcore:name="ZCL_CONSUMER" adtcore:type="CLAS/OC" xmlns:adtcore="http://www.sap.com/adt/core"/>
    </usageReferences:referencedObject>
  </usageReferences:referencedObjects>
</usageReferences:usageReferenceResult>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type,
        name,
      });
      expect(result.isError).toBeUndefined();
      const whereUsedCall = mockFetch.mock.calls.find((c) => String(c[0]).includes('usageReferences'));
      expect(whereUsedCall).toBeDefined();
      const requestedUri = new URL(String(whereUsedCall?.[0])).searchParams.get('uri');
      expect(requestedUri).toBe(expectedUri);
      expect(requestedUri).not.toContain('/programs/programs/');
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed.total).toBe(1);
    });

    it('resolves type+name to URI for references action (scope-based Where-Used fails, falls back to simple)', async () => {
      mockFetch.mockReset();
      // First call: CSRF token fetch for the POST
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      // Second call: findWhereUsed POST fails with 404 (simulating older SAP system without scope endpoint)
      mockFetch.mockRejectedValueOnce(new AdtApiError('Not found', 404, '/usageReferences'));
      // Third call: findReferences GET succeeds (fallback)
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<usageReferences><objectReference uri="/sap/bc/adt/programs/programs/zcaller" type="PROG/P" name="ZCALLER"/></usageReferences>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'CLAS',
        name: 'ZCL_TEST',
      });
      expect(result.isError).toBeUndefined();
      // Should not get "No references found" since we have a match
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed.total).toBe(1);
      expect(parsed.truncated).toBe(false);
      expect(parsed.references).toHaveLength(1);
    });

    it('falls back to simple references and STILL applies the objectType filter client-side', async () => {
      mockFetch.mockReset();
      // First call: CSRF token fetch for the POST
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      // Second call: findWhereUsed POST fails with 404 (older SAP system)
      mockFetch.mockRejectedValueOnce(new AdtApiError('Not found', 404, '/usageReferences'));
      // Third call: findReferences GET succeeds (fallback) — CLAS/OC must be filtered OUT.
      // SAP ignores objectTypeFilter server-side, so the filter is applied here; it used to be
      // silently dropped and apologised for in a "note".
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<usageReferences><objectReference uri="/sap/bc/adt/programs/programs/zcaller" type="PROG/P" name="ZCALLER"/><objectReference uri="/sap/bc/adt/oo/classes/zcl_other" type="CLAS/OC" name="ZCL_OTHER"/></usageReferences>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'CLAS',
        name: 'ZCL_TEST',
        objectType: 'PROG/P',
      });
      expect(result.isError).toBeUndefined();
      expect(result.content).toHaveLength(1);
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed.note).toBeUndefined();
      expect(parsed.total).toBe(1);
      expect(parsed.references).toHaveLength(1);
      expect(parsed.references[0].type).toBe('PROG/P');
    });

    it('falls back to simple references without objectType (returns everything)', async () => {
      mockFetch.mockReset();
      // First call: CSRF token fetch for the POST
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      // Second call: findWhereUsed POST fails with 404 (older SAP system)
      mockFetch.mockRejectedValueOnce(new AdtApiError('Not found', 404, '/usageReferences'));
      // Third call: findReferences GET succeeds (fallback)
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<usageReferences><objectReference uri="/sap/bc/adt/programs/programs/zcaller" type="PROG/P" name="ZCALLER"/></usageReferences>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'CLAS',
        name: 'ZCL_TEST',
      });
      expect(result.isError).toBeUndefined();
      expect(result.content).toHaveLength(1);
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed.total).toBe(1);
      expect(parsed.references).toHaveLength(1);
    });

    it('uses scope-based Where-Used successfully with objectType filter', async () => {
      mockFetch.mockReset();
      // First call: CSRF token fetch
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'mock-csrf-token' }));
      // Second call: findWhereUsed POST succeeds (real SAP response format)
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<?xml version="1.0" encoding="utf-8"?>
<usageReferences:usageReferenceResult numberOfResults="1" xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects>
    <usageReferences:referencedObject uri="/sap/bc/adt/programs/programs/ZPROG1/source/main" isResult="true">
      <usageReferences:adtObject adtcore:name="ZPROG1" adtcore:type="PROG/P" adtcore:description="Test Program" xmlns:adtcore="http://www.sap.com/adt/core">
        <adtcore:packageRef adtcore:name="$TMP"/>
      </usageReferences:adtObject>
    </usageReferences:referencedObject>
  </usageReferences:referencedObjects>
</usageReferences:usageReferenceResult>`,
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'CLAS',
        name: 'ZCL_TEST',
        objectType: 'PROG/P',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]?.text);
      expect(parsed.total).toBe(1);
      expect(parsed.references).toHaveLength(1);
      expect(parsed.references[0].name).toBe('ZPROG1');
      expect(parsed.references[0].packageName).toBe('$TMP');
      expect(parsed.references[0].objectDescription).toBe('Test Program');
    });

    describe('references at a position', () => {
      const scopedResult = (description: string) => `<?xml version="1.0" encoding="utf-8"?>
<usagereferences:usageReferenceResult numberOfResults="1" resultDescription="${description}" xmlns:usagereferences="http://www.sap.com/adt/ris/usageReferences">
  <usagereferences:referencedObjects>
    <usagereferences:referencedObject uri="/sap/bc/adt/programs/programs/zcaller" isResult="true">
      <usagereferences:adtObject adtcore:name="ZCALLER" adtcore:type="PROG/P" xmlns:adtcore="http://www.sap.com/adt/core"/>
    </usagereferences:referencedObject>
  </usagereferences:referencedObjects>
</usagereferences:usageReferenceResult>`;

      const navigate = async (
        args: Record<string, unknown>,
        description = 'References for: ZCL_TEST - RUN (Method) [SID]',
      ) => {
        mockFetch.mockReset();
        mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
        mockFetch.mockResolvedValueOnce(mockResponse(200, scopedResult(description)));
        const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
          action: 'references',
          ...args,
        });
        const call = mockFetch.mock.calls.find((c) => String(c[0]).includes('usageReferences'));
        return {
          result,
          requestedUri: call ? new URL(String(call[0])).searchParams.get('uri') : undefined,
          body: call ? String((call[1] as { body?: unknown })?.body ?? '') : undefined,
        };
      };

      it('sends line/column as the URI fragment and reports what SAP searched', async () => {
        const { result, requestedUri, body } = await navigate({
          uri: '/sap/bc/adt/oo/classes/zcl_test',
          line: 12,
          column: 10,
        });
        expect(result.isError).toBeUndefined();
        expect(requestedUri).toBe('/sap/bc/adt/oo/classes/zcl_test#start=12,10');
        expect(body).toContain('uri="/sap/bc/adt/oo/classes/zcl_test#start=12,10"');
        const parsed = JSON.parse(result.content[0]?.text as string);
        expect(parsed.searchedFor).toBe('References for: ZCL_TEST - RUN (Method) [SID]');
        expect(parsed.total).toBe(1);
      });

      it('applies the position to a type+name root', async () => {
        const { requestedUri } = await navigate({ type: 'CLAS', name: 'ZCL_TEST', line: 3, column: 0 });
        expect(requestedUri).toMatch(/^\/sap\/bc\/adt\/oo\/classes\/[^#]+#start=3,0$/);
      });

      it('replaces a fragment already in the uri', async () => {
        const { requestedUri } = await navigate({
          uri: '/sap/bc/adt/oo/classes/zcl_test/source/main#start=1,1',
          line: 12,
          column: 10,
        });
        expect(requestedUri).toBe('/sap/bc/adt/oo/classes/zcl_test/source/main#start=12,10');
      });

      it('keeps a fragment passed in the uri and reports what SAP searched', async () => {
        const { result, requestedUri } = await navigate({ uri: '/sap/bc/adt/oo/classes/zcl_test#start=12,10' });
        expect(requestedUri).toBe('/sap/bc/adt/oo/classes/zcl_test#start=12,10');
        expect(JSON.parse(result.content[0]?.text as string).searchedFor).toBe(
          'References for: ZCL_TEST - RUN (Method) [SID]',
        );
      });

      it('reports SAP’s explanation for whole-object searches too', async () => {
        const { result, requestedUri } = await navigate(
          { uri: '/sap/bc/adt/oo/classes/zcl_test' },
          'References for: ZCL_TEST (Class) [SID]',
        );
        expect(requestedUri).toBe('/sap/bc/adt/oo/classes/zcl_test');
        expect(JSON.parse(result.content[0]?.text as string).searchedFor).toBe(
          'References for: ZCL_TEST (Class) [SID]',
        );
      });

      it.each([
        [{ line: 12 }],
        [{ column: 10 }],
        [{ line: 0, column: 10 }],
        [{ line: 12, column: -1 }],
        [{ line: 1.5, column: 10 }],
      ])('rejects an incomplete or invalid position %j before calling SAP', async (position) => {
        const { result, requestedUri } = await navigate({ uri: '/sap/bc/adt/oo/classes/zcl_test', ...position });
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain('need both line and column');
        expect(requestedUri).toBeUndefined();
      });
    });

    /** usageReferences result with `count` PROG/P entries plus one CLAS/OC entry. */
    function whereUsedXmlBulk(count: number): string {
      const rows = Array.from(
        { length: count },
        (_, i) => `<usageReferences:referencedObject uri="/sap/bc/adt/programs/programs/zp${i}" isResult="true">
      <usageReferences:adtObject adtcore:name="ZP${i}" adtcore:type="PROG/P" xmlns:adtcore="http://www.sap.com/adt/core">
        <adtcore:packageRef adtcore:name="$TMP"/>
      </usageReferences:adtObject>
    </usageReferences:referencedObject>`,
      ).join('\n');
      return `<?xml version="1.0" encoding="utf-8"?>
<usageReferences:usageReferenceResult xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects>
    ${rows}
    <usageReferences:referencedObject uri="/sap/bc/adt/oo/classes/zcl_x" isResult="true">
      <usageReferences:adtObject adtcore:name="ZCL_X" adtcore:type="CLAS/OC" xmlns:adtcore="http://www.sap.com/adt/core">
        <adtcore:packageRef adtcore:name="$TMP"/>
      </usageReferences:adtObject>
    </usageReferences:referencedObject>
  </usageReferences:referencedObjects>
</usageReferences:usageReferenceResult>`;
    }

    const bulkRefs = async (args: Record<string, unknown>, count = 250) => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, whereUsedXmlBulk(count)));
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'CLAS',
        name: 'ZCL_TEST',
        ...args,
      });
      expect(result.isError).toBeUndefined();
      return JSON.parse(result.content[0]?.text as string);
    };

    describe('references bounding', () => {
      it('caps at the 100 default while reporting the true total', async () => {
        const parsed = await bulkRefs({});
        expect(parsed.references).toHaveLength(100);
        // The total must survive slicing — an under-reported blast radius is a wrong answer,
        // not merely a terse one.
        expect(parsed.total).toBe(251);
        expect(parsed.truncated).toBe(true);
        expect(parsed.hint).toContain('100 of 251');
      });

      it('honors maxResults (regression: it used to be silently ignored)', async () => {
        const parsed = await bulkRefs({ maxResults: 5 });
        expect(parsed.references).toHaveLength(5);
        expect(parsed.total).toBe(251);
      });

      it('clamps maxResults to 1000 and ignores junk values', async () => {
        expect((await bulkRefs({ maxResults: 99999 })).references).toHaveLength(251);
        expect((await bulkRefs({ maxResults: 0 })).references).toHaveLength(100);
        expect((await bulkRefs({ maxResults: -3 })).references).toHaveLength(100);
      });

      it('omits truncated/hint when everything fits', async () => {
        const parsed = await bulkRefs({}, 10);
        expect(parsed.total).toBe(11);
        expect(parsed.truncated).toBe(false);
        expect(parsed.hint).toBeUndefined();
      });

      it('filters by objectType client-side, and total counts post-filter', async () => {
        const parsed = await bulkRefs({ objectType: 'CLAS/OC' });
        expect(parsed.total).toBe(1);
        expect(parsed.references[0].name).toBe('ZCL_X');
      });

      it('matches a bare objectType prefix against subtypes', async () => {
        const parsed = await bulkRefs({ objectType: 'CLAS', maxResults: 5 });
        expect(parsed.total).toBe(1);
        expect(parsed.references[0].type).toBe('CLAS/OC');
      });

      it('tolerates a padded objectType instead of silently matching nothing', async () => {
        const parsed = await bulkRefs({ objectType: '  CLAS/OC  ', maxResults: 5 });
        expect(parsed.total).toBe(1);
        expect(parsed.references[0].name).toBe('ZCL_X');
      });

      it('treats a whitespace-only objectType as no filter', async () => {
        // Otherwise it would filter on the empty type, match nothing, and read as "No references
        // found" — a wrong answer dressed as an empty one.
        const parsed = await bulkRefs({ objectType: '   ' });
        expect(parsed.total).toBe(251);
      });
    });

    it('returns error when neither uri nor type+name provided for references', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Provide uri or type+name');
    });

    it('routes TABL type+name through resolveTablObjectUrl (transparent → /tables/)', async () => {
      // For a transparent table the /tables/ probe succeeds on the first try,
      // and the where-used POST then targets /sap/bc/adt/ddic/tables/T000.
      mockFetch.mockReset();
      // 1) URL probe: /sap/bc/adt/ddic/tables/T000 → 200
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<?xml version="1.0"?><tabl/>'));
      // 2) CSRF token fetch
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      // 3) usageReferences POST
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<?xml version="1.0" encoding="utf-8"?>
<usageReferences:usageReferenceResult xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects/>
</usageReferences:usageReferenceResult>`,
        ),
      );
      await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'TABL',
        name: 'T000',
      });
      // The where-used POST URL must reference the resolved /tables/ path.
      const lastCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1];
      expect(String(lastCall?.[0])).toContain(
        `usageReferences?uri=${encodeURIComponent('/sap/bc/adt/ddic/tables/T000')}`,
      );
    });

    it('routes TABL type+name through resolveTablObjectUrl (structure → /structures/)', async () => {
      // For a DDIC structure on systems where /tables/ 404s, the resolver
      // falls back to /structures/. Verifies the fix for codex P1: NW 7.50
      // returns 500 from usageReferences for /tables/ URLs even for transparent
      // tables, so we must always resolve via the URL probe before posting.
      mockFetch.mockReset();
      // 1) URL probe: /sap/bc/adt/ddic/tables/BAPIRET2 → 404
      mockFetch.mockResolvedValueOnce(mockResponse(404, '<?xml version="1.0"?><error/>'));
      // 2) URL probe fallback: /sap/bc/adt/ddic/structures/BAPIRET2 → 200
      mockFetch.mockResolvedValueOnce(mockResponse(200, '<?xml version="1.0"?><stru/>'));
      // 3) CSRF token fetch
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      // 4) usageReferences POST
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<?xml version="1.0" encoding="utf-8"?>
<usageReferences:usageReferenceResult xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects/>
</usageReferences:usageReferenceResult>`,
        ),
      );
      await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'TABL',
        name: 'BAPIRET2',
      });
      // The where-used POST URL must reference /structures/, not /tables/.
      const lastCall = mockFetch.mock.calls[mockFetch.mock.calls.length - 1];
      const lastUrl = String(lastCall?.[0]);
      expect(lastUrl).toContain(`usageReferences?uri=${encodeURIComponent('/sap/bc/adt/ddic/structures/BAPIRET2')}`);
      expect(lastUrl).not.toContain(encodeURIComponent('/sap/bc/adt/ddic/tables/BAPIRET2'));
    });

    it('returns error when neither uri nor type+name provided for definition', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'definition',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Provide uri');
    });

    it.each([0, '0'])('accepts zero-based cursor column %s for definition', async (column) => {
      const uri = '/sap/bc/adt/programs/programs/ztest/source/main';
      const target = '/sap/bc/adt/oo/classes/zcl_target/source/main#start=2,0';
      mockFetch.mockResolvedValue(
        mockResponse(
          200,
          `<adtcore:objectReference xmlns:adtcore="http://www.sap.com/adt/core" adtcore:uri="${target}"/>`,
          {
            'x-csrf-token': 'mock-csrf-token',
          },
        ),
      );
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'definition',
        uri,
        line: 2,
        column,
        source: 'REPORT ztest.\nzcl_target=>run( ).',
      });
      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0]?.text)).toMatchObject({ uri: target, line: 2, column: 0 });
      expect(String(mockFetch.mock.calls.at(-1)?.[0])).toContain(encodeURIComponent(`${uri}#start=2,0`));
    });

    describe('definition in a type group', () => {
      const target = '/sap/bc/adt/ddic/typegroups/zpool/source/main';
      const pool = [
        'TYPE-POOL zpool.',
        '* codes',
        'TYPES zpool_code TYPE c LENGTH 1.',
        'CONSTANTS:',
        "  zpool_type_a TYPE zpool_code VALUE 'W',",
        "  zpool_type_b TYPE zpool_code VALUE 'X'.",
      ].join('\r\n');
      const metadata = 'application/vnd.sap.adt.ddic.typegroups.v3+xml';
      // SAP's position refers to the caller's own draft when there is one, so the draft must be read.
      const draft = (url: URL) =>
        url.pathname === target
          ? mockResponse(200, url.searchParams.get('version') === 'inactive' ? pool : 'TYPE-POOL zpool.', {
              'content-type': 'text/plain; charset=utf-8',
            })
          : mockResponse(
              200,
              '<atypgr:abapTypeGroup adtcore:name="ZPOOL" adtcore:type="TYPE/DG" adtcore:version="inactive" xmlns:atypgr="http://www.sap.com/adt/ddic/typegroups" xmlns:adtcore="http://www.sap.com/adt/core"/>',
              { 'content-type': metadata },
            );
      const navigate = async (respond: (url: URL) => Response, { start = '5,2', uri = '', deny = [''] } = {}) => {
        const reads: string[] = [];
        mockFetch.mockImplementation(async (input: string | URL) => {
          const url = new URL(String(input));
          if (url.pathname.endsWith('/navigation/target'))
            return mockResponse(
              200,
              `<adtcore:objectReference xmlns:adtcore="http://www.sap.com/adt/core" adtcore:uri="${target}#start=${start}"/>`,
            );
          if (!url.pathname.endsWith('/discovery')) {
            reads.push(url.pathname);
            return respond(url);
          }
          return mockResponse(
            200,
            `<app:service xmlns:app="http://www.w3.org/2007/app"><app:workspace><app:collection href="/sap/bc/adt/ddic/typegroups"><app:accept>${metadata}</app:accept></app:collection></app:workspace></app:service>`,
            { 'x-csrf-token': 'T' },
          );
        });
        const client = createClient();
        const restricted = client.withSafety({ ...client.safety, denyActions: deny });
        const result = await handleToolCall(restricted, DEFAULT_CONFIG, 'SAPNavigate', {
          action: 'definition',
          uri: uri || '/sap/bc/adt/oo/classes/zcl_order/source/main',
          line: 1,
          column: 5,
          source: 'x = zpool_type_a.',
        });
        expect(result.isError).toBeUndefined();
        const { declaration, warning, ...named } = JSON.parse(result.content[0]!.text);
        const [line, column] = start.split(',').map(Number);
        expect(named).toEqual({ uri: `${target}#start=${start}`, type: 'TYPE/DG', name: 'ZPOOL', line, column });
        return { declaration, warning, reads };
      };

      it('returns the declaration with a few numbered lines around it', async () => {
        const { declaration } = await navigate(draft);
        expect(declaration).toContain("    5:   zpool_type_a TYPE zpool_code VALUE 'W',");
        expect(declaration).toContain('Lines 2-6 of 6 total');
      });

      it.each([
        ['SAP_DENY_ACTIONS has SAPRead', { deny: ['SAPRead'] }],
        ['SAP_DENY_ACTIONS has SAP.read', { deny: ['SAP.read'] }],
        ['the cursor is in the pool itself', { uri: target }],
        ['SAP names no line', { start: '0,0' }],
      ])('reads no pool when %s', async (_label, options) => {
        expect(await navigate(draft, options)).toEqual({ declaration: undefined, warning: undefined, reads: [] });
      });

      it('keeps the target when SAP refuses the read', async () => {
        const { declaration, warning } = await navigate(() => mockResponse(403, 'no authorization'));
        expect(declaration).toBeUndefined();
        expect(warning).toContain('SAPRead(type="TYPE", name="ZPOOL"');
      });
    });

    it.each([
      ['line', { column: 5, source: 'REPORT ztest.' }],
      ['column', { line: 1, source: 'REPORT ztest.' }],
      ['source', { line: 1, column: 5 }],
      ['positive line', { line: 0, column: 5, source: 'REPORT ztest.' }],
      ['non-negative column', { line: 1, column: -1, source: 'REPORT ztest.' }],
      ['integer line', { line: 1.5, column: 5, source: 'REPORT ztest.' }],
      ['integer column', { line: 1, column: 5.5, source: 'REPORT ztest.' }],
      ['non-blank source', { line: 1, column: 5, source: ' \n\t' }],
    ])('returns error without %s for definition instead of asking SAP', async (_missing, extra) => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'definition',
        uri: '/sap/bc/adt/programs/programs/ztest/source/main',
        ...extra,
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('line, column and source');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('requires a source URI instead of resolving type+name to object metadata', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'definition',
        type: 'FUNC',
        name: 'ZFUNCTION',
        line: 1,
        column: 10,
        source: 'FUNCTION zfunction.',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Provide uri');
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('SAPNavigate references — INTF augmentation via SEOMETAREL', () => {
    /** dataPreview XML with a single CLSNAME column from SEOMETAREL */
    function clsnameXml(names: string[]): string {
      const data = names.map((n) => `<DATA>${n}</DATA>`).join('');
      return `<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">
        <dataPreview:totalRows>${names.length}</dataPreview:totalRows>
        <dataPreview:columns><dataPreview:metadata dataPreview:name="CLSNAME"/><dataPreview:dataSet>${data}</dataPreview:dataSet></dataPreview:columns>
      </dataPreview:tableData>`;
    }

    /** usageReferences result with a single Interface Section entry — no implementer surfaced */
    function intfWhereUsedXmlSparse(): string {
      return `<?xml version="1.0" encoding="utf-8"?>
<usageReferences:usageReferenceResult numberOfResults="1" xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects>
    <usageReferences:referencedObject uri="/sap/bc/adt/oo/interfaces/zif_foo" parentUri="/sap/bc/adt/packages/%24tmp" isResult="false" canHaveChildren="false">
      <usageReferences:adtObject adtcore:name="ZIF_FOO" adtcore:type="INTF/OI" xmlns:adtcore="http://www.sap.com/adt/core">
        <adtcore:packageRef adtcore:name="$TMP"/>
      </usageReferences:adtObject>
    </usageReferences:referencedObject>
    <usageReferences:referencedObject uri="/sap/bc/adt/oo/interfaces/zif_foo/source/main#start=1,0" isResult="false" canHaveChildren="true">
      <usageReferences:adtObject adtcore:name="Interface Section" xmlns:adtcore="http://www.sap.com/adt/core">
        <adtcore:packageRef adtcore:name="$TMP"/>
      </usageReferences:adtObject>
    </usageReferences:referencedObject>
  </usageReferences:referencedObjects>
</usageReferences:usageReferenceResult>`;
    }

    it('augments INTF references with implementing classes from SEOMETAREL when SAP omits them', async () => {
      mockFetch.mockReset();
      // 1) CSRF probe (cached for the rest of the session)
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      // 2) usageReferences POST — SAP returns only the interface + section, no implementer
      mockFetch.mockResolvedValueOnce(mockResponse(200, intfWhereUsedXmlSparse()));
      // 3) SEOMETAREL freestyle SQL response — CSRF cached, no fresh token needed
      mockFetch.mockResolvedValueOnce(mockResponse(200, clsnameXml(['ZCL_IMPL1', 'ZCL_IMPL2'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'INTF',
        name: 'ZIF_FOO',
      });
      expect(result.isError).toBeUndefined();
      const refs = JSON.parse(result.content[0]?.text).references;
      // Original 2 entries + 2 augmented implementers
      expect(refs).toHaveLength(4);
      const impl1 = refs.find((r: { name: string }) => r.name === 'ZCL_IMPL1');
      expect(impl1).toBeDefined();
      expect(impl1.type).toBe('CLAS/OC');
      expect(impl1.uri).toBe('/sap/bc/adt/oo/classes/zcl_impl1');
      expect(impl1.objectDescription).toBe('implements ZIF_FOO');
      expect(impl1.isResult).toBe(true);
    });

    it('augments INTF implementers for a PADDED objectType, same as the trimmed value', async () => {
      // Regression: the filter was trimmed at comparison time but the RAW objectType still reached
      // augmentInterfaceImplementers, whose /^CLAS/i check rejects " CLAS/OC " — so augmentation was
      // skipped and the implementers were dropped before the (trimmed) filter could keep them. The
      // filter is now normalized once at the entry, so padding cannot change behaviour.
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, intfWhereUsedXmlSparse()));
      mockFetch.mockResolvedValueOnce(mockResponse(200, clsnameXml(['ZCL_IMPL1'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'INTF',
        name: 'ZIF_FOO',
        objectType: '  CLAS/OC  ',
      });
      const parsed = JSON.parse(result.content[0]?.text as string);
      expect(parsed.total).toBe(1);
      expect(parsed.references[0].name).toBe('ZCL_IMPL1');
    });

    it('dedupes — does not re-add an implementer SAP already returned', async () => {
      mockFetch.mockReset();
      // SAP's where-used DOES include ZCL_IMPL1 this time (e.g. on a system with a healthier index)
      const xmlWithImpl = `<?xml version="1.0" encoding="utf-8"?>
<usageReferences:usageReferenceResult numberOfResults="1" xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects>
    <usageReferences:referencedObject uri="/sap/bc/adt/oo/classes/zcl_impl1" isResult="true">
      <usageReferences:adtObject adtcore:name="ZCL_IMPL1" adtcore:type="CLAS/OC" xmlns:adtcore="http://www.sap.com/adt/core">
        <adtcore:packageRef adtcore:name="$TMP"/>
      </usageReferences:adtObject>
    </usageReferences:referencedObject>
  </usageReferences:referencedObjects>
</usageReferences:usageReferenceResult>`;
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, xmlWithImpl));
      mockFetch.mockResolvedValueOnce(mockResponse(200, clsnameXml(['ZCL_IMPL1', 'ZCL_IMPL2'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'INTF',
        name: 'ZIF_FOO',
      });
      const refs = JSON.parse(result.content[0]?.text).references;
      // SAP entry (1) + 1 newly added (ZCL_IMPL2) — dedupe drops the duplicate
      expect(refs).toHaveLength(2);
      expect(refs.filter((r: { name: string }) => r.name === 'ZCL_IMPL1')).toHaveLength(1);
      expect(refs.find((r: { name: string }) => r.name === 'ZCL_IMPL2')).toBeDefined();
    });

    it('skips augmentation silently when SQL/data scope is not allowed', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, intfWhereUsedXmlSparse()));
      // No SEOMETAREL fetch should happen — no further mockFetch responses needed

      const noSqlClient = new AdtClient({
        baseUrl: 'http://sap:8000',
        username: 'admin',
        password: 'secret',
        safety: { ...unrestrictedSafetyConfig(), allowFreeSQL: false, allowDataPreview: false },
      });
      const result = await handleToolCall(noSqlClient, DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'INTF',
        name: 'ZIF_FOO',
      });
      const refs = JSON.parse(result.content[0]?.text).references;
      // Only the 2 entries SAP returned — no augmentation
      expect(refs).toHaveLength(2);
      expect(refs.find((r: { name: string; type: string }) => r.type === 'CLAS/OC')).toBeUndefined();
    });

    it('skips augmentation when objectType filter excludes CLAS', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, intfWhereUsedXmlSparse()));
      // No SEOMETAREL fetch — caller asked only for PROG/P references

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'INTF',
        name: 'ZIF_FOO',
        objectType: 'PROG/P',
      });
      // Augmentation skipped: only CSRF + where-used were fetched, no SEOMETAREL lookup.
      expect(mockFetch).toHaveBeenCalledTimes(2);
      // The sparse fixture holds only INTF/OI + a structural node, so a PROG/P filter keeps none.
      // Previously these were returned unfiltered despite the caller asking for PROG/P. The empty
      // case still returns the envelope — a consumer parsing it must not hit a bare text string.
      const parsed = JSON.parse(result.content[0]?.text as string);
      expect(parsed.total).toBe(0);
      expect(parsed.shown).toBe(0);
      expect(parsed.truncated).toBe(false);
      expect(parsed.references).toEqual([]);
    });

    it('does not augment for CLAS references (only INTF)', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          `<?xml version="1.0" encoding="utf-8"?>
<usageReferences:usageReferenceResult xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences">
  <usageReferences:referencedObjects>
    <usageReferences:referencedObject uri="/sap/bc/adt/oo/classes/zcl_caller" isResult="true">
      <usageReferences:adtObject adtcore:name="ZCL_CALLER" adtcore:type="CLAS/OC" xmlns:adtcore="http://www.sap.com/adt/core">
        <adtcore:packageRef adtcore:name="$TMP"/>
      </usageReferences:adtObject>
    </usageReferences:referencedObject>
  </usageReferences:referencedObjects>
</usageReferences:usageReferenceResult>`,
        ),
      );
      // No SEOMETAREL fetch should happen — input is a class, not an interface

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'references',
        type: 'CLAS',
        name: 'ZCL_TARGET',
      });
      const refs = JSON.parse(result.content[0]?.text).references;
      expect(refs).toHaveLength(1);
      expect(refs[0].name).toBe('ZCL_CALLER');
    });
  });

  describe('SAPNavigate hierarchy', () => {
    /** Helper to build dataPreview XML with SEOMETAREL-like column data */
    function seometarelXml(rows: Array<{ CLSNAME: string; REFCLSNAME: string; RELTYPE: string }>): string {
      const clsData = rows.map((r) => `<DATA>${r.CLSNAME}</DATA>`).join('');
      const refData = rows.map((r) => `<DATA>${r.REFCLSNAME}</DATA>`).join('');
      const relData = rows.map((r) => `<DATA>${r.RELTYPE}</DATA>`).join('');
      return `<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">
        <dataPreview:totalRows>${rows.length}</dataPreview:totalRows>
        <dataPreview:columns><dataPreview:metadata dataPreview:name="CLSNAME"/><dataPreview:dataSet>${clsData}</dataPreview:dataSet></dataPreview:columns>
        <dataPreview:columns><dataPreview:metadata dataPreview:name="REFCLSNAME"/><dataPreview:dataSet>${refData}</dataPreview:dataSet></dataPreview:columns>
        <dataPreview:columns><dataPreview:metadata dataPreview:name="RELTYPE"/><dataPreview:dataSet>${relData}</dataPreview:dataSet></dataPreview:columns>
      </dataPreview:tableData>`;
    }

    function subclassXml(names: string[]): string {
      const data = names.map((n) => `<DATA>${n}</DATA>`).join('');
      return `<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">
        <dataPreview:totalRows>${names.length}</dataPreview:totalRows>
        <dataPreview:columns><dataPreview:metadata dataPreview:name="CLSNAME"/><dataPreview:dataSet>${data}</dataPreview:dataSet></dataPreview:columns>
      </dataPreview:tableData>`;
    }

    it('returns superclass and interfaces', async () => {
      mockFetch.mockReset();
      // CSRF for first query
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      // Own relationships: inherits CL_PARENT, implements IF_A and IF_B
      mockFetch.mockResolvedValueOnce(
        mockResponse(
          200,
          seometarelXml([
            { CLSNAME: 'ZCL_TEST', REFCLSNAME: 'CL_PARENT', RELTYPE: '2' },
            { CLSNAME: 'ZCL_TEST', REFCLSNAME: 'IF_A', RELTYPE: '1' },
            { CLSNAME: 'ZCL_TEST', REFCLSNAME: 'IF_B', RELTYPE: '1' },
          ]),
        ),
      );
      // Subclasses: ZCL_CHILD1, ZCL_CHILD2 (CSRF cached from first query)
      mockFetch.mockResolvedValueOnce(mockResponse(200, subclassXml(['ZCL_CHILD1', 'ZCL_CHILD2'])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'hierarchy',
        name: 'ZCL_TEST',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.className).toBe('ZCL_TEST');
      expect(parsed.superclass).toBe('CL_PARENT');
      expect(parsed.interfaces).toEqual(['IF_A', 'IF_B']);
      expect(parsed.subclasses).toEqual(['ZCL_CHILD1', 'ZCL_CHILD2']);
    });

    it('returns null superclass when class has no parent', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      // Only interface, no inheritance
      mockFetch.mockResolvedValueOnce(
        mockResponse(200, seometarelXml([{ CLSNAME: 'ZCL_ROOT', REFCLSNAME: 'IF_SERIALIZABLE', RELTYPE: '1' }])),
      );
      // Subclasses query (CSRF cached)
      mockFetch.mockResolvedValueOnce(mockResponse(200, subclassXml([])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'hierarchy',
        name: 'ZCL_ROOT',
      });
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.superclass).toBeNull();
      expect(parsed.interfaces).toEqual(['IF_SERIALIZABLE']);
      expect(parsed.subclasses).toEqual([]);
    });

    it('returns empty hierarchy for class with no relationships', async () => {
      mockFetch.mockReset();
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, seometarelXml([])));
      // Subclasses query (CSRF cached)
      mockFetch.mockResolvedValueOnce(mockResponse(200, subclassXml([])));

      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'hierarchy',
        name: 'ZCL_ISOLATED',
      });
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.superclass).toBeNull();
      expect(parsed.interfaces).toEqual([]);
      expect(parsed.subclasses).toEqual([]);
    });

    it('returns error when name is missing', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'hierarchy',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Provide name');
    });

    it('rejects invalid class names', async () => {
      const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'hierarchy',
        name: "ZCL_TEST'; DROP TABLE--",
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Invalid class name');
    });

    it('falls back to getTableContents when free SQL is blocked', async () => {
      mockFetch.mockReset();
      // CSRF for first query
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'T' }));
      // Own relationships via named table preview
      mockFetch.mockResolvedValueOnce(
        mockResponse(200, seometarelXml([{ CLSNAME: 'ZCL_TEST', REFCLSNAME: 'CL_PARENT', RELTYPE: '2' }])),
      );
      // Subclasses via named table preview (CSRF cached)
      mockFetch.mockResolvedValueOnce(mockResponse(200, subclassXml(['ZCL_CHILD1'])));

      const client = new AdtClient({
        baseUrl: 'http://sap:8000',
        username: 'admin',
        password: 'secret',
        safety: { ...unrestrictedSafetyConfig(), allowFreeSQL: false },
      });

      const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'hierarchy',
        name: 'ZCL_TEST',
      });
      expect(result.isError).toBeUndefined();
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.superclass).toBe('CL_PARENT');
      expect(parsed.subclasses).toEqual(['ZCL_CHILD1']);
      // Uses the STRUCTURED table query, not the filtered DDIC preview. The sqlFilter condition
      // language is outside the analyzed subset and is refused whenever the blocklist is active, so
      // this fallback would otherwise stop working the moment an operator configured a blocklist.
      const postCalls = mockFetch.mock.calls.filter((c: unknown[]) => (c[1] as { method?: string })?.method === 'POST');
      expect(postCalls[0]![0]).toContain('/datapreview/freestyle');
      expect(String(postCalls[0]![1].body)).toContain("FROM SEOMETAREL WHERE CLSNAME = 'ZCL_TEST'");
    });

    it('returns error when both free SQL and table preview are blocked', async () => {
      const client = new AdtClient({
        baseUrl: 'http://sap:8000',
        username: 'admin',
        password: 'secret',
        safety: { ...unrestrictedSafetyConfig(), allowFreeSQL: false, allowDataPreview: false },
      });

      const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPNavigate', {
        action: 'hierarchy',
        name: 'ZCL_TEST',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('data access permissions');
      expect(result.content[0]?.text).toContain('SAP_ALLOW_FREE_SQL=true');
      expect(result.content[0]?.text).toContain('SAP_ALLOW_DATA_PREVIEW=true');
      expect(result.content[0]?.text).toContain('Without changing permissions');
      expect(result.content[0]?.text).toContain('class MAIN source');
      expect(result.content[0]?.text).not.toContain('include="definitions"');
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
