import { AdtApiError, AdtNetworkError } from '../../src/adt/errors.js';

/** OAuth errors can include the response body. Keep the reason, never the payload. */
export function btpFailure(error: unknown): string {
  if (error instanceof AdtApiError) return `SAP request failed (HTTP ${error.statusCode}).`;
  if (error instanceof AdtNetworkError) return error.isTimeout ? 'SAP request timed out.' : 'SAP connection failed.';
  if (!(error instanceof Error)) return 'BTP check failed.';
  const status = /^OAuth token (?:exchange|refresh) failed \((\d{3})\)/.exec(error.message)?.[1];
  if (status) return `OAuth token request failed (HTTP ${status}).`;
  if (error.message.startsWith('OAuth callback timed out')) return 'Browser login timed out.';
  if (error.message.startsWith('OAuth authorization failed')) return 'Browser login was denied.';
  return 'BTP check failed.';
}

export function hasAuthoredSource(text: string, name: string): boolean {
  const [label, ...lines] = text.split('\n');
  if (!label?.startsWith(`[extension source TABL ${name} `) || !label.includes(' representation=authored_source '))
    return false;
  return lines.some((line) => line.trim() && !line.startsWith('[extension source truncated;'));
}
