/**
 * Destination-property contract for multi-target v1.
 *
 * Keep this file deliberately small: discovery, startup validation, and runtime
 * drift checks must all agree on the exact same property names and value syntax.
 */

export const MULTI_TARGET_ARC_PROPERTIES = Object.freeze([
  'arc1.enabled',
  'arc1.allow_data_preview',
  'arc1.allow_free_sql',
  'arc1.target_alias',
  'arc1.allow_writes',
  'arc1.allowed_packages',
  'arc1.allowed_transports',
]);

const SUPPORTED_ARC_PROPERTIES = new Set(MULTI_TARGET_ARC_PROPERTIES);
const WRITE_ARC_PROPERTIES = new Set([
  'arc1.allow_writes',
  'arc1.allowed_packages',
  'arc1.allowed_transports',
  'arc1.allow_transport_writes',
  'arc1.allow_git_writes',
]);

export function isSupportedMultiTargetArcProperty(key: string): boolean {
  return SUPPORTED_ARC_PROPERTIES.has(key);
}

export function isWriteRelatedArcProperty(key: string): boolean {
  return WRITE_ARC_PROPERTIES.has(key);
}

/** Parse the destination-service boolean format without inventing a default. */
export function parseDestinationBoolean(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return undefined;
}

type AllowlistKind = 'packages' | 'transports';

/** Safe for the admin catalog. Never include a destination value in the error. */
export class InvalidDestinationAllowlist extends Error {
  constructor(kind: AllowlistKind, entry?: number) {
    const property = `arc1.allowed_${kind}`;
    const guidance =
      kind === 'packages'
        ? 'Use a package name, a prefix like Z* or /NS/*, or a subtree like ZAPP/**. A bare namespace is invalid.'
        : 'Use a request ID like DEVK900123 or a prefix like DEVK*.';
    super(
      entry === undefined
        ? `Invalid ${property} list. Use printable ASCII, at most 128 entries and 8192 characters in total.`
        : `Invalid ${property} entry ${entry}. ${guidance}`,
    );
  }
}

// A namespace alone grants nothing. Its trailing slash must be followed by a name or an explicit wildcard.
const PACKAGE_RULE = /^(?:\*|\/[A-Z0-9_]+\/\*|(?:\/[A-Z0-9_]+\/)?[A-Z$][A-Z0-9_$]*(?:\*|\/\*\*)?)$/;
const TRANSPORT_RULE = /^(?:\*|[A-Z0-9]+\*?)$/;

/** Explicit, bounded destination restrictions. Empty never means unrestricted here. */
export function parseDestinationAllowlist(
  value: string | undefined,
  kind: AllowlistKind,
): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (value.length > 8192 || /[^\x20-\x7e]/.test(value)) throw new InvalidDestinationAllowlist(kind);
  const entries = value.split(',').map((entry) => entry.trim().toUpperCase());
  if (entries.length > 128) throw new InvalidDestinationAllowlist(kind);
  const pattern = kind === 'packages' ? PACKAGE_RULE : TRANSPORT_RULE;
  const invalid = entries.findIndex((entry) => entry.length > 128 || !pattern.test(entry));
  if (invalid !== -1) throw new InvalidDestinationAllowlist(kind, invalid + 1);
  return Object.freeze([...new Set(entries)].sort());
}
