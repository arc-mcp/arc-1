// SPIKE #1307 — proves the two-list design and the traps a real PR must cover.
import { describe, expect, it } from 'vitest';
import { enforceRepoPackageAllowed } from '../../../src/adt/abapgit.js';
import type { PackageHierarchyResolver } from '../../../src/adt/package-hierarchy.js';
import {
  checkPackage,
  decidePackageAllowed,
  deriveUserSafety,
  deriveUserSafetyFromProfile,
  isOperationAllowed,
  OperationType,
  type SafetyConfig,
  unrestrictedSafetyConfig,
} from '../../../src/adt/safety.js';
import { applyUserPackageGrant, parseUserPackageGrant } from '../../../src/server/user-package-authorization.js';

// ZROOT ─ ZFI_CORE, ZFI_LEGACY, ZMM_CORE ; ZFI_OUTSIDE has no parent.
const parents: Record<string, string | undefined> = { ZFI_CORE: 'ZROOT', ZFI_LEGACY: 'ZROOT', ZMM_CORE: 'ZROOT' };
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

describe('#1307 issue claim: static intersection cannot express subtree ∧ prefix', () => {
  it('deriveUserSafetyFromProfile turns server ZROOT/** + user ZFI* into deny-all', () => {
    const merged = deriveUserSafetyFromProfile(server(['ZROOT/**']), { allowedPackages: ['ZFI*'] });
    expect(decidePackageAllowed(merged, 'ZFI_CORE')).toBe('denied');
  });
});

describe('#1307 two-list runtime check', () => {
  const cfg = { ...server(['ZROOT/**', '$TMP']), userAllowedPackages: ['ZFI*'] };

  it('allows only packages matching BOTH lists', async () => {
    expect(await allowed(cfg, 'ZFI_CORE')).toBe(true); // in subtree AND prefix
    expect(await allowed(cfg, 'ZMM_CORE')).toBe(false); // in subtree, not the user's
    expect(await allowed(cfg, 'ZFI_OUTSIDE')).toBe(false); // user's prefix, outside the ceiling
    expect(await allowed(cfg, '$TMP')).toBe(false); // ceiling allows, user list does not
  });

  it('never widens: a user list broader than the ceiling changes nothing', async () => {
    const wide = { ...server(['$TMP']), userAllowedPackages: ['Z*', '$TMP'] };
    expect(await allowed(wide, 'ZFI_CORE')).toBe(false);
    expect(await allowed(wide, '$TMP')).toBe(true);
  });

  it('user subtree rule under a server prefix rule resolves through the hierarchy', async () => {
    const mixed = { ...server(['Z*']), userAllowedPackages: ['ZROOT/**'] };
    expect(await allowed(mixed, 'ZMM_CORE')).toBe(true);
    expect(await allowed(mixed, 'ZFI_OUTSIDE')).toBe(false);
  });

  it('an unrestricted server list ([]) does not disable the user list', async () => {
    const open = { ...server([]), userAllowedPackages: ['ZFI_CORE'] };
    expect(await allowed(open, 'ZMM_CORE')).toBe(false);
    expect(decidePackageAllowed(open, 'ZMM_CORE')).toBe('denied');
  });

  it('survives the per-request scope derivation', () => {
    expect(deriveUserSafety(cfg, ['write']).userAllowedPackages).toEqual(['ZFI*']);
  });
});

describe('#1307 trap: abapGit repo gate filters the server list by hand', () => {
  it('a user EXACT grant must not authorize a repo whose pull can create subpackages', async () => {
    const cfg = { ...server(['ZROOT/**']), userAllowedPackages: ['ZROOT'] };
    await expect(enforceRepoPackageAllowed(cfg, 'ZROOT', resolver)).rejects.toThrow();
  });
  it('an unrestricted server list must not skip the user list', async () => {
    const cfg = { ...server([]), userAllowedPackages: ['ZFI_CORE/**'] };
    await expect(enforceRepoPackageAllowed(cfg, 'ZMM_CORE', resolver)).rejects.toThrow();
  });
});

describe('#1307 attribute parsing is fail-closed', () => {
  it('accepts the SAP_ALLOWED_PACKAGES syntax, uppercased and deduplicated', () => {
    expect(parseUserPackageGrant(auth(['zmig/**', 'ZFI*', '$TMP', '/NSP/PKG', 'ZFI*']))).toEqual({
      status: 'valid',
      packages: ['$TMP', '/NSP/PKG', 'ZFI*', 'ZMIG/**'],
    });
  });
  it('* means no narrowing only when every other value is well-formed', () => {
    expect(parseUserPackageGrant(auth(['ZFI*', '*'])).status).toBe('all');
    expect(parseUserPackageGrant(auth(['*', 'ZFI*,ZMM*'])).status).toBe('malformed');
  });
  it.each([[['ZFI*,ZMM*']], [['/**']], [['**']], [['Z**']], [['Z*X']], [['ZÄ']], [[]], [[42]], ['ZFI*']])(
    'rejects %j',
    (values) => expect(parseUserPackageGrant(auth(values)).status).toBe('malformed'),
  );
  it('missing attribute, client-credentials token, API key and OIDC all read as missing', () => {
    expect(parseUserPackageGrant(auth(undefined, 'missing')).status).toBe('missing');
    expect(parseUserPackageGrant({ extra: {} }).status).toBe('missing');
    expect(parseUserPackageGrant({ extra: { sub: 'x', iss: 'y', arc1_packages: ['*'] } }).status).toBe('missing');
    // Values without the verifier's status are not claims.
    expect(parseUserPackageGrant({ extra: { xsuaaUserAttributes: { arc1_packages: ['*'] } } }).status).toBe('missing');
  });
  it('missing or malformed refuses every mutation and keeps reads', async () => {
    for (const info of [auth(undefined, 'missing'), auth(['Z**'])]) {
      const safety = applyUserPackageGrant(server(['*']), info);
      expect(isOperationAllowed(safety, OperationType.Update)).toBe(false);
      expect(isOperationAllowed(safety, OperationType.Transport)).toBe(false);
      expect(isOperationAllowed(safety, OperationType.Read)).toBe(true);
      expect(await allowed(safety, '$TMP')).toBe(false);
    }
  });
  it('a valid grant narrows, * leaves the ceiling as is', async () => {
    expect(await allowed(applyUserPackageGrant(server(['Z*']), auth(['ZFI*'])), 'ZMM_CORE')).toBe(false);
    expect(await allowed(applyUserPackageGrant(server(['Z*']), auth(['*'])), 'ZMM_CORE')).toBe(true);
  });
});
