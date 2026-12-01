/** SPIKE #1307 — per-user package grant from the verified XSUAA attribute `arc1_packages`. */

import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { SafetyConfig } from '../adt/safety.js';

export const USER_PACKAGE_ATTRIBUTE = 'arc1_packages';
const MAX_VALUES = 256;
// Exact `ZPKG`, prefix `Z*`, subtree `ZPKG/**`; `$TMP` and `/NS/PKG` names included. No CSV, no inner globs.
const ENTRY = /^[A-Z0-9_$/]{1,30}(?:\*|\/\*\*)?$/;

export type UserPackageGrant =
  | { status: 'all' }
  | { status: 'valid'; packages: readonly string[] }
  | { status: 'missing' | 'malformed' };

function own(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

/** Only values the XSUAA verifier extracted from the validated security context count. */
export function parseUserPackageGrant(authInfo?: Pick<AuthInfo, 'extra'>): UserPackageGrant {
  const extra = own(authInfo, 'extra');
  const status = own(own(extra, 'xsuaaUserAttributeStatus'), USER_PACKAGE_ATTRIBUTE);
  const values = own(own(extra, 'xsuaaUserAttributes'), USER_PACKAGE_ATTRIBUTE);
  if (status === undefined || status === 'missing') return { status: 'missing' };
  if (status !== 'valid' || !Array.isArray(values) || values.length === 0 || values.length > MAX_VALUES)
    return { status: 'malformed' };
  const packages = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string' || !/^[ -~]*$/.test(value)) return { status: 'malformed' };
    const entry = value.trim().toUpperCase();
    // A lone `/**` (empty root) is a misconfiguration; `**`, `Z**` and `Z*X` fail ENTRY.
    if (entry !== '*' && (!ENTRY.test(entry) || entry === '/**')) return { status: 'malformed' };
    packages.add(entry);
  }
  // `*` = no per-user narrowing, but only after every other value proved well-formed.
  if (packages.has('*')) return { status: 'all' };
  return { status: 'valid', packages: Object.freeze([...packages].sort()) };
}

/** Narrow only. Missing/malformed refuses every mutation; reads keep working. */
export function applyUserPackageGrant(safety: SafetyConfig, authInfo?: Pick<AuthInfo, 'extra'>): SafetyConfig {
  const grant = parseUserPackageGrant(authInfo);
  if (grant.status === 'all') return safety;
  if (grant.status === 'valid') return { ...safety, userAllowedPackages: grant.packages };
  return { ...safety, allowWrites: false, userAllowedPackages: [] };
}
