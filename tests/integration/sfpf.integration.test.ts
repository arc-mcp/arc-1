/**
 * Live SFPF (Adobe form) reads and layout upload. Contract: docs/research/abap-types/types/sfpf.md.
 * Form objects are system-specific, so the forms come from the environment:
 *   TEST_SFPF_FORM          an active ADT form with a layout, in a writable package (upload round trip)
 *   TEST_SFPF_PENDING_FORM  optional: an active form with a pending inactive version (upload refusal)
 *   TEST_SFPF_PACKAGE       optional: a writable package for a disposable form (create lifecycle)
 *   TEST_SFPF_DATA_PROVIDER optional: an active service definition usable from ABAP for Cloud Development
 *                           (same software component as TEST_SFPF_PACKAGE, or released); otherwise SAP
 *                           refuses the activation ("Language Version/Release_Contract does not match")
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { AdtClient } from '../../src/adt/client.js';
import { activate } from '../../src/adt/devtools.js';
import { fetchDiscoveryDocument } from '../../src/adt/discovery.js';
import { unrestrictedSafetyConfig } from '../../src/adt/safety.js';
import {
  createServerDrivenObject,
  deleteServerDrivenObject,
  getServerDrivenObject,
  readFormVersion,
  serverDrivenObjectUrl,
  supportsServerDrivenObject,
  updateServerDrivenObjectSource,
} from '../../src/adt/server-driven.js';
import { getFormLayout, getFormSchema, uploadFormLayout } from '../../src/adt/sfpf.js';
import { requireOrSkip, SkipReason } from '../helpers/skip-policy.js';
import { generateUniqueName } from './crud-harness.js';
import { getTestClient, requireSapCredentials } from './helpers.js';

const FORM = process.env.TEST_SFPF_FORM;
const PENDING_FORM = process.env.TEST_SFPF_PENDING_FORM;
const PACKAGE = process.env.TEST_SFPF_PACKAGE;
const DATA_PROVIDER = process.env.TEST_SFPF_DATA_PROVIDER;

/** A minimal XFA 3.3 layout: one page, one static text. */
const MINIMAL_XDP =
  '<?xml version="1.0" encoding="UTF-8"?><xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/">' +
  '<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1" layout="tb">' +
  '<pageSet><pageArea name="Page1"><contentArea x="20mm" y="20mm" w="170mm" h="257mm"/>' +
  '<medium stock="a4" short="210mm" long="297mm"/></pageArea></pageSet>' +
  '<subform name="body" w="170mm" layout="tb"><draw name="title" w="170mm" h="10mm">' +
  '<value><text>ARC-1 integration</text></value></draw></subform></subform></template></xdp:xdp>';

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

  it('creates a form, uploads a layout, activates it, edits its properties and description, and reactivates', async (ctx) => {
    requireForm(ctx, 'disposable');
    requireOrSkip(ctx, PACKAGE, `${SkipReason.NO_FIXTURE}: set TEST_SFPF_PACKAGE`);
    requireOrSkip(ctx, DATA_PROVIDER, `${SkipReason.NO_FIXTURE}: set TEST_SFPF_DATA_PROVIDER`);
    const name = generateUniqueName('ZARC1SFPF');
    const source = JSON.stringify({
      formatVersion: '1',
      header: { description: 'ARC-1 SFPF create', originalLanguage: 'en', abapLanguageVersion: 'cloudDevelopment' },
      generalInformation: { dataprovider: DATA_PROVIDER },
    });
    let created = false;
    try {
      // The same sequence as SAPWrite create (with source) + update include=layout + SAPActivate.
      await createServerDrivenObject(client.http, safety, 'SFPF', name, {
        package: PACKAGE as string,
        description: 'ARC-1 SFPF create',
        languageVersion: 'cloudDevelopment',
      });
      created = true;
      await updateServerDrivenObjectSource(client.http, safety, 'SFPF', name, source);
      expect(await uploadFormLayout(client.http, safety, name, MINIMAL_XDP)).toEqual({
        version: 'inactive',
        bytes: Buffer.byteLength(MINIMAL_XDP, 'utf8'),
      });
      const activation = await activate(client.http, safety, serverDrivenObjectUrl('SFPF', name), { name });
      expect(activation.success, activation.messages.join('\n')).toBe(true);

      const schema = await getFormSchema(client.http, safety, name);
      expect(schema).toMatch(/<schema[\s>]/);

      // Edit the active form: a property and the description in one save (source + metadata PUT), then activate.
      const editedSource = JSON.parse(source);
      editedSource.header.description = 'A & B';
      editedSource.generalInformation.fontEmbed = true;
      await updateServerDrivenObjectSource(client.http, safety, 'SFPF', name, JSON.stringify(editedSource));
      const reactivation = await activate(client.http, safety, serverDrivenObjectUrl('SFPF', name), { name });
      expect(reactivation.success, reactivation.messages.join('\n')).toBe(true);

      const form = await getServerDrivenObject(client.http, safety, 'SFPF', name, 'active');
      expect(form.version).toBe('active');
      expect(form.description).toBe('A & B');
      const stored = form.source as {
        header?: { description?: string };
        generalInformation?: { dataprovider?: string; fontEmbed?: boolean };
      };
      expect(stored.header?.description).toBe('A & B');
      expect(stored.generalInformation?.fontEmbed).toBe(true);
      expect(stored.generalInformation?.dataprovider?.toUpperCase()).toBe(DATA_PROVIDER?.toUpperCase());
      expect(await getFormLayout(client.http, safety, name)).toBe(MINIMAL_XDP);
      expect(await getFormSchema(client.http, safety, name)).toBe(schema);
      // No pending draft: the inactive lookup falls back to the active version.
      expect(await readFormVersion(client.http, safety, name, 'inactive')).toBe('active');
    } finally {
      if (created) {
        // best-effort-cleanup
        try {
          await deleteServerDrivenObject(client.http, safety, 'SFPF', name);
        } catch {
          // leave the object; generateUniqueName gives the next run a fresh name
        }
      }
    }
  });

  it('refuses an upload into a form with a pending inactive version', async (ctx) => {
    const name = requireForm(ctx, PENDING_FORM);
    await expect(
      uploadFormLayout(client.http, safety, name, '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>'),
    ).rejects.toThrow(/pending inactive version/);
  });
});
