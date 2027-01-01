import { AdtApiError, isNotFoundError } from './errors.js';
import type { AdtHttpClient, AdtRequestOptions } from './http.js';

export function canRetryMiss(error: unknown, options?: AdtRequestOptions): error is AdtApiError {
  return error instanceof AdtApiError && error.notFoundMayBeReplayed === true && !options?.noReplay;
}

/** Read one object's source or metadata, preserving the requested view and validators. */
export async function readObject(
  http: AdtHttpClient,
  url: string,
  headers?: Record<string, string>,
  options?: AdtRequestOptions,
) {
  try {
    return await http.get(url, headers, options);
  } catch (error) {
    return retryCachedMiss(error, http, url, headers, options);
  }
}

// On 7.50 a 404 without sap-cache-control can stick to this exact URL for a minute (#1261).
// ADT ignores the extra parameter, but the new URL makes SAP check the current state once.
export async function retryCachedMiss(
  error: unknown,
  http: AdtHttpClient,
  url: string,
  headers?: Record<string, string>,
  options?: AdtRequestOptions,
) {
  if (!canRetryMiss(error, options)) throw error;
  const freshUrl = `${url}${url.includes('?') ? '&' : '?'}_=${crypto.randomUUID()}`;
  try {
    return await http.get(freshUrl, headers, options);
  } catch (retryError) {
    if (!isNotFoundError(retryError)) throw retryError;
    error.notFoundMayBeReplayed = false;
    throw error; // The confirmed miss belongs to the original URL.
  }
}
