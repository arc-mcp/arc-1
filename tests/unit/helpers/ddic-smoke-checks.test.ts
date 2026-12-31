import { expect, it } from 'vitest';
import { AdtApiError, AdtNetworkError } from '../../../src/adt/errors.js';
import { btpFailure, hasAuthoredSource } from '../../helpers/ddic-smoke-checks.js';

it.each([
  [new Error('OAuth callback timed out after 120s'), 'Browser login timed out.'],
  [new Error('OAuth authorization failed: private details'), 'Browser login was denied.'],
  [new Error('OAuth token exchange failed (400): private response'), 'OAuth token request failed (HTTP 400).'],
  [new AdtApiError('private response', 401, '/sap/bc/adt/system/components'), 'SAP request failed (HTTP 401).'],
  [new AdtNetworkError('private details'), 'SAP connection failed.'],
  [new Error('private details'), 'BTP check failed.'],
] as const)('reports a safe reason without including response bodies (%#)', (error, message) => {
  expect(btpFailure(error)).toBe(message);
});

it('requires actual authored text for the expected extension, even when output is truncated', () => {
  const label = '[extension source TABL ZAPPEND version=active representation=authored_source provider=ddic]\n';
  const marker = '\n[extension source truncated; 0 further source blocks omitted]';
  expect(hasAuthoredSource(`${label}   ${marker}`, 'ZAPPEND')).toBe(false);
  expect(hasAuthoredSource(`${label}field${marker}`, 'ZAPPEND')).toBe(true);
  expect(hasAuthoredSource(`${label}field`, 'ZAPP')).toBe(false);
  expect(hasAuthoredSource(`${label.replace('authored_source', 'other')}field`, 'ZAPPEND')).toBe(false);
});
