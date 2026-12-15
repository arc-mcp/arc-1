import { findFmHeader, parseFmSignature } from '../../adt/fm-signature.js';

/** Only the body may change. The FUNCTION statement describes repository metadata. */
export function fmBodyEditError(name: string, current: string, proposed: string): string | undefined {
  const header = findFmHeader(current);
  const moduleName =
    header &&
    current
      .slice(header.start, header.end)
      .trim()
      .split(/[ \t]+/)[1];
  if (!header || moduleName?.toUpperCase() !== name.toUpperCase())
    return `Cannot confirm the FUNCTION statement of ${name}. No write was made.`;

  const { bodyStart, bodyEnd } = parseFmSignature(current);
  // A period inside a pipe template can look like the end of the signature to this parser.
  if (bodyStart > bodyEnd || bodyEnd === current.length || current.slice(header.end, bodyStart).includes('|'))
    return `Cannot identify the body of ${name} safely. Check its signature and ENDFUNCTION. No write was made.`;

  if (!proposed.startsWith(current.slice(0, bodyStart)))
    return `edit_content must not change the FUNCTION statement or signature of ${name}. Use SAPWrite update with "parameters". No write was made.`;

  const after = parseFmSignature(proposed);
  if (after.bodyStart !== bodyStart || proposed.slice(after.bodyEnd) !== current.slice(bodyEnd))
    return `edit_content must preserve ENDFUNCTION and any following text in ${name}. No write was made.`;

  // SAP can silently discard these lines. Stripping them here would also alter unrelated bytes.
  if (/^\*"/m.test(proposed))
    return 'SAP can discard *" comment lines. The result cannot contain these lines in column one. No write was made.';
  return undefined;
}
