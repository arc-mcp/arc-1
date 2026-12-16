import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AdtApiError, AdtNetworkError, AdtSafetyError } from '../../../src/adt/errors.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import {
  CTS_ACCEPT_TREE,
  CTS_CONTENT_TYPE_ORGANIZER,
  CTS_NAMESPACE_TM,
  createTransport,
  createTransportWithTarget,
  DEFAULT_RELEASE_TIMEOUT_MS,
  deleteTransport,
  failedReleaseReports,
  getObjectTransports,
  getTransport,
  getTransportInfo,
  inactiveObjectsForTransport,
  listTransportLayers,
  listTransports,
  listTransportTargets,
  parseReleaseReports,
  parseTransportNodeStates,
  reassignTransport,
  releaseTransport,
  releaseTransportAndWait,
  releaseTransportRecursive,
  removeObjectFromTransport,
  supportsExplicitTransportTarget,
} from '../../../src/adt/transport.js';
import type { TransportReleaseReport } from '../../../src/adt/types.js';

const fixturesDir = join(import.meta.dirname, '../../fixtures/xml');
const loadFixture = (name: string) => readFileSync(join(fixturesDir, name), 'utf-8');

function mockHttp(responseBody = ''): AdtHttpClient {
  return {
    get: vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: responseBody }),
    post: vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: responseBody }),
    put: vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: '' }),
    delete: vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: '' }),
    fetchCsrfToken: vi.fn(),
    withStatefulSession: vi.fn(),
  } as unknown as AdtHttpClient;
}

const enabledSafety = { ...unrestrictedSafetyConfig(), allowTransportWrites: true };

describe('Transport Management', () => {
  // ─── listTransports ────────────────────────────────────────────────

  describe('listTransports', () => {
    it('works when transports are enabled', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEVELOPER" tm:desc="Test transport" tm:status="D" tm:type="K"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety);
      expect(transports).toHaveLength(1);
      expect(transports[0]?.id).toBe('DEVK900001');
      expect(transports[0]?.owner).toBe('DEVELOPER');
      expect(transports[0]?.description).toBe('Test transport');
      expect(transports[0]?.status).toBe('D');
      expect(transports[0]?.type).toBe('K');
    });

    it('handles multiple transports', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV1" tm:desc="First" tm:status="D" tm:type="K"/>
        <tm:request tm:number="DEVK900002" tm:owner="DEV2" tm:desc="Second" tm:status="R" tm:type="K"/>
        <tm:request tm:number="DEVK900003" tm:owner="DEV1" tm:desc="Third" tm:status="D" tm:type="W"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety);
      expect(transports).toHaveLength(3);
      expect(transports[1]?.status).toBe('R'); // Released
    });

    it('filters by user when provided', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      await listTransports(http, enabledSafety, 'TESTUSER');
      const url = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toContain('user=TESTUSER');
    });

    it("sends user=* for SAP's wildcard owner query", async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      await listTransports(http, enabledSafety, '*');
      const url = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(new URL(url, 'https://sap.example').searchParams.get('user')).toBe('*');
    });

    it('sends requestType=KWT and target=true (sapcli pattern)', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      await listTransports(http, enabledSafety);
      const url = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toContain('requestType=KWT');
      expect(url).toContain('target=true');
    });

    it('sends requestStatus=DR by default', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      await listTransports(http, enabledSafety);
      const url = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toContain('requestStatus=DR');
    });

    it('sends requestStatus=D when status filter is D', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      await listTransports(http, enabledSafety, undefined, 'D');
      const url = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toContain('requestStatus=D');
    });

    it('filters status client-side as fallback', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV1" tm:desc="Modifiable" tm:status="D" tm:type="K"/>
        <tm:request tm:number="DEVK900002" tm:owner="DEV2" tm:desc="Released" tm:status="R" tm:type="K"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety, undefined, 'D');
      expect(transports).toHaveLength(1);
      expect(transports[0]?.status).toBe('D');
    });

    it('status=* returns all statuses', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV1" tm:desc="Modifiable" tm:status="D" tm:type="K"/>
        <tm:request tm:number="DEVK900002" tm:owner="DEV2" tm:desc="Released" tm:status="R" tm:type="K"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety, undefined, '*');
      expect(transports).toHaveLength(2);
    });

    it('handles empty response', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      const transports = await listTransports(http, enabledSafety);
      expect(transports).toEqual([]);
    });

    it('extracts tasks from transport requests', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEVELOPER" tm:desc="Test transport" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T" tm:owner="DEV1" tm:desc="Task 1" tm:status="D"/>
          <tm:task tm:number="DEVK900002T" tm:owner="DEV2" tm:desc="Task 2" tm:status="R"/>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety);
      expect(transports).toHaveLength(1);
      expect(transports[0]?.tasks).toHaveLength(2);
      expect(transports[0]?.tasks[0]).toEqual({
        id: 'DEVK900001T',
        description: 'Task 1',
        owner: 'DEV1',
        status: 'D',
        objects: [],
      });
      expect(transports[0]?.tasks[1]).toEqual({
        id: 'DEVK900002T',
        description: 'Task 2',
        owner: 'DEV2',
        status: 'R',
        objects: [],
      });
    });

    it('parses attributes in different order', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:desc="Reversed order" tm:type="K" tm:status="D" tm:owner="DEVELOPER" tm:number="DEVK900099"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety);
      expect(transports).toHaveLength(1);
      expect(transports[0]?.id).toBe('DEVK900099');
      expect(transports[0]?.owner).toBe('DEVELOPER');
      expect(transports[0]?.description).toBe('Reversed order');
      expect(transports[0]?.status).toBe('D');
      expect(transports[0]?.type).toBe('K');
    });
  });

  // ─── getTransport ──────────────────────────────────────────────────

  describe('getTransport', () => {
    it('returns transport details', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="A4HK900100" tm:owner="DEVELOPER" tm:desc="My transport" tm:status="D" tm:type="K"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transport = await getTransport(http, enabledSafety, 'A4HK900100');
      expect(transport).not.toBeNull();
      expect(transport?.id).toBe('A4HK900100');
    });

    it('reads repeated request attributes from a 758 detail response without expanding lists', async () => {
      const http = mockHttp(loadFixture('transport-released-a4h-758.xml'));
      const transport = await getTransport(http, enabledSafety, 'A4HK906291');
      expect(transport?.attributes).toHaveLength(14);
      expect(transport?.attributes?.[0]).toEqual({
        attribute: 'SAPCOMPONENT',
        value: 'DMIS,2020,0008',
        position: '000001',
      });
      expect(transport?.attributes?.[13]?.position).toBe('000014');
      const [listed] = await listTransports(http, enabledSafety);
      expect(listed).not.toHaveProperty('attributes');
    });

    it('decodes an attribute once without inventing a missing position', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm">
        <tm:request tm:number="A4HK900100"><tm:attributes tm:attribute="Z_REF" tm:value="A&amp;B&amp;lt;"/></tm:request>
      </tm:root>`;
      const transport = await getTransport(mockHttp(xml), enabledSafety, 'A4HK900100');
      expect(transport?.attributes).toStrictEqual([{ attribute: 'Z_REF', value: 'A&B&lt;' }]);
    });

    it('keeps empty attribute values and ignores attributes nested under tasks', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm">
        <tm:request tm:number="A4HK900100"><tm:attributes tm:attribute="Z_EMPTY" tm:value="" tm:position="000002"/></tm:request>
        <tm:request tm:number="A4HK900101"><tm:task><tm:attributes tm:attribute="Z_TASK" tm:value="x"/></tm:task></tm:request>
      </tm:root>`;
      expect((await getTransport(mockHttp(xml), enabledSafety, 'A4HK900100'))?.attributes).toEqual([
        { attribute: 'Z_EMPTY', value: '', position: '000002' },
      ]);
      expect(await getTransport(mockHttp(xml), enabledSafety, 'A4HK900101')).not.toHaveProperty('attributes');
    });

    it('does not copy task objects onto the request', async () => {
      // parseTransportList must read the request's DIRECT abap_object children. A recursive
      // search descends into <tm:task> whenever the request has none of its own, which would
      // duplicate task objects onto the request and stamp them with the request id.
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="A4HK900100" tm:owner="DEV" tm:desc="d" tm:status="D" tm:type="K">
          <tm:task tm:number="A4HK900101" tm:owner="DEV" tm:status="D">
            <tm:abap_object tm:pgmid="R3TR" tm:type="PROG" tm:name="Z_ONLY_IN_TASK" tm:wbtype="PROG/P"/>
          </tm:task>
        </tm:request>
      </tm:root>`;
      const transport = await getTransport(mockHttp(xml), enabledSafety, 'A4HK900100');
      expect(transport?.tasks[0]?.objects.map((o) => o.name)).toEqual(['Z_ONLY_IN_TASK']);
      expect(transport?.requestObjects).toBeUndefined();
    });

    it('surfaces objects recorded directly on the request (transport of copies)', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="A4HK900100" tm:owner="DEV" tm:desc="d" tm:status="D" tm:type="T">
          <tm:abap_object tm:pgmid="R3TR" tm:type="PROG" tm:name="Z_ON_REQUEST" tm:wbtype="PROG/P"/>
        </tm:request>
      </tm:root>`;
      const transport = await getTransport(mockHttp(xml), enabledSafety, 'A4HK900100');
      expect(transport?.requestObjects?.map((o) => o.name)).toEqual(['Z_ON_REQUEST']);
    });

    it('returns null when transport not found (Issue #26)', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      const transport = await getTransport(http, enabledSafety, 'NONEXISTENT');
      expect(transport).toBeNull();
    });

    it('parses an empty target as "Local Change Requests" (no transport route)', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="A4HK900100" tm:owner="DEVELOPER" tm:desc="My transport" tm:status="D" tm:type="K" tm:target="" tm:target_desc="Local Change Requests"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transport = await getTransport(http, enabledSafety, 'A4HK900100');
      expect(transport?.target).toBe('');
      expect(transport?.targetDesc).toBe('Local Change Requests');
    });

    it('parses a real transport target and description', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900200" tm:owner="DEVELOPER" tm:desc="Routed transport" tm:status="D" tm:type="K" tm:target="QAS" tm:target_desc="System QAS"/>
      </tm:root>`;
      const http = mockHttp(xml);
      const transport = await getTransport(http, enabledSafety, 'DEVK900200');
      expect(transport?.target).toBe('QAS');
      expect(transport?.targetDesc).toBe('System QAS');
    });
  });

  // ─── createTransport ───────────────────────────────────────────────

  describe('createTransport', () => {
    it('is blocked when transports not enabled', async () => {
      const http = mockHttp();
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(createTransport(http, safety, 'Test')).rejects.toThrow(AdtSafetyError);
    });

    it('creates transport when fully enabled', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEVK900002');
      const id = await createTransport(http, enabledSafety, 'New transport');
      expect(id).toBe('DEVK900002');
    });

    it('sends correct CreateCorrectionRequest body with explicit package', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'My description', 'ZPACKAGE');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('xmlns:asx="http://www.sap.com/abapxml"');
      expect(body).toContain('<DEVCLASS>ZPACKAGE</DEVCLASS>');
      expect(body).toContain('<REQUEST_TEXT>My description</REQUEST_TEXT>');
      expect(body).toContain('<REF/>');
      expect(body).toContain('<OPERATION>I</OPERATION>');
    });

    it('defaults DEVCLASS to $TMP when targetPackage is undefined', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<DEVCLASS>$TMP</DEVCLASS>');
    });

    it('defaults DEVCLASS to $TMP when targetPackage is empty string', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc', '');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<DEVCLASS>$TMP</DEVCLASS>');
    });

    it('explicit package overrides $TMP default', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc', 'ZTEST');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<DEVCLASS>ZTEST</DEVCLASS>');
      expect(body).not.toContain('<DEVCLASS>$TMP</DEVCLASS>');
    });

    it('includes <REF> when objectUrl is provided', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc', 'ZPACKAGE', '/sap/bc/adt/oo/classes/zcl_foo');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<REF>/sap/bc/adt/oo/classes/zcl_foo</REF>');
      expect(body).not.toContain('<REF/>');
    });

    it('escapes special characters in description and package', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'Test with "quotes" & <brackets>', 'Z&PKG');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('&amp;');
      expect(body).toContain('&lt;');
      expect(body).toContain('&quot;');
    });

    it('extracts transport ID as the last path segment of the response', async () => {
      const http = mockHttp('/com.sap.cts/object_record/A4HK900100');
      const id = await createTransport(http, enabledSafety, 'Test');
      expect(id).toBe('A4HK900100');
    });

    it('returns empty string when response body is empty', async () => {
      const http = mockHttp('');
      const id = await createTransport(http, enabledSafety, 'Test');
      expect(id).toBe('');
    });

    it('posts to bare /cts/transports URL when no transportLayer given', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc', 'ZPACKAGE');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transports');
    });

    it('appends ?transportLayer= query param when transportLayer is provided', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc', 'ZPACKAGE', undefined, 'ZDEV');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transports?transportLayer=ZDEV');
    });

    it('URL-encodes the transportLayer value', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc', 'ZPACKAGE', undefined, '/ABC/ DEV');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transports?transportLayer=%2FABC%2F%20DEV');
    });

    it('ignores a whitespace-only transportLayer (no query param)', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'desc', 'ZPACKAGE', undefined, '   ');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transports');
    });
  });

  // ─── createTransportWithTarget ─────────────────────────────────────

  describe('createTransportWithTarget', () => {
    // Verbatim response shape captured live from a4h (S/4HANA 2023).
    const okXml = `<?xml version="1.0" encoding="utf-8"?><tm:root tm:useraction="newrequest" xmlns:tm="http://www.sap.com/cts/adt/tm"><tm:request tm:number="A4HK905900" tm:desc="d" tm:type="K" tm:target="/TRG/" tm:target_desc="Group TRG"><tm:task/></tm:request></tm:root>`;

    it('is blocked when transports not enabled', async () => {
      const http = mockHttp();
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(createTransportWithTarget(http, safety, 'Test', '/TRG/')).rejects.toThrow(AdtSafetyError);
    });

    it('POSTs the tm:root/newrequest body with tm:target to /cts/transportrequests', async () => {
      const http = mockHttp(okXml);
      await createTransportWithTarget(http, enabledSafety, 'My req', '/TRG/', 'MARIAN');
      const [url, body, contentType] = (http.post as ReturnType<typeof vi.fn>).mock.calls[0] ?? [];
      expect(url).toBe('/sap/bc/adt/cts/transportrequests');
      expect(contentType).toBe('text/plain');
      expect(body).toContain('tm:useraction="newrequest"');
      expect(body).toContain('tm:target="/TRG/"');
      expect(body).toContain('tm:type="K"');
      expect(body).toContain('tm:desc="My req"');
      expect(body).toContain('tm:owner="MARIAN"');
    });

    it('omits tm:owner when no owner is given', async () => {
      const http = mockHttp(okXml);
      await createTransportWithTarget(http, enabledSafety, 'd', 'C11');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<tm:task/>');
      expect(body).not.toContain('tm:owner');
    });

    it('uses the logged-on ADT user when the task owner is omitted', async () => {
      const http = mockHttp(okXml);
      vi.mocked(http.get).mockResolvedValueOnce({ statusCode: 200, headers: {}, body: '{"userName":" CTSUSER "}' });
      await createTransportWithTarget(http, enabledSafety, 'd', 'C11');

      expect(vi.mocked(http.post).mock.calls[0]?.[1]).toContain('tm:owner="CTSUSER"');
    });

    it('escapes special characters in description and target', async () => {
      const http = mockHttp(okXml);
      await createTransportWithTarget(http, enabledSafety, 'A "B" & <C>', '/A&B/');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('&quot;');
      expect(body).toContain('&amp;');
      expect(body).toContain('&lt;');
    });

    it('extracts the new request number from the tm:root response', async () => {
      const http = mockHttp(okXml);
      const id = await createTransportWithTarget(http, enabledSafety, 'd', '/TRG/');
      expect(id).toBe('A4HK905900');
    });
  });

  // ─── listTransportLayers ───────────────────────────────────────────

  describe('listTransportLayers', () => {
    // Verbatim shape captured live from a4h (S/4HANA 2023).
    const layersXml = `<?xml version="1.0" encoding="utf-8"?><nameditem:namedItemList xmlns:nameditem="http://www.sap.com/adt/nameditem"><nameditem:totalItemCount>3</nameditem:totalItemCount><nameditem:namedItem><nameditem:name/><nameditem:description>Transport Layer for Local Developments (No Transport)</nameditem:description><nameditem:data/></nameditem:namedItem><nameditem:namedItem><nameditem:name>SAP</nameditem:name><nameditem:description>Transport Layer for SAP Standard Objects</nameditem:description><nameditem:data/></nameditem:namedItem><nameditem:namedItem><nameditem:name>ZDEV</nameditem:name><nameditem:description>gCTS generated&lt;p&gt;Target: &lt;b&gt;DEV&lt;/b&gt;&lt;/p&gt;</nameditem:description><nameditem:data>DEV</nameditem:data></nameditem:namedItem></nameditem:namedItemList>`;

    it('GETs the transportlayers value-help endpoint', async () => {
      const http = mockHttp(layersXml);
      await listTransportLayers(http, enabledSafety);
      const url = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/packages/valuehelps/transportlayers');
    });

    it('parses name, description and resolved target', async () => {
      const http = mockHttp(layersXml);
      const layers = await listTransportLayers(http, enabledSafety);
      expect(layers).toHaveLength(3);
      // Empty-name entry = the local/no-transport layer; no target key.
      expect(layers[0]).toEqual({ name: '', description: 'Transport Layer for Local Developments (No Transport)' });
      expect(layers[1]).toEqual({ name: 'SAP', description: 'Transport Layer for SAP Standard Objects' });
      expect(layers[2].name).toBe('ZDEV');
      expect(layers[2].target).toBe('DEV');
      // Embedded HTML in the description is stripped.
      expect(layers[2].description).toBe('gCTS generated Target: DEV');
    });

    it('returns an empty array when no layers are defined', async () => {
      const http = mockHttp(
        '<?xml version="1.0"?><nameditem:namedItemList xmlns:nameditem="http://www.sap.com/adt/nameditem"><nameditem:totalItemCount>0</nameditem:totalItemCount></nameditem:namedItemList>',
      );
      const layers = await listTransportLayers(http, enabledSafety);
      expect(layers).toEqual([]);
    });

    it('decodes standard XML entities (&apos; / &amp;) in description and target', async () => {
      // name is an identifier passed back verbatim; description/data go through clean().
      const xml = `<?xml version="1.0" encoding="utf-8"?><nameditem:namedItemList xmlns:nameditem="http://www.sap.com/adt/nameditem"><nameditem:totalItemCount>1</nameditem:totalItemCount><nameditem:namedItem><nameditem:name>ZDEV</nameditem:name><nameditem:description>Smith &amp; O&apos;Hara&apos;s layer</nameditem:description><nameditem:data>O&apos;HARA</nameditem:data></nameditem:namedItem></nameditem:namedItemList>`;
      const http = mockHttp(xml);
      const layers = await listTransportLayers(http, enabledSafety);
      expect(layers[0].name).toBe('ZDEV');
      expect(layers[0].description).toBe("Smith & O'Hara's layer");
      expect(layers[0].target).toBe("O'HARA");
    });

    it('is allowed read-only (does not require allowTransportWrites)', async () => {
      const http = mockHttp(layersXml);
      const readOnly = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(listTransportLayers(http, readOnly)).resolves.toHaveLength(3);
    });
  });

  // ─── listTransportTargets ──────────────────────────────────────────

  describe('listTransportTargets', () => {
    // Verbatim shape captured live from a4h's official target value help.
    const targetsXml = `<?xml version="1.0" encoding="utf-8"?><nameditem:namedItemList xmlns:nameditem="http://www.sap.com/adt/nameditem"><nameditem:totalItemCount>2</nameditem:totalItemCount><nameditem:namedItem><nameditem:name>DEV</nameditem:name><nameditem:description>gCTS generated</nameditem:description><nameditem:data/></nameditem:namedItem><nameditem:namedItem><nameditem:name/><nameditem:description>blank ignored</nameditem:description><nameditem:data/></nameditem:namedItem></nameditem:namedItemList>`;

    it('GETs the official target value-help endpoint', async () => {
      const http = mockHttp(targetsXml);
      await listTransportTargets(http, enabledSafety);
      const url = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transportrequests/valuehelp/target?maxItemCount=200');
    });

    it('parses target name + description and drops blank-name entries', async () => {
      const http = mockHttp(targetsXml);
      const targets = await listTransportTargets(http, enabledSafety);
      expect(targets).toEqual([{ name: 'DEV', description: 'gCTS generated' }]);
    });
  });

  // ─── supportsExplicitTransportTarget (discovery gate) ──────────────

  describe('supportsExplicitTransportTarget', () => {
    const fakeHttp = (hasData: boolean, accept?: string) =>
      ({ hasDiscoveryData: () => hasData, discoveryAcceptFor: () => accept }) as unknown as AdtHttpClient;

    it('returns undefined when discovery has not been loaded', () => {
      expect(supportsExplicitTransportTarget(fakeHttp(false))).toBeUndefined();
    });

    it('returns true when cts/transportrequests advertises the transportorganizer accept type', () => {
      expect(supportsExplicitTransportTarget(fakeHttp(true, 'application/vnd.sap.adt.transportorganizer.v1+xml'))).toBe(
        true,
      );
    });

    it('returns false when discovery is loaded but the capability is absent (NW 7.50)', () => {
      expect(supportsExplicitTransportTarget(fakeHttp(true, undefined))).toBe(false);
      expect(supportsExplicitTransportTarget(fakeHttp(true, 'application/vnd.sap.as+xml'))).toBe(false);
    });
  });

  // ─── releaseTransport ──────────────────────────────────────────────

  describe('releaseTransport', () => {
    it('is blocked when transports not enabled', async () => {
      const http = mockHttp();
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(releaseTransport(http, safety, 'DEVK900001')).rejects.toThrow(AdtSafetyError);
    });

    it('posts to newreleasejobs endpoint', async () => {
      const http = mockHttp();
      await releaseTransport(http, enabledSafety, 'DEVK900001');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toContain('/sap/bc/adt/cts/transportrequests/DEVK900001/newreleasejobs');
    });

    it('encodes transport ID in URL', async () => {
      const http = mockHttp();
      await releaseTransport(http, enabledSafety, 'A4HK900100');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toContain('A4HK900100');
    });

    it('returns the parsed release report', async () => {
      const http = mockHttp(loadFixture('transport-release-report-success.xml'));
      const reports = await releaseTransport(http, enabledSafety, 'A4HK906303');
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ status: 'released', released: true });
    });

    it('returns [] for an empty 200 body (graceful)', async () => {
      const http = mockHttp('');
      expect(await releaseTransport(http, enabledSafety, 'DEVK900001')).toEqual([]);
    });
  });

  // ─── parseReleaseReports / failedReleaseReports ────────────────────

  describe('parseReleaseReports', () => {
    it('parses a clean release report (no messages)', () => {
      const reports = parseReleaseReports(loadFixture('transport-release-report-success.xml'));
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ reporter: 'transportrelease', status: 'released', released: true });
      expect(reports[0]?.statusText).toContain('successfully released');
      expect(reports[0]?.triggeringUri).toContain('A4HK906303');
      expect(reports[0]?.messages).toEqual([]);
    });

    it('parses a real blocked release (abortrelapifail + finding)', () => {
      // Real a4h 758 capture: releasing an empty/unclassified task. The checkMessage carries a nested
      // atom:link (longtext) child the parser must ignore.
      const reports = parseReleaseReports(loadFixture('transport-release-report-blocked.xml'));
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ reporter: 'transportrelease', status: 'abortrelapifail', released: false });
      expect(reports[0]?.statusText).toContain('has failed');
      expect(reports[0]?.messages).toHaveLength(1);
      expect(reports[0]?.messages[0]).toMatchObject({ severity: 'error', type: 'E' });
      expect(reports[0]?.messages[0]?.text).toContain('unclassified');
    });

    it('maps chkrun severity codes (E→error, W→warning, else info)', () => {
      const xml = `<tm:root xmlns:tm="t"><tm:releasereports>
        <chkrun:checkReport xmlns:chkrun="c" chkrun:reporter="atc" chkrun:status="abortrelapifail" chkrun:statusText="x">
          <chkrun:checkMessageList>
            <chkrun:checkMessage chkrun:type="E" chkrun:shortText="err" chkrun:uri="/a#start=1,2"/>
            <chkrun:checkMessage chkrun:type="W" chkrun:shortText="warn"/>
            <chkrun:checkMessage chkrun:type="I" chkrun:shortText="info"/>
          </chkrun:checkMessageList>
        </chkrun:checkReport></tm:releasereports></tm:root>`;
      const [report] = parseReleaseReports(xml);
      expect(report?.messages.map((m) => m.severity)).toEqual(['error', 'warning', 'info']);
      expect(report?.messages[0]?.uri).toBe('/a#start=1,2');
    });

    it('returns [] for empty or report-less XML (graceful)', () => {
      expect(parseReleaseReports('')).toEqual([]);
      expect(parseReleaseReports('<tm:root xmlns:tm="x"/>')).toEqual([]);
    });
  });

  describe('failedReleaseReports', () => {
    const report = (status: string, released: boolean): TransportReleaseReport => ({
      reporter: 'transportrelease',
      status,
      statusText: '',
      released,
      messages: [],
    });

    it('flags non-released reports, ignores clean and status-less ones (fail-soft)', () => {
      expect(failedReleaseReports([report('released', true)])).toEqual([]);
      expect(failedReleaseReports([report('', false)])).toEqual([]); // status-less = not a confirmed failure
      const blocked = report('abortrelapifail', false);
      expect(failedReleaseReports([blocked])).toEqual([blocked]);
    });
  });

  // ─── deleteTransport ───────────────────────────────────────────────

  describe('deleteTransport', () => {
    it('is blocked when transports not enabled', async () => {
      const http = mockHttp();
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(deleteTransport(http, safety, 'DEVK900001')).rejects.toThrow(AdtSafetyError);
    });

    it('sends DELETE to correct URL', async () => {
      const http = mockHttp();
      await deleteTransport(http, enabledSafety, 'DEVK900001');
      const url = (http.delete as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transportrequests/DEVK900001');
    });

    it('encodes transport ID in URL', async () => {
      const http = mockHttp();
      await deleteTransport(http, enabledSafety, 'A4HK900100');
      const url = (http.delete as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toContain('A4HK900100');
    });

    it('recursive checks allowedTransports per child task', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900099" tm:owner="DEV1" tm:desc="Task 1" tm:status="D"/>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      // Only parent ID is allowed, child is not
      const safety = { ...enabledSafety, allowedTransports: ['DEVK900001'] };
      await expect(deleteTransport(http, safety, 'DEVK900001', true)).rejects.toThrow(AdtSafetyError);
    });

    it('recursive deletes unreleased tasks before parent', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D"/>
          <tm:task tm:number="DEVK900001T2" tm:owner="DEV2" tm:desc="Task 2" tm:status="D"/>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      await deleteTransport(http, enabledSafety, 'DEVK900001', true);
      const deleteCalls = (http.delete as ReturnType<typeof vi.fn>).mock.calls;
      expect(deleteCalls).toHaveLength(3);
      expect(deleteCalls[0]?.[0]).toContain('DEVK900001T1');
      expect(deleteCalls[1]?.[0]).toContain('DEVK900001T2');
      expect(deleteCalls[2]?.[0]).toContain('DEVK900001');
    });

    it('recursive skips already-released tasks', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="R"/>
          <tm:task tm:number="DEVK900001T2" tm:owner="DEV2" tm:desc="Task 2" tm:status="D"/>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      await deleteTransport(http, enabledSafety, 'DEVK900001', true);
      const deleteCalls = (http.delete as ReturnType<typeof vi.fn>).mock.calls;
      expect(deleteCalls).toHaveLength(2); // Only T2 + parent
      expect(deleteCalls[0]?.[0]).toContain('DEVK900001T2');
      expect(deleteCalls[1]?.[0]).toContain('DEVK900001');
    });

    it('does not fetch or PUT when removeLockedObjects is false (backward compatible)', async () => {
      const http = mockHttp();
      await deleteTransport(http, enabledSafety, 'DEVK900001');
      expect((http.get as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
      expect((http.put as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    });

    it('removeLockedObjects strips locked objects via a removeobject PUT, then deletes the request', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D">
            <tm:abap_object tm:pgmid="R3TR" tm:type="DEVC" tm:name="ZGHOST" tm:wbtype="DEVC/K" tm:obj_desc="Package" tm:lock_status="X" tm:position="000001"/>
          </tm:task>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      await deleteTransport(http, enabledSafety, 'DEVK900001', false, true);

      const putCalls = (http.put as ReturnType<typeof vi.fn>).mock.calls;
      expect(putCalls).toHaveLength(1);
      // PUT (not POST) to the TASK URI — POST silently no-ops on the SAP side.
      expect(putCalls[0]?.[0]).toBe('/sap/bc/adt/cts/transportrequests/DEVK900001T1');
      const body = putCalls[0]?.[1] as string;
      expect(body).toContain('tm:useraction="removeobject"');
      expect(body).toContain('tm:number="DEVK900001T1"');
      expect(body).toContain('tm:pgmid="R3TR"');
      expect(body).toContain('tm:type="DEVC"');
      expect(body).toContain('tm:name="ZGHOST"');
      expect(body).toContain('tm:position="000001"');
      expect(putCalls[0]?.[2]).toBe(CTS_CONTENT_TYPE_ORGANIZER);

      const deleteCalls = (http.delete as ReturnType<typeof vi.fn>).mock.calls;
      // recursive=false → only the request itself is deleted, after the lock is cleared.
      expect(deleteCalls).toHaveLength(1);
      expect(deleteCalls[0]?.[0]).toBe('/sap/bc/adt/cts/transportrequests/DEVK900001');
    });

    it('removeLockedObjects only touches locked objects, not unlocked ones', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D">
            <tm:abap_object tm:pgmid="R3TR" tm:type="DEVC" tm:name="ZGHOST" tm:lock_status="X" tm:position="000001"/>
            <tm:abap_object tm:pgmid="R3TR" tm:type="CLAS" tm:name="ZCL_OK" tm:lock_status="" tm:position="000002"/>
          </tm:task>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      await deleteTransport(http, enabledSafety, 'DEVK900001', false, true);

      const putCalls = (http.put as ReturnType<typeof vi.fn>).mock.calls;
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0]?.[1]).toContain('tm:name="ZGHOST"');
      expect(putCalls[0]?.[1]).not.toContain('ZCL_OK');
    });

    it('removeLockedObjects + recursive strips the lock, then deletes the task, then the request', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D">
            <tm:abap_object tm:pgmid="R3TR" tm:type="DEVC" tm:name="ZGHOST" tm:lock_status="X" tm:position="000001"/>
          </tm:task>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      await deleteTransport(http, enabledSafety, 'DEVK900001', true, true);

      // The locked object must be stripped (PUT removeobject) BEFORE the task is deleted,
      // otherwise ADT refuses to delete the task ("...contains locked objects").
      const putCalls = (http.put as ReturnType<typeof vi.fn>).mock.calls;
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0]?.[0]).toBe('/sap/bc/adt/cts/transportrequests/DEVK900001T1');
      expect(putCalls[0]?.[1]).toContain('tm:useraction="removeobject"');

      const deleteCalls = (http.delete as ReturnType<typeof vi.fn>).mock.calls;
      expect(deleteCalls).toHaveLength(2);
      expect(deleteCalls[0]?.[0]).toBe('/sap/bc/adt/cts/transportrequests/DEVK900001T1');
      expect(deleteCalls[1]?.[0]).toBe('/sap/bc/adt/cts/transportrequests/DEVK900001');
    });
  });

  // ─── removeObjectFromTransport ─────────────────────────────────────

  describe('removeObjectFromTransport', () => {
    // A non-locked object on purpose: removal must work regardless of lock status.
    const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
      <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
        <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D">
          <tm:abap_object tm:pgmid="R3TR" tm:type="DEVC" tm:name="ZFOO" tm:obj_desc="Package" tm:lock_status="" tm:position="000002"/>
        </tm:task>
      </tm:request>
    </tm:root>`;

    it('is blocked when transports not enabled', async () => {
      const http = mockHttp(xml);
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(removeObjectFromTransport(http, safety, 'DEVK900001', 'R3TR', 'DEVC', 'ZFOO')).rejects.toThrow(
        AdtSafetyError,
      );
    });

    it('removes the matching object via a removeobject PUT to its task and keeps the request', async () => {
      const http = mockHttp(xml);
      const res = await removeObjectFromTransport(http, enabledSafety, 'DEVK900001', 'R3TR', 'DEVC', 'ZFOO');
      expect(res.taskId).toBe('DEVK900001T1');

      const putCalls = (http.put as ReturnType<typeof vi.fn>).mock.calls;
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0]?.[0]).toBe('/sap/bc/adt/cts/transportrequests/DEVK900001T1');
      const body = putCalls[0]?.[1] as string;
      expect(body).toContain('tm:useraction="removeobject"');
      expect(body).toContain('tm:name="ZFOO"');
      expect(body).toContain('tm:position="000002"'); // real position from the GET, not a guessed default

      // The request itself is NOT deleted.
      expect((http.delete as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    });

    it('matches the full key (pgmid+type+name) case-insensitively', async () => {
      const http = mockHttp(xml);
      const res = await removeObjectFromTransport(http, enabledSafety, 'DEVK900001', 'r3tr', 'devc', 'zfoo');
      expect(res.object.name).toBe('ZFOO');
    });

    it('throws when the object is not in the transport', async () => {
      const http = mockHttp(xml);
      await expect(
        removeObjectFromTransport(http, enabledSafety, 'DEVK900001', 'R3TR', 'CLAS', 'ZBAR'),
      ).rejects.toThrow(/not in transport/);
    });
  });

  // ─── reassignTransport ────────────────────────────────────────────

  describe('reassignTransport', () => {
    it('is blocked when transports not enabled', async () => {
      const http = mockHttp();
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(reassignTransport(http, safety, 'DEVK900001', 'NEWUSER')).rejects.toThrow(AdtSafetyError);
    });

    it('sends the same owner in the query and XML body', async () => {
      const http = mockHttp();
      await reassignTransport(http, enabledSafety, 'DEVK900001', 'NEWUSER');
      expect((http.put as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
        '/sap/bc/adt/cts/transportrequests/DEVK900001?targetuser=NEWUSER',
      );
      const body = (http.put as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('tm:useraction="changeowner"');
      expect(body).toContain('tm:targetuser="NEWUSER"');
      expect(body).toContain('tm:number="DEVK900001"');
    });

    it('escapes special characters in owner name', async () => {
      const http = mockHttp();
      await reassignTransport(http, enabledSafety, 'DEVK900001', 'USER<&>');
      expect((http.put as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
        '/sap/bc/adt/cts/transportrequests/DEVK900001?targetuser=USER%3C%26%3E',
      );
      const body = (http.put as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('&lt;');
      expect(body).toContain('&amp;');
    });

    it('uses correct CTS_CONTENT_TYPE_ORGANIZER media type', async () => {
      const http = mockHttp();
      await reassignTransport(http, enabledSafety, 'DEVK900001', 'NEWUSER');
      const calls = (http.put as ReturnType<typeof vi.fn>).mock.calls[0];
      const contentType = calls?.[2] as string;
      const headers = calls?.[3] as Record<string, string>;
      expect(contentType).toBe(CTS_CONTENT_TYPE_ORGANIZER);
      expect(headers.Accept).toBe(CTS_CONTENT_TYPE_ORGANIZER);
    });

    it('recursive reassigns unreleased tasks before parent', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D"/>
          <tm:task tm:number="DEVK900001T2" tm:owner="DEV2" tm:desc="Task 2" tm:status="D"/>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      await reassignTransport(http, enabledSafety, 'DEVK900001', 'NEWUSER', true);
      const putCalls = (http.put as ReturnType<typeof vi.fn>).mock.calls;
      // get call uses http.get, put calls are: task1, task2, parent
      expect(putCalls).toHaveLength(3);
      expect(putCalls.map((call) => call[0])).toEqual([
        '/sap/bc/adt/cts/transportrequests/DEVK900001T1?targetuser=NEWUSER',
        '/sap/bc/adt/cts/transportrequests/DEVK900001T2?targetuser=NEWUSER',
        '/sap/bc/adt/cts/transportrequests/DEVK900001?targetuser=NEWUSER',
      ]);
    });

    it('recursive skips already-released tasks', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="R"/>
          <tm:task tm:number="DEVK900001T2" tm:owner="DEV2" tm:desc="Task 2" tm:status="D"/>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      await reassignTransport(http, enabledSafety, 'DEVK900001', 'NEWUSER', true);
      const putCalls = (http.put as ReturnType<typeof vi.fn>).mock.calls;
      expect(putCalls).toHaveLength(2); // Only T2 + parent
      expect(putCalls.map((call) => call[0])).toEqual([
        '/sap/bc/adt/cts/transportrequests/DEVK900001T2?targetuser=NEWUSER',
        '/sap/bc/adt/cts/transportrequests/DEVK900001?targetuser=NEWUSER',
      ]);
    });
  });

  // ─── createTransport with type ────────────────────────────────────

  // K/W/T transport type is no longer driven by the request body — the
  // CreateCorrectionRequest endpoint infers the type from the target
  // package's transport route in TADIR. The legacy `transportType`
  // parameter has been removed from createTransport's signature, so per-type
  // body assertions no longer reflect reality.

  // ─── releaseTransportRecursive ────────────────────────────────────

  describe('releaseTransportRecursive', () => {
    const transportTree = (parentStatus: string, taskStatuses: string[] = []) =>
      `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="${parentStatus}" tm:type="K">
          ${taskStatuses
            .map(
              (status, index) =>
                `<tm:task tm:number="DEVK900001T${index + 1}" tm:owner="DEV${index + 1}" tm:desc="Task ${index + 1}" tm:status="${status}"/>`,
            )
            .join('')}
        </tm:request>
      </tm:root>`;

    it('is blocked when transports not enabled', async () => {
      const http = mockHttp();
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      await expect(releaseTransportRecursive(http, safety, 'DEVK900001')).rejects.toThrow(AdtSafetyError);
    });

    it('releases unreleased tasks before parent', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['D', 'D']) })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('R') });
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-success.xml'),
      });
      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');
      const postCalls = (http.post as ReturnType<typeof vi.fn>).mock.calls;
      // Posts: task1 release, task2 release, parent release
      expect(postCalls).toHaveLength(3);
      expect(postCalls[0]?.[0] as string).toContain('DEVK900001T1');
      expect(postCalls[1]?.[0] as string).toContain('DEVK900001T2');
      expect(postCalls[2]?.[0] as string).toContain('DEVK900001');
      expect(result.released).toEqual(['DEVK900001T1', 'DEVK900001T2', 'DEVK900001']);
      expect(result.outcome).toBe('released');
      expect(result.verified).toBe(true);
      expect(result.intended).toEqual([
        expect.objectContaining({ id: 'DEVK900001', lastStatus: 'R', confirmation: 'observed_terminal' }),
        expect.objectContaining({ id: 'DEVK900001T1', confirmation: 'parent_terminal' }),
        expect.objectContaining({ id: 'DEVK900001T2', confirmation: 'parent_terminal' }),
      ]);
    });

    it('skips already-released tasks', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['R', 'D']) })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('R') });
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-success.xml'),
      });
      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');
      expect(result.released).toEqual(['DEVK900001T1', 'DEVK900001T2', 'DEVK900001']);
      const postCalls = (http.post as ReturnType<typeof vi.fn>).mock.calls;
      expect(postCalls).toHaveLength(2);
      expect(postCalls[0]?.[0] as string).toContain('DEVK900001T2');
      expect(postCalls[1]?.[0] as string).toContain('DEVK900001');
    });

    it('advances immediately from an observed O task to the remaining D task phase', async () => {
      const http = mockHttp();
      const sleep = vi.fn(async () => {});
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['O', 'D']) })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['R', 'D']) })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('R') });
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-success.xml'),
      });

      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001', { sleep });
      const postedIds = (http.post as ReturnType<typeof vi.fn>).mock.calls.map((call) => String(call[0]));

      expect(result.outcome).toBe('released');
      expect(postedIds).toHaveLength(2);
      expect(postedIds[0]).toContain('DEVK900001T2');
      expect(postedIds[1]).toContain('DEVK900001');
      expect(sleep).not.toHaveBeenCalled();
    });

    it('returns list of all released IDs in order', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('R') });
      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');
      expect(result.released).toEqual(['DEVK900001']);
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('skips already-released parent (retry-safe)', async () => {
      const http = mockHttp(transportTree('R'));
      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');
      // Parent already released — no release calls, but the terminal postcondition is explicit.
      expect(result.released).toEqual(['DEVK900001']);
      expect(result.verified).toBe(true);
      expect(result.polls).toBe(0);
      expect((http.post as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    });

    it('a task that cannot release on its own (e.g. unclassified) does NOT abort the parent release', async () => {
      // Live reality (a4h 758): releasing an empty/unclassified task returns abortrelapifail, but the
      // parent request release still succeeds and folds it in. The parent report is authoritative.
      const blocked = loadFixture('transport-release-report-blocked.xml'); // the task release "fails"
      const success = loadFixture('transport-release-report-success.xml'); // the parent release succeeds
      const http = {
        get: vi
          .fn()
          .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['D']) })
          .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['D']) })
          .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('R') }),
        post: vi.fn().mockImplementation((url: unknown) =>
          Promise.resolve({
            statusCode: 200,
            headers: {},
            body: String(url).includes('DEVK900001T1') ? blocked : success,
          }),
        ),
        put: vi.fn(),
        delete: vi.fn(),
        fetchCsrfToken: vi.fn(),
        withStatefulSession: vi.fn(),
      } as unknown as AdtHttpClient;
      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');
      // Both the task and the parent were attempted; the benign task failure did not abort the parent.
      expect((http.post as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
      expect(result.released).toContain('DEVK900001'); // parent released
      expect(result.released).toContain('DEVK900001T1'); // final CTS state is authoritative
      expect(result.reportConflicts).toEqual(['DEVK900001T1']);
      // Returned reports are the authoritative parent release → clean.
      expect(result.reports.every((r) => r.released)).toBe(true);
    });

    it('trusts refreshed parent status R when SAP returns a contradictory failed report', async () => {
      const draftXml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K"/>
      </tm:root>`;
      const releasedXml = draftXml.replace('tm:status="D"', 'tm:status="R"');
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: draftXml })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: draftXml })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: releasedXml });
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-blocked.xml'),
      });

      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');

      expect(result.released).toContain('DEVK900001');
      expect(result.reports.some((r) => !r.released)).toBe(true); // raw SAP report is preserved
      expect(result.reportConflicts).toEqual(['DEVK900001']);
      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('keeps a failed parent report authoritative when refreshed state is not released', async () => {
      const http = mockHttp(transportTree('D'));
      const sleep = vi.fn(async () => undefined);
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-blocked.xml'),
      });

      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001', {
        sleep,
      });

      expect(result.released).not.toContain('DEVK900001');
      expect(failedReleaseReports(result.reports)).toHaveLength(1);
      expect(result.outcome).toBe('blocked');
      expect(result.verified).toBe(false);
      expect(http.get).toHaveBeenCalledTimes(3);
      expect(sleep).not.toHaveBeenCalled();
    });

    it('returns a definitively blocked single release without exhausting the polling budget', async () => {
      const http = mockHttp(transportTree('D'));
      const sleep = vi.fn(async () => undefined);
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-blocked.xml'),
      });

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', { sleep });

      expect(result).toMatchObject({ outcome: 'blocked', verified: false, polls: 1 });
      expect(http.get).toHaveBeenCalledTimes(2);
      expect(sleep).not.toHaveBeenCalled();
    });

    it('refuses recursive release under a restrictive transport allowlist before CTS reads or writes', async () => {
      const http = mockHttp(transportTree('D', ['D', 'D']));
      const safety = {
        ...enabledSafety,
        allowedTransports: ['DEVK900001', 'DEVK900001T1'],
      };

      await expect(releaseTransportRecursive(http, safety, 'DEVK900001')).rejects.toThrow(AdtSafetyError);
      expect(http.get).not.toHaveBeenCalled();
      expect(http.post).not.toHaveBeenCalled();
    });

    it('allows recursive release under an explicit all-transports policy', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('R') });

      const result = await releaseTransportRecursive(
        http,
        { ...enabledSafety, allowedTransports: ['*'] },
        'DEVK900001',
      );

      expect(result).toMatchObject({ outcome: 'released', verified: true, released: ['DEVK900001'] });
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('does not submit the parent when a child appears in the fresh pre-parent snapshot', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['D']) })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['R', 'D']) });

      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');

      expect(result.intended.map((node) => node.id)).toEqual(['DEVK900001', 'DEVK900001T1']);
      expect(result).toMatchObject({
        outcome: 'unknown',
        verified: false,
        released: ['DEVK900001T1'],
        unexpectedChildren: ['DEVK900001T2'],
      });
      expect(result.lastReadError).toContain('before parent release');
      expect((http.post as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
      expect((http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string).toContain('DEVK900001T1');
    });

    it('refuses exact-set verification when a child appears in the post-parent readback', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['D']) })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['R']) })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('R', ['R', 'R']) });

      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001');

      expect(result).toMatchObject({
        outcome: 'unknown',
        verified: false,
        released: ['DEVK900001T1', 'DEVK900001'],
        unexpectedChildren: ['DEVK900001T2'],
      });
      expect(result.lastReadError).toContain('Exact-set terminal verification was refused');
      const postCalls = (http.post as ReturnType<typeof vi.fn>).mock.calls;
      expect(postCalls).toHaveLength(2);
      expect(postCalls[1]?.[0] as string).toContain('DEVK900001');
    });

    it('stops after a recursive submission error and reconciles the frozen tree', async () => {
      let clock = 0;
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: transportTree('D', ['D', 'D']) })
        .mockResolvedValue({ statusCode: 200, headers: {}, body: transportTree('D', ['R', 'D']) });
      (http.post as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: '' })
        .mockRejectedValueOnce(new Error('response lost after submission'));

      const result = await releaseTransportRecursive(http, enabledSafety, 'DEVK900001', {
        timeoutMs: 1,
        initialDelayMs: 1,
        maxDelayMs: 1,
        now: () => clock,
        sleep: async (milliseconds) => {
          clock += milliseconds;
        },
      });

      expect(result).toMatchObject({ outcome: 'unknown', verified: false, released: ['DEVK900001T1'] });
      expect(result.submissions).toEqual([
        expect.objectContaining({ id: 'DEVK900001T1', reports: [] }),
        expect.objectContaining({ id: 'DEVK900001T2', reports: [], error: 'response lost after submission' }),
      ]);
      expect(result.lastReadError).toContain('DEVK900001T2');
      expect((http.post as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
      expect((http.post as ReturnType<typeof vi.fn>).mock.calls[1]?.[0] as string).toContain('DEVK900001T2');
      expect(
        (http.post as ReturnType<typeof vi.fn>).mock.calls.some((call) => String(call[0]).endsWith('DEVK900001')),
      ).toBe(false);
    });
  });

  // ─── Transport object parsing ─────────────────────────────────────

  describe('terminal release convergence', () => {
    const requestXml = (status: string, id = 'DEVK900001') => `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
      <tm:request tm:number="${id}" tm:status="${status}"/>
    </tm:root>`;

    it('uses a five-minute default verification budget', () => {
      expect(DEFAULT_RELEASE_TIMEOUT_MS).toBe(300_000);
    });

    it('parses a parent tree and a standalone task response into flat state rows', () => {
      const nested = parseTransportNodeStates(`<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:status="D">
          <tm:task tm:number="DEVK900001T1" tm:status="R"/>
        </tm:request>
      </tm:root>`);
      const standalone = parseTransportNodeStates(
        `<tm:task xmlns:tm="http://www.sap.com/cts/transports" tm:number="DEVK900001T1" tm:parent="/sap/bc/adt/cts/transportrequests/DEVK900001" tm:status="D"/>`,
      );

      expect(nested).toEqual([
        expect.objectContaining({ id: 'DEVK900001', kind: 'request', initialStatus: 'D' }),
        expect.objectContaining({ id: 'DEVK900001T1', kind: 'task', parentId: 'DEVK900001', lastStatus: 'R' }),
      ]);
      expect(standalone).toEqual([
        expect.objectContaining({ id: 'DEVK900001T1', kind: 'task', parentId: 'DEVK900001', lastStatus: 'D' }),
      ]);
    });

    it('polls an exact request through D to terminal R with an injectable clock', async () => {
      let clock = 0;
      const http = mockHttp();
      const controller = new AbortController();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('R') });

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', {
        timeoutMs: 100,
        initialDelayMs: 5,
        maxDelayMs: 10,
        now: () => clock,
        signal: controller.signal,
        sleep: async (milliseconds) => {
          clock += milliseconds;
        },
      });

      expect(result).toMatchObject({ outcome: 'released', verified: true, released: ['DEVK900001'], polls: 2 });
      expect(result.intended[0]).toMatchObject({ initialStatus: 'D', lastStatus: 'R', confirmedReleased: true });
      expect((http.get as ReturnType<typeof vi.fn>).mock.calls.every((call) => call[2]?.deadline === 100)).toBe(true);
      expect(
        (http.get as ReturnType<typeof vi.fn>).mock.calls.every((call) => call[2]?.signal === controller.signal),
      ).toBe(true);
      expect((http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[4]).toEqual({
        deadline: 100,
        signal: controller.signal,
      });
    });

    it('confirms a released task when SAP folds it out of the organizer tree', async () => {
      const taskId = 'DEVK900001T1';
      const taskXml = `<tm:task xmlns:tm="http://www.sap.com/cts/transports" tm:number="${taskId}" tm:parent="/sap/bc/adt/cts/transportrequests/DEVK900001" tm:status="D"/>`;
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: taskXml })
        .mockRejectedValueOnce(new AdtApiError('Task no longer exists', 404, `/transportrequests/${taskId}`));
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-success.xml'),
      });

      const result = await releaseTransportAndWait(http, enabledSafety, taskId);

      expect(result).toMatchObject({ outcome: 'released', verified: true, released: [taskId], polls: 1 });
      expect(result.intended[0]).toMatchObject({
        id: taskId,
        lastStatus: 'D',
        confirmedReleased: true,
        confirmation: 'accepted_submission_absence',
      });
    });

    it('polls an initial O release job without submitting it again', async () => {
      let clock = 0;
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('O') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('R') });

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', {
        timeoutMs: 100,
        now: () => clock,
        sleep: async (milliseconds) => {
          clock += milliseconds;
        },
      });

      expect(result).toMatchObject({ outcome: 'released', verified: true, polls: 1 });
      expect(http.post).not.toHaveBeenCalled();
    });

    it('accepts protected-modifiable L, release-preparation P, and terminal N statuses', async () => {
      let clock = 0;
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('P') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('L') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('N') });

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', {
        timeoutMs: 100,
        now: () => clock,
        sleep: async (milliseconds) => {
          clock += milliseconds;
        },
      });

      expect(result).toMatchObject({ outcome: 'released', verified: true, released: ['DEVK900001'], polls: 2 });
      expect(result.intended[0]).toMatchObject({ initialStatus: 'P', lastStatus: 'N', confirmedReleased: true });
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('treats D to O to R as normal nonterminal convergence', async () => {
      let clock = 0;
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('O') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('R') });

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', {
        timeoutMs: 100,
        initialDelayMs: 1,
        maxDelayMs: 1,
        now: () => clock,
        sleep: async (milliseconds) => {
          clock += milliseconds;
        },
      });

      expect(result).toMatchObject({ outcome: 'released', verified: true, polls: 2 });
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('retains a lost submission response while accepting authoritative final R', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('D') })
        .mockResolvedValueOnce({ statusCode: 200, headers: {}, body: requestXml('R') });
      (http.post as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('connection reset after POST'));

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001');

      expect(result).toMatchObject({ outcome: 'released', verified: true, released: ['DEVK900001'] });
      expect(result.submissions).toEqual([
        expect.objectContaining({ id: 'DEVK900001', reports: [], error: 'connection reset after POST' }),
      ]);
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('does not claim success when a clean release report never converges to R', async () => {
      let clock = 0;
      const http = mockHttp(requestXml('D'));
      (http.post as ReturnType<typeof vi.fn>).mockResolvedValue({
        statusCode: 200,
        headers: {},
        body: loadFixture('transport-release-report-success.xml'),
      });

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', {
        timeoutMs: 1,
        initialDelayMs: 1,
        maxDelayMs: 1,
        now: () => clock,
        sleep: async (milliseconds) => {
          clock += milliseconds;
        },
      });

      expect(result).toMatchObject({ outcome: 'timeout', verified: false, released: [] });
      expect(result.reports.every((report) => report.released)).toBe(true);
    });

    it('returns unknown without submitting when the exact requested ID is absent', async () => {
      const http = mockHttp(requestXml('D', 'DEVK999999'));

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001');

      expect(result).toMatchObject({ outcome: 'unknown', verified: false, intended: [], submissions: [] });
      expect(result.lastReadError).toContain('was not present');
      expect(http.post).not.toHaveBeenCalled();
    });

    it('honors an already-aborted signal before any release POST', async () => {
      const http = mockHttp(requestXml('D'));
      const controller = new AbortController();
      controller.abort();

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', {
        signal: controller.signal,
      });

      expect(result).toMatchObject({ outcome: 'unknown', verified: false, submissions: [] });
      expect(result.lastReadError).toContain('aborted before submission');
      expect(http.post).not.toHaveBeenCalled();
    });

    it('does not expose SAP response details or ADT paths from an initial state-read error', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new AdtApiError(
          'User MARIAN lacks S_ADT_RES; password=TOPSECRET',
          403,
          '/sap/bc/adt/cts/transportrequests/DEVK900001?token=SECRET',
          '<error>User MARIAN lacks S_ADT_RES; password=TOPSECRET</error>',
        ),
      );

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001');
      const serialized = JSON.stringify(result);

      expect(result).toMatchObject({
        outcome: 'unknown',
        verified: false,
        lastReadError: 'SAP CTS request failed with HTTP 403.',
      });
      expect(serialized).not.toContain('MARIAN');
      expect(serialized).not.toContain('S_ADT_RES');
      expect(serialized).not.toContain('TOPSECRET');
      expect(serialized).not.toContain('/sap/bc/adt/');
      expect(http.post).not.toHaveBeenCalled();
    });

    it('does not expose SAP response details or ADT paths from a release-submission error', async () => {
      let clock = 0;
      const http = mockHttp(requestXml('D'));
      (http.post as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new AdtApiError(
          'Backend user MARIAN returned session=TOPSECRET',
          500,
          '/sap/bc/adt/cts/transportrequests/DEVK900001/newreleasejobs?token=SECRET',
          '<error>Backend user MARIAN returned session=TOPSECRET</error>',
        ),
      );

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001', {
        timeoutMs: 1,
        initialDelayMs: 1,
        maxDelayMs: 1,
        now: () => clock,
        sleep: async (milliseconds) => {
          clock += milliseconds;
        },
      });
      const serialized = JSON.stringify(result);

      expect(result).toMatchObject({ outcome: 'unknown', verified: false });
      expect(result.submissions).toEqual([
        expect.objectContaining({
          id: 'DEVK900001',
          reports: [],
          error: 'SAP CTS request failed with HTTP 500.',
        }),
      ]);
      expect(serialized).not.toContain('MARIAN');
      expect(serialized).not.toContain('TOPSECRET');
      expect(serialized).not.toContain('/sap/bc/adt/');
    });

    it('does not expose SAP URLs or credentials from a network error', async () => {
      const http = mockHttp();
      (http.get as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new AdtNetworkError('connect ETIMEDOUT https://TECHUSER:TOPSECRET@sap.example/sap/bc/adt/cts'),
      );

      const result = await releaseTransportAndWait(http, enabledSafety, 'DEVK900001');
      const serialized = JSON.stringify(result);

      expect(result.lastReadError).toBe('SAP CTS network request failed.');
      expect(serialized).not.toContain('TECHUSER');
      expect(serialized).not.toContain('TOPSECRET');
      expect(serialized).not.toContain('sap.example');
      expect(serialized).not.toContain('/sap/bc/adt/');
    });
  });

  describe('transport object parsing', () => {
    it('parses tm:abap_object elements from tasks', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D">
            <tm:abap_object tm:pgmid="R3TR" tm:type="PROG" tm:name="ZTEST_PROGRAM" tm:wbtype="PR" tm:obj_desc="Test program" tm:lock_status="X" tm:position="000001"/>
          </tm:task>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety);
      const objects = transports[0]?.tasks[0]?.objects;
      expect(objects).toHaveLength(1);
      expect(objects?.[0]).toEqual({
        pgmid: 'R3TR',
        type: 'PROG',
        name: 'ZTEST_PROGRAM',
        wbtype: 'PR',
        description: 'Test program',
        locked: true,
        position: '000001',
      });
    });

    it('tasks without objects return empty array', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D"/>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety);
      expect(transports[0]?.tasks[0]?.objects).toEqual([]);
    });

    it('lock_status X parses as locked true, missing as false', async () => {
      const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Test" tm:status="D" tm:type="K">
          <tm:task tm:number="DEVK900001T1" tm:owner="DEV1" tm:desc="Task 1" tm:status="D">
            <tm:abap_object tm:pgmid="R3TR" tm:type="PROG" tm:name="ZLOCKED" tm:lock_status="X" tm:position="000001"/>
            <tm:abap_object tm:pgmid="R3TR" tm:type="PROG" tm:name="ZUNLOCKED" tm:position="000002"/>
          </tm:task>
        </tm:request>
      </tm:root>`;
      const http = mockHttp(xml);
      const transports = await listTransports(http, enabledSafety);
      const objects = transports[0]?.tasks[0]?.objects;
      expect(objects?.[0]?.locked).toBe(true);
      expect(objects?.[1]?.locked).toBe(false);
    });
  });

  // ─── Media Type & Namespace Assertions ─────────────────────────────

  describe('CTS media types and namespaces', () => {
    it('listTransports sends tree Accept header', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      await listTransports(http, enabledSafety);
      const headers = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as Record<string, string>;
      expect(headers.Accept).toBe(CTS_ACCEPT_TREE);
    });

    it('getTransport sends organizer Accept header', async () => {
      const http = mockHttp('<tm:root xmlns:tm="http://www.sap.com/cts/transports"/>');
      await getTransport(http, enabledSafety, 'DEVK900001');
      const headers = (http.get as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as Record<string, string>;
      expect(headers.Accept).toBe(CTS_CONTENT_TYPE_ORGANIZER);
    });

    it('createTransport sends CreateCorrectionRequest Content-Type and text/plain Accept', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'Test');
      const calls = (http.post as ReturnType<typeof vi.fn>).mock.calls[0];
      const contentType = calls?.[2] as string;
      const headers = calls?.[3] as Record<string, string>;
      expect(contentType).toContain('application/vnd.sap.as+xml');
      expect(contentType).toContain('dataname=com.sap.adt.CreateCorrectionRequest');
      expect(headers.Accept).toBe('text/plain');
    });

    it('createTransport uses asx:abap envelope in payload', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'Test');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('xmlns:asx="http://www.sap.com/abapxml"');
      expect(body).not.toContain(CTS_NAMESPACE_TM);
    });

    it('releaseTransport sends organizer Accept header', async () => {
      const http = mockHttp();
      await releaseTransport(http, enabledSafety, 'DEVK900001');
      const headers = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[3] as Record<string, string>;
      expect(headers.Accept).toBe(CTS_CONTENT_TYPE_ORGANIZER);
    });

    it('createTransport endpoint is /sap/bc/adt/cts/transports (CreateCorrectionRequest)', async () => {
      const http = mockHttp('/com.sap.cts/object_record/DEV123');
      await createTransport(http, enabledSafety, 'Test');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transports');
    });

    it('response parsing handles both old and new namespace attributes', async () => {
      // Responses may use either namespace — parser should handle both
      const xmlOldNs = `<tm:root xmlns:tm="http://www.sap.com/cts/transports">
        <tm:request tm:number="DEVK900001" tm:owner="DEV" tm:desc="Old ns" tm:status="D" tm:type="K"/>
      </tm:root>`;
      const http = mockHttp(xmlOldNs);
      const transports = await listTransports(http, enabledSafety);
      expect(transports).toHaveLength(1);
      expect(transports[0]?.id).toBe('DEVK900001');

      // New namespace
      const xmlNewNs = `<tm:root xmlns:tm="${CTS_NAMESPACE_TM}">
        <tm:request tm:number="DEVK900002" tm:owner="DEV" tm:desc="New ns" tm:status="D" tm:type="K"/>
      </tm:root>`;
      const http2 = mockHttp(xmlNewNs);
      const transports2 = await listTransports(http2, enabledSafety);
      expect(transports2).toHaveLength(1);
      expect(transports2[0]?.id).toBe('DEVK900002');
    });

    it('exported constants have correct values', () => {
      expect(CTS_ACCEPT_TREE).toBe('application/vnd.sap.adt.transportorganizertree.v1+xml');
      expect(CTS_CONTENT_TYPE_ORGANIZER).toBe('application/vnd.sap.adt.transportorganizer.v1+xml');
      expect(CTS_NAMESPACE_TM).toBe('http://www.sap.com/cts/adt/tm');
    });
  });

  // ─── getTransportInfo ─────────────────────────────────────────────

  describe('getTransportInfo', () => {
    it('posts to /sap/bc/adt/cts/transportchecks endpoint', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
        <asx:values><DATA>
          <RECORDING/>
          <DLVUNIT>LOCAL</DLVUNIT>
          <DEVCLASS>$TMP</DEVCLASS>
        </DATA></asx:values>
      </asx:abap>`;
      const http = mockHttp(xml);
      await getTransportInfo(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test', '$TMP');
      const url = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(url).toBe('/sap/bc/adt/cts/transportchecks');
    });

    it('sends correct content type and accept headers', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>
        <RECORDING/>
        <DLVUNIT>LOCAL</DLVUNIT>
        <DEVCLASS>$TMP</DEVCLASS>
      </DATA></asx:values></asx:abap>`;
      const http = mockHttp(xml);
      await getTransportInfo(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test', '$TMP');
      const calls = (http.post as ReturnType<typeof vi.fn>).mock.calls[0];
      const contentType = calls?.[2] as string;
      expect(contentType).toContain('application/vnd.sap.as+xml');
      expect(contentType).toContain('dataname=com.sap.adt.transport.service.checkData');
    });

    it('includes object URI and devclass in request body', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>
        <RECORDING/>
        <DLVUNIT>LOCAL</DLVUNIT>
        <DEVCLASS>$TMP</DEVCLASS>
      </DATA></asx:values></asx:abap>`;
      const http = mockHttp(xml);
      await getTransportInfo(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test', 'Z_MY_PKG');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<URI>/sap/bc/adt/oo/classes/zcl_test</URI>');
      expect(body).toContain('<DEVCLASS>Z_MY_PKG</DEVCLASS>');
      expect(body).toContain('<OPERATION>I</OPERATION>');
    });

    it('parses local package response (no transport needed)', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
        <asx:values><DATA>
          <PGMID>R3TR</PGMID>
          <OBJECT>CLAS</OBJECT>
          <OBJECTNAME>ZCL_TEST</OBJECTNAME>
          <DEVCLASS>$TMP</DEVCLASS>
          <DLVUNIT>LOCAL</DLVUNIT>
          <RECORDING/>
          <KORRFLAG/>
        </DATA></asx:values>
      </asx:abap>`;
      const http = mockHttp(xml);
      const info = await getTransportInfo(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test', '$TMP');
      expect(info.isLocal).toBe(true);
      expect(info.recording).toBe(false);
      expect(info.deliveryUnit).toBe('LOCAL');
      expect(info.devclass).toBe('$TMP');
      expect(info.existingTransports).toEqual([]);
      expect(info.lockedTransport).toBeUndefined();
    });

    it('parses transportable package response (transport required)', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
        <asx:values><DATA>
          <PGMID>R3TR</PGMID>
          <OBJECT>DDLS</OBJECT>
          <OBJECTNAME>ZI_TRAVEL</OBJECTNAME>
          <DEVCLASS>Z_RAP_VB_1</DEVCLASS>
          <DLVUNIT>SAP</DLVUNIT>
          <RECORDING>X</RECORDING>
          <KORRFLAG>X</KORRFLAG>
          <TRANSPORTS>
            <headers>
              <TRKORR>A4HK900502</TRKORR>
              <AS4TEXT>RAP development</AS4TEXT>
              <AS4USER>DEVELOPER</AS4USER>
            </headers>
            <headers>
              <TRKORR>A4HK900503</TRKORR>
              <AS4TEXT>CDS views</AS4TEXT>
              <AS4USER>DEVELOPER</AS4USER>
            </headers>
          </TRANSPORTS>
        </DATA></asx:values>
      </asx:abap>`;
      const http = mockHttp(xml);
      const info = await getTransportInfo(
        http,
        unrestrictedSafetyConfig(),
        '/sap/bc/adt/ddic/ddl/sources/zi_travel',
        'Z_RAP_VB_1',
      );
      expect(info.isLocal).toBe(false);
      expect(info.recording).toBe(true);
      expect(info.deliveryUnit).toBe('SAP');
      expect(info.devclass).toBe('Z_RAP_VB_1');
      expect(info.existingTransports).toHaveLength(2);
      expect(info.existingTransports[0]).toEqual({
        id: 'A4HK900502',
        description: 'RAP development',
        owner: 'DEVELOPER',
      });
    });

    it('parses every candidate from the live REQUESTS/CTS_REQUEST/REQ_HEADER shape', async () => {
      const http = mockHttp(loadFixture('transport-check-candidates.xml'));
      const info = await getTransportInfo(
        http,
        unrestrictedSafetyConfig(),
        '/sap/bc/adt/oo/classes/zcl_arc1_sample',
        'ZARC1_SAMPLE',
      );

      expect(info.operation).toBe('I');
      expect(info.result).toBe('S');
      expect(info.correctionFlag).toBe(true);
      expect(info.existingRequestOnly).toBe(false);
      expect(info.existingTransports).toEqual([
        { id: 'DEVK900101', description: 'First candidate', owner: 'DEVELOPER' },
        { id: 'DEVK900102', description: 'Second candidate', owner: 'DEVELOPER' },
      ]);
      expect(info.lockedTasks).toEqual([]);
      expect(info.messages).toEqual([]);
    });

    it('parses locked transport from response', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
        <asx:values><DATA>
          <DEVCLASS>Z_MY_PKG</DEVCLASS>
          <DLVUNIT>SAP</DLVUNIT>
          <RECORDING>X</RECORDING>
          <LOCKS>
            <HEADER>
              <TRKORR>A4HK900999</TRKORR>
              <AS4TEXT>Locked transport</AS4TEXT>
            </HEADER>
          </LOCKS>
        </DATA></asx:values>
      </asx:abap>`;
      const http = mockHttp(xml);
      const info = await getTransportInfo(
        http,
        unrestrictedSafetyConfig(),
        '/sap/bc/adt/oo/classes/zcl_test',
        'Z_MY_PKG',
      );
      expect(info.lockedTransport).toBe('A4HK900999');
    });

    it('parses the live lock-holder parent, owner, and child-task shape', async () => {
      const http = mockHttp(loadFixture('transport-check-locked.xml'));
      const info = await getTransportInfo(
        http,
        unrestrictedSafetyConfig(),
        '/sap/bc/adt/oo/interfaces/zif_arc1_sample',
        'ZARC1_SAMPLE',
        '',
      );

      expect(info.recording).toBe(false);
      expect(info.operation).toBe('');
      expect(info.lockedTransport).toBe('DEVK900201');
      expect(info.lockedTransportOwner).toBe('DEVELOPER');
      expect(info.lockedTasks).toEqual(['DEVK900202']);
      expect(info.existingTransports).toEqual([]);
    });

    it('returns warning diagnostics and rejects fatal HTTP-200 diagnostics', async () => {
      const response = (severity: string, text: string) => `<asx:abap xmlns:asx="http://www.sap.com/abapxml">
        <asx:values><DATA>
          <RESULT>${severity === 'W' ? 'S' : 'E'}</RESULT>
          <RECORDING/><DLVUNIT>HOME</DLVUNIT><DEVCLASS>ZARC1_SAMPLE</DEVCLASS>
          <MESSAGES><CTS_MESSAGE><SEVERITY>${severity}</SEVERITY><ARBGB>TK</ARBGB><MSGNR>103</MSGNR><TEXT>${text}</TEXT></CTS_MESSAGE></MESSAGES>
        </DATA></asx:values>
      </asx:abap>`;

      const warning = await getTransportInfo(
        mockHttp(response('W', 'Review the package')),
        unrestrictedSafetyConfig(),
        '/sap/bc/adt/oo/classes/zcl_test',
        'ZARC1_SAMPLE',
      );
      expect(warning.messages).toEqual([
        { severity: 'W', text: 'Review the package', messageClass: 'TK', number: '103' },
      ]);

      await expect(
        getTransportInfo(
          mockHttp(response('E', 'This syntax cannot be used for an object name')),
          unrestrictedSafetyConfig(),
          '/sap/bc/adt/oo/classes/zcl_test',
          'ZARC1_SAMPLE',
        ),
      ).rejects.toThrow('SAP transport check failed: This syntax cannot be used for an object name');
    });

    it('does not require allowTransportWrites for read-only transport info', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>
        <RECORDING/>
        <DLVUNIT>LOCAL</DLVUNIT>
        <DEVCLASS>$TMP</DEVCLASS>
      </DATA></asx:values></asx:abap>`;
      const http = mockHttp(xml);
      const safety = { ...unrestrictedSafetyConfig(), allowTransportWrites: false };
      // Should NOT throw — transportInfo is a read operation
      const info = await getTransportInfo(http, safety, '/sap/bc/adt/oo/classes/zcl_test', '$TMP');
      expect(info.isLocal).toBe(true);
    });

    it('defaults operation to I (insert)', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>
        <RECORDING/>
        <DLVUNIT>LOCAL</DLVUNIT>
        <DEVCLASS>$TMP</DEVCLASS>
      </DATA></asx:values></asx:abap>`;
      const http = mockHttp(xml);
      await getTransportInfo(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test', '$TMP');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<OPERATION>I</OPERATION>');
    });

    it('sends an empty operation for modify checks', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>
        <RECORDING/><DLVUNIT>LOCAL</DLVUNIT><DEVCLASS>$TMP</DEVCLASS>
      </DATA></asx:values></asx:abap>`;
      const http = mockHttp(xml);
      await getTransportInfo(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test', '$TMP', '');
      const body = (http.post as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(body).toContain('<OPERATION></OPERATION>');
      expect(body).not.toContain('<OPERATION>I</OPERATION>');
    });

    it('handles empty transport list', async () => {
      const xml = `<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>
        <DEVCLASS>Z_MY_PKG</DEVCLASS>
        <DLVUNIT>SAP</DLVUNIT>
        <RECORDING>X</RECORDING>
      </DATA></asx:values></asx:abap>`;
      const http = mockHttp(xml);
      const info = await getTransportInfo(
        http,
        unrestrictedSafetyConfig(),
        '/sap/bc/adt/oo/classes/zcl_test',
        'Z_MY_PKG',
      );
      expect(info.existingTransports).toEqual([]);
      expect(info.recording).toBe(true);
    });
  });

  // ─── getObjectTransports ──────────────────────────────────────────

  describe('getObjectTransports', () => {
    it('calls /transports endpoint with XML accept header', async () => {
      const http = mockHttp(loadFixture('object-transports-related.xml'));
      await getObjectTransports(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test');

      const call = (http.get as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(call?.[0]).toBe('/sap/bc/adt/oo/classes/zcl_test/transports');
      expect(call?.[1]).toEqual({ Accept: 'application/vnd.sap.as+xml' });
    });

    it('returns empty arrays for empty response body', async () => {
      const http = mockHttp(loadFixture('object-transports-empty.xml'));
      const result = await getObjectTransports(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test');
      expect(result).toEqual({ relatedTransports: [], candidateTransports: [] });
      expect(result.lockedTransport).toBeUndefined();
    });

    it('extracts locked transport from lock.result2 payload', async () => {
      const http = mockHttp(loadFixture('object-transports-related.xml'));
      const result = await getObjectTransports(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test');
      expect(result.lockedTransport).toBe('A4HK900123');
      // /transports only reports the current lock — candidate transports
      // come from the transportchecks fallback in the SAPTransport handler, not here.
      expect(result.candidateTransports).toEqual([]);
    });

    it('maps locked transport into relatedTransports with owner and description', async () => {
      const http = mockHttp(loadFixture('object-transports-related.xml'));
      const result = await getObjectTransports(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test');
      expect(result.relatedTransports).toHaveLength(1);
      expect(result.relatedTransports[0]).toEqual({
        id: 'A4HK900123',
        description: 'Refactor ZCL_ORDER',
        owner: 'DEVELOPER',
        status: 'D',
      });
    });

    it('returns empty arrays when SAP returns 404 (object type lacks /transports subresource)', async () => {
      // Non-CLAS object types (TABL, DDLS, BDEF, PROG, INTF, FUGR) do not
      // expose /transports on NetWeaver. The 404 must be swallowed so the
      // caller can fall back to transportchecks instead of failing.
      const http = {
        get: vi
          .fn()
          .mockRejectedValue(new AdtApiError('not found', 404, '/sap/bc/adt/ddic/tables/zfb_club/transports')),
        post: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        fetchCsrfToken: vi.fn(),
        withStatefulSession: vi.fn(),
      } as unknown as AdtHttpClient;

      const result = await getObjectTransports(http, unrestrictedSafetyConfig(), '/sap/bc/adt/ddic/tables/zfb_club');
      expect(result).toEqual({ relatedTransports: [], candidateTransports: [] });
      expect(result.lockedTransport).toBeUndefined();
    });

    it('rethrows non-404 API errors', async () => {
      const http = {
        get: vi.fn().mockRejectedValue(new AdtApiError('forbidden', 403, '/sap/bc/adt/oo/classes/zcl_test/transports')),
        post: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        fetchCsrfToken: vi.fn(),
        withStatefulSession: vi.fn(),
      } as unknown as AdtHttpClient;

      await expect(
        getObjectTransports(http, unrestrictedSafetyConfig(), '/sap/bc/adt/oo/classes/zcl_test'),
      ).rejects.toThrow(AdtApiError);
    });

    it('is read-only safe — works even when allowWrites=false', async () => {
      const xml = loadFixture('object-transports-related.xml');
      const readOnlySafety = { ...unrestrictedSafetyConfig(), allowWrites: false };
      await expect(
        getObjectTransports(mockHttp(xml), readOnlySafety, '/sap/bc/adt/oo/classes/zcl_test'),
      ).resolves.toBeDefined();
    });
  });
});

describe('inactiveObjectsForTransport', () => {
  // Shapes captured live from a4h (758) `SAPRead type=INACTIVE_OBJECTS`: `transport` = task id,
  // `parentTransport` = parent request URI; `$TMP`/unassigned objects omit both.
  const onTask = {
    name: 'ZC_FbClubTP',
    type: 'BDEF/BDO',
    uri: '/sap/bc/adt/bo/behaviordefinitions/zc_fbclubtp',
    transport: 'A4HK901087', // a child TASK of request A4HK901086
    parentTransport: '/sap/bc/adt/cts/transportrequests/A4HK901086',
  };
  const onTmp = {
    name: 'ZARC1_TST_RPT_1',
    type: 'PROG/P',
    uri: '/sap/bc/adt/programs/programs/zarc1_tst_rpt_1',
  }; // no transport fields

  it('matches an object via parentTransport when releasing the REQUEST', () => {
    expect(inactiveObjectsForTransport([onTask, onTmp], 'A4HK901086')).toEqual([onTask]);
  });

  it('matches an object via transport when releasing its TASK', () => {
    expect(inactiveObjectsForTransport([onTask, onTmp], 'A4HK901087')).toEqual([onTask]);
  });

  it('is case-insensitive on the transport id', () => {
    expect(inactiveObjectsForTransport([onTask], 'a4hk901086')).toEqual([onTask]);
  });

  it('never matches $TMP / unassigned objects', () => {
    expect(inactiveObjectsForTransport([onTmp], 'A4HK901086')).toEqual([]);
  });

  it('does not false-match on a prefix collision (leading slash guards the boundary)', () => {
    // request A4HK90108 must NOT match an object whose parent is .../A4HK901086
    expect(inactiveObjectsForTransport([onTask], 'A4HK90108')).toEqual([]);
  });

  it('returns [] for an unrelated id and for empty input', () => {
    expect(inactiveObjectsForTransport([onTask], 'A4HK999999')).toEqual([]);
    expect(inactiveObjectsForTransport([], 'A4HK901086')).toEqual([]);
    expect(inactiveObjectsForTransport([onTask], '')).toEqual([]);
  });
});
