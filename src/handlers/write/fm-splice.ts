import { findFmSignatureEnd } from '../../adt/fm-signature.js';
import { stripFmParamCommentBlock } from '../write-helpers.js';

/**
 * Guard for a text splice into an existing function module (SAPWrite edit_content, type FUNC).
 * The signature is metadata, so a splice may not touch the FUNCTION statement; and SAP rejects a PUT that
 * carries *" parameter comment blocks (FUNC_ADT028), so they are stripped exactly as `update` does.
 */
export function guardFmBodySplice(
  name: string,
  current: string,
  spliced: string,
): { error: string } | { source: string; note?: string } {
  const signatureEnd = findFmSignatureEnd(current);
  if (signatureEnd === undefined) {
    return { error: `Cannot find the FUNCTION statement of ${name}; edit_content refused, no write was made.` };
  }
  if (!spliced.startsWith(current.slice(0, signatureEnd))) {
    return {
      error: `edit_content must not change the FUNCTION statement or signature of ${name}; use SAPWrite update with "parameters". No write was made.`,
    };
  }
  const stripped = stripFmParamCommentBlock(spliced);
  return {
    source: stripped.source,
    note: stripped.wasStripped ? 'Stripped *"…*" parameter comment blocks (SAP rejects them on PUT).' : undefined,
  };
}
