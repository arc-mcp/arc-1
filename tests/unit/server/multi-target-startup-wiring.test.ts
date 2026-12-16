/** Exercise real startup orchestration, not only its exported authorization helpers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../../../src/server/config.js';
import { discoverDestinations } from '../../../src/server/destination-discovery.js';
import { DestinationRegistry } from '../../../src/server/destination-registry.js';
import { Logger } from '../../../src/server/logger.js';
import { createAndStartServer } from '../../../src/server/server.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

const boundary = vi.hoisted(() => ({
  list: vi.fn(),
  resolveSingle: vi.fn(),
  http: vi.fn(),
  xsuaa: vi.fn(),
}));
vi.mock('@arc-mcp/xsuaa-auth/btp', async (original) => ({
  ...(await original<typeof import('@arc-mcp/xsuaa-auth/btp')>()),
  parseVCAPServices: () => ({
    destinationUrl: 'https://dest.invalid',
    destinationClientId: 'test',
    destinationSecret: 'fixture',
    connectivityProxyHost: 'proxy.invalid',
    connectivityClientId: 'test',
  }),
  listDestinationsAtLevel: boundary.list,
  resolveBTPDestination: boundary.resolveSingle,
}));
vi.mock('@sap/xsenv', () => ({
  getServices: boundary.xsuaa,
}));
vi.mock('../../../src/server/http.js', () => ({ startHttpServer: boundary.http }));
vi.mock('../../../src/server/shutdown.js', () => ({ registerShutdownHandlers: vi.fn(), closeHttpServer: vi.fn() }));
vi.mock('../../../src/server/destination-discovery.js', async (original) => {
  const actual = await original<typeof import('../../../src/server/destination-discovery.js')>();
  return { ...actual, discoverDestinations: vi.fn(actual.discoverDestinations) };
});

const config = {
  ...DEFAULT_CONFIG,
  multiTargetEndpoints: true,
  transport: 'http-streamable' as const,
  xsuaaAuth: true,
  cacheMode: 'none' as const,
};

describe('target-authorization startup wiring', () => {
  beforeEach(() => {
    for (const key of ['SAP_BTP_DESTINATION', 'SAP_BTP_PP_DESTINATION', 'VCAP_SERVICES']) vi.stubEnv(key, '');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('No live network allowed');
      }),
    );
    for (const method of ['info', 'warn', 'error', 'emitAudit'] as const)
      vi.spyOn(Logger.prototype, method).mockImplementation(() => {});
    vi.mocked(discoverDestinations).mockClear();
    boundary.list.mockReset();
    boundary.resolveSingle.mockReset();
    boundary.http.mockReset();
    boundary.http.mockResolvedValue({});
    boundary.xsuaa.mockReset();
    boundary.xsuaa.mockReturnValue({
      uaa: {
        url: 'https://auth.invalid',
        clientid: 'fixture',
        clientsecret: 'fixture',
        xsappname: 'test',
        uaadomain: 'auth.invalid',
      },
    });
  });
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(['standard', 'xsuaa-attribute'] as const)(
    'passes %s through real discovery and registry into the HTTP bootstrap arguments',
    async (inputMode) => {
      const { multiTargetAuthorization } = parseArgs([
        '--multi-target-authorization',
        inputMode,
        '--multi-target-endpoints=true',
        '--transport=http-streamable',
        '--xsuaa-auth=true',
        '--cache=none',
      ]);
      expect(multiTargetAuthorization).toBe(inputMode);
      // Marker-missing candidates count only under the stricter enforced-mode bound.
      boundary.list.mockImplementation(async (_config, level) =>
        level === 'subaccount'
          ? Array.from({ length: 257 }, (_, i) => ({
              Name: `DEST_${i}`,
              originalProperties: { 'arc1.disabled': 'true' },
            }))
          : [],
      );
      const server = await createAndStartServer({ ...config, multiTargetAuthorization });
      try {
        expect(boundary.list).toHaveBeenCalledTimes(2);
        expect(discoverDestinations).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
          authorizationMode: multiTargetAuthorization,
        });
        const discovered = await vi.mocked(discoverDestinations).mock.results[0].value;
        // Unlike the final registry limit, this proves discovery itself bounds its snapshot.
        expect(discovered.subaccount).toHaveLength(multiTargetAuthorization === 'xsuaa-attribute' ? 0 : 257);
        expect(Logger.prototype.info).toHaveBeenCalledWith(expect.stringContaining('authorization'), {
          mode: multiTargetAuthorization,
        });
        if (multiTargetAuthorization === 'standard') {
          expect(Logger.prototype.info).toHaveBeenCalledWith(
            'Standard multi-target authorization: per-target grants are not enforced.',
            { mode: 'standard' },
          );
        }
        expect(boundary.resolveSingle).not.toHaveBeenCalled();
        expect(boundary.http).toHaveBeenCalledOnce();
        const [single, , , , routing] = boundary.http.mock.calls[0];
        expect(single).toBeUndefined();
        expect(routing.authorizationMode).toBe(multiTargetAuthorization);
        if (multiTargetAuthorization === 'xsuaa-attribute') {
          expect(routing.registry.failure?.code).toBe('TARGET_LIMIT_EXCEEDED');
          expect(routing.registry.arcRelatedAtLeast).toBe(257);
          expect(routing.registry.diagnostics).toEqual([]);
        } else {
          expect(routing.registry.available).toBe(true);
          expect(routing.registry.diagnostics).toHaveLength(257);
        }
      } finally {
        await server.close();
      }
    },
  );

  it('points admins to the invalid package rule without disclosing the destination allowlist (#1456)', async () => {
    const destination = {
      Name: 'TEST_PP',
      Type: 'HTTP',
      URL: 'http://dev.invalid',
      Authentication: 'PrincipalPropagation',
      ProxyType: 'OnPremise',
      originalProperties: {
        'sap-sysid': 'ZZZ',
        'sap-client': '100',
        'arc1.enabled': 'true',
        'arc1.allow_writes': 'true',
        'arc1.allowed_transports': 'ZZZ*',
        'arc1.allowed_packages': 'Z*,Y*,$TMP,/COMPANY/',
      },
    };
    boundary.list.mockImplementation(async (_config, level) => (level === 'subaccount' ? [destination] : []));
    const server = await createAndStartServer({ ...config, multiTargetAuthorization: 'xsuaa-attribute' });
    try {
      const { registry } = boundary.http.mock.calls[0][4];
      expect(registry.targets).toHaveLength(0);
      expect(registry.diagnostics[0]).toMatchObject({
        status: 'quarantined',
        code: 'INVALID_POLICY',
        message: expect.stringMatching(/arc1\.allowed_packages entry 4.*\/NS\/\*/),
      });
      expect(Logger.prototype.info).toHaveBeenCalledWith(
        'Multi-target registry loaded',
        expect.objectContaining({ quarantined: 1, hint: expect.stringContaining('SAPTargets') }),
      );
      expect(JSON.stringify([registry.diagnostics, vi.mocked(Logger.prototype.info).mock.calls])).not.toContain(
        'COMPANY',
      );
    } finally {
      await server.close();
    }
  });

  it.each(['standard', 'xsuaa-attribute'] as const)('retains %s options when discovery fails', async (mode) => {
    boundary.list.mockRejectedValue(new Error('fixture discovery unavailable'));
    const unavailable = vi.spyOn(DestinationRegistry, 'unavailable');
    const server = await createAndStartServer({ ...config, multiTargetAuthorization: mode });
    try {
      expect(unavailable).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code: 'REGISTRY_DISCOVERY_ERROR' }),
        { authorizationMode: mode },
      );
      const routing = boundary.http.mock.calls[0][4];
      expect(routing.registry.available).toBe(false);
      expect(routing.registry.countsComplete).toBe(mode === 'standard');
      expect(routing.authorizationMode).toBe(mode);
    } finally {
      await server.close();
    }
  });

  it.each(['SAP_BTP_DESTINATION', 'SAP_BTP_PP_DESTINATION'])('refuses %s before any destination API', async (name) => {
    vi.stubEnv(name, 'SINGLE_DESTINATION');
    await expect(createAndStartServer({ ...config, multiTargetAuthorization: 'xsuaa-attribute' })).rejects.toThrow(
      'multi-only',
    );
    expect(boundary.resolveSingle).not.toHaveBeenCalled();
    expect(boundary.list).not.toHaveBeenCalled();
    expect(boundary.http).not.toHaveBeenCalled();
    expect(boundary.xsuaa).not.toHaveBeenCalled();
  });

  it.each(['standard', 'xsuaa-attribute'] as const)(
    'refuses %s startup when the XSUAA binding fails, before discovery or listeners',
    async (multiTargetAuthorization) => {
      boundary.xsuaa.mockImplementation(() => {
        throw new Error('No XSUAA service binding');
      });
      await expect(createAndStartServer({ ...config, multiTargetAuthorization })).rejects.toThrow(
        'ARC1_MULTI_TARGET_ENDPOINTS=true requires a valid bound XSUAA service.',
      );
      expect(boundary.xsuaa).toHaveBeenCalledOnce();
      expect(discoverDestinations).not.toHaveBeenCalled();
      expect(boundary.resolveSingle).not.toHaveBeenCalled();
      expect(boundary.list).not.toHaveBeenCalled();
      expect(boundary.http).not.toHaveBeenCalled();
    },
  );
});
