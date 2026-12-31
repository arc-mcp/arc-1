import { expect } from 'vitest';
import { AdtApiError } from '../../src/adt/errors.js';

/** Verify the stored single-version binding after requesting a different service definition. */
export async function assertSrvbRepoint(
  release: string,
  update: Promise<void>,
  before: Record<string, unknown>,
  nextDefinition: string,
  read: () => Promise<unknown>,
) {
  if (release === '919') {
    await update;
    expect(await read()).toMatchObject({
      description: before.description,
      serviceVersion: before.serviceVersion,
      serviceDefinition: nextDefinition,
    });
    return;
  }
  // 921 SP04 refuses this change. A stale If-Match is also a 412, and the text depends on the logon language.
  await expect(update).rejects.toSatisfy((error: unknown) => {
    if (!(error instanceof AdtApiError) || error.statusCode !== 412) return false;
    const [diagnostic] = AdtApiError.extractDdicDiagnostics(error.responseBody ?? '');
    return diagnostic?.messageId === 'SDDIC_ADT_SRVB' && diagnostic.messageNumber === '045';
  });
  expect(await read()).toEqual(before);
}
