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
// Transport of Copies (on-premise only): requestType T and the SE09 "Include Objects" copy.
export const copyActions = ['include_objects'] as const;
export const copyFields = {
  requestType: z.enum(['K', 'W', 'T']).optional(),
  source: z.string().optional(),
};
export function requestTypeToolField(btp: boolean) {
  return btp
    ? { type: 'string', enum: ['K', 'W'], description: 'Create: K Workbench (default), W Customizing.' }
    : {
        type: 'string',
        enum: ['K', 'W', 'T'],
        description: 'Create: K Workbench (default), W Customizing, T Transport of Copies.',
      };
}
export const copyToolFields = { source: { type: 'string' } };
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

const CTS_ID = /^[A-Z0-9]{3}K[A-Z0-9]{6}$/;

export function validateCopyFields(
  input: {
    action: string;
    id?: string;
    source?: string;
    requestType?: string;
    target?: string;
  },
  ctx: z.RefinementCtx,
) {
  if (input.action !== 'include_objects') {
    if (input.source !== undefined)
      ctx.addIssue({ code: 'custom', path: ['source'], message: 'source is only for include_objects.' });
  } else if (!CTS_ID.test(input.id ?? '') || !CTS_ID.test(input.source ?? '')) {
    ctx.addIssue({
      code: 'custom',
      message: 'include_objects needs id, the Transport of Copies, and source, a request or task (e.g. DEVK900001).',
    });
  }
  if (input.requestType === 'T' && input.action === 'create' && !input.target?.trim())
    ctx.addIssue({
      code: 'custom',
      path: ['target'],
      message: 'A Transport of Copies needs target: a group (/GROUP/) or system from targets with requestType T.',
    });
}

/** Checks shared by the on-premise and BTP SAPTransport schemas. */
export function validateTransportInput(
  input: {
    action: string;
    requestType?: string;
    type?: string;
    package?: string;
    transportLayer?: string;
    timeoutSeconds?: number;
  },
  ctx: z.RefinementCtx,
) {
  const copyTargets = input.action === 'targets' && input.requestType === 'T';
  if (input.requestType !== undefined && input.action !== 'create' && !copyTargets) {
    ctx.addIssue({ code: 'custom', path: ['requestType'], message: 'requestType is only supported for create.' });
  }
  // `type` is the object type; a request category there would silently create a Workbench request.
  if (input.action === 'create' && /^[KWT]$/i.test(input.type ?? '')) {
    ctx.addIssue({ code: 'custom', path: ['type'], message: 'type is an object type. Use requestType (K, W or T).' });
  }
  const routed = input.package !== undefined || input.transportLayer !== undefined;
  if ((input.requestType === 'W' || input.requestType === 'T') && routed) {
    ctx.addIssue({
      code: 'custom',
      path: ['requestType'],
      message: 'package and transportLayer apply to Workbench requests only. Use target to set the destination.',
    });
  }
  if (input.timeoutSeconds !== undefined && input.action !== 'release' && input.action !== 'release_recursive') {
    ctx.addIssue({
      code: 'custom',
      path: ['timeoutSeconds'],
      message: 'SAPTransport timeoutSeconds is only supported for release and release_recursive.',
    });
  }
}
