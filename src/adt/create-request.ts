import { AdtApiError, AdtNetworkError, AdtSafetyError } from './errors.js';
import type { AdtHttpClient, AdtRequestOptions, AdtResponse } from './http.js';
import { isPinnedTransportAllowed, type MultiTargetWritePolicy, type SafetyConfig } from './safety.js';
import { parseXml } from './xml-parser.js';

/** A failed create response does not prove SAP rejected the mutation. */
export async function postCreate(
  http: AdtHttpClient,
  path: string,
  body: string,
  contentType?: string,
  headers?: Record<string, string>,
  options?: AdtRequestOptions,
): Promise<AdtResponse> {
  try {
    return await http.post(path, body, contentType, headers, { ...options, retryTransientErrors: false });
  } catch (error) {
    if (
      error instanceof AdtNetworkError ||
      (error instanceof AdtApiError && (error.statusCode === 429 || error.isServerError))
    ) {
      // Keep the original type, HTTP status and diagnostics for callers and audit.
      error.creationOutcome = 'unknown';
    }
    throw error;
  }
}

/** Check all returned requests before any follow-up writes. SAP may already have created the object. */
export async function postObjectCreate(
  http: AdtHttpClient,
  safety: SafetyConfig,
  name: string | undefined,
  path: string,
  body: string,
  contentType: string,
  headers?: Record<string, string>,
): Promise<string> {
  const response = await postCreate(http, path, body, contentType, headers);
  const pinned = safety.multiTargetWrite;
  if (pinned?.enabled && !returnedTransportsAllowed(response, pinned)) {
    const confirmed = [200, 201, 204].includes(response.statusCode);
    const object = name ?? 'the object';
    const outcome = confirmed ? `SAP created ${object}.` : `Creation of ${object} is unconfirmed.`;
    const error = new AdtSafetyError(
      `${outcome} The returned transport could not be approved by both server and destination policies. Inspect the object and CTS request in SAP. Do not repeat create.`,
    );
    error.creationOutcome = confirmed ? 'confirmed' : 'unknown';
    throw error;
  }
  return response.body;
}

/** Never stop at the first header, element or attribute. Multiple values all need approval. */
function returnedTransportsAllowed({ headers, body }: AdtResponse, pinned: MultiTargetWritePolicy): boolean {
  const allowed = (id: string) => !id.trim() || isPinnedTransportAllowed(pinned, id.trim());
  for (const [key, value] of Object.entries(headers)) {
    if (/(^|-)corrnr$/i.test(key) && !value.split(',').every(allowed)) return false;
    if (/^(content-)?location$/i.test(key) && value.includes('?')) {
      for (const [param, id] of new URLSearchParams(value.slice(value.indexOf('?') + 1)))
        if (param.toLowerCase() === 'corrnr' && !allowed(id)) return false;
    }
  }

  const text = body.trimStart();
  const json = text.startsWith('{') || text.startsWith('[');
  if (!json && !/corrnr/i.test(body)) return true;
  const pending: unknown[] = [];
  try {
    pending.push(json ? JSON.parse(body) : parseXml(body, false, true));
  } catch {
    // Never expose SAP response text in the policy refusal.
    return false;
  }
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== 'object') continue;
    for (const [key, value] of Object.entries(node)) {
      if (/^(?:@_)?(?:[^:]+:)?corrnr$/i.test(key)) {
        for (const entry of Array.isArray(value) ? value : [value]) {
          const id = entry && typeof entry === 'object' ? entry['#text'] : entry;
          if (typeof id !== 'string' || !allowed(id)) return false;
        }
      }
      if (value && typeof value === 'object') pending.push(value);
    }
  }
  return true;
}
