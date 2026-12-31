import { expect, it } from 'vitest';
import { validateBtpTestKey } from '../../helpers/btp-test-key.js';

const key = {
  url: 'https://abap.example:443',
  uaa: { url: 'https://login.example', clientid: 'id', clientsecret: 'secret' },
};

it('accepts a BTP test key with two HTTPS endpoints', () => {
  expect(validateBtpTestKey(key)).toBe(key);
});

it.each(['http://example.test', 'https://user:private@example.test', 'invalid'])(
  'rejects an unsafe ABAP or OAuth endpoint without echoing it (%#)',
  (url) => {
    const message = /^BTP tests require HTTPS endpoints without embedded credentials\.$/;
    expect(() => validateBtpTestKey({ ...key, url })).toThrow(message);
    expect(() => validateBtpTestKey({ ...key, uaa: { ...key.uaa, url } })).toThrow(message);
  },
);
