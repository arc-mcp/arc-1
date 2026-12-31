import { expect, it } from 'vitest';
import { AdtApiError } from '../../../src/adt/errors.js';
import { assertSrvbRepoint } from '../../helpers/srvb-update-assertions.js';

const before = { serviceDefinition: 'ZOLD', serviceVersion: '0001', description: 'Binding' };
const changed = { ...before, serviceDefinition: 'ZNEW' };
const text = 'Service definition cannot be modified for existing versions';
const body =
  '<properties><entry key="T100KEY-MSGID">SDDIC_ADT_SRVB</entry><entry key="T100KEY-MSGNO">045</entry></properties>';
const refusal = new AdtApiError('Änderung abgelehnt', 412, '/binding', body);
const check = (update: Promise<void>, stored = before, release = '921') =>
  assertSrvbRepoint(release, update, before, 'ZNEW', async () => stored);

it('recognizes the localized 412 by its SAP message key and requires an unchanged binding', async () => {
  await check(Promise.reject(refusal));
  await expect(check(Promise.reject(refusal), changed)).rejects.toThrow();
});

it.each([
  new Error(text),
  new AdtApiError(text, 500, '/binding', body),
  new AdtApiError(text, 412, '/binding', body.replace('045', '999')),
  new AdtApiError(text, 412, '/binding', body.replace('SDDIC_ADT_SRVB', 'OTHER')),
  new AdtApiError(text, 412, '/binding'),
])('rejects a lookalike failure (%#)', async (error) => {
  await expect(check(Promise.reject(error))).rejects.toThrow();
});

it('only accepts success on 919 with the new definition on the same version', async () => {
  await check(Promise.resolve(), changed, '919');
  await expect(check(Promise.resolve(), before, '919')).rejects.toThrow();
  await expect(check(Promise.resolve(), { ...changed, serviceVersion: '0002' }, '919')).rejects.toThrow();
  await expect(check(Promise.resolve(), changed)).rejects.toThrow();
});
