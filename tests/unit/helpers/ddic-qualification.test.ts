import { expect, it } from 'vitest';
import { failLogin, hasAuthoredSource } from '../../helpers/ddic-qualification.js';

it('requires authored text before the output cap', () => {
  const label = '[extension source TABL ZAPPEND version=active representation=authored_source provider=ddic]\n';
  const marker = '\n[extension source truncated; 0 further source blocks omitted]';
  expect(hasAuthoredSource(`${label}   ${marker}`, 'ZAPPEND')).toBe(false);
  expect(hasAuthoredSource(`${label}field${marker}`, 'ZAPPEND')).toBe(true);
  expect(hasAuthoredSource(`${label}field`, 'ZAPP')).toBe(false);
  expect(hasAuthoredSource(`${label.replace('authored_source', 'other')}field`, 'ZAPPEND')).toBe(false);
});

it.each(['OAuth token exchange failed (400)', 'OAuth authorization failed', 'OAuth callback timed out'])(
  'retains only the login reason (%s)',
  (reason) => expect(() => failLogin(new Error(`${reason}: private details`))).toThrow(new Error(reason)),
);
