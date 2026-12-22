import { Version } from '@abaplint/core';
import { describe, expect, it, vi } from 'vitest';
import type { FeatureConfig } from '../../../src/adt/config.js';
import { AdtApiError, AdtNetworkError } from '../../../src/adt/errors.js';
import {
  ABAPLINT_MAX_RELEASE,
  classifyAuthProbeError,
  classifyFeatureProbeStatus,
  detectAbapRelease,
  detectHanaFromComponents,
  detectSystemType,
  isBeyondAbaplintCeiling,
  mapSapReleaseToAbaplintVersion,
  probeAuthorization,
  probeFeatures,
  probeTextSearch,
  resolveWithoutProbing,
} from '../../../src/adt/features.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';

describe('Feature Detection', () => {
  describe('resolveWithoutProbing', () => {
    it('forces all features on', () => {
      const config: FeatureConfig = {
        hana: 'on',
        abapGit: 'on',
        gcts: 'on',
        rap: 'on',
        ui5: 'on',
        transport: 'on',
        ui5repo: 'on',
        flp: 'on',
      };
      const result = resolveWithoutProbing(config);

      expect(result.hana.available).toBe(true);
      expect(result.hana.mode).toBe('on');
      expect(result.abapGit.available).toBe(true);
      expect(result.gcts.available).toBe(true);
      expect(result.rap.available).toBe(true);
    });

    it('forces all features off', () => {
      const config: FeatureConfig = {
        hana: 'off',
        abapGit: 'off',
        gcts: 'off',
        rap: 'off',
        ui5: 'off',
        transport: 'off',
        ui5repo: 'off',
        flp: 'off',
      };
      const result = resolveWithoutProbing(config);

      expect(result.hana.available).toBe(false);
      expect(result.hana.mode).toBe('off');
      expect(result.abapGit.available).toBe(false);
      expect(result.gcts.available).toBe(false);
    });

    it('auto defaults to unavailable without probing', () => {
      const config: FeatureConfig = {
        hana: 'auto',
        abapGit: 'auto',
        gcts: 'auto',
        rap: 'auto',
        ui5: 'auto',
        transport: 'auto',
        ui5repo: 'auto',
        flp: 'auto',
      };
      const result = resolveWithoutProbing(config);

      expect(result.hana.available).toBe(false);
      expect(result.hana.mode).toBe('auto');
    });

    it('handles mixed modes', () => {
      const config: FeatureConfig = {
        hana: 'on',
        abapGit: 'off',
        gcts: 'auto',
        rap: 'auto',
        ui5: 'off',
        transport: 'auto',
        ui5repo: 'auto',
        flp: 'auto',
      };
      const result = resolveWithoutProbing(config);

      expect(result.hana.available).toBe(true);
      expect(result.abapGit.available).toBe(false);
      expect(result.gcts.available).toBe(false);
      expect(result.rap.available).toBe(false);
      expect(result.ui5.available).toBe(false);
      expect(result.transport.available).toBe(false);
    });

    it('includes descriptive messages', () => {
      const config: FeatureConfig = {
        hana: 'on',
        abapGit: 'off',
        gcts: 'on',
        rap: 'auto',
        ui5: 'auto',
        transport: 'auto',
        ui5repo: 'auto',
        flp: 'auto',
      };
      const result = resolveWithoutProbing(config);

      expect(result.hana.message).toContain('Forced on');
      expect(result.abapGit.message).toContain('Disabled');
      expect(result.gcts.message).toContain('Forced on');
      expect(result.rap.message).toContain('not available');
    });

    it('resolves ui5repo feature when forced on', () => {
      const config: FeatureConfig = {
        hana: 'auto',
        abapGit: 'auto',
        gcts: 'auto',
        rap: 'auto',
        ui5: 'auto',
        transport: 'auto',
        ui5repo: 'on',
        flp: 'auto',
      };
      const result = resolveWithoutProbing(config);
      expect(result.ui5repo.available).toBe(true);
      expect(result.ui5repo.mode).toBe('on');
    });

    it('resolves ui5repo feature as unavailable in auto mode without probing', () => {
      const config: FeatureConfig = {
        hana: 'auto',
        abapGit: 'auto',
        gcts: 'auto',
        rap: 'auto',
        ui5: 'auto',
        transport: 'auto',
        ui5repo: 'auto',
        flp: 'auto',
      };
      const result = resolveWithoutProbing(config);
      expect(result.ui5repo.available).toBe(false);
      expect(result.ui5repo.mode).toBe('auto');
      expect(result.ui5repo.message).toContain('not available');
    });

    it('resolves flp feature when forced on', () => {
      const config: FeatureConfig = {
        hana: 'auto',
        abapGit: 'auto',
        gcts: 'auto',
        rap: 'auto',
        ui5: 'auto',
        transport: 'auto',
        ui5repo: 'auto',
        flp: 'on',
      };
      const result = resolveWithoutProbing(config);
      expect(result.flp.available).toBe(true);
      expect(result.flp.mode).toBe('on');
    });

    it('resolves flp feature as unavailable in auto mode without probing', () => {
      const config: FeatureConfig = {
        hana: 'auto',
        abapGit: 'auto',
        gcts: 'auto',
        rap: 'auto',
        ui5: 'auto',
        transport: 'auto',
        ui5repo: 'auto',
        flp: 'auto',
      };
      const result = resolveWithoutProbing(config);
      expect(result.flp.available).toBe(false);
      expect(result.flp.mode).toBe('auto');
      expect(result.flp.message).toContain('not available');
    });
  });

  describe('mapSapReleaseToAbaplintVersion', () => {
    it('maps SAP_BASIS releases to correct abaplint versions', () => {
      expect(mapSapReleaseToAbaplintVersion('700')).toBe(Version.v700);
      expect(mapSapReleaseToAbaplintVersion('702')).toBe(Version.v702);
      expect(mapSapReleaseToAbaplintVersion('740')).toBe(Version.v740sp02);
      expect(mapSapReleaseToAbaplintVersion('750')).toBe(Version.v750);
      expect(mapSapReleaseToAbaplintVersion('751')).toBe(Version.v751);
      expect(mapSapReleaseToAbaplintVersion('752')).toBe(Version.v752);
      expect(mapSapReleaseToAbaplintVersion('753')).toBe(Version.v753);
      expect(mapSapReleaseToAbaplintVersion('754')).toBe(Version.v754);
      expect(mapSapReleaseToAbaplintVersion('755')).toBe(Version.v755);
      expect(mapSapReleaseToAbaplintVersion('756')).toBe(Version.v756);
      expect(mapSapReleaseToAbaplintVersion('757')).toBe(Version.v757);
      expect(mapSapReleaseToAbaplintVersion('758')).toBe(Version.v758);
    });

    it('maps releases >= 758 to v758 (incl. the 8xx ABAP Platform scheme)', () => {
      expect(mapSapReleaseToAbaplintVersion('759')).toBe(Version.v758);
      expect(mapSapReleaseToAbaplintVersion('800')).toBe(Version.v758);
      // 816 is the real SAP_BASIS for ABAP Platform 2025 (on-prem S/4HANA 2025).
      // abaplint's ceiling is v758, the correct on-prem lint baseline — NOT Cloud,
      // which would false-positive on classic on-prem ABAP.
      expect(mapSapReleaseToAbaplintVersion('816')).toBe(Version.v758);
    });

    it('returns Cloud for non-numeric or empty input', () => {
      expect(mapSapReleaseToAbaplintVersion('')).toBe(Version.Cloud);
      expect(mapSapReleaseToAbaplintVersion('sap_btp')).toBe(Version.Cloud);
      expect(mapSapReleaseToAbaplintVersion('unknown')).toBe(Version.Cloud);
    });

    it('handles versions between known mappings', () => {
      // 710 is between 702 and 740, should map to 702
      expect(mapSapReleaseToAbaplintVersion('710')).toBe(Version.v702);
      // 745 is between 740 and 750, should map to v740sp02
      expect(mapSapReleaseToAbaplintVersion('745')).toBe(Version.v740sp02);
    });
  });

  describe('isBeyondAbaplintCeiling', () => {
    it('is false at/below abaplint ceiling (758)', () => {
      expect(ABAPLINT_MAX_RELEASE).toBe(758);
      expect(isBeyondAbaplintCeiling('758')).toBe(false);
      expect(isBeyondAbaplintCeiling('757')).toBe(false);
      expect(isBeyondAbaplintCeiling('750')).toBe(false);
    });

    it('is true for the 8xx scheme (816 = ABAP Platform 2025) and any release > 758', () => {
      expect(isBeyondAbaplintCeiling('816')).toBe(true);
      expect(isBeyondAbaplintCeiling('759')).toBe(true);
      expect(isBeyondAbaplintCeiling('800')).toBe(true);
    });

    it('is false for unknown / non-numeric / empty input (never demote on missing data)', () => {
      expect(isBeyondAbaplintCeiling(undefined)).toBe(false);
      expect(isBeyondAbaplintCeiling('')).toBe(false);
      expect(isBeyondAbaplintCeiling('sap_btp')).toBe(false);
    });

    it('stays in sync with the mapSapReleaseToAbaplintVersion ceiling (coupling guard)', () => {
      // ABAPLINT_MAX_RELEASE is the point above which the abaplint version stops increasing.
      // If someone adds a newer grammar (e.g. >= 759 → v759) without bumping ABAPLINT_MAX_RELEASE,
      // this fails — forcing both to move together.
      const ceilingVersion = mapSapReleaseToAbaplintVersion(String(ABAPLINT_MAX_RELEASE));
      expect(mapSapReleaseToAbaplintVersion(String(ABAPLINT_MAX_RELEASE + 1))).toBe(ceilingVersion);
      expect(mapSapReleaseToAbaplintVersion('816')).toBe(ceilingVersion);
    });
  });

  // ─── System Type Detection ──────────────────────────────────────────

  describe('detectSystemType', () => {
    it('detects BTP when SAP_CLOUD component is present', () => {
      const components = [
        { name: 'SAP_BASIS', release: '758', description: 'SAP Basis' },
        { name: 'SAP_CLOUD', release: '100', description: 'SAP Cloud' },
        { name: 'DW4CORE', release: '100', description: 'DW4 Core' },
      ];
      expect(detectSystemType(components)).toBe('btp');
    });

    it('detects on-premise when SAP_ABA is present and no SAP_CLOUD', () => {
      const components = [
        { name: 'SAP_BASIS', release: '757', description: 'SAP Basis' },
        { name: 'SAP_ABA', release: '757', description: 'SAP Application Basis' },
        { name: 'SAP_UI', release: '757', description: 'SAP UI' },
      ];
      expect(detectSystemType(components)).toBe('onprem');
    });

    it('does not classify an empty component list as on-premise', () => {
      expect(detectSystemType([])).toBeUndefined();
    });

    it('detects on-premise for typical S/4HANA components', () => {
      const components = [
        { name: 'SAP_BASIS', release: '758', description: 'SAP Basis' },
        { name: 'SAP_ABA', release: '758', description: 'SAP Application Basis' },
        { name: 'S4CORE', release: '108', description: 'S/4HANA Core' },
      ];
      expect(detectSystemType(components)).toBe('onprem');
    });

    it('is case-insensitive for component names', () => {
      const components = [
        { name: 'sap_basis', release: '758', description: 'SAP Basis' },
        { name: 'sap_cloud', release: '100', description: 'SAP Cloud' },
      ];
      expect(detectSystemType(components)).toBe('btp');
    });
  });

  // ─── detectHanaFromComponents ──────────────────────────────────────

  describe('detectHanaFromComponents', () => {
    it('recognizes the captured ABAP Environment 920 identity without guessing from Cloud-looking names', () => {
      const captured = ['%2fDMO%2fSAP', 'DW4CORE', 'HOME', 'LOCAL', 'SAP_BASIS', 'SAP_CLOUD', 'ZLOCAL'];
      expect(detectHanaFromComponents(captured.map((name) => ({ name })))).toBe(true);
      expect(detectHanaFromComponents(captured.map((name) => ({ name: name.toLowerCase() })))).toBe(true);
      for (const names of [
        ['SAP_CLOUD'],
        ['SAP_BASIS', 'Z_SAP_CLOUD'],
        ['SAP_BASIS', 'SAP_CLOUD', 'SAP_ABA'],
        ['DW4CORE'],
      ]) {
        expect(detectHanaFromComponents(names.map((name) => ({ name })))).toBe(false);
      }
    });
    it('detects HANA when HDB component is present', () => {
      expect(detectHanaFromComponents([{ name: 'HDB' }])).toBe(true);
    });

    it('detects HANA when component name contains HANA', () => {
      expect(detectHanaFromComponents([{ name: 'HANA_XS' }])).toBe(true);
    });

    it('detects HANA via S4CORE (S/4HANA ≤ 2020)', () => {
      expect(detectHanaFromComponents([{ name: 'S4CORE' }])).toBe(true);
    });

    it('detects HANA via S4FND (S/4HANA 2021+)', () => {
      expect(detectHanaFromComponents([{ name: 'S4FND' }])).toBe(true);
    });

    it('detects HANA via S4CEXT', () => {
      expect(detectHanaFromComponents([{ name: 'S4CEXT' }])).toBe(true);
    });

    it('detects HANA via BW4CORE (BW/4HANA)', () => {
      expect(detectHanaFromComponents([{ name: 'BW4CORE' }])).toBe(true);
    });

    it('returns false when no HANA indicators are present', () => {
      expect(detectHanaFromComponents([{ name: 'SAP_BASIS' }, { name: 'SAP_ABA' }, { name: 'SAP_APPL' }])).toBe(false);
    });

    it('returns false for empty component list', () => {
      expect(detectHanaFromComponents([])).toBe(false);
    });

    it('is case-insensitive for component names', () => {
      expect(detectHanaFromComponents([{ name: 'hdb' }])).toBe(true);
      expect(detectHanaFromComponents([{ name: 'Hana_XS' }])).toBe(true);
      expect(detectHanaFromComponents([{ name: 's4fnd' }])).toBe(true);
      expect(detectHanaFromComponents([{ name: 'bw4core' }])).toBe(true);
    });

    it('does not false-positive on non-S/4 components starting with "S4"-adjacent text', () => {
      // S4 must be followed by an uppercase letter (checked after uppercasing input), so "S4" alone,
      // "S4" followed by a digit, or "SAP_S4" would not match. Only S/4HANA component naming fits.
      expect(detectHanaFromComponents([{ name: 'S4' }])).toBe(false);
      expect(detectHanaFromComponents([{ name: 'S40' }])).toBe(false);
      expect(detectHanaFromComponents([{ name: 'SAP_S4' }])).toBe(false);
    });

    it('detects HANA on a real-world S/4HANA 2023 on-prem component list (S4FND + MDG_FND)', () => {
      // Captured from /sap/bc/adt/system/components on an S/4HANA 2023 on-prem trial.
      // Notably absent: S4CORE, HDB, anything named HANA — the original heuristic missed this.
      expect(
        detectHanaFromComponents([
          { name: 'DMIS' },
          { name: 'HOME' },
          { name: 'LOCAL' },
          { name: 'MDG_FND' },
          { name: 'S4FND' },
          { name: 'SAP_ABA' },
          { name: 'SAP_BASIS' },
          { name: 'SAP_BW' },
          { name: 'SAP_GWFND' },
          { name: 'SAP_UI' },
          { name: 'ST-PI' },
          { name: 'UIBAS001' },
          { name: 'ZCUSTOM_DEVELOPMENT' },
          { name: 'ZLOCAL' },
        ]),
      ).toBe(true); // S4FND triggers the rule
    });

    it('returns false on real-world NetWeaver 7.50 SP02 trial (ASE, no HANA)', () => {
      // Captured from the NPL 7.50 SP02 dev-edition trial system
      // (tests/fixtures/probe/npl-750-sp02-dev-edition/meta.json).
      // Regression guard: the heuristic must not false-positive on plain NetWeaver +
      // SAP_BW (BW on AnyDB ≠ BW/4HANA), and BI_CONT must not match HDB|HANA.
      expect(
        detectHanaFromComponents([
          { name: 'BI_CONT' },
          { name: 'DMIS' },
          { name: 'SAP_ABA' },
          { name: 'SAP_BASIS' },
          { name: 'SAP_BW' },
          { name: 'SAP_GWFND' },
          { name: 'SAP_UI' },
          { name: 'ST-PI' },
        ]),
      ).toBe(false);
    });
  });

  // ─── probeFeatures (with discovery) ───────────────────────────────

  describe('probeFeatures', () => {
    const defaultConfig: FeatureConfig = {
      hana: 'auto',
      abapGit: 'auto',
      gcts: 'auto',
      rap: 'auto',
      ui5: 'auto',
      transport: 'auto',
      ui5repo: 'auto',
      flp: 'auto',
    };

    const componentsXml = `<?xml version="1.0" encoding="utf-8"?>
<atom:feed xmlns:atom="http://www.w3.org/2005/Atom">
  <atom:entry>
    <atom:id>SAP_BASIS</atom:id>
    <atom:title>758;SAPKB75801;0001;SAP Basis Component</atom:title>
  </atom:entry>
  <atom:entry>
    <atom:id>SAP_ABA</atom:id>
    <atom:title>758;SAPK-75801INSAPABA;0001;SAP Application Basis</atom:title>
  </atom:entry>
</atom:feed>`;

    const discoveryXml = `<?xml version="1.0" encoding="utf-8"?>
<app:service xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom">
  <app:workspace>
    <app:collection href="/sap/bc/adt/oo/classes">
      <app:accept>application/vnd.sap.adt.oo.classes.v4+xml</app:accept>
    </app:collection>
  </app:workspace>
</app:service>`;

    function mockProbeClient(options?: { discoveryFails?: boolean }): AdtHttpClient {
      return {
        get: vi.fn().mockImplementation((url: string) => {
          if (url === '/sap/bc/adt/discovery') {
            if (options?.discoveryFails) {
              return Promise.reject(new Error('Discovery unavailable'));
            }
            return Promise.resolve({ statusCode: 200, body: discoveryXml });
          }
          if (url === '/sap/bc/adt/system/components') {
            return Promise.resolve({ statusCode: 200, body: componentsXml });
          }
          return Promise.resolve({ statusCode: 200, body: '' });
        }),
      } as unknown as AdtHttpClient;
    }

    it.each([
      ['auto', 'onprem', 'probe'],
      ['btp', 'btp', 'config'],
    ])('retains the origin of system type with %s configuration', async (override, systemType, systemTypeSource) => {
      const result = await probeFeatures(mockProbeClient(), defaultConfig, override);
      expect(result).toMatchObject({ systemType, systemTypeSource, abapRelease: '758' });
    });

    it('includes discovery map from startup probe', async () => {
      const client = mockProbeClient();
      const result = await probeFeatures(client, defaultConfig);

      expect(result.discoveryMap).toBeDefined();
      expect(result.discoveryMap?.get('/sap/bc/adt/oo/classes')).toEqual(['application/vnd.sap.adt.oo.classes.v4+xml']);
    });

    it('calls discovery endpoint as part of probeFeatures', async () => {
      const client = mockProbeClient();
      await probeFeatures(client, defaultConfig);

      expect((client as any).get).toHaveBeenCalledWith(
        '/sap/bc/adt/discovery',
        { Accept: 'application/atomsvc+xml' },
        { probe: true },
      );
    });

    it('marks every startup probe GET as a probe so expected misses log at debug, not warn', async () => {
      const client = mockProbeClient();
      await probeFeatures(client, defaultConfig);

      // Every startup GET (feature probes, textSearch, auth probes, system/components,
      // syntax configurations, discovery) must pass { probe: true } — otherwise an
      // expected 404/400 miss logs a scary WARN on a perfectly healthy startup.
      const calls = (client as any).get.mock.calls as Array<[string, unknown, { probe?: boolean }?]>;
      expect(calls.length).toBeGreaterThan(0);
      for (const [url, , opts] of calls) {
        expect(opts, `startup GET ${url} must pass { probe: true }`).toMatchObject({ probe: true });
      }
    });

    it('probes the ui5 filestore via the /objects collection, not the handler-less bare node', async () => {
      // Regression: the bare node 404s (no handler) → false-disabled BSP. Probe /objects.
      const client = mockProbeClient();
      await probeFeatures(client, defaultConfig);
      const urls = ((client as any).get.mock.calls as Array<[string]>).map((c) => c[0]);
      expect(urls).toContain('/sap/bc/adt/filestore/ui5-bsp/objects');
      expect(urls).not.toContain('/sap/bc/adt/filestore/ui5-bsp');
    });

    it('does not request non-ADT capability paths when the BTP acceptance profile disables them', async () => {
      const client = mockProbeClient();
      const result = await probeFeatures(client, { ...defaultConfig, gcts: 'off', ui5repo: 'off', flp: 'off' });
      const urls = vi.mocked(client.get).mock.calls.map(([url]) => url);

      expect(urls).toContain('/sap/bc/adt/discovery');
      expect(urls.every((url) => url.startsWith('/sap/bc/adt/'))).toBe(true);
      for (const id of ['gcts', 'ui5repo', 'flp'] as const) {
        expect(result[id]).toMatchObject({ available: false, mode: 'off' });
      }
    });

    it.each([401, 403, 404])('retains ADT evidence when optional OData probes return %i', async (status) => {
      const client = mockProbeClient();
      const get = vi.mocked(client.get);
      const originalGet = get.getMockImplementation()!;
      get.mockImplementation((url, headers, options) => {
        if (url.startsWith('/sap/opu/odata/')) {
          return Promise.reject(new AdtApiError('Optional service unavailable', status, url));
        }
        return originalGet(url, headers, options);
      });

      const result = await probeFeatures(client, defaultConfig);

      expect(get).toHaveBeenCalledWith('/sap/opu/odata/UI5/ABAP_REPOSITORY_SRV', undefined, { probe: true });
      expect(get).toHaveBeenCalledWith('/sap/opu/odata/UI2/PAGE_BUILDER_CUST/', undefined, { probe: true });
      expect(result.ui5repo.available).toBe(false);
      expect(result.flp.available).toBe(false);
      expect(result.rap.available).toBe(true);
      expect(result.authProbe?.searchAccess).toBe(true);
      expect(result.discoveryMap?.get('/sap/bc/adt/oo/classes')).toEqual(['application/vnd.sap.adt.oo.classes.v4+xml']);
    });

    it('does not fail feature probing when discovery request fails', async () => {
      const client = mockProbeClient({ discoveryFails: true });
      const result = await probeFeatures(client, defaultConfig);

      expect(result.hana.available).toBe(true);
      expect(result.textSearch?.available).toBe(true);
      expect(result.discoveryMap).toEqual(new Map());
    });

    it('sets discoveryMap to empty map when discovery fails', async () => {
      const client = mockProbeClient({ discoveryFails: true });
      const result = await probeFeatures(client, defaultConfig);

      expect(result.discoveryMap).toBeDefined();
      expect(result.discoveryMap?.size).toBe(0);
    });

    // ─── abapRelease fallback via /sap/bc/adt/abapsource/syntax/configurations ──

    const syntaxConfigurationsXml = `<?xml version="1.0" encoding="utf-8"?>
<abapsource:syntaxConfigurations xmlns:abapsource="http://www.sap.com/adt/abapsource">
  <abapsource:syntaxConfiguration>
    <abapsource:language>
      <abapsource:version>X</abapsource:version>
      <abapsource:description>Standard ABAP</abapsource:description>
      <atom:link href="/sap/bc/adt/abapsource/parsers/rnd/grammar" rel="http://www.sap.com/adt/relations/abapsource/parser" type="text/plain" title="Standard ABAP" etag="757" xmlns:atom="http://www.w3.org/2005/Atom"/>
    </abapsource:language>
  </abapsource:syntaxConfiguration>
</abapsource:syntaxConfigurations>`;

    const emptyComponentsFeed = `<?xml version="1.0" encoding="utf-8"?>
<atom:feed xmlns:atom="http://www.w3.org/2005/Atom">
  <atom:title>Installed Components</atom:title>
</atom:feed>`;

    function mockProbeClientWithSyntaxConfigs(options: {
      componentsBody: string;
      syntaxConfigsBody?: string;
    }): AdtHttpClient {
      return {
        get: vi.fn().mockImplementation((url: string) => {
          if (url === '/sap/bc/adt/discovery') {
            return Promise.resolve({ statusCode: 200, body: discoveryXml });
          }
          if (url === '/sap/bc/adt/system/components') {
            return Promise.resolve({ statusCode: 200, body: options.componentsBody });
          }
          if (url === '/sap/bc/adt/abapsource/syntax/configurations') {
            return Promise.resolve({
              statusCode: 200,
              body: options.syntaxConfigsBody ?? syntaxConfigurationsXml,
            });
          }
          return Promise.resolve({ statusCode: 200, body: '' });
        }),
      } as unknown as AdtHttpClient;
    }

    it('falls back to syntax-configurations endpoint when components feed has no SAP_BASIS', async () => {
      const client = mockProbeClientWithSyntaxConfigs({ componentsBody: emptyComponentsFeed });
      const result = await probeFeatures(client, defaultConfig);

      expect(result.abapRelease).toBe('757');
      expect((client as any).get).toHaveBeenCalledWith(
        '/sap/bc/adt/abapsource/syntax/configurations',
        { Accept: 'application/vnd.sap.adt.syntaxconfigurations+xml' },
        { probe: true },
      );
    });

    it('skips syntax-configurations probe when components feed already yields a release', async () => {
      const client = mockProbeClientWithSyntaxConfigs({ componentsBody: componentsXml });
      const result = await probeFeatures(client, defaultConfig);

      expect(result.abapRelease).toBe('758'); // From componentsXml (SAP_BASIS 758)
      const calls = (client as any).get.mock.calls.map((args: unknown[]) => args[0]);
      expect(calls).not.toContain('/sap/bc/adt/abapsource/syntax/configurations');
    });

    it('leaves abapRelease undefined when both components and syntax-configurations are empty', async () => {
      const emptySyntaxConfigs = `<?xml version="1.0" encoding="utf-8"?>
<abapsource:syntaxConfigurations xmlns:abapsource="http://www.sap.com/adt/abapsource"/>`;
      const client = mockProbeClientWithSyntaxConfigs({
        componentsBody: emptyComponentsFeed,
        syntaxConfigsBody: emptySyntaxConfigs,
      });
      const result = await probeFeatures(client, defaultConfig);

      expect(result.abapRelease).toBeUndefined();
    });

    it('detectAbapRelease reads the release like the probe, without the other probes', async () => {
      const client = mockProbeClientWithSyntaxConfigs({ componentsBody: emptyComponentsFeed });
      expect(await detectAbapRelease(client)).toBe('757');
      const calls = (client as any).get.mock.calls.map((args: unknown[]) => args[0]);
      expect(calls).toEqual(['/sap/bc/adt/system/components', '/sap/bc/adt/abapsource/syntax/configurations']);

      expect(await detectAbapRelease(mockProbeClientWithSyntaxConfigs({ componentsBody: componentsXml }))).toBe('758');
    });

    it('detectAbapRelease leaves the release unknown when SAP refuses both reads', async () => {
      const client = {
        get: vi.fn().mockImplementation((url: string) => Promise.reject(new AdtApiError('Forbidden', 403, url))),
      } as unknown as AdtHttpClient;
      await expect(detectAbapRelease(client)).resolves.toBeUndefined();
    });
    it('carries the caller signal and deadline through both release reads', async () => {
      const client = mockProbeClientWithSyntaxConfigs({ componentsBody: emptyComponentsFeed });
      const request = { signal: new AbortController().signal, deadline: Date.now() + 5000 };
      expect(await detectAbapRelease(client, request)).toBe('757');
      for (const call of vi.mocked(client.get).mock.calls) expect(call[2]).toMatchObject({ ...request, probe: true });
    });
    it('does not retry release detection after caller cancellation', async () => {
      const controller = new AbortController();
      const get = vi.fn(async () => {
        controller.abort();
        throw new Error('cancelled');
      });
      const client = { get } as unknown as AdtHttpClient;
      expect(await detectAbapRelease(client, { signal: controller.signal })).toBeUndefined();
      expect(get).toHaveBeenCalledTimes(1);
      expect(await detectAbapRelease(client, { signal: controller.signal })).toBeUndefined();
      expect(get).toHaveBeenCalledTimes(1);
    });

    function makeComponentsXml(entries: Array<{ id: string; title: string }>): string {
      const items = entries
        .map(
          (e) =>
            `  <atom:entry>\n    <atom:id>${e.id}</atom:id>\n    <atom:title>${e.title}</atom:title>\n  </atom:entry>`,
        )
        .join('\n');
      return `<?xml version="1.0" encoding="utf-8"?>\n<atom:feed xmlns:atom="http://www.w3.org/2005/Atom">\n${items}\n</atom:feed>`;
    }

    function mockProbeClientHanaScenario(options: { componentsXml: string; hanaEndpoint404: boolean }): AdtHttpClient {
      return {
        get: vi.fn().mockImplementation((url: string) => {
          if (url === '/sap/bc/adt/discovery') {
            return Promise.resolve({ statusCode: 200, body: discoveryXml });
          }
          if (url === '/sap/bc/adt/system/components') {
            return Promise.resolve({ statusCode: 200, body: options.componentsXml });
          }
          if (url === '/sap/bc/adt/ddic/sysinfo/hanainfo') {
            if (options.hanaEndpoint404) {
              return Promise.reject(new AdtApiError('Not Found', 404, url));
            }
            return Promise.resolve({ statusCode: 200, body: '' });
          }
          return Promise.resolve({ statusCode: 200, body: '' });
        }),
      } as unknown as AdtHttpClient;
    }

    it('detects HANA via S4CORE component when hanainfo endpoint returns 404', async () => {
      const s4Components = makeComponentsXml([
        { id: 'SAP_BASIS', title: '758;SAPKB75801;0001;SAP Basis Component' },
        { id: 'S4CORE', title: '108;S4CORE108;0001;S/4HANA Core' },
      ]);
      const client = mockProbeClientHanaScenario({ componentsXml: s4Components, hanaEndpoint404: true });
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(true);
    });

    it('infers HANA from ABAP Environment identity with a missing endpoint, preserving explicit overrides', async () => {
      const componentsXml = makeComponentsXml([
        { id: 'SAP_BASIS', title: '920;SAPK-92004INSAPBASIS;0004;SAP Basis Component' },
        { id: 'SAP_CLOUD', title: '920;SAPK-92004INSAPCLOUD;0004;SAP Cloud Component' },
      ]);
      const client = mockProbeClientHanaScenario({ componentsXml, hanaEndpoint404: true });
      const inferred = await probeFeatures(client, defaultConfig);
      expect(inferred.hana.available).toBe(true);
      expect(inferred.hana.message).toContain('inferred from installed components');
      expect((await probeFeatures(client, { ...defaultConfig, hana: 'off' })).hana.available).toBe(false);
      expect((await probeFeatures(client, { ...defaultConfig, hana: 'on' })).hana.available).toBe(true);
    });

    it.each([401, 403])(
      'preserves hanainfo %s diagnostics when components independently prove HANA',
      async (status) => {
        const client = mockProbeClientHanaScenario({
          componentsXml: makeComponentsXml([
            { id: 'SAP_BASIS', title: '920;SAPK-92004INSAPBASIS;0004;SAP Basis Component' },
            { id: 'SAP_CLOUD', title: '920;SAPK-92004INSAPCLOUD;0004;SAP Cloud Component' },
          ]),
          hanaEndpoint404: true,
        });
        const get = client.get.bind(client);
        client.get = vi.fn((...args: Parameters<AdtHttpClient['get']>) =>
          args[0].endsWith('/hanainfo') ? Promise.reject(new AdtApiError('Denied', status, args[0])) : get(...args),
        );
        const result = await probeFeatures(client, defaultConfig);
        expect(result.hana.available).toBe(true);
        expect(result.hana.message).toContain(String(status));
        expect(result.hana.message).not.toContain('endpoint absent');
      },
    );

    it('detects HANA via S4FND on S/4HANA 2021+ when hanainfo endpoint returns 404', async () => {
      // S/4HANA 2021+ ships S4FND instead of S4CORE — this was the scenario that originally
      // produced a false negative on the reporter's test system.
      const s4Components = makeComponentsXml([
        { id: 'SAP_BASIS', title: '758;SAPKB75801;0001;SAP Basis Component' },
        { id: 'S4FND', title: '108;S4FND108;0001;S/4HANA Foundation' },
        { id: 'MDG_FND', title: '808;MDGFND808;0001;S/4HANA MDG Foundation' },
      ]);
      const client = mockProbeClientHanaScenario({ componentsXml: s4Components, hanaEndpoint404: true });
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(true);
    });

    it('reports HANA unavailable when hanainfo 404 and no HANA components', async () => {
      const nonHanaComponents = makeComponentsXml([
        { id: 'SAP_BASIS', title: '758;SAPKB75801;0001;SAP Basis Component' },
        { id: 'SAP_ABA', title: '758;SAPK-75801INSAPABA;0001;SAP Application Basis' },
      ]);
      const client = mockProbeClientHanaScenario({ componentsXml: nonHanaComponents, hanaEndpoint404: true });
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
    });

    // ─── HTTP status classification (regression for the 401-as-available bug) ──

    function mockProbeClientStatus(hanainfoStatus: number): AdtHttpClient {
      return {
        get: vi.fn().mockImplementation((url: string) => {
          if (url === '/sap/bc/adt/discovery') return Promise.resolve({ statusCode: 200, body: discoveryXml });
          if (url === '/sap/bc/adt/system/components') {
            return Promise.resolve({
              statusCode: 200,
              body: makeComponentsXml([{ id: 'SAP_BASIS', title: '750;SAPKB75002;0002;SAP Basis Component' }]),
            });
          }
          if (url === '/sap/bc/adt/ddic/sysinfo/hanainfo') {
            if (hanainfoStatus >= 400) {
              return Promise.reject(new AdtApiError(`HTTP ${hanainfoStatus}`, hanainfoStatus, url));
            }
            return Promise.resolve({ statusCode: hanainfoStatus, body: '' });
          }
          // Other probes: return success so we can isolate the hana-status assertion.
          return Promise.resolve({ statusCode: 200, body: '' });
        }),
      } as unknown as AdtHttpClient;
    }

    it('classifies hanainfo 401 as unavailable (regression: was incorrectly true)', async () => {
      const client = mockProbeClientStatus(401);
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
      expect(result.hana.message).toMatch(/auth failure \(401\)/);
    });

    it('classifies hanainfo 403 as unavailable (user lacks authorization)', async () => {
      const client = mockProbeClientStatus(403);
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
      expect(result.hana.message).toMatch(/forbidden \(403\)/);
    });

    it('classifies hanainfo 404 as unavailable (endpoint not registered)', async () => {
      const client = mockProbeClientStatus(404);
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
      expect(result.hana.message).toMatch(/endpoint not found \(404\)|not available/);
    });

    it('classifies hanainfo 400 as available (endpoint exists, request shape rejected)', async () => {
      const client = mockProbeClientStatus(400);
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(true);
    });

    it('classifies hanainfo 500 as available (endpoint exists, server error)', async () => {
      const client = mockProbeClientStatus(500);
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(true);
    });

    it('treats network error (no AdtApiError) as unavailable', async () => {
      const client = {
        get: vi.fn().mockImplementation((url: string) => {
          if (url === '/sap/bc/adt/discovery') return Promise.resolve({ statusCode: 200, body: discoveryXml });
          if (url === '/sap/bc/adt/system/components') {
            return Promise.resolve({
              statusCode: 200,
              body: makeComponentsXml([{ id: 'SAP_BASIS', title: '750;SAPKB75002;0002;SAP Basis Component' }]),
            });
          }
          if (url === '/sap/bc/adt/ddic/sysinfo/hanainfo') return Promise.reject(new Error('ECONNRESET'));
          return Promise.resolve({ statusCode: 200, body: '' });
        }),
      } as unknown as AdtHttpClient;
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
      expect(result.hana.message).toMatch(/network error|not available/);
    });

    it('surfaces inferred-from-components reason when fallback overrides 404', async () => {
      const s4Components = makeComponentsXml([
        { id: 'SAP_BASIS', title: '758;SAPKB75801;0001;SAP Basis Component' },
        { id: 'S4FND', title: '108;S4FND108;0001;S/4HANA Foundation' },
      ]);
      const client = mockProbeClientHanaScenario({ componentsXml: s4Components, hanaEndpoint404: true });
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(true);
      expect(result.hana.message).toMatch(/inferred from installed components/);
    });

    // ─── Discovery-based HANA fallback ────────────────────────────────

    const nhiDiscoveryXml = `<?xml version="1.0" encoding="utf-8"?>
<app:service xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom">
  <app:workspace>
    <atom:title>HANA-Integration</atom:title>
    <app:collection href="/sap/bc/adt/nhi/repositories">
      <atom:title>NHI Repositories</atom:title>
      <app:accept>application/vnd.sap.adt.nhi.repositories+xml</app:accept>
    </app:collection>
    <app:collection href="/sap/bc/adt/nhi/configurations">
      <atom:title>NHI Configurations</atom:title>
    </app:collection>
  </app:workspace>
</app:service>`;

    const emptyComponentsXml = `<?xml version="1.0" encoding="utf-8"?>
<atom:feed xmlns:atom="http://www.w3.org/2005/Atom"/>`;

    function mockProbeClientDiscoveryScenario(options: {
      componentsXml: string;
      discoveryXml: string;
      hanaEndpoint404: boolean;
    }): AdtHttpClient {
      return {
        get: vi.fn().mockImplementation((url: string) => {
          if (url === '/sap/bc/adt/discovery') {
            return Promise.resolve({ statusCode: 200, body: options.discoveryXml });
          }
          if (url === '/sap/bc/adt/system/components') {
            return Promise.resolve({ statusCode: 200, body: options.componentsXml });
          }
          if (url === '/sap/bc/adt/ddic/sysinfo/hanainfo') {
            if (options.hanaEndpoint404) {
              return Promise.reject(new AdtApiError('Not Found', 404, url));
            }
            return Promise.resolve({ statusCode: 200, body: '' });
          }
          return Promise.resolve({ statusCode: 200, body: '' });
        }),
      } as unknown as AdtHttpClient;
    }

    it('does not infer HANA from NHI when components are empty and hanainfo is missing', async () => {
      const client = mockProbeClientDiscoveryScenario({
        componentsXml: emptyComponentsXml,
        discoveryXml: nhiDiscoveryXml,
        hanaEndpoint404: true,
      });
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
      expect(result.hana.message).toMatch(/not confirmed/);
      expect(result.hana.message).toMatch(/404/);
      expect(result.hana.message).toMatch(/NHI.*does not identify the database/);
    });

    it.each(['auto', 'on', 'off'] as const)('keeps %s mode honest on a non-HANA 750 system with NHI', async (hana) => {
      const client = mockProbeClientDiscoveryScenario({
        componentsXml: makeComponentsXml([
          { id: 'SAP_BASIS', title: '750;SAPK-75002INSAPBASIS;0002;SAP Basis Component' },
          { id: 'SAP_BW', title: '750;SAPK-75002INSAPBW;0002;SAP Business Warehouse' },
        ]),
        discoveryXml: nhiDiscoveryXml,
        hanaEndpoint404: true,
      });
      const result = await probeFeatures(client, { ...defaultConfig, hana });
      expect(result.hana.available).toBe(hana === 'on');
      expect(result.hana.mode).toBe(hana);
      if (hana === 'auto') expect(result.hana.message).toContain('not confirmed');
      expect(result.abapRelease).toBe('750');
      expect(result.discoveryMap?.has('/sap/bc/adt/nhi/repositories')).toBe(true);
    });

    it('reports HANA unavailable when all three signals are absent', async () => {
      const client = mockProbeClientDiscoveryScenario({
        componentsXml: emptyComponentsXml,
        discoveryXml: discoveryXml, // standard fixture — no NHI
        hanaEndpoint404: true,
      });
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
    });

    it.each([401, 403])('does not override a hanainfo %s with NHI discovery', async (status) => {
      const client = {
        get: vi.fn().mockImplementation((url: string) => {
          if (url === '/sap/bc/adt/discovery') return Promise.resolve({ statusCode: 200, body: nhiDiscoveryXml });
          if (url === '/sap/bc/adt/system/components') {
            return Promise.resolve({ statusCode: 200, body: emptyComponentsXml });
          }
          if (url === '/sap/bc/adt/ddic/sysinfo/hanainfo') {
            return Promise.reject(new AdtApiError('Unauthorized', status, url));
          }
          return Promise.resolve({ statusCode: 200, body: '' });
        }),
      } as unknown as AdtHttpClient;
      const result = await probeFeatures(client, defaultConfig);
      expect(result.hana.available).toBe(false);
      expect(result.hana.message).toContain(String(status));
      expect(result.hana.message).toMatch(/not confirmed/);
      expect(result.hana.message).toMatch(/NHI.*does not identify the database/);
    });
  });

  // ─── classifyFeatureProbeStatus ────────────────────────────────────

  describe('classifyFeatureProbeStatus', () => {
    it('returns available=true on 2xx', () => {
      expect(classifyFeatureProbeStatus('hana', 200)).toEqual({ id: 'hana', available: true });
      expect(classifyFeatureProbeStatus('rap', 204)).toEqual({ id: 'rap', available: true });
    });

    it('returns available=false with auth-failure reason on 401', () => {
      const r = classifyFeatureProbeStatus('hana', 401);
      expect(r.available).toBe(false);
      expect(r.reason).toMatch(/auth failure \(401\)/);
    });

    it('returns available=false with forbidden reason on 403', () => {
      const r = classifyFeatureProbeStatus('abapGit', 403);
      expect(r.available).toBe(false);
      expect(r.reason).toMatch(/forbidden \(403\)/);
    });

    it('returns available=false with not-found reason on 404', () => {
      const r = classifyFeatureProbeStatus('abapGit', 404);
      expect(r.available).toBe(false);
      expect(r.reason).toMatch(/endpoint not found \(404\)/);
    });

    it.each([502, 503, 504])('leaves HTTP %i inconclusive instead of advertising availability', (status) => {
      expect(classifyFeatureProbeStatus('rap', status)).toEqual({
        id: 'rap',
        available: false,
        reason: expect.stringMatching(new RegExp(`\\(${status}\\).*cannot determine availability`)),
      });
    });

    it('returns available=true on 400 / 405 / 500 (endpoint exists, request rejected)', () => {
      // 400 = e.g. /ddic/ddl/sources without query params; 405 = wrong method;
      // 500 = backend error from a registered endpoint. All three confirm endpoint presence.
      expect(classifyFeatureProbeStatus('rap', 400).available).toBe(true);
      expect(classifyFeatureProbeStatus('hana', 405).available).toBe(true);
      expect(classifyFeatureProbeStatus('hana', 500).available).toBe(true);
    });
  });

  // ─── probeTextSearch ───────────────────────────────────────────────

  describe('probeTextSearch', () => {
    function mockClient(statusCode: number): AdtHttpClient {
      return { get: vi.fn().mockResolvedValue({ statusCode, body: '' }) } as unknown as AdtHttpClient;
    }

    function mockClientThrows(statusCode: number, responseBody?: string): AdtHttpClient {
      return { get: vi.fn().mockRejectedValue({ statusCode, responseBody }) } as unknown as AdtHttpClient;
    }

    function mockClientNetworkError(): AdtHttpClient {
      return { get: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) } as unknown as AdtHttpClient;
    }

    it('returns available=true for 200 response', async () => {
      const result = await probeTextSearch(mockClient(200));
      expect(result.available).toBe(true);
      expect(result.reason).toBeUndefined();
    });

    it('probes the support sub-resource instead of running a real search', async () => {
      const client = mockClient(200);
      await probeTextSearch(client);
      // `db` is part of the advertised support template; an empty value selects source search.
      expect(client.get).toHaveBeenCalledWith(
        '/sap/bc/adt/repository/informationsystem/textsearch/support?db=',
        undefined,
        { probe: true },
      );
    });

    it('returns auth error for thrown 401', async () => {
      const result = await probeTextSearch(mockClientThrows(401));
      expect(result.available).toBe(false);
      expect(result.reason).toContain('authorization');
      expect(result.reason).toContain('S_ADT_RES');
    });

    it('returns auth error for thrown 403', async () => {
      const result = await probeTextSearch(mockClientThrows(403));
      expect(result.available).toBe(false);
      expect(result.reason).toContain('authorization');
    });

    it('reports SAP SADT_REST 020 as backend-unsupported rather than an authorization failure', async () => {
      const responseBody = `<?xml version="1.0" encoding="utf-8"?>
<exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">
  <exc:localizedMessage>The action is not supported</exc:localizedMessage>
  <exc:properties>
    <exc:entry key="T100KEY-ID">SADT_REST</exc:entry>
    <exc:entry key="T100KEY-NO">020</exc:entry>
  </exc:properties>
</exc:exception>`;
      const result = await probeTextSearch(mockClientThrows(403, responseBody));
      expect(result.available).toBe(false);
      expect(result.reason).toContain('not supported by this SAP backend');
      expect(result.reason).not.toContain('authorization');
      expect(result.reason).not.toContain('S_ADT_RES');
    });

    it('reports an unmapped endpoint for thrown 404 without blaming SICF outright', async () => {
      const result = await probeTextSearch(mockClientThrows(404));
      expect(result.available).toBe(false);
      expect(result.reason).toContain('textsearch');
      expect(result.reason).toContain('discovery');
      // 404 is ADT's generic reply for any unmapped URI, so the hint must not
      // assert an inactive ICF node as the cause.
      expect(result.reason).not.toMatch(/not activated/i);
    });

    it('returns framework error for thrown 500', async () => {
      const result = await probeTextSearch(mockClientThrows(500));
      expect(result.available).toBe(false);
      expect(result.reason).toContain('BC-DWB-AIE');
    });

    it('returns not-implemented for thrown 501', async () => {
      const result = await probeTextSearch(mockClientThrows(501));
      expect(result.available).toBe(false);
      expect(result.reason).toContain('SAP_BASIS');
      expect(result.reason).toContain('7.51');
    });

    it('returns generic message for unexpected thrown status codes', async () => {
      const result = await probeTextSearch(mockClientThrows(502));
      expect(result.available).toBe(false);
      expect(result.reason).toContain('HTTP 502');
    });

    it('returns network error for generic errors', async () => {
      const result = await probeTextSearch(mockClientNetworkError());
      expect(result.available).toBe(false);
      expect(result.reason).toContain('Network error');
    });
  });

  // ─── probeAuthorization ─────────────────────────────────────────────

  describe('probeAuthorization', () => {
    function mockClientByUrl(urlMap: Record<string, number | 'throw' | 'network-error'>): AdtHttpClient {
      const getFn = vi.fn().mockImplementation((url: string) => {
        for (const [pattern, result] of Object.entries(urlMap)) {
          if (url.includes(pattern)) {
            if (result === 'network-error') {
              return Promise.reject(new Error('ECONNREFUSED'));
            }
            if (result === 'throw') {
              return Promise.reject({ statusCode: 403 });
            }
            if (typeof result === 'number' && result >= 400) {
              return Promise.reject({ statusCode: result });
            }
            return Promise.resolve({ statusCode: result, body: '' });
          }
        }
        return Promise.resolve({ statusCode: 200, body: '' });
      });
      return { get: getFn } as unknown as AdtHttpClient;
    }

    it('returns both available when search and transport succeed', async () => {
      const client = mockClientByUrl({
        quickSearch: 200,
        transportrequests: 200,
      });
      const result = await probeAuthorization(client);
      expect(result.searchAccess).toBe(true);
      expect(result.searchReason).toBeUndefined();
      expect(result.transportAccess).toBe(true);
      expect(result.transportReason).toBeUndefined();
    });

    it('reports search access denied on 403', async () => {
      const client = mockClientByUrl({
        quickSearch: 403,
        transportrequests: 200,
      });
      const result = await probeAuthorization(client);
      expect(result.searchAccess).toBe(false);
      expect(result.searchReason).toContain('S_ADT_RES');
      expect(result.transportAccess).toBe(true);
    });

    it('reports transport access denied on 403', async () => {
      const client = mockClientByUrl({
        quickSearch: 200,
        transportrequests: 403,
      });
      const result = await probeAuthorization(client);
      expect(result.searchAccess).toBe(true);
      expect(result.transportAccess).toBe(false);
      expect(result.transportReason).toContain('S_TRANSPRT');
    });

    it('reports both denied when both return 401', async () => {
      const client = mockClientByUrl({
        quickSearch: 401,
        transportrequests: 401,
      });
      const result = await probeAuthorization(client);
      expect(result.searchAccess).toBe(false);
      expect(result.searchReason).toContain('authorization');
      expect(result.transportAccess).toBe(false);
      expect(result.transportReason).toContain('authorization');
    });

    it('handles 404 (ICF service not activated)', async () => {
      const client = mockClientByUrl({
        quickSearch: 404,
        transportrequests: 404,
      });
      const result = await probeAuthorization(client);
      expect(result.searchAccess).toBe(false);
      expect(result.searchReason).toContain('SICF');
      expect(result.transportAccess).toBe(false);
      expect(result.transportReason).toContain('SICF');
    });

    it('handles network errors gracefully', async () => {
      const client = mockClientByUrl({
        quickSearch: 'network-error',
        transportrequests: 'network-error',
      });
      const result = await probeAuthorization(client);
      expect(result.searchAccess).toBe(false);
      expect(result.searchReason).toContain('Network error');
      expect(result.transportAccess).toBe(false);
      expect(result.transportReason).toContain('Network error');
    });

    // undici shape: `fetch failed` whose own cause carries the code; its text names the host.
    const fetchFailed = (code: string) =>
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('unable to verify the first certificate for sap.example'), { code }),
      });

    it.each([
      [
        'TLS code',
        new AdtNetworkError('fetch failed', fetchFailed('UNABLE_TO_VERIFY_LEAF_SIGNATURE')),
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      ],
      ['timeout', new AdtNetworkError('timed out', Object.assign(new Error('t'), { name: 'TimeoutError' })), 'timeout'],
    ])('names the cause of a network failure (%s) without host text', async (_label, err, expected) => {
      const client = { get: vi.fn().mockRejectedValue(err) } as unknown as AdtHttpClient;
      const result = await probeAuthorization(client);
      for (const reason of [result.searchReason, result.transportReason]) {
        expect(reason).toContain(`(${expected})`);
        expect(reason).not.toContain('sap.example');
      }
      expect((await probeTextSearch(client)).reason).toContain(`(${expected})`);
    });
  });

  // ─── classifyAuthProbeError ─────────────────────────────────────────

  describe('classifyAuthProbeError', () => {
    it('classifies 403 for search probe', () => {
      const result = classifyAuthProbeError(403, 'search');
      expect(result.available).toBe(false);
      expect(result.reason).toContain('S_ADT_RES');
    });

    it('classifies 401 for search probe', () => {
      const result = classifyAuthProbeError(401, 'search');
      expect(result.available).toBe(false);
      expect(result.reason).toContain('S_ADT_RES');
    });

    it('classifies 403 for transport probe', () => {
      const result = classifyAuthProbeError(403, 'transport');
      expect(result.available).toBe(false);
      expect(result.reason).toContain('S_TRANSPRT');
    });

    it('classifies 404 as SICF not activated', () => {
      const result = classifyAuthProbeError(404, 'search');
      expect(result.available).toBe(false);
      expect(result.reason).toContain('SICF');
    });

    it('classifies unexpected status codes', () => {
      const result = classifyAuthProbeError(500, 'transport');
      expect(result.available).toBe(false);
      expect(result.reason).toContain('HTTP 500');
    });
  });
});
