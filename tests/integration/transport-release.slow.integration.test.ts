/**
 * Slow integration coverage for recursive CTS release.
 *
 * Releasing a transport is permanent on the shared SAP system. Keep this out
 * of the default integration profile and run only with TEST_TRANSPORT_RELEASE_TESTS=true.
 *
 * Run: TEST_TRANSPORT_RELEASE_TESTS=true npm run test:integration:slow -- tests/integration/transport-release.slow.integration.test.ts
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdtClient } from '../../src/adt/client.js';
import { AdtApiError } from '../../src/adt/errors.js';
import { unrestrictedSafetyConfig } from '../../src/adt/safety.js';
import {
  createTransport,
  createTransportWithTarget,
  deleteTransport,
  getTransport,
  releaseTransportRecursive,
} from '../../src/adt/transport.js';
import { includeTransportObjects } from '../../src/adt/transport-copies.js';
import { handleToolCall } from '../../src/handlers/dispatch.js';
import { DEFAULT_CONFIG } from '../../src/server/types.js';
import { requireOrSkip, SkipReason, skipTest } from '../helpers/skip-policy.js';
import { requireSapCredentials } from './helpers.js';

const transportReleaseTestsEnabled = process.env.TEST_TRANSPORT_RELEASE_TESTS === 'true';

function getTransportEnabledClient(): AdtClient {
  requireSapCredentials();

  const url = process.env.TEST_SAP_URL || process.env.SAP_URL || '';
  const username = process.env.TEST_SAP_USER || process.env.SAP_USER || '';
  const password = process.env.TEST_SAP_PASSWORD || process.env.SAP_PASSWORD || '';
  const client = process.env.TEST_SAP_CLIENT || process.env.SAP_CLIENT || '100';
  const language = process.env.TEST_SAP_LANGUAGE || process.env.SAP_LANGUAGE || 'EN';
  const insecure = (process.env.TEST_SAP_INSECURE || process.env.SAP_INSECURE) === 'true';

  const safety = unrestrictedSafetyConfig();
  safety.allowTransportWrites = true;

  return new AdtClient({
    baseUrl: url,
    username,
    password,
    client,
    language,
    insecure,
    safety,
  });
}

function isUnsupportedBackend(err: unknown): boolean {
  if (err instanceof AdtApiError) {
    return err.statusCode === 400 && /user action\s+newreleasejobs\s+is not supported/i.test(err.message);
  }
  return false;
}

function isAlreadyReleased(err: unknown): boolean {
  return err instanceof AdtApiError && err.statusCode === 400 && /already released/i.test(err.message);
}

describe('Transport Release Slow Integration Tests', () => {
  let client: AdtClient;
  const createdTransportIds = new Set<string>();

  function trackTransport(id: string): string {
    createdTransportIds.add(id);
    return id;
  }

  async function deleteTrackedTransport(id: string): Promise<void> {
    try {
      await deleteTransport(client.http, client.safety, id, true);
    } catch (err) {
      // Do not let cleanup mask the original assertion when SAP committed the release but returned a
      // contradictory check report. Released requests are terminal and require no cleanup.
      if (!isAlreadyReleased(err)) throw err;
    } finally {
      createdTransportIds.delete(id);
    }
  }

  beforeAll(async () => {
    client = getTransportEnabledClient();
  });

  afterAll(async () => {
    if (!client) return;
    const failures: Array<{ id: string; error: string }> = [];
    for (const id of [...createdTransportIds].reverse()) {
      try {
        await deleteTrackedTransport(id);
      } catch (err) {
        failures.push({ id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (failures.length > 0) {
      throw new Error(`Transport release slow cleanup failed: ${JSON.stringify(failures)}`);
    }
  });

  it('recursively releases a transport', async (ctx) => {
    requireOrSkip(ctx, transportReleaseTestsEnabled ? true : undefined, SkipReason.TRANSPORT_RELEASE_DISABLED);

    let id = '';
    let released = false;
    let unsupportedRelease = false;
    const post = client.http.post.bind(client.http);
    // The convergence result intentionally redacts SAP's message. Retain only this exact known
    // backend-gap flag from the original request; never retry a potentially committed release.
    const postSpy = vi.spyOn(client.http, 'post').mockImplementation(async (...args) => {
      try {
        return await post(...args);
      } catch (error) {
        if (args[0].includes('/newreleasejobs') && isUnsupportedBackend(error)) unsupportedRelease = true;
        throw error;
      }
    });
    try {
      id = trackTransport(
        await createTransport(client.http, client.safety, `ARC-1 IT recursive-release ${Date.now()}`),
      );
      expect(id).toBeTruthy();

      const before = await getTransport(client.http, client.safety, id);
      expect(before).toBeTruthy();
      const ownedIds = [id, ...before!.tasks.map((task) => task.id)];
      const result = await releaseTransportRecursive(client.http, client.safety, id);
      released = result.verified && result.released.includes(id);
      if (released) createdTransportIds.delete(id);
      if (!released && unsupportedRelease) {
        expect(result.submissions).toHaveLength(1);
        const submittedId = result.submissions[0].id;
        expect(ownedIds).toContain(submittedId);
        const after = await getTransport(client.http, client.safety, id);
        expect(after?.status).toMatch(/^[DL]$/);
        if (submittedId !== id) expect(after?.tasks.find((task) => task.id === submittedId)?.status).toMatch(/^[DL]$/);
        skipTest(
          ctx,
          'NW 7.5x ADT_TM gap: release endpoint rejects /newreleasejobs path segment; no client-side workaround',
        );
      }
      expect(released, JSON.stringify(result)).toBe(true);
      expect(result.outcome).toBe('released');
      expect(result.intended.length).toBeGreaterThan(0);
      expect(result.intended.every((node) => node.confirmedReleased && node.confirmation)).toBe(true);
      expect(result.intended.find((node) => node.id === id)).toMatchObject({
        kind: 'request',
        confirmedReleased: true,
        confirmation: 'observed_terminal',
      });
      // Preserve SAP's raw report even when a fresh state read is needed to resolve a contradictory
      // abortrelapifail response from an already-released parent.
      expect(result.reports.length).toBeGreaterThan(0);

      const transport = await getTransport(client.http, client.safety, id);
      if (transport) {
        expect(transport.status).toBe('R');
      }
    } catch (err) {
      if (isUnsupportedBackend(err)) {
        return skipTest(
          ctx,
          'NW 7.5x ADT_TM gap: release endpoint rejects /newreleasejobs path segment; no client-side workaround',
        );
      }
      throw err;
    } finally {
      postSpy.mockRestore();
      if (id && !released) {
        await deleteTrackedTransport(id);
      }
    }
  }, 60_000);

  it('releases a Transport of Copies whose objects stay locked in their source', async (ctx) => {
    requireOrSkip(ctx, transportReleaseTestsEnabled ? true : undefined, SkipReason.TRANSPORT_RELEASE_DISABLED);
    const source = process.env.TEST_TRANSPORT_COPY_SOURCE;
    const target = process.env.TEST_TRANSPORT_COPY_TARGET;
    requireOrSkip(ctx, source && target ? source : undefined, SkipReason.NO_TRANSPORT_COPY_SOURCE);

    const desc = `ARC-1 IT copies release ${Date.now()}`;
    const id = trackTransport(
      await createTransportWithTarget(client.http, client.safety, desc, target as string, undefined, 'T'),
    );
    const included = await includeTransportObjects(client.http, client.safety, id, source as string);
    expect(included.missing).toEqual([]);

    // Through the tool: SAP asks whether to release objects locked in the source, and ARC-1 answers yes.
    const config = { ...DEFAULT_CONFIG, allowWrites: true, allowTransportWrites: true };
    const result = await handleToolCall(client, config, 'SAPTransport', {
      action: 'release',
      id,
      resultFormat: 'structured',
    });
    const payload = JSON.parse(result.content[0].text);
    if (payload.verified) createdTransportIds.delete(id);
    expect(payload.outcome, result.content[0].text).toBe('released');
    expect((await getTransport(client.http, client.safety, id))?.status).toMatch(/^[RN]$/);
  });
});
