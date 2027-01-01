import { z } from 'zod';
import { normalizeSrvbBindingType, SRVB_BINDING_TYPE_ERROR } from '../adt/ddic-xml.js';

export const serviceBindingFields = {
  serviceDefinition: z.string().optional(),
  bindingType: z.string().optional(),
  odataVersion: z.enum(['V2', 'V4']).optional(),
  category: z.enum(['0', '1']).optional(),
  version: z.string().optional(),
};

export function validateSrvbCreate(input: { type?: string; bindingType?: string }, ctx: z.RefinementCtx): void {
  if (input.type === 'SRVB' && !normalizeSrvbBindingType(input.bindingType)) {
    ctx.addIssue({ code: 'custom', path: ['bindingType'], message: SRVB_BINDING_TYPE_ERROR });
  }
}
