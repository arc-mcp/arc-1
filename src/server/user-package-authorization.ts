/**
 * Per-user package grant from the verified XSUAA user attribute `arc1_packages`
 * (`ARC1_USER_PACKAGE_AUTHORIZATION=xsuaa-attribute`). The grant only narrows the server
 * ceiling; `SafetyConfig.userAllowedPackages` carries it to every package gate.
 */

import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { normalizePackageName } from '../adt/package-hierarchy.js';
import { deriveUserSafety, type SafetyConfig } from '../adt/safety.js';
import type { ServerConfig } from './types.js';

export const USER_PACKAGE_ATTRIBUTE = 'arc1_packages';
const MAX_VALUES = 256;
const MAX_VALUE_LENGTH = 128;

export type UserPackageGrant =
  | { status: 'all' }
  | { status: 'valid'; packages: readonly string[] }
  | { status: 'missing' | 'malformed' };

/** One rule: `*`, or a package name (TDEVC syntax) used exact, as prefix `NAME*` or as subtree `NAME/**`. */
function isPackageRule(entry: string): boolean {
  if (entry === '*') return true;
  const root = entry.endsWith('/**') ? entry.slice(0, -3) : entry.endsWith('*') ? entry.slice(0, -1) : entry;
  try {
    return root.length > 0 && normalizePackageName(root) === root;
  } catch {
    return false;
  }
}

function own(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

/**
 * Only values the XSUAA verifier extracted from a validated token count: the verifier's status is
 * read before the values, and API-key or OIDC identities never carry it. XSUAA sends the values of
 * all assigned roles as one list with duplicates and keeps their case; each value is one rule.
 */
export function parseUserPackageGrant(authInfo?: Pick<AuthInfo, 'extra'>): UserPackageGrant {
  const extra = own(authInfo, 'extra');
  const status = own(own(extra, 'xsuaaUserAttributeStatus'), USER_PACKAGE_ATTRIBUTE);
  const values = own(own(extra, 'xsuaaUserAttributes'), USER_PACKAGE_ATTRIBUTE);
  if (status === undefined || status === 'missing') return { status: 'missing' };
  if (status !== 'valid' || !Array.isArray(values) || values.length === 0 || values.length > MAX_VALUES)
    return { status: 'malformed' };
  const packages = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string' || value.length > MAX_VALUE_LENGTH || !/^[\x20-\x7e]*$/.test(value))
      return { status: 'malformed' };
    const entry = value.trim().toUpperCase();
    // No comma splitting: `ZA*,ZB*` is one malformed value, not two rules.
    if (!isPackageRule(entry)) return { status: 'malformed' };
    packages.add(entry);
  }
  // `*` means no per-user narrowing, but only after every other value proved well-formed.
  if (packages.has('*')) return { status: 'all' };
  return { status: 'valid', packages: Object.freeze([...packages].sort()) };
}

/** Narrow only. A missing or malformed grant refuses every mutation; reads keep working. */
export function applyUserPackageGrant(safety: SafetyConfig, authInfo?: Pick<AuthInfo, 'extra'>): SafetyConfig {
  const grant = parseUserPackageGrant(authInfo);
  if (grant.status === 'all') return safety;
  return { ...safety, userAllowedPackages: grant.status === 'valid' ? grant.packages : Object.freeze([]) };
}

/**
 * Token identities (everything except API keys): scopes restrict the ceiling, then the per-user
 * package grant narrows it when the switch is on. OIDC and client-credentials tokens carry no
 * verified attribute, so they cannot write in that mode; the `admin` scope does not bypass it.
 */
export function userSafetyFromToken(
  safety: SafetyConfig,
  authInfo: Pick<AuthInfo, 'scopes' | 'extra'>,
  config: Pick<ServerConfig, 'userPackageAuthorization'>,
): SafetyConfig {
  const scoped = deriveUserSafety(safety, authInfo.scopes);
  return config.userPackageAuthorization === 'xsuaa-attribute' ? applyUserPackageGrant(scoped, authInfo) : scoped;
}
