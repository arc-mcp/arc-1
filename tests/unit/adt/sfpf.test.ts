import { describe, expect, it, vi } from 'vitest';
import { AdtApiError, AdtError, AdtSafetyError } from '../../../src/adt/errors.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';
import { type SafetyConfig, unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import {
  buildSimpleActionInput,
  getFormLayout,
  getFormSchema,
  parseSimpleActionResult,
  uploadFormLayout,
} from '../../../src/adt/sfpf.js';

const NAME = 'ZFORM_TEST';
const OBJ = '/sap/bc/adt/formobjects/sfpf5f/ZFORM_TEST';
const SOURCE = '{"formatVersion":"1","generalInformation":{"dataprovider":"ZFORM_TEST_FDP"}}';
const b64 = (s: string | Buffer): string => Buffer.from(s).toString('base64');

const metadata = (version: string): string =>
  '<?xml version="1.0" encoding="utf-8"?><blue:blueSource xmlns:blue="http://www.sap.com/wbobj/blue" ' +
  `xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="${NAME}" adtcore:type="SFPF/5F" adtcore:version="${version}">` +
  '<adtcore:packageRef adtcore:name="$TMP"/></blue:blueSource>';

/** Result envelope as SAP 816 returns it (shape captured live, payload shortened). */
const fileResult = (file: Buffer): string =>
  '<?xml version="1.0" encoding="utf-8"?><actions:actionResult status="OK" xmlns:actions="http://www.sap.com/adt/actions">' +
  '<genericui:uiInfo xmlns:genericui="http://www.sap.com/adt/genericui">' +
  '<genericui:schema><adtcore:content adtcore:type="application/vnd.sap.adt.serverdriven.schema.v1+json" adtcore:encoding="base64" xmlns:adtcore="http://www.sap.com/adt/core">e30=</adtcore:content></genericui:schema>' +
  `<genericui:content><adtcore:content adtcore:type="application/vnd.sap.adt.serverdriven.content.v1+json" adtcore:encoding="base64" xmlns:adtcore="http://www.sap.com/adt/core">${b64(JSON.stringify({ file: file.toString('base64') }))}</adtcore:content></genericui:content>` +
  '</genericui:uiInfo></actions:actionResult>';

const messageResult = (status: string, shortText: string): string =>
  `<?xml version="1.0" encoding="utf-8"?><actions:actionResult status="${status}" xmlns:actions="http://www.sap.com/adt/actions">` +
  `<actions:message><actions:shortText>${shortText}</actions:shortText></actions:message></actions:actionResult>`;

interface FakeForm {
  /** Version SAP's unversioned developer view reports. */
  developerView: 'active' | 'inactive';
  /** Whether an active version exists. */
  hasActive: boolean;
  layouts: Record<string, Buffer>;
  /** Simulate SAP storing something else than what was uploaded. */
  corruptUpload?: boolean;
  downloadError?: number;
  actionStatus?: string;
  activeLookupError?: number;
}

/** Fake ADT backend for one form object; records every request. */
function fakeSap(form: FakeForm): {
  http: AdtHttpClient;
  posts: Array<{ path: string; body: string; contentType?: string; accept?: string }>;
} {
  const posts: Array<{ path: string; body: string; contentType?: string; accept?: string }> = [];
  const http = {
    hasDiscoveryData: () => false,
    discoveryAcceptFor: () => undefined,
    get: vi.fn(async (path: string) => {
      if (path.includes('/source/main')) return { statusCode: 200, headers: {}, body: SOURCE };
      const asked = /version=(\w+)/.exec(path)?.[1];
      if (asked === 'active' && form.activeLookupError)
        throw new AdtApiError('Version lookup failed', form.activeLookupError, path);
      const version = asked === 'active' && form.hasActive ? 'active' : form.developerView;
      return { statusCode: 200, headers: {}, body: metadata(version) };
    }),
    post: vi.fn(async (path: string, body: string, contentType?: string, headers?: Record<string, string>) => {
      posts.push({ path, body, contentType, accept: headers?.Accept });
      if (form.actionStatus)
        return { statusCode: 200, headers: {}, body: messageResult(form.actionStatus, 'Please save') };
      const version = /key="model_version" value="(\w+)"/.exec(body)?.[1] ?? '';
      const action = path.split('/actions/')[1];
      if (action === 'download' && form.downloadError)
        throw new AdtApiError('Download failed', form.downloadError, path);
      if (action === 'upload') {
        const param = /<actions:parameter><adtcore:content[^>]*>([^<]+)</.exec(body)?.[1] ?? '';
        const file = Buffer.from(JSON.parse(Buffer.from(param, 'base64').toString()).file, 'base64');
        form.layouts[version] = form.corruptUpload ? Buffer.from('<other/>') : file;
        return { statusCode: 200, headers: {}, body: messageResult('OK', 'The file is uploaded successfully') };
      }
      if (action === 'downloadxsd') return { statusCode: 200, headers: {}, body: fileResult(Buffer.from('<schema/>')) };
      return { statusCode: 200, headers: {}, body: fileResult(form.layouts[version] ?? Buffer.alloc(0)) };
    }),
  };
  return { http: http as unknown as AdtHttpClient, posts };
}

const safety = (): SafetyConfig => unrestrictedSafetyConfig();
const XDP = '<?xml version="1.0" encoding="UTF-8"?><xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template/></xdp:xdp>';

describe('SFPF action envelope', () => {
  it('builds the input with model instance, escaped context and an optional parameter', () => {
    const plain = buildSimpleActionInput(OBJ, 'zform_test', 'active', SOURCE);
    expect(plain).toContain(`<genericui:contextEntry key="objectUri" value="${OBJ}"/>`);
    expect(plain).toContain('<genericui:contextEntry key="OBJECT_NAME" value="ZFORM_TEST"/>');
    expect(plain).toContain('<genericui:contextEntry key="model_version" value="active"/>');
    expect(plain).toContain(b64(SOURCE));
    expect(plain).not.toContain('<actions:parameter>');
    // The context is sent both inside the model instance and on the input root.
    expect(plain.match(/key="OBJECT_NAME"/g)).toHaveLength(2);

    const withParam = buildSimpleActionInput('/x?a=1&b="2"', NAME, 'inactive', SOURCE, { file: 'QQ==' });
    expect(withParam).toContain('value="/x?a=1&amp;b=&quot;2&quot;"');
    expect(withParam).toContain(
      `<actions:parameter><adtcore:content adtcore:type="application/json" adtcore:encoding="base64">${b64('{"file":"QQ=="}')}`,
    );
  });

  it('parses status, message and the double-encoded file content', () => {
    const ok = parseSimpleActionResult(fileResult(Buffer.from('<xdp/>')));
    expect(ok.status).toBe('OK');
    expect(Buffer.from(String(ok.content?.file), 'base64').toString()).toBe('<xdp/>');

    const err = parseSimpleActionResult(messageResult('E', 'No data provider is saved for this form yet'));
    expect(err).toEqual({ status: 'E', shortText: 'No data provider is saved for this form yet' });
  });
});

describe('SFPF layout and schema reads', () => {
  it('downloads the active layout via the download action', async () => {
    const { http, posts } = fakeSap({
      developerView: 'active',
      hasActive: true,
      layouts: { active: Buffer.from(XDP) },
    });
    expect(await getFormLayout(http, safety(), NAME)).toBe(XDP);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.path).toBe(`${OBJ}/actions/download`);
    expect(posts[0]?.contentType).toBe('application/vnd.sap.adt.serverdriven.actions.simple.input.v1+xml');
    expect(posts[0]?.accept).toBe('application/vnd.sap.adt.serverdriven.actions.simple.result.v1+xml');
    expect(posts[0]?.body).toContain('key="model_version" value="active"');
  });

  it('reads the schema with downloadxsd and works under a read-only safety config', async () => {
    const { http, posts } = fakeSap({ developerView: 'active', hasActive: true, layouts: {} });
    const readOnly = { ...safety(), allowWrites: false };
    expect(await getFormSchema(http, readOnly, NAME)).toBe('<schema/>');
    expect(posts[0]?.path).toBe(`${OBJ}/actions/downloadxsd`);
  });

  it('reports a form without layout instead of returning an empty file', async () => {
    const { http } = fakeSap({ developerView: 'active', hasActive: true, layouts: {} });
    await expect(getFormLayout(http, safety(), NAME)).rejects.toThrow(/returned no file/);
  });

  it('turns a non-OK action status into an AdtApiError with the SAP message', async () => {
    const { http } = fakeSap({ developerView: 'active', hasActive: true, layouts: {}, actionStatus: 'E' });
    const error = await getFormLayout(http, safety(), NAME).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdtApiError);
    expect(String((error as Error).message)).toContain('Please save');
  });
});

describe('SFPF layout upload', () => {
  it.each([SOURCE, '<schema/>', '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template></xdp:xdp>'])(
    'refuses a non-XDP payload before overwriting an active layout (%#)',
    async (source) => {
      const { http, posts } = fakeSap({
        developerView: 'active',
        hasActive: true,
        layouts: { active: Buffer.from(XDP) },
      });
      await expect(uploadFormLayout(http, safety(), NAME, source)).rejects.toThrow(/XDP/);
      expect(posts).toHaveLength(0);
    },
  );

  it.each([
    '<?xfa generator="Designer"?><xdp xmlns="http://ns.adobe.com/xdp/"><template/></xdp>',
    '<!-- layout --><form:xdp xmlns:form="http://ns.adobe.com/xdp/"><template/></form:xdp>',
  ])('accepts the XDP namespace regardless of the prefix (%#)', async (source) => {
    const { http } = fakeSap({ developerView: 'inactive', hasActive: false, layouts: {} });
    expect(await uploadFormLayout(http, safety(), NAME, source)).toEqual({ version: 'inactive', bytes: source.length });
  });

  it('uploads a new form into its inactive version and confirms the stored bytes', async () => {
    const form: FakeForm = { developerView: 'inactive', hasActive: false, layouts: {} };
    const { http, posts } = fakeSap(form);
    expect(await uploadFormLayout(http, safety(), NAME, XDP)).toEqual({ version: 'inactive', bytes: XDP.length });
    expect(posts.map((p) => p.path.split('/actions/')[1])).toEqual(['upload', 'download']);
    expect(form.layouts.inactive?.toString()).toBe(XDP);
  });

  it('uploads into the active version of an activated form, like Eclipse ADT', async () => {
    const form: FakeForm = { developerView: 'active', hasActive: true, layouts: { active: Buffer.from('<old/>') } };
    const { http, posts } = fakeSap(form);
    expect((await uploadFormLayout(http, safety(), NAME, XDP)).version).toBe('active');
    expect(posts[0]?.body).toContain('key="model_version" value="active"');
    expect(form.layouts.active?.toString()).toBe(XDP);
  });

  it('refuses an active form with a pending inactive version and uploads nothing', async () => {
    const { http, posts } = fakeSap({ developerView: 'inactive', hasActive: true, layouts: {} });
    const error = await uploadFormLayout(http, safety(), NAME, XDP).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdtError);
    expect(String((error as Error).message)).toMatch(/pending inactive version/s);
    expect(String((error as Error).message)).toContain('SAPActivate');
    expect(posts).toHaveLength(0);
  });

  it('reports a failure when SAP stores different bytes than were sent', async () => {
    const { http } = fakeSap({ developerView: 'inactive', hasActive: false, layouts: {}, corruptUpload: true });
    await expect(uploadFormLayout(http, safety(), NAME, XDP)).rejects.toThrow(/read back differs/);
  });

  it('distinguishes a failed read-back from a failed upload', async () => {
    const form: FakeForm = { developerView: 'active', hasActive: true, layouts: {}, downloadError: 404 };
    const { http, posts } = fakeSap(form);
    await expect(uploadFormLayout(http, safety(), NAME, XDP)).rejects.toThrow(/reported.*upload.*could not verify/i);
    expect(form.layouts.active?.toString()).toBe(XDP);
    expect(posts.map((p) => p.path.split('/actions/')[1])).toEqual(['upload', 'download']);
  });

  it('is blocked by a read-only safety config before any request', async () => {
    const { http, posts } = fakeSap({ developerView: 'inactive', hasActive: false, layouts: {} });
    await expect(uploadFormLayout(http, { ...safety(), allowWrites: false }, NAME, XDP)).rejects.toBeInstanceOf(
      AdtSafetyError,
    );
    expect(posts).toHaveLength(0);
    expect(http.get).not.toHaveBeenCalled();
  });
});

describe('SFPF version and encoding regressions', () => {
  it.each([403, 404, 503])('stops before upload when the active metadata lookup returns %s', async (status) => {
    const { http, posts } = fakeSap({
      developerView: 'inactive',
      hasActive: true,
      layouts: {},
      activeLookupError: status,
    });
    await expect(uploadFormLayout(http, safety(), NAME, XDP)).rejects.toMatchObject({ statusCode: status });
    expect(posts).toHaveLength(0);
  });

  it.each(['missing version', 'different object', 'different type'])(
    'refuses ambiguous metadata: %s',
    async (fault) => {
      const { http, posts } = fakeSap({ developerView: 'active', hasActive: true, layouts: {} });
      const xml = metadata('active');
      vi.spyOn(http, 'get').mockResolvedValue({
        statusCode: 200,
        headers: {},
        body:
          fault === 'missing version'
            ? xml.replace('adtcore:version="active"', '')
            : fault === 'different object'
              ? xml.replace(NAME, 'ZOTHER')
              : xml.replace('SFPF/5F', 'CLAS/OC'),
      });
      await expect(uploadFormLayout(http, safety(), NAME, XDP)).rejects.toThrow(/metadata/i);
      expect(posts).toHaveLength(0);
    },
  );

  const unsupported = [
    Buffer.from(`\uFEFF${XDP}`, 'utf16le'),
    Buffer.from(XDP, 'utf16le'),
    Buffer.from([0xc3, 0x28]),
    Buffer.from(XDP.replace('UTF-8', 'ISO-8859-1')),
  ];
  it.each(unsupported.map((bytes, index) => ({ bytes, index })))(
    'rejects unsupported layout bytes ($index)',
    async ({ bytes }) => {
      const { http } = fakeSap({ developerView: 'active', hasActive: true, layouts: { active: bytes } });
      await expect(getFormLayout(http, safety(), NAME)).rejects.toThrow(/UTF-8/);
    },
  );
  it('preserves a UTF-8 byte order mark and Unicode text on read and upload', async () => {
    const source = `\uFEFF${XDP.replace('<template/>', '<template>Москва</template>')}`;
    const bytes = Buffer.from(source);
    const { http } = fakeSap({ developerView: 'active', hasActive: true, layouts: { active: bytes } });
    expect(await getFormLayout(http, safety(), NAME)).toBe(source);
    expect(await uploadFormLayout(http, safety(), NAME, source)).toEqual({ version: 'active', bytes: bytes.length });
  });
  it.each([XDP.replace('UTF-8', 'UTF-16'), `${XDP}\ud800`])(
    'refuses an upload that cannot round-trip as UTF-8',
    async (source) => {
      const { http, posts } = fakeSap({ developerView: 'active', hasActive: true, layouts: {} });
      await expect(uploadFormLayout(http, safety(), NAME, source)).rejects.toThrow(/UTF-8/);
      expect(posts).toHaveLength(0);
    },
  );
});
