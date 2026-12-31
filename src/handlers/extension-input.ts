import { z } from 'zod';

const contextName = /^(?:\/[A-Za-z0-9_]+\/)?[A-Za-z0-9_$]{1,40}$/;
export const extensionReadFields = {
  extensions: z.enum(['none', 'summary', 'sources']).optional(),
  enhancementContext: z
    .object({ type: z.enum(['PROG', 'FUGR', 'CLAS']), name: z.string().max(80).regex(contextName) })
    .strict()
    .optional(),
};

export const extensionReadProperties = {
  extensions: {
    type: 'string',
    enum: ['none', 'summary', 'sources'],
    description:
      'Full reads: summary; partial: none. sources adds labelled bodies. CLAS: hooks/native; BDEF: verified index. INTF/inactive limited.',
  },
  enhancementContext: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['PROG', 'FUGR', 'CLAS'] },
      name: { type: 'string', maxLength: 80, pattern: contextName.source },
    },
    required: ['type', 'name'],
    additionalProperties: false,
    description: 'INCL only: owning main object.',
  },
};

export const EXTENSION_READ_TYPES = new Set(['TABL', 'PROG', 'INCL', 'FUNC', 'FUGR', 'CLAS', 'INTF', 'BDEF']);
const UNSUPPORTED_EXTENSION_INCLUDES = new Set(['indexes', 'text_symbols']);

export function validateExtensionReadInput(
  input: Record<string, unknown>,
  ctx: { addIssue: (issue: { code: 'custom'; path: string[]; message: string }) => void },
): void {
  if (input.enhancementContext !== undefined && input.type !== 'INCL')
    ctx.addIssue({ code: 'custom', path: ['enhancementContext'], message: 'enhancementContext requires type=INCL.' });
  if (input.extensions === undefined) return;
  const fail = (message: string) => ctx.addIssue({ code: 'custom', path: ['extensions'], message });
  if (!EXTENSION_READ_TYPES.has(String(input.type))) {
    fail('extensions requires a supported source read (TABL, PROG, INCL, FUNC, FUGR, CLAS, INTF, BDEF).');
  } else if (input.format === 'editable') {
    fail('extensions is not supported with format="editable"; omit extensions.');
  } else if (input.action) {
    fail(`extensions is not supported with action="${String(input.action)}"; omit extensions.`);
  } else {
    const include = typeof input.include === 'string' ? input.include.toLowerCase() : '';
    if (UNSUPPORTED_EXTENSION_INCLUDES.has(include)) {
      fail(`extensions is not supported with include="${include}"; omit extensions.`);
    }
  }
}
