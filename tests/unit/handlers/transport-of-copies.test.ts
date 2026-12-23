import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');
const { resetCachedFeatures, setCachedFeatures } = await import('../../../src/handlers/feature-cache.js');
const call = (args: Record<string, unknown>, client = createClient(), config = DEFAULT_CONFIG) =>
  handleToolCall(client, config, 'SAPTransport', args);

const TOC = 'DEVK900100';
const REQUEST = 'DEVK900010';
const TASK = 'DEVK900011';
const object = (name: string, type = 'CLAS', pgmid = 'R3TR') =>
  `<tm:abap_object tm:pgmid="${pgmid}" tm:type="${type}" tm:name="${name}" tm:position="000001"/>`;
const request = (id: string, type: string, status: string, inner = '', target = 'QAS') =>
  `<tm:request tm:number="${id}"${type ? ` tm:type="${type}"` : ''} tm:status="${status}" tm:target="${target}">${inner}</tm:request>`;
const root = (inner: string) => `<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm">${inner}</tm:root>`;
const task = (id: string, status: string, inner = '') =>
  `<tm:task tm:number="${id}" tm:parent="${REQUEST}" tm:status="${status}">${inner}</tm:task>`;
// A task lookup returns the parent request without tasks and the task beside it (captured on 7.58).
const taskLookup = (status = 'D') =>
  root(request(REQUEST, 'K', 'D') + task(TASK, status, object('ZCL_A') + object('ZCL_B')));
const toc = (objects = '') => root(request(TOC, 'T', 'D', objects));

/** Route GET/PUT by path; `after` is the Transport of Copies read back after the PUT. */
function installSap(options: { source: string; target?: string; after?: string; put?: () => Response }) {
  let put = false;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (init.method === 'PUT') {
      put = true;
      return options.put?.() ?? mockResponse(200, root(''), {});
    }
    if (path.endsWith(`/transportrequests/${TOC}`))
      return mockResponse(200, put ? (options.after ?? toc()) : (options.target ?? toc()), {
        'x-csrf-token': 'T',
      });
    if (path.endsWith(`/transportrequests/${TASK}`) || path.endsWith(`/transportrequests/${REQUEST}`))
      return mockResponse(200, options.source, {});
    return mockResponse(200, '', { 'x-csrf-token': 'T' });
  });
}
const puts = () => mockFetch.mock.calls.filter(([, init]) => init.method === 'PUT');

describe('Transport of Copies', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetCachedFeatures();
  });
  afterEach(() => resetCachedFeatures());

  // Explicit BTP, BTP detected with systemType auto, and on-premise detected with auto.
  const btp = { ...DEFAULT_CONFIG, systemType: 'btp' as const };
  const auto = (systemType: 'btp' | 'onprem') => {
    setCachedFeatures({ systemType });
    return { ...DEFAULT_CONFIG, systemType: 'auto' as const };
  };

  describe('create', () => {
    it('creates a T request with its target through newrequest and verifies the type', async () => {
      mockFetch.mockResolvedValue(mockResponse(200, toc(), { 'x-csrf-token': 'T' }));
      const result = await call({ action: 'create', description: 'ToC - DEVK900010', requestType: 'T', target: 'QAS' });
      expect(result.isError).toBeUndefined();
      const posts = mockFetch.mock.calls.filter(([, init]) => init.method === 'POST');
      expect(posts).toHaveLength(1);
      expect(new URL(posts[0]![0]).pathname).toBe('/sap/bc/adt/cts/transportrequests');
      expect(posts[0]![1].body).toContain('tm:useraction="newrequest"');
      expect(posts[0]![1].body).toContain('tm:type="T" tm:target="QAS"');
      const text = result.content[0].text;
      expect(text).toContain(`Created transport request: ${TOC}`);
      expect(text).toContain('Request type: T (Transport of Copies)');
      expect(text).toContain('Transport target: QAS');
      expect(text).toContain('include_objects');
      expect(text).not.toContain('Tasks:');
    });

    it.each([{}, { target: '' }, { target: '  ' }])('requires a target before any SAP call (%j)', async (args) => {
      const result = await call({ action: 'create', description: 'x', requestType: 'T', ...args });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('needs target');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([{ package: 'ZTEST' }, { transportLayer: 'ZDEV' }])('refuses Workbench routing (%j)', async (args) => {
      const result = await call({ action: 'create', description: 'x', requestType: 'T', target: 'QAS', ...args });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Workbench requests only');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('names the created request when SAP reports another type', async () => {
      mockFetch.mockImplementation(async (_url: string, init: RequestInit) =>
        mockResponse(200, init.method === 'POST' ? toc() : root(request(TOC, 'K', 'D')), { 'x-csrf-token': 'T' }),
      );
      const result = await call({ action: 'create', description: 'x', requestType: 'T', target: 'QAS' });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        `SAP created transport request ${TOC} with type K. Requested type was T.`,
      );
    });

    const createWith = (requested: string, stored: string) => {
      mockFetch.mockResolvedValue(mockResponse(200, root(request(TOC, 'T', 'D', '', stored)), { 'x-csrf-token': 'T' }));
      return call({ action: 'create', description: 'x', requestType: 'T', target: requested });
    };

    it.each([
      ['QAS', 'QAS'],
      ['QAS.100', 'QAS.100'],
      ['/TRG/', '/TRG/'],
    ])('accepts target %s stored as %s', async (requested, stored) => {
      const result = await createWith(requested, stored);
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toContain(`Transport target: ${stored}`);
    });

    it.each([
      ['PRD', 'PRD'],
      ['', '<none>'],
      ['QAS.200', 'QAS.200'],
    ])(
      'reports a stored target %j that differs from the request, without suggesting include_objects',
      async (stored, shown) => {
        const result = await createWith('QAS.100', stored);
        expect(result.isError).toBe(true);
        const text = result.content[0].text;
        expect(text).toContain(
          `SAP created Transport of Copies ${TOC} with target ${shown}, but the requested target was QAS.100`,
        );
        expect(text).toContain('Do not include objects or create another request');
        expect(text).not.toContain('Add objects with include_objects');
        expect(mockFetch.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
      },
    );

    it('reports a request whose read-back is missing as unverified', async () => {
      mockFetch.mockImplementation(async (_url: string, init: RequestInit) =>
        init.method === 'POST'
          ? mockResponse(200, toc(), { 'x-csrf-token': 'T' })
          : mockResponse(200, root(''), { 'x-csrf-token': 'T' }),
      );
      const result = await call({ action: 'create', description: 'x', requestType: 'T', target: 'QAS' });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        `SAP created transport request ${TOC}, but its type could not be verified.`,
      );
    });

    it('points to SE09/SE10 when the release cannot create it through ADT', async () => {
      const client = createClient();
      client.http.setDiscoveryMap(new Map([['/sap/bc/adt/oo/classes', ['application/xml']]]));
      const result = await call({ action: 'create', description: 'x', requestType: 'T', target: 'QAS' }, client);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('cannot create a Transport of Copies through ADT');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('refuses requestType T on BTP in the schema', async () => {
      const result = await call(
        { action: 'create', description: 'x', requestType: 'T', target: 'QAS' },
        createClient(),
        {
          ...DEFAULT_CONFIG,
          systemType: 'btp',
        },
      );
      expect(result.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('list summary', () => {
    it('counts a Transport of Copies by its request objects without CTS history, and K by its tasks', async () => {
      const list = root(
        request('DEVK900201', 'T', 'D') +
          request('DEVK900202', 'T', 'D', object('ZCL_A') + object('ZCL_B') + object(TASK, 'MERG', 'CORR')) +
          request('DEVK900203', 'T', 'D', object(TASK, 'MERG', 'CORR')) +
          // A K request lists released task objects on itself too: count the tasks only, never both.
          request(
            'DEVK900204',
            'K',
            'D',
            object('ZCL_A') + object(TASK, 'RELE', 'CORR') + task(TASK, 'R', object('ZCL_A') + object('ZCL_C')),
          ) +
          request('DEVK900205', 'W', 'D', task('DEVK900206', 'D', object('T000', 'TABU'))),
      );
      mockFetch.mockResolvedValue(mockResponse(200, list, { 'x-csrf-token': 'T' }));
      const result = await call({ action: 'list', status: '*' });
      expect(result.isError).toBeUndefined();
      const rows = JSON.parse(result.content[0].text).transports;
      expect(Object.fromEntries(rows.map((r: { id: string; objectCount: number }) => [r.id, r.objectCount]))).toEqual({
        DEVK900201: 0,
        DEVK900202: 2,
        DEVK900203: 0,
        DEVK900204: 2,
        DEVK900205: 1,
      });
    });
  });

  describe('targets', () => {
    const items = (...entries: [string, string][]) =>
      `<nameditem:namedItemList xmlns:nameditem="http://www.sap.com/adt/nameditem">${entries
        .map(
          ([name, description]) =>
            `<nameditem:namedItem><nameditem:name>${name}</nameditem:name><nameditem:description>${description}</nameditem:description></nameditem:namedItem>`,
        )
        .join('')}</nameditem:namedItemList>`;

    it('lists target groups first, then systems, each with its kind', async () => {
      mockFetch.mockImplementation(async (url: string) =>
        mockResponse(
          200,
          new URL(url).searchParams.get('targetType') === 'group'
            ? items(['/QAS_PRD/', 'Quality and production'])
            : items(['QAS', 'Quality'], ['PRD', 'Production']),
        ),
      );
      const result = await call({ action: 'targets', requestType: 'T' });
      expect(result.isError).toBeUndefined();
      const urls = mockFetch.mock.calls.map(([url]) => new URL(url));
      expect(urls.map((u) => u.pathname)).toEqual([
        '/sap/bc/adt/cts/transportrequests/valuehelp/target',
        '/sap/bc/adt/cts/transportrequests/valuehelp/target',
      ]);
      expect(urls.map((u) => [u.searchParams.get('requestType'), u.searchParams.get('targetType')])).toEqual([
        ['T', 'group'],
        ['T', 'system'],
      ]);
      const payload = JSON.parse(result.content[0].text);
      expect(payload.transportTargets).toEqual([
        { name: '/QAS_PRD/', description: 'Quality and production', kind: 'group' },
        { name: 'QAS', description: 'Quality', kind: 'system' },
        { name: 'PRD', description: 'Production', kind: 'system' },
      ]);
      expect(payload.summary).toContain('1 target group(s) and 2 system(s)');
      expect(payload.summary).toContain('Suggest a group');
    });

    it('keeps the consolidation targets without requestType', async () => {
      mockFetch.mockResolvedValue(mockResponse(200, items(['QAS', 'Quality'])));
      const result = await call({ action: 'targets' });
      expect(JSON.parse(result.content[0].text).transportTargets).toEqual([{ name: 'QAS', description: 'Quality' }]);
      expect(new URL(mockFetch.mock.calls[0]![0]).searchParams.has('requestType')).toBe(false);
    });

    it.each(['K', 'W'])('refuses requestType %s for targets', async (requestType) => {
      const result = await call({ action: 'targets', requestType });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('only supported for create');
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('release', () => {
    // Report shapes captured on 7.58: SAP asks before releasing objects locked in their original request.
    const report = (status: string, text: string) =>
      `<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm"><tm:releasereports><chkrun:checkReport xmlns:chkrun="http://www.sap.com/adt/checkrun" chkrun:reporter="transportrelease" chkrun:status="${status}" chkrun:statusText="${text}"><chkrun:checkMessageList><chkrun:checkMessage chkrun:type="E" chkrun:shortText="ZCL_A is locked in request/task ${TASK}"/></chkrun:checkMessageList></chkrun:checkReport></tm:releasereports></tm:root>`;
    const ask = report(
      'relwithignlock',
      'Not all objects in the request could be locked Do you want to release them anyway?',
    );

    const started = report('released', `Release for request/task ${TOC} has been started`).replace(
      /<chkrun:checkMessageList>.*<\/chkrun:checkMessageList>/,
      '',
    );
    function installRelease(type: string, first = ask, resume: () => Response = () => mockResponse(200, started, {})) {
      let released = false;
      mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/inactiveobjects')) return mockResponse(200, '<adtcore:objectReferences/>', {});
        if (path.endsWith('/newreleasejobs')) return mockResponse(200, first, {});
        if (path.endsWith('/relwithignlock')) {
          const answer = resume();
          if (answer.status === 200) released = true;
          return answer;
        }
        if (init.method === 'GET' && path.endsWith(`/transportrequests/${TOC}`))
          return mockResponse(200, root(request(TOC, type, released ? 'R' : 'D')), {});
        return mockResponse(200, '', { 'x-csrf-token': 'T' });
      });
    }
    const structured = async (args: Record<string, unknown> = {}, config = DEFAULT_CONFIG) => {
      const release = { action: 'release', id: TOC, timeoutSeconds: 1, resultFormat: 'structured', ...args };
      const result = await call(release, createClient(), config);
      return { result, payload: JSON.parse(result.content[0].text) };
    };
    const gets = () =>
      mockFetch.mock.calls.filter(
        ([url, init]) => init.method === 'GET' && new URL(url).pathname.endsWith(`/transportrequests/${TOC}`),
      );
    const posts = (suffix: string) =>
      mockFetch.mock.calls.filter(([url, init]) => init.method === 'POST' && new URL(url).pathname.endsWith(suffix));

    it('answers yes once when SAP asks to release the locked objects of a Transport of Copies', async () => {
      installRelease('T');
      const result = await call({ action: 'release', id: TOC });
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toContain(`Released transport request: ${TOC}`);
      expect(posts('/newreleasejobs')).toHaveLength(1);
      expect(posts('/relwithignlock')).toHaveLength(1);
      const [, init] = posts('/relwithignlock')[0]!;
      expect(init.body).toBe(
        `<tm:root xmlns:tm="http://www.sap.com/cts/adt/tm" tm:useraction="relwithignlock" tm:number="${TOC}"/>`,
      );
      expect(init.headers['Content-Type']).toBe('application/vnd.sap.adt.transportorganizer.v1+xml');
    });

    it('reads the request once before submitting and keeps the question as a diagnostic', async () => {
      installRelease('T');
      const { result, payload } = await structured();
      expect(result.isError).toBeUndefined();
      expect(payload.outcome).toBe('released');
      expect(payload.message).toContain('ARC-1 answered yes for DEVK900100');
      expect(payload.reports[0].lockQuestion[0].status).toBe('relwithignlock');
      expect(payload.reports[0].reports[0].status).toBe('released');
      // One discovery read before the first POST: the handler does not read the type separately.
      const order = mockFetch.mock.calls.map(([url, init]) => `${init.method} ${new URL(url).pathname}`);
      const releaseAt = order.findIndex((entry) => entry.endsWith('/newreleasejobs'));
      expect(
        order.slice(0, releaseAt).filter((entry) => entry === `GET /sap/bc/adt/cts/transportrequests/${TOC}`),
      ).toHaveLength(1);
      expect(gets().length).toBeGreaterThanOrEqual(2);
    });

    it.each([
      ['HTTP 503', () => mockResponse(503, 'unavailable', {})],
      ['HTTP 429', () => mockResponse(429, 'busy', { 'retry-after': '0' })],
      [
        'a network failure',
        () => {
          throw new TypeError('fetch failed');
        },
      ],
    ])('never resends the answer after %s and reports the outcome as unverified', async (_label, resume) => {
      installRelease('T', ask, resume as () => Response);
      const { result, payload } = await structured();
      expect(result.isError).toBe(true);
      expect(posts('/relwithignlock')).toHaveLength(1);
      expect(posts('/newreleasejobs')).toHaveLength(1);
      expect(payload.outcome).toBe('unknown');
      expect(payload.reports[0].error).toBeTruthy();
      expect(payload.reports[0].lockQuestion[0].status).toBe('relwithignlock');
      expect(payload.message).toContain(`ARC-1 attempted to answer yes for ${TOC}`);
      expect(payload.message).toContain("SAP's receipt of the answer was not confirmed");
      expect(payload.message).not.toContain('ARC-1 answered yes');
    });

    it('says the answer is unconfirmed in the legacy text too', async () => {
      installRelease('T', ask, () => mockResponse(503, 'unavailable', {}));
      const result = await call({ action: 'release', id: TOC, timeoutSeconds: 1 });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(`ARC-1 attempted to answer yes for ${TOC}`);
      expect(result.content[0].text).not.toContain('ARC-1 answered yes');
    });

    it.each([
      ['explicit BTP', () => btp, 0],
      ['BTP detected with auto', () => auto('btp'), 0],
      ['on-premise detected with auto', () => auto('onprem'), 1],
    ])(
      'answers the question on %s %i time(s), with one CTS read before the release',
      async (_label, config, answers) => {
        installRelease('T');
        const { payload } = await structured({}, config());
        expect(posts('/newreleasejobs')).toHaveLength(1);
        expect(posts('/relwithignlock')).toHaveLength(answers);
        expect(payload.outcome).toBe(answers ? 'released' : 'blocked');
        const order = mockFetch.mock.calls.map(([url, init]) => `${init.method} ${new URL(url).pathname}`);
        const releaseAt = order.findIndex((entry) => entry.endsWith('/newreleasejobs'));
        expect(
          order.slice(0, releaseAt).filter((entry) => entry === `GET /sap/bc/adt/cts/transportrequests/${TOC}`),
        ).toHaveLength(1);
      },
    );

    it('does not answer when another report blocks the release beside the question', async () => {
      const mixed = ask.replace(
        '</tm:releasereports>',
        `${report('abortrelapifail', 'Transport checks failed').match(/<chkrun:checkReport.*<\/chkrun:checkReport>/)![0]}</tm:releasereports>`,
      );
      installRelease('T', mixed);
      const { result, payload } = await structured();
      expect(result.isError).toBe(true);
      expect(posts('/relwithignlock')).toHaveLength(0);
      expect(payload.reports[0].reports.map((r: { status: string }) => r.status)).toEqual([
        'relwithignlock',
        'abortrelapifail',
      ]);
    });

    it.each([
      ['W', 'W'],
      ['no type', ''],
    ])('keeps the question unanswered for request type %s', async (_label, type) => {
      installRelease(type);
      const result = await call({ action: 'release', id: TOC, timeoutSeconds: 1 });
      expect(result.isError).toBe(true);
      expect(posts('/relwithignlock')).toHaveLength(0);
    });

    it('keeps the question unanswered for a task', async () => {
      mockFetch.mockImplementation(async (url: string) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/inactiveobjects')) return mockResponse(200, '<adtcore:objectReferences/>', {});
        if (path.endsWith('/newreleasejobs')) return mockResponse(200, ask, {});
        if (path.endsWith(`/transportrequests/${TASK}`)) return mockResponse(200, taskLookup(), {});
        return mockResponse(200, '', { 'x-csrf-token': 'T' });
      });
      const result = await call({ action: 'release', id: TASK, timeoutSeconds: 1 });
      expect(result.isError).toBe(true);
      expect(posts('/relwithignlock')).toHaveLength(0);
    });

    it('keeps the question unanswered for other request types', async () => {
      installRelease('K');
      const result = await call({ action: 'release', id: TOC, timeoutSeconds: 1 });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Do you want to release them anyway?');
      expect(posts('/relwithignlock')).toHaveLength(0);
    });

    it('never answers a lock error that SAP does not offer to resume', async () => {
      installRelease('T', report('abortrelobjlock', 'Objects are locked'));
      const result = await call({ action: 'release', id: TOC, timeoutSeconds: 1 });
      expect(result.isError).toBe(true);
      expect(posts('/relwithignlock')).toHaveLength(0);
    });
  });

  describe('include_objects', () => {
    const include = (args: Record<string, unknown> = {}, client = createClient()) =>
      call({ action: 'include_objects', id: TOC, source: TASK, ...args }, client);

    it('copies a task once, without replay, and verifies every object in the read-back', async () => {
      installSap({
        source: taskLookup(),
        after: toc(object('ZCL_A') + object('ZCL_B') + object(TASK, 'MERG', 'CORR')),
      });
      const result = await include();
      expect(result.isError).toBeUndefined();
      expect(puts()).toHaveLength(1);
      const [url, init] = puts()[0]!;
      expect(new URL(url).pathname).toBe(`/sap/bc/adt/cts/transportrequests/${TOC}`);
      expect(init.body).toContain('tm:useraction="addobjectfromrequest"');
      expect(init.body).toContain(`tm:number="${TASK}"`);
      expect(init.headers['Content-Type']).toBe('application/vnd.sap.adt.transportorganizer.v1+xml');
      const text = result.content[0].text;
      expect(text).toContain(`${TOC} now holds all 2 distinct object(s) of task ${TASK}: 2 added by the copy.`);
      expect(JSON.parse(text.slice(text.indexOf('{')))).toEqual({
        targetId: TOC,
        sourceId: TASK,
        sourceKind: 'task',
        sourceObjects: 2,
        alreadyPresent: 0,
        added: 2,
        missing: [],
      });
    });

    const counts = (text: string) => {
      const { alreadyPresent, added, missing } = JSON.parse(text.slice(text.indexOf('{')));
      return { alreadyPresent, added, missing };
    };

    it('separates objects the target already held from those the copy added', async () => {
      installSap({
        source: taskLookup(),
        target: toc(object('ZCL_A')),
        after: toc(object('ZCL_A') + object('ZCL_B') + object(TASK, 'MERG', 'CORR')),
      });
      const result = await include();
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toContain('1 added by the copy. 1 of them were already there.');
      expect(counts(result.content[0].text)).toEqual({ alreadyPresent: 1, added: 1, missing: [] });
    });

    it.each([
      ['nothing new', ''],
      ['only the CORR MERG history record', object(TASK, 'MERG', 'CORR')],
    ])('does not credit the copy when the target already held everything and gained %s', async (_label, extra) => {
      const held = object('ZCL_A') + object('ZCL_B');
      installSap({ source: taskLookup(), target: toc(held), after: toc(held + extra) });
      const result = await include();
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toContain(`were already in ${TOC}; the copy added none of them.`);
      expect(counts(result.content[0].text)).toEqual({ alreadyPresent: 2, added: 0, missing: [] });
    });

    it('counts a partly present target with a missing object as an error', async () => {
      installSap({ source: taskLookup(), target: toc(object('ZCL_A')), after: toc(object('ZCL_A')) });
      const result = await include();
      expect(result.isError).toBe(true);
      expect(counts(result.content[0].text)).toEqual({ alreadyPresent: 1, added: 0, missing: ['R3TR CLAS ZCL_B'] });
    });

    it('copies a request whose tasks with objects are all released', async () => {
      const source = root(
        request(
          REQUEST,
          'K',
          'D',
          // SAP lists a CORR RELE history record per released task; it is not copied and never missing.
          object('ZCL_A') + object(TASK, 'RELE', 'CORR') + task(TASK, 'R', object('ZCL_A')) + task('DEVK900012', 'N'),
        ),
      );
      installSap({ source, after: toc(object('ZCL_A')) });
      const result = await include({ source: REQUEST });
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toContain(`now holds all 1 distinct object(s) of request ${REQUEST}`);
      expect(puts()[0]![1].body).toContain(`tm:number="${REQUEST}"`);
    });

    it('refuses a request with an unreleased task holding objects, because SAP would copy nothing', async () => {
      installSap({ source: root(request(REQUEST, 'K', 'D', task(TASK, 'D', object('ZCL_A')))) });
      const result = await include({ source: REQUEST });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(`unreleased tasks: ${TASK} (D, 1 objects)`);
      expect(result.content[0].text).toContain('pass each task as source');
      expect(puts()).toHaveLength(0);
    });

    it.each([
      ['an empty modifiable task', 'D', ''],
      ['a task with an unknown status', 'X', ''],
      ['a protected task', 'L', ''],
    ])('refuses a request with %s', async (_label, status) => {
      const source = root(request(REQUEST, 'K', 'D', object('ZCL_A') + task(TASK, 'R') + task('DEVK900012', status)));
      installSap({ source });
      const result = await include({ source: REQUEST });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(`unreleased tasks: DEVK900012 (${status}, 0 objects)`);
      expect(puts()).toHaveLength(0);
    });

    it('refuses a source without objects', async () => {
      installSap({ source: root(request(REQUEST, 'K', 'D') + task(TASK, 'D')) });
      const result = await include();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(`Source task ${TASK} has no objects`);
      expect(puts()).toHaveLength(0);
    });

    it('refuses a source SAP does not return', async () => {
      installSap({ source: root(request('DEVK900099', 'K', 'D')) });
      const result = await include();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('was not found as a transport request or task');
      expect(puts()).toHaveLength(0);
    });

    it.each([
      ['K', 'D'],
      ['T', 'R'],
    ])('refuses a target of type %s and status %s', async (type, status) => {
      installSap({ source: taskLookup(), target: root(request(TOC, type, status)) });
      const result = await include();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(`must be a modifiable Transport of Copies (type T, status D)`);
      expect(puts()).toHaveLength(0);
    });

    it('reports the objects missing from the read-back as an error', async () => {
      installSap({ source: taskLookup(), after: toc(object('ZCL_A')) });
      const result = await include();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(`SAP did not copy 1 of 2 distinct object(s) from ${TASK} into ${TOC}`);
      expect(result.content[0].text).toContain('R3TR CLAS ZCL_B');
      expect(puts()).toHaveLength(1);
    });

    it('marks the result unverified after a server error and does not resend', async () => {
      installSap({ source: taskLookup(), put: () => mockResponse(503, 'unavailable') });
      const result = await include();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('is unverified');
      expect(puts()).toHaveLength(1);
    });

    it('passes a SAP rejection through unchanged', async () => {
      installSap({ source: taskLookup(), put: () => mockResponse(400, 'Request DEVK900100 is locked') });
      const result = await include();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).not.toContain('unverified');
      expect(puts()).toHaveLength(1);
    });

    it.each([{ source: undefined }, { id: undefined }, { source: 'not-a-request' }, { source: TOC }])(
      'refuses bad ids before any SAP call (%j)',
      async (args) => {
        const result = await include(args);
        expect(result.isError).toBe(true);
        expect(mockFetch).not.toHaveBeenCalled();
      },
    );

    it('refuses source on another action', async () => {
      const result = await call({ action: 'get', id: TOC, source: TASK });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('source is only for include_objects');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('applies the transport allowlist to the source as well as the target', async () => {
      const client = new AdtClient({
        baseUrl: 'http://sap:8000',
        username: 'admin',
        password: 'secret',
        safety: { ...unrestrictedSafetyConfig(), allowedTransports: [TOC] },
      });
      const result = await include({}, client);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(`transport '${TASK}' is blocked`);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('requires transport writes', async () => {
      const client = new AdtClient({
        baseUrl: 'http://sap:8000',
        username: 'admin',
        password: 'secret',
        safety: { ...unrestrictedSafetyConfig(), allowTransportWrites: false },
      });
      const result = await include({}, client);
      expect(result.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('is refused on BTP', async () => {
      const result = await call({ action: 'include_objects', id: TOC, source: TASK }, createClient(), {
        ...DEFAULT_CONFIG,
        systemType: 'btp',
      });
      expect(result.isError).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
  describe('platform', () => {
    it.each([
      ['explicit BTP', () => btp],
      ['BTP detected with auto', () => auto('btp')],
    ])(
      'refuses create, targets and include_objects of a Transport of Copies on %s without any SAP call',
      async (_label, config) => {
        for (const args of [
          { action: 'create', requestType: 'T', target: 'QAS', description: 'test' },
          { action: 'targets', requestType: 'T' },
          { action: 'include_objects', id: TOC, source: TASK },
        ]) {
          const result = await call(args, createClient(), config());
          expect(result.isError, JSON.stringify(args)).toBe(true);
        }
        expect(mockFetch).not.toHaveBeenCalled();
      },
    );

    it('names the platform when BTP is detected with auto', async () => {
      const result = await call({ action: 'targets', requestType: 'T' }, createClient(), auto('btp'));
      expect(result.content[0].text).toBe('A Transport of Copies requires an on-premise system.');
    });

    it('keeps K/W creates and targets without T on BTP detected with auto', async () => {
      mockFetch.mockResolvedValue(mockResponse(200, root(request(TOC, 'K', 'D')), { 'x-csrf-token': 'T' }));
      for (const args of [
        { action: 'create', description: 'test' },
        { action: 'create', requestType: 'W', description: 'test' },
        { action: 'targets' },
      ]) {
        mockFetch.mockClear();
        const result = await call(args, createClient(), auto('btp'));
        expect(result.content[0].text, JSON.stringify(args)).not.toContain('requires an on-premise system');
        expect(mockFetch).toHaveBeenCalled();
      }
    });

    it('creates a Transport of Copies on on-premise detected with auto', async () => {
      mockFetch.mockResolvedValue(mockResponse(200, toc(), { 'x-csrf-token': 'T' }));
      const result = await call(
        { action: 'create', requestType: 'T', target: 'QAS', description: 'test' },
        createClient(),
        auto('onprem'),
      );
      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toContain('Request type: T (Transport of Copies)');
    });
  });
});
