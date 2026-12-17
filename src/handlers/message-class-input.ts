import { z } from 'zod';
import { supportsMessageLanguage } from '../adt/message-class.js';

const messageClassMessageSchema = z.object({
  language: z.never().optional(),
  number: z.string().regex(/^\d{1,3}$/, 'Message number must be 1-3 digits (000-999), e.g. "001".'),
  shortText: z.string().max(73, 'MSAG short text is limited to 73 characters (T100-TEXT).'),
});

const deleteMessagesUsage = 'deleteMessages requires action="update" and type="MSAG"; nothing was changed.';
const deleteMessagesSchema = z
  .array(messageClassMessageSchema.shape.number)
  .max(1000)
  .transform((numbers) => [...new Set(numbers.map((number) => number.padStart(3, '0')))])
  .optional();

const messages = z.array(messageClassMessageSchema).optional();
export const messageClassFields = { messages, deleteMessages: deleteMessagesSchema };
export const batchMessageClassFields = {
  messages,
  language: z.never().optional(),
  deleteMessages: z.custom<never>(() => false, deleteMessagesUsage).optional(),
};
export const messageLanguage = z
  .string()
  .refine(supportsMessageLanguage, 'Unsupported MSAG language. Use an uppercase two-letter code such as DE.')
  .optional();
export function validateMessageClassInput(
  input: {
    action: string;
    type?: string;
    language?: string;
    messages?: unknown[];
    description?: string;
    deleteMessages?: string[];
  },
  ctx: z.RefinementCtx,
) {
  const textsOnly =
    input.action === 'update' &&
    input.messages?.length &&
    !input.deleteMessages?.length &&
    input.description === undefined;
  if (input.language !== undefined && (input.type !== 'MSAG' || (input.action !== 'create' && !textsOnly))) {
    ctx.addIssue({
      code: 'custom',
      path: ['language'],
      message: 'language requires MSAG create or a messages-only MSAG update.',
    });
  }
  if (input.deleteMessages?.length && (input.action !== 'update' || input.type !== 'MSAG')) {
    ctx.addIssue({ code: 'custom', path: ['deleteMessages'], message: deleteMessagesUsage });
  }
}

export function messageClassToolFields(btp: boolean) {
  return {
    ...(!btp && { language: { type: 'string', pattern: '^[A-Z]{2}$' } }),
    messages: {
      type: 'array',
      description: btp
        ? 'MSAG: create; update merges by number'
        : 'MSAG create or merge by number. Optional language (DE) for create or texts-only update.',
      items: {
        type: 'object',
        properties: {
          number: { type: 'string', pattern: '^\\d{1,3}$' },
          shortText: { type: 'string', maxLength: 73, description: 'Short text with &1, &2 placeholders' },
        },
        required: ['number', 'shortText'],
      },
    },
    deleteMessages: {
      type: 'array',
      maxItems: 1000,
      items: { type: 'string', pattern: '^\\d{1,3}$' },
      description: 'MSAG update: existing numbers to delete.',
    },
  };
}
