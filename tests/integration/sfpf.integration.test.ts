/**
 * Live SFPF (Adobe form) reads and layout upload. Contract: docs/research/abap-types/types/sfpf.md.
 * Form objects are system-specific, so the forms come from the environment:
 *   TEST_SFPF_FORM          an active ADT form with a layout, in a writable package (upload round trip)
 *   TEST_SFPF_PENDING_FORM  optional: an active form with a pending inactive version (upload refusal)
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { AdtClient } from '../../src/adt/client.js';
import { fetchDiscoveryDocument } from '../../src/adt/discovery.js';
import { unrestrictedSafetyConfig } from '../../src/adt/safety.js';
import { getServerDrivenObject, supportsServerDrivenObject } from '../../src/adt/server-driven.js';
import { getFormLayout, getFormSchema, uploadFormLayout } from '../../src/adt/sfpf.js';
import { requireOrSkip, SkipReason } from '../helpers/skip-policy.js';
import { getTestClient, requireSapCredentials } from './helpers.js';

const FORM = process.env.TEST_SFPF_FORM;
const PENDING_FORM = process.env.TEST_SFPF_PENDING_FORM;

describe('SFPF Adobe form objects', () => {
  let client: AdtClient;
  const safety = unrestrictedSafetyConfig();

  beforeAll(async () => {
    requireSapCredentials();
    client = getTestClient();
    client.http.setDiscoveryMap((await fetchDiscoveryDocument(client.http)).map);
  });

  const requireForm = (ctx: Parameters<typeof requireOrSkip>[0], name: string | undefined): string => {
    requireOrSkip(
      ctx,
      supportsServerDrivenObject(client.http, 'SFPF') || undefined,
      `${SkipReason.BACKEND_UNSUPPORTED}: SFPF collection not advertised`,
    );
    requireOrSkip(ctx, name, `${SkipReason.NO_FIXTURE}: set TEST_SFPF_FORM / TEST_SFPF_PENDING_FORM`);
    return name;
  };

  it('reads metadata and the AFF JSON with the data provider', async (ctx) => {
    const name = requireForm(ctx, FORM);
    const form = await getServerDrivenObject(client.http, safety, 'SFPF', name);
    expect(form.type).toBe('SFPF/5F');
    const source = form.source as { generalInformation?: { dataprovider?: string } };
    expect(source.generalInformation?.dataprovider).toBeTruthy();
  });

  it('reads the XDP layout and the v1 data schema', async (ctx) => {
    const name = requireForm(ctx, FORM);
    expect(await getFormLayout(client.http, safety, name)).toContain('http://ns.adobe.com/xdp/');
    expect(await getFormSchema(client.http, safety, name)).toMatch(/<schema[\s>]/);
  });

  it('uploads a layout into the active version, reads it back identical, and restores it', async (ctx) => {
    const name = requireForm(ctx, FORM);
    const original = await getFormLayout(client.http, safety, name);
    const changed = `${original.trimEnd()}\n<!-- arc-1 integration ${Date.now()} -->\n`;
    try {
      expect(await uploadFormLayout(client.http, safety, name, changed)).toEqual({
        version: 'active',
        bytes: Buffer.byteLength(changed, 'utf8'),
      });
      expect(await getFormLayout(client.http, safety, name)).toBe(changed);
    } finally {
      // best-effort-cleanup: put the original layout back
      await uploadFormLayout(client.http, safety, name, original);
    }
  });

  it('refuses an upload into a form with a pending inactive version', async (ctx) => {
    const name = requireForm(ctx, PENDING_FORM);
    await expect(
      uploadFormLayout(client.http, safety, name, '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>'),
    ).rejects.toThrow(/pending inactive version/);
  });
});
