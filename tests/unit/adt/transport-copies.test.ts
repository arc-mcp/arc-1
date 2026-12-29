import { describe, expect, it, vi } from 'vitest';
import { AdtSafetyError } from '../../../src/adt/errors.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import {
  includeTransportObjects,
  listCopyTargets,
  readTransportObjectSource,
} from '../../../src/adt/transport-copies.js';

function mockHttp(body = ''): AdtHttpClient {
  return {
    get: vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body }),
    put: vi.fn().mockResolvedValue({ statusCode: 200, headers: {}, body: '' }),
  } as unknown as AdtHttpClient;
}

const safety = unrestrictedSafetyConfig();
const obj = (name: string) => `<tm:abap_object tm:pgmid="R3TR" tm:type="PROG" tm:name="${name}" tm:position="000001"/>`;
// Shape of GET /cts/transportrequests/<task> on 7.58: the parent request (no tasks) and the task beside it.
const taskLookup = `<?xml version="1.0" encoding="utf-8"?><tm:root tm:object_type="T" xmlns:tm="http://www.sap.com/cts/adt/tm">
<tm:request tm:number="S4HK903104" tm:parent="" tm:type="K" tm:status="D"><tm:long_desc/></tm:request>
<tm:task tm:number="S4HK903105" tm:parent="S4HK903104" tm:type="Development/Correction" tm:status="D">${obj('ZA')}${obj('ZB')}</tm:task>
</tm:root>`;

describe('readTransportObjectSource', () => {
  it('reads a task from a task lookup, not the parent request beside it', async () => {
    const source = await readTransportObjectSource(mockHttp(taskLookup), safety, 's4hk903105');
    expect(source).toMatchObject({ id: 'S4HK903105', kind: 'task', status: 'D', openTasks: [] });
    expect(source?.objects.map((o) => o.name)).toEqual(['ZA', 'ZB']);
  });

  it('reads a request with its own objects and every unreleased task, empty ones too', async () => {
    const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm"><tm:request tm:number="S4HK903104" tm:type="K" tm:status="D">${obj('ZR')}
<tm:task tm:number="S4HK903105" tm:status="D">${obj('ZA')}</tm:task><tm:task tm:number="S4HK903106" tm:status="R">${obj('ZR')}</tm:task>
<tm:task tm:number="S4HK903107" tm:status="D"/></tm:request></tm:root>`;
    const source = await readTransportObjectSource(mockHttp(xml), safety, 'S4HK903104');
    expect(source?.kind).toBe('request');
    expect(source?.objects.map((o) => o.name)).toEqual(['ZR']);
    expect(source?.openTasks.map((t) => t.id)).toEqual(['S4HK903105', 'S4HK903107']);
  });

  it('returns null when SAP answers with other requests', async () => {
    const xml = `<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm"><tm:request tm:number="S4HK900001" tm:status="D"/></tm:root>`;
    await expect(readTransportObjectSource(mockHttp(xml), safety, 'S4HK903105')).resolves.toBeNull();
  });
});

describe('listCopyTargets', () => {
  it('asks for groups, then systems', async () => {
    const http = mockHttp('<nameditem:namedItemList xmlns:nameditem="http://www.sap.com/adt/nameditem"/>');
    await expect(listCopyTargets(http, { ...safety, allowTransportWrites: false })).resolves.toEqual([]);
    expect(vi.mocked(http.get).mock.calls.map(([url]) => url)).toEqual([
      '/sap/bc/adt/cts/transportrequests/valuehelp/target?maxItemCount=200&requestType=T&targetType=group',
      '/sap/bc/adt/cts/transportrequests/valuehelp/target?maxItemCount=200&requestType=T&targetType=system',
    ]);
  });
});

describe('includeTransportObjects', () => {
  it('is blocked without transport writes before any SAP call', async () => {
    const http = mockHttp(taskLookup);
    await expect(
      includeTransportObjects(http, { ...safety, allowTransportWrites: false }, 'S4HK903139', 'S4HK903105'),
    ).rejects.toThrow(AdtSafetyError);
    expect(http.get).not.toHaveBeenCalled();
    expect(http.put).not.toHaveBeenCalled();
  });
});
