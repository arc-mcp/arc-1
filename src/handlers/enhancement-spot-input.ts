import { isEnhancementSpotName } from '../adt/enhancement-spot.js';

const SPOT_OPTIONS = new Set(['type', 'name', 'version', 'format', 'force_refresh']);

export function enhancementSpotInputIssue(args: Record<string, unknown>): { key: string; message: string } | undefined {
  if (!isEnhancementSpotName(args.name))
    return { key: 'name', message: 'ENHS requires a valid enhancement spot name of at most 30 characters.' };
  if (args.version === 'inactive')
    return { key: 'version', message: 'ENHS supports active metadata only. Inactive versions are unsupported.' };
  if (args.format === 'editable')
    return { key: 'format', message: 'ENHS returns structured metadata. Editable source is unsupported.' };
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined && value !== false && !SPOT_OPTIONS.has(key)) {
      return { key, message: `ENHS metadata does not support ${key}.` };
    }
  }
  return undefined;
}
