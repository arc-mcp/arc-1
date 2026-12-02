import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enforceRepoPackageAllowed } from '../../../src/adt/abapgit.js';
import type { AdtClient } from '../../../src/adt/client.js';
import type { PackageHierarchyResolver } from '../../../src/adt/package-hierarchy.js';
import {
  checkGit,
  checkOperation,
  checkPackage,
  checkTransport,
  decidePackageAllowed,
  deriveUserSafety,
  deriveUserSafetyFromProfile,
  isOperationAllowed,
  OperationType,
  type SafetyConfig,
  unrestrictedSafetyConfig,
} from '../../../src/adt/safety.js';
import { enforceAllowedPackageForObjectUrl } from '../../../src/handlers/write-helpers.js';
import { resolveConfig, validateConfig } from '../../../src/server/config.js';
import { createServer } from '../../../src/server/server.js';
import { DEFAULT_CONFIG, type ServerConfig } from '../../../src/server/types.js';
import { applyUserPackageGrant, parseUserPackageGrant } from '../../../src/server/user-package-authorization.js';

// ZROOT ─ ZFI_CORE, ZFI_LEGACY, ZMM_CORE ; /NSP/ROOT ─ /NSP/CHILD ; ZFI_OUTSIDE and /NSP/OTHER have no parent.
const parents: Record<string, string | undefined> = {
  ZFI_CORE: 'ZROOT',
  ZFI_LEGACY: 'ZROOT',
  ZMM_CORE: 'ZROOT',
  '/NSP/CHILD': '/NSP/ROOT',
};
const resolver: PackageHierarchyResolver = {
  async isDescendantOrSelf(root, pkg) {
    for (let p: string | undefined = pkg.toUpperCase(); p; p = parents[p]) if (p === root.toUpperCase()) return true;
    return false;
  },
  invalidate() {},
};
const server = (allowedPackages: string[]): SafetyConfig => ({ ...unrestrictedSafetyConfig(), allowedPackages });
const auth = (values: unknown, status = 'valid') => ({
  extra: { xsuaaUserAttributes: { arc1_packages: values }, xsuaaUserAttributeStatus: { arc1_packages: status } },
});
const allowed = (cfg: SafetyConfig, pkg: string) =>
  checkPackage(cfg, pkg, resolver).then(
    () => true,
    () => false,
  );
const missingGrant = { ...server(['*']), userAllowedPackages: [] };

describe('per-user package list: two-list runtime check', () => {
  const cfg = { ...server(['ZROOT/**', '$TMP']), userAllowedPackages: ['ZFI*'] };

  it('a static intersection would turn server ZROOT/** plus user ZFI* into deny-all', () => {
    const merged = deriveUserSafetyFromProfile(server(['ZROOT/**']), { allowedPackages: ['ZFI*'] });
    expect(decidePackageAllowed(merged, 'ZFI_CORE')).toBe('denied');
  });

  it('allows only packages matching both lists', async () => {
    expect(await allowed(cfg, 'ZFI_CORE')).toBe(true);
    expect(await allowed(cfg, 'ZMM_CORE')).toBe(false);
    expect(await allowed(cfg, 'ZFI_OUTSIDE')).toBe(false);
    expect(await allowed(cfg, '$TMP')).toBe(false);
  });

  it('never widens: a user list broader than the ceiling changes nothing', async () => {
    const wide = { ...server(['$TMP']), userAllowedPackages: ['Z*', '$TMP'] };
    expect(await allowed(wide, 'ZFI_CORE')).toBe(false);
    expect(await allowed(wide, '$TMP')).toBe(true);
  });

  it('resolves a user subtree rule under a server prefix rule through the hierarchy', async () => {
    const mixed = { ...server(['Z*']), userAllowedPackages: ['ZROOT/**'] };
    expect(await allowed(mixed, 'ZMM_CORE')).toBe(true);
    expect(await allowed(mixed, 'ZFI_OUTSIDE')).toBe(false);
  });

  it('an unrestricted server list ([]) does not disable the user list', async () => {
    const open = { ...server([]), userAllowedPackages: ['ZFI_CORE'] };
    expect(await allowed(open, 'ZMM_CORE')).toBe(false);
    expect(decidePackageAllowed(open, 'ZMM_CORE')).toBe('denied');
    expect(await allowed(open, 'ZFI_CORE')).toBe(true);
  });

  it('handles namespaced exact and subtree entries', async () => {
    const ns = { ...server(['/NSP/ROOT/**', '/NSP/OTHER']), userAllowedPackages: ['/NSP/ROOT/**'] };
    expect(await allowed(ns, '/NSP/CHILD')).toBe(true);
    expect(await allowed(ns, '/NSP/OTHER')).toBe(false);
    const exact = { ...server(['/NSP/ROOT/**']), userAllowedPackages: ['/NSP/ROOT'] };
    expect(await allowed(exact, '/NSP/ROOT')).toBe(true);
    expect(await allowed(exact, '/NSP/CHILD')).toBe(false);
  });

  it('names the per-user grant, not the server configuration, when only the user list refuses', async () => {
    await expect(checkPackage(cfg, 'ZMM_CORE', resolver)).rejects.toThrow(
      "Operations on package 'ZMM_CORE' are blocked by your per-user package grant (arc1_packages) (allowed: [ZFI*])",
    );
    await expect(checkPackage(cfg, 'ZMM_CORE', resolver)).rejects.not.toThrow(/safety configuration/);
    await expect(checkPackage(cfg, 'ZFI_OUTSIDE', resolver)).rejects.not.toThrow(/arc1_packages/);
  });

  it('does not blame the grant when the hierarchy lookup for a user subtree rule fails', async () => {
    const failing: PackageHierarchyResolver = {
      isDescendantOrSelf: async () => Promise.reject(new Error('network down')),
      invalidate() {},
    };
    const mixed = { ...server(['Z*']), userAllowedPackages: ['ZROOT/**'] };
    const refusal = checkPackage(mixed, 'ZMM_CORE', failing);
    await expect(refusal).rejects.toThrow(/hierarchy resolution failed \(ZROOT\/\*\*: network down\)/);
    await expect(refusal).rejects.not.toThrow(/administrator|arc1_packages/);
  });

  it('survives the per-request scope derivation, also for admin', () => {
    expect(deriveUserSafety(cfg, ['write']).userAllowedPackages).toEqual(['ZFI*']);
    expect(deriveUserSafety(cfg, ['admin']).userAllowedPackages).toEqual(['ZFI*']);
  });
});

describe('per-user package list: missing or malformed grant', () => {
  it('blocks every mutation with its own reason and keeps reads', async () => {
    expect(isOperationAllowed(missingGrant, OperationType.Read)).toBe(true);
    for (const op of [OperationType.Create, OperationType.Update, OperationType.Activate, OperationType.Transport]) {
      expect(isOperationAllowed(missingGrant, op)).toBe(false);
    }
    const reason = /arc1_packages\) is missing or malformed/;
    expect(() => checkOperation(missingGrant, OperationType.Create, 'CreateObject')).toThrow(reason);
    expect(() => checkOperation(missingGrant, OperationType.Create, 'CreateObject')).not.toThrow(/allowWrites=false/);
    expect(() => checkTransport(missingGrant, 'A4HK900001', 'ReleaseTransport', true)).toThrow(reason);
    expect(() => checkTransport(missingGrant, 'A4HK900001', 'GetTransport', false)).not.toThrow();
    expect(() => checkGit(missingGrant, 'pull')).toThrow(reason);
    expect(() => checkGit(missingGrant, 'list', false)).not.toThrow();
    await expect(checkPackage(missingGrant, '$TMP', resolver)).rejects.toThrow(reason);
  });

  it('keeps the server reason when the server itself blocks writes', () => {
    const off = { ...missingGrant, allowWrites: false };
    expect(() => checkOperation(off, OperationType.Create, 'CreateObject')).toThrow(/allowWrites=false/);
  });
});

describe('per-user package list: object-URL and abapGit gates', () => {
  const fakeClient = (safety: SafetyConfig, pkg: string) =>
    ({
      safety,
      resolveObjectPackage: vi.fn(async () => pkg),
      getPackageHierarchyResolver: () => resolver,
    }) as unknown as AdtClient;

  it('resolves the real package even when the server list is unrestricted', async () => {
    const client = fakeClient({ ...server([]), userAllowedPackages: ['ZFI*'] }, 'ZMM_CORE');
    await expect(
      enforceAllowedPackageForObjectUrl(client, '/sap/bc/adt/programs/programs/zx', 'Update'),
    ).rejects.toThrow(/per-user package grant/);
    expect(client.resolveObjectPackage).toHaveBeenCalledOnce();
  });

  it('an exact user grant does not authorize a repo whose pull can create subpackages', async () => {
    const cfg = { ...server(['ZROOT/**']), userAllowedPackages: ['ZROOT'] };
    await expect(enforceRepoPackageAllowed(cfg, 'ZROOT', resolver)).rejects.toThrow(/per-user package grant/);
    const subtree = { ...server(['ZROOT/**']), userAllowedPackages: ['ZROOT/**'] };
    await expect(enforceRepoPackageAllowed(subtree, 'ZROOT', resolver)).resolves.toBeUndefined();
  });

  it('a repo outside the user subtree is refused in the words of the package gate', async () => {
    const cfg = { ...server(['*']), userAllowedPackages: ['ZFI_CORE/**'] };
    const refusal = enforceRepoPackageAllowed(cfg, 'ZMM_CORE', resolver);
    await expect(refusal).rejects.toThrow(
      "Operations on package 'ZMM_CORE' are blocked by your per-user package grant (arc1_packages) (allowed: [ZFI_CORE/**])",
    );
    await expect(refusal).rejects.not.toThrow(/safety configuration/);
  });

  it('an unrestricted server list does not skip the user list; a missing grant refuses', async () => {
    const cfg = { ...server([]), userAllowedPackages: ['ZFI_CORE/**'] };
    await expect(enforceRepoPackageAllowed(cfg, 'ZMM_CORE', resolver)).rejects.toThrow();
    await expect(enforceRepoPackageAllowed(missingGrant, 'ZFI_CORE', resolver)).rejects.toThrow(/missing or malformed/);
  });
});

describe('per-user package list: attribute parsing is fail-closed', () => {
  it('accepts the SAP_ALLOWED_PACKAGES syntax, uppercased and deduplicated across roles', () => {
    expect(parseUserPackageGrant(auth(['zmig/**', 'ZFI*', ' $TMP ', '/nsp/pkg', 'ZFI*', '/NSP/ROOT/**']))).toEqual({
      status: 'valid',
      packages: ['$TMP', '/NSP/PKG', '/NSP/ROOT/**', 'ZFI*', 'ZMIG/**'],
    });
    // TDEVC also holds hyphens and namespace-only names.
    expect(parseUserPackageGrant(auth(['Z-FOO/**', '/NSP/*']))).toEqual({
      status: 'valid',
      packages: ['/NSP/*', 'Z-FOO/**'],
    });
  });

  it('treats * as no narrowing only when every other value is well-formed', () => {
    expect(parseUserPackageGrant(auth(['ZFI*', '*'])).status).toBe('all');
    expect(parseUserPackageGrant(auth(['*', 'ZFI*,ZMM*'])).status).toBe('malformed');
  });

  it.each([
    [['ZFI*,ZMM*']],
    [['/**']],
    [['**']],
    [['Z**']],
    [['Z*X']],
    [['ZA_PACKAGE_NAME_LONGER_THAN_30_CHARS/**']],
    [['ZÄ']],
    [['']],
    [[]],
    [[42]],
    ['ZFI*'],
  ])('rejects %j', (values) => expect(parseUserPackageGrant(auth(values)).status).toBe('malformed'));

  it('rejects more than 256 values', () => {
    expect(parseUserPackageGrant(auth(Array.from({ length: 257 }, (_, i) => `Z${i}`))).status).toBe('malformed');
  });

  it.each(['invalid', 'limit_exceeded'])('rejects the verifier status %s even with values', (status) => {
    expect(parseUserPackageGrant(auth(['ZFI*'], status)).status).toBe('malformed');
  });

  it('reads API-key, OIDC and client-credentials identities as missing', () => {
    expect(parseUserPackageGrant(auth(undefined, 'missing')).status).toBe('missing');
    expect(parseUserPackageGrant({ extra: {} }).status).toBe('missing');
    expect(parseUserPackageGrant({ extra: { sub: 'x', iss: 'y', arc1_packages: ['*'] } }).status).toBe('missing');
    // Values without the verifier's status are not claims.
    expect(parseUserPackageGrant({ extra: { xsuaaUserAttributes: { arc1_packages: ['*'] } } }).status).toBe('missing');
  });

  it('narrows a valid grant, leaves the ceiling for *, and refuses mutations otherwise', async () => {
    expect(await allowed(applyUserPackageGrant(server(['Z*']), auth(['ZFI*'])), 'ZMM_CORE')).toBe(false);
    expect(applyUserPackageGrant(server(['Z*']), auth(['*']))).toEqual(server(['Z*']));
    for (const info of [auth(undefined, 'missing'), auth(['Z**'])]) {
      const safety = applyUserPackageGrant(server(['*']), info);
      expect(safety.allowWrites).toBe(true);
      expect(isOperationAllowed(safety, OperationType.Update)).toBe(false);
      expect(isOperationAllowed(safety, OperationType.Read)).toBe(true);
    }
  });
});

describe('ARC1_USER_PACKAGE_AUTHORIZATION configuration', () => {
  const savedEnv = { ...process.env };
  beforeEach(() => {
    for (const key of Object.keys(process.env)) {
      if (/^(SAP_|ARC1_|VCAP_)/.test(key)) delete process.env[key];
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env = { ...savedEnv };
    vi.restoreAllMocks();
  });

  it('defaults to standard', () => {
    const { config, sources } = resolveConfig([]);
    expect(config.userPackageAuthorization).toBe('standard');
    expect(sources.userPackageAuthorization).toBe('default');
  });

  it('reads the environment, lets the CLI flag win and rejects empty or unknown values', () => {
    process.env.SAP_TRANSPORT = 'http-streamable';
    process.env.SAP_XSUAA_AUTH = 'true';
    process.env.ARC1_USER_PACKAGE_AUTHORIZATION = ' xsuaa-attribute ';
    expect(resolveConfig([]).config.userPackageAuthorization).toBe('xsuaa-attribute');
    const cli = resolveConfig(['--user-package-authorization=standard']);
    expect(cli.config.userPackageAuthorization).toBe('standard');
    expect(cli.sources.userPackageAuthorization).toEqual({ flag: '--user-package-authorization' });
    for (const value of ['', 'legacy']) {
      process.env.ARC1_USER_PACKAGE_AUTHORIZATION = value;
      expect(() => resolveConfig([])).toThrow('must be standard or xsuaa-attribute');
    }
  });

  const base: ServerConfig = {
    ...DEFAULT_CONFIG,
    transport: 'http-streamable',
    xsuaaAuth: true,
    userPackageAuthorization: 'xsuaa-attribute',
  };

  it('requires XSUAA and a single target', () => {
    expect(() => validateConfig(base)).not.toThrow();
    expect(() => validateConfig({ ...base, xsuaaAuth: false })).toThrow('requires SAP_XSUAA_AUTH=true');
    expect(() => validateConfig({ ...base, multiTargetEndpoints: true })).toThrow('single-target only');
  });
});

describe('per-user package grant wiring in tools/call', () => {
  type Handler = (request: Record<string, unknown>, extra: { authInfo?: AuthInfo }) => Promise<Record<string, any>>;
  const callTool = (srv: Server, authInfo: AuthInfo) => {
    const handlers = (srv as unknown as { _requestHandlers: Map<string, Handler> })._requestHandlers;
    return handlers.get(CallToolRequestSchema.shape.method.value)!(
      {
        method: 'tools/call',
        params: {
          name: 'SAPWrite',
          arguments: { action: 'create', type: 'PROG', name: 'ZPKG_TEST', package: 'ZMM_CORE', source: 'REPORT x.' },
        },
      },
      { authInfo },
    );
  };
  const config = (mode: ServerConfig['userPackageAuthorization']): ServerConfig => ({
    ...DEFAULT_CONFIG,
    url: 'http://127.0.0.1:9',
    allowWrites: true,
    allowedPackages: ['Z*'],
    apiKeys: [{ key: 'plain-api-key', profile: 'admin' }],
    userPackageAuthorization: mode,
  });
  const xsuaaUser = (grant: ReturnType<typeof auth>): AuthInfo => ({
    token: 'header.payload.signature',
    clientId: 'xsuaa-client',
    scopes: ['read', 'write'],
    extra: { userName: 'DEV', ...grant.extra },
  });
  const text = (result: Record<string, any>) => String(result.content?.[0]?.text);

  it('narrows XSUAA users by their grant and refuses users without one', async () => {
    const srv = createServer(config('xsuaa-attribute'));
    expect(text(await callTool(srv, xsuaaUser(auth(['ZFI*']))))).toMatch(/per-user package grant/);
    expect(text(await callTool(srv, xsuaaUser(auth(undefined, 'missing'))))).toMatch(/missing or malformed/);
  });

  it('leaves API keys and the standard mode unchanged', async () => {
    const apiKey: AuthInfo = { token: 'plain-api-key', clientId: 'api-key:admin', scopes: ['admin'], extra: {} };
    expect(text(await callTool(createServer(config('xsuaa-attribute')), apiKey))).not.toMatch(/arc1_packages/);
    expect(text(await callTool(createServer(config('standard')), xsuaaUser(auth(['ZFI*']))))).not.toMatch(
      /arc1_packages/,
    );
  });
});
