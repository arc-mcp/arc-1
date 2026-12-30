import { z } from 'zod';

export const transportReadActions = ['list', 'get', 'diff', 'check', 'history', 'layers', 'targets'] as const;
export const transportWriteActions = [
  'create',
  'release',
  'delete',
  'remove_object',
  'reassign',
  'release_recursive',
] as const;
export const attributeActions = ['add_attribute', 'modify_attribute'] as const;
/** SAP 758 and 816 refuse a request number with a leading blank or in lowercase as unknown. */
export const requestNumber = z.string().trim().toUpperCase().optional();
export const attributeFields = {
  attribute: z
    .string()
    .max(30)
    .regex(/^(?:\/[A-Z0-9_]+\/)?[A-Z0-9_]+$/)
    .optional(),
  value: z
    .string()
    .min(1)
    .max(32)
    .refine(
      (v) => v === v.trim() && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\uFFFE\uFFFF]/u.test(v),
      'Use a single-line CTS value without surrounding spaces.',
    )
    .optional(),
  position: z
    .string()
    .regex(/^(?!000000)\d{6}$/)
    .optional(),
};

export const attributeToolFields = {
  attribute: { type: 'string', maxLength: 30 },
  value: { type: 'string', maxLength: 32 },
  position: { type: 'string', pattern: '^[0-9]{6}$' },
};

export function validateAttributeFields(
  input: { action: string; id?: string; attribute?: string; value?: string; position?: string },
  ctx: z.RefinementCtx,
) {
  const modify = input.action === 'modify_attribute';
  if (!modify && input.action !== 'add_attribute') {
    if (input.attribute !== undefined || input.value !== undefined || input.position !== undefined)
      ctx.addIssue({
        code: 'custom',
        message: 'attribute, value and position are only for add_attribute and modify_attribute.',
      });
    return;
  }
  if (!/^[A-Z0-9]{3}K[A-Z0-9]{6}$/.test(input.id ?? '') || !input.attribute || !input.value)
    ctx.addIssue({ code: 'custom', message: 'Provide a request id (e.g. DEVK900001), attribute and value.' });
  if (modify !== (input.position !== undefined))
    ctx.addIssue({
      code: 'custom',
      path: ['position'],
      message: 'Use the six-digit position from get for modify_attribute only.',
    });
}
