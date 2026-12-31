import type { BTPServiceKey } from '../../src/adt/oauth.js';

/** Check both destinations before starting OAuth or using a supplied developer token. */
export function validateBtpTestKey(key: BTPServiceKey): BTPServiceKey {
  for (const endpoint of [key.url, key.uaa.url]) {
    const url = URL.parse(endpoint);
    if (url?.protocol !== 'https:' || url.username || url.password) {
      throw new Error('BTP tests require HTTPS endpoints without embedded credentials.');
    }
  }
  return key;
}
