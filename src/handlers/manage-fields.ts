import { z } from 'zod';
import { canonicalAdtObjectUri } from '../adt/path-safety.js';

export const MANAGE_OBJECT_URI_SCHEMA = z
  .string()
  .refine((value) => canonicalAdtObjectUri(value) !== null, 'objectUri must be a canonical host-relative ADT path');

export const SAPMANAGE_ACTIONS_READ = [
  'features',
  'probe',
  'cache_stats',
  'flp_list_catalogs',
  'flp_list_groups',
  'flp_list_tiles',
] as const;

const SAPMANAGE_FLP_WRITE_ACTIONS = [
  'flp_create_catalog',
  'flp_create_group',
  'flp_create_tile',
  'flp_add_tile_to_group',
  'flp_delete_catalog',
] as const;

const PACKAGE_ACTIONS = ['create_package', 'delete_package', 'change_package'] as const;
const API_STATE_ACTION = 'set_api_state';
export const SAPMANAGE_ACTIONS_WRITE = [...PACKAGE_ACTIONS, ...SAPMANAGE_FLP_WRITE_ACTIONS, API_STATE_ACTION] as const;

export const SAPMANAGE_ACTIONS = [...SAPMANAGE_ACTIONS_READ, ...SAPMANAGE_ACTIONS_WRITE] as const;

export type SAPManageAction = (typeof SAPMANAGE_ACTIONS)[number];

const MANAGE_TRANSPORT_ACTIONS: ReadonlySet<SAPManageAction> = new Set([...PACKAGE_ACTIONS, API_STATE_ACTION]);

const FLP_WRITE_ACTIONS: ReadonlySet<SAPManageAction> = new Set(SAPMANAGE_FLP_WRITE_ACTIONS);

export function validateManageInput(
  input: { action: SAPManageAction; apiState?: string; apiVisibility?: unknown; transport?: string },
  ctx: z.RefinementCtx,
): void {
  if (input.apiVisibility !== undefined && (input.action !== API_STATE_ACTION || input.apiState === 'NOT_RELEASED')) {
    ctx.addIssue({
      code: 'custom',
      path: ['apiVisibility'],
      message: 'apiVisibility requires set_api_state with apiState=RELEASED (the default).',
    });
  }
  if (input.transport !== undefined && !MANAGE_TRANSPORT_ACTIONS.has(input.action)) {
    ctx.addIssue({
      code: 'custom',
      path: ['transport'],
      message: FLP_WRITE_ACTIONS.has(input.action)
        ? `transport is not supported for ${input.action}. ARC-1 cannot select a transport request for FLP writes. If a specific request is required, ask the user to confirm how the change will be recorded before retrying without transport.`
        : `transport is only supported for create_package, delete_package, change_package, and set_api_state (not ${input.action}).`,
    });
  }
}
