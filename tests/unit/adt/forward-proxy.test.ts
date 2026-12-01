import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { type AddressInfo, connect, type Socket } from 'node:net';
import type { BTPProxyConfig } from '@arc-mcp/xsuaa-auth/btp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { getGlobalDispatcher } from 'undici';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdtClient } from '../../../src/adt/client.js';
import { DataResponseBudget } from '../../../src/adt/data-result-context.js';
import { RequestAttemptBudget } from '../../../src/adt/request-attempt-budget.js';
import { getToolRegistry } from '../../../src/handlers/dispatch.js';
import { registerManifestTool } from '../../../src/plugins/manifest-interpreter.js';
import { resolveConfig } from '../../../src/server/config.js';
import { logger } from '../../../src/server/logger.js';
import { buildAdtConfig, createServer as createMcpServer } from '../../../src/server/server.js';
import { makeSamlMaterial } from '../../helpers/saml-material.js';

const servers: Server[] = [];
const sockets = new Set<Socket>();
const proxyAuthorization = `Basic ${Buffer.from('fixture:proxy-password').toString('base64')}`;

function track(socket: Socket) {
  sockets.add(socket);
  socket.once('close', () => sockets.delete(socket));
}

async function listen(server: Server) {
  servers.push(server);
  server.on('connection', track);
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function httpsServer(listener: RequestListener, material = makeSamlMaterial()) {
  try {
    return await listen(createHttpsServer({ key: material.privateKeyPem, cert: material.certificatePem }, listener));
  } finally {
    material.cleanup();
  }
}

function sapClient(url: string, extra?: { insecure?: boolean; btpProxy?: BTPProxyConfig }) {
  const { config } = resolveConfig(['--url', url, '--user', 'SAPTEST', '--password', 'sap-fixture']);
  config.insecure = extra?.insecure ?? false;
  return new AdtClient(buildAdtConfig(config, extra?.btpProxy)).http;
}

beforeEach(() => {
  for (const key of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'SAP_BTP_DESTINATION',
  ]) {
    vi.stubEnv(key, undefined);
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const socket of sockets) socket.destroy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

it('forwards HTTP in absolute form with proxy auth, session cleanup and a bodyless 304', async () => {
  const requests: Array<{ method?: string; url?: string; headers: import('node:http').IncomingHttpHeaders }> = [];
  const proxy = await listen(
    createServer((req, res) => {
      requests.push({ method: req.method, url: req.url, headers: req.headers });
      if (req.method === 'HEAD')
        res.writeHead(200, {
          'X-CSRF-Token': 'fixture-token',
          'Set-Cookie': 'SAP_SESSIONID_TEST=fixture-cookie; Path=/; Secure; HttpOnly',
        });
      if (req.method === 'POST') res.setHeader('Set-Cookie', 'sap-contextid=fixture-context; Path=/');
      if (req.headers['sap-adt-purpose'] === 'close-session') res.writeHead(204);
      else if (req.method === 'GET') res.writeHead(304, { ETag: '"cached"' });
      res.end(req.method === 'POST' ? 'updated' : undefined);
    }),
  );
  vi.stubEnv('HTTP_PROXY', 'http://127.0.0.1:1');
  vi.stubEnv('http_proxy', `http://fixture:proxy-password@${proxy}`);
  vi.stubEnv('ARC1_LOG_HTTP_DEBUG', 'true');
  const audit = vi.spyOn(logger, 'emitAudit').mockImplementation(() => {});
  const globalDispatcher = getGlobalDispatcher();
  const client = sapClient('http://sap.invalid:8000');
  await client.withStatefulSession(async (session) => {
    expect(await session.post('/sap/bc/adt/test', '<fixture/>')).toMatchObject({ body: 'updated' });
  });
  const result = await client.get('/sap/bc/adt/test', { 'If-None-Match': '"cached"' });
  expect(result).toMatchObject({ statusCode: 304, body: '', headers: { etag: '"cached"' } });
  expect(requests.map(({ method }) => method)).toEqual(['HEAD', 'POST', 'GET', 'GET']);
  for (const request of requests) {
    expect(request.url).toMatch(/^http:\/\/sap\.invalid:8000\/sap\/bc\/adt\//);
    expect(request.headers['proxy-authorization']).toBe(proxyAuthorization);
  }
  expect(requests[0]?.headers['x-csrf-token']).toBe('fetch');
  expect(requests[1]?.headers).toMatchObject({
    cookie: 'SAP_SESSIONID_TEST=fixture-cookie',
    'x-csrf-token': 'fixture-token',
  });
  expect(requests[2]).toMatchObject({
    url: expect.stringContaining('/sap/bc/adt/core/http/sessions'),
    headers: { 'sap-adt-purpose': 'close-session', 'sap-contextid': 'fixture-context' },
  });
  expect(requests[3]?.headers.cookie).toBeUndefined();
  expect(audit).toHaveBeenCalled();
  expect(JSON.stringify(audit.mock.calls)).not.toContain('proxy-password');
  expect(JSON.stringify(audit.mock.calls)).not.toContain(proxyAuthorization);
  expect(getGlobalDispatcher()).toBe(globalDispatcher);
});

it('reselects NO_PROXY by host and port after a redirect without forwarding SAP credentials', async () => {
  let finalHeaders: unknown;
  const bypass = await listen(
    createServer((req, res) => {
      finalHeaders = [req.headers.authorization, req.headers.cookie, req.headers['proxy-authorization']];
      res.end('direct');
    }),
  );
  let initialHeaders: unknown;
  const proxy = await listen(
    createServer((req, res) => {
      initialHeaders = [req.headers.authorization, req.headers.cookie, req.headers['proxy-authorization']];
      res.writeHead(302, { Location: `http://${bypass}/final` }).end();
    }),
  );
  vi.stubEnv('HTTP_PROXY', `http://fixture:proxy-password@${proxy}`);
  vi.stubEnv('NO_PROXY', bypass);
  const client = sapClient(`http://${proxy}`);
  expect(await client.get('/sap/bc/adt/test', { Cookie: 'SAP_SESSIONID_TEST=fixture-cookie' })).toMatchObject({
    body: 'direct',
  });
  expect(initialHeaders).toEqual([
    expect.stringMatching(/^Basic /),
    'SAP_SESSIONID_TEST=fixture-cookie',
    proxyAuthorization,
  ]);
  expect(finalHeaders).toEqual([undefined, undefined, undefined]);
  expect(await sapClient(`http://${bypass}`).get('/sap/bc/adt/test')).toMatchObject({ body: 'direct' });
});

it('uses the direct SAP client proxy and NO_PROXY for a registered manifest OData GET', async () => {
  const originRequests: string[] = [];
  const proxyRequests: string[] = [];
  const origin = await listen(
    createServer((req, res) => {
      originRequests.push((req.url ?? '').split('?')[0]);
      res.end('from origin');
    }),
  );
  const proxy = await listen(
    createServer((req, res) => {
      proxyRequests.push((req.url ?? '').split('?')[0]);
      res.end('from proxy');
    }),
  );
  vi.stubEnv('HTTP_PROXY', `http://${proxy}`);
  const sapUrl = `http://${origin}`;
  const path = '/sap/opu/odata/sap/ZPROXY_TEST_SRV/Orders';
  const name = 'Custom_ForwardProxyOrders';
  registerManifestTool(getToolRegistry(), 'proxy-test', {
    name,
    description: 'Read order fixtures',
    scope: 'read',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    request: { method: 'GET', path },
  });
  const { config } = resolveConfig(['--url', sapUrl]);
  const server = createMcpServer(config);
  const client = new Client({ name: 'proxy-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    expect(await client.callTool({ name, arguments: {} })).toMatchObject({
      content: [{ type: 'text', text: 'from proxy' }],
    });
    expect(proxyRequests).toEqual([`${sapUrl}${path}`]);
    expect(originRequests).toEqual([]);

    vi.stubEnv('NO_PROXY', origin);
    expect(await client.callTool({ name, arguments: {} })).toMatchObject({
      content: [{ type: 'text', text: 'from origin' }],
    });
    expect(proxyRequests).toEqual([`${sapUrl}${path}`]);
    expect(originRequests).toEqual([path]);
  } finally {
    await client.close();
    await server.close();
  }
});

it('preserves bounded attempts, manual redirects and response limits on the forward path', async () => {
  const received: string[] = [];
  const proxy = await listen(
    createServer((req, res) => {
      const { pathname } = new URL(req.url!);
      received.push(pathname);
      if (pathname === '/redirect') res.writeHead(302, { Location: 'http://sap.invalid/elsewhere' }).end();
      else res.end('x'.repeat(100));
    }),
  );
  vi.stubEnv('HTTP_PROXY', `http://${proxy}`);
  const client = sapClient('http://sap.invalid');
  const attemptBudget = new RequestAttemptBudget(2);
  await expect(client.get('/redirect', undefined, { attemptBudget })).rejects.toMatchObject({ statusCode: 302 });
  await expect(
    client.get('/large', undefined, { attemptBudget, responseBudget: new DataResponseBudget(10) }),
  ).rejects.toMatchObject({ name: 'AdtResponseLimitError' });
  await expect(client.get('/unused', undefined, { attemptBudget })).rejects.toMatchObject({
    name: 'AdtRequestBudgetError',
  });
  expect(received).toEqual(['/redirect', '/large']);
  expect(attemptBudget.used).toBe(2);
});

it('tunnels HTTPS and applies SAP_INSECURE to the SAP certificate only', async () => {
  const target = await httpsServer((req, res) => {
    expect(req.headers['proxy-authorization']).toBeUndefined();
    res.end('SAP over TLS');
  });
  const connectHeaders: Array<string | undefined> = [];
  const proxy = createServer().on('connect', (req, downstream, head) => {
    connectHeaders.push(req.headers['proxy-authorization']);
    if (req.url !== target) return void downstream.destroy();
    const upstream = connect(Number(target.split(':')[1]), '127.0.0.1', () => {
      downstream.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      downstream.pipe(upstream).pipe(downstream);
    });
    track(upstream);
    upstream.on('error', () => downstream.destroy());
    downstream.on('error', () => upstream.destroy());
  });
  vi.stubEnv('HTTPS_PROXY', `http://fixture:proxy-password@${await listen(proxy)}`);
  const selfSigned = { lowLevelCause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } };
  await expect(sapClient(`https://${target}`).get('/sap/bc/adt/test')).rejects.toMatchObject(selfSigned);
  const insecureClient = sapClient(`https://${target}`, { insecure: true });
  expect(await insecureClient.get('/sap/bc/adt/test')).toMatchObject({ body: 'SAP over TLS' });
  expect(connectHeaders).toEqual([proxyAuthorization, proxyAuthorization]);

  vi.stubEnv('NO_PROXY', target);
  expect(await sapClient(`https://${target}`, { insecure: true }).get('/sap/bc/adt/test')).toMatchObject({
    body: 'SAP over TLS',
  });
  expect(connectHeaders).toHaveLength(2);

  vi.stubEnv('NO_PROXY', undefined);
  const secureProxy = (await httpsServer((_req, res) => res.end('untrusted proxy'))).replace('127.0.0.1', 'localhost');
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY']) vi.stubEnv(key, `https://${secureProxy}`);
  for (const scheme of ['http', 'https']) {
    await expect(sapClient(`${scheme}://${target}`, { insecure: true }).get('/sap/bc/adt/test')).rejects.toMatchObject(
      selfSigned,
    );
  }
});

it.each([407, 502])('preserves HTTP %i from a rejected HTTPS CONNECT tunnel', async (status) => {
  const requests: string[] = [];
  const proxy = await listen(
    createServer().on('connect', (req, downstream) => {
      requests.push(req.url ?? '');
      downstream.end(`HTTP/1.1 ${status} Proxy fixture\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }),
  );
  vi.stubEnv('HTTPS_PROXY', `http://${proxy}`);
  const client = sapClient('https://sap.invalid');
  const attemptBudget = new RequestAttemptBudget(1);

  await expect(client.get('/sap/bc/adt/test', undefined, { attemptBudget })).rejects.toMatchObject({
    name: 'AdtNetworkError',
    message: `ADT network error: The outbound proxy rejected HTTPS CONNECT (HTTP ${status}).`,
    isCancelled: false,
  });
  expect(requests).toEqual(['sap.invalid:443']);
  expect(attemptBudget.used).toBe(1);
});

it('uses the dedicated Connectivity path and preserves direct Internet destination routing', async () => {
  vi.stubEnv('HTTP_PROXY', 'http://127.0.0.1:1');
  const connectivity = await listen(
    createServer((req, res) => {
      expect(req.url).toMatch(/^http:\/\/sap\.invalid\/sap\/bc\/adt\/test/);
      expect(req.headers['proxy-authorization']).toBe('Bearer connectivity-fixture');
      res.end('Connectivity');
    }),
  );
  const btpClient = sapClient('http://sap.invalid', {
    btpProxy: {
      protocol: 'http',
      host: '127.0.0.1',
      port: Number(connectivity.split(':')[1]),
      getProxyToken: async () => 'connectivity-fixture',
    },
  });
  expect(await btpClient.get('/sap/bc/adt/test')).toMatchObject({ body: 'Connectivity' });
  vi.stubEnv('SAP_BTP_DESTINATION', 'INTERNET_TEST');
  const destination = await listen(createServer((_req, res) => res.end('Internet destination')));
  expect(await sapClient(`http://${destination}`).get('/sap/bc/adt/test')).toMatchObject({
    body: 'Internet destination',
  });
});

it('limits the environment proxy to the shared client of a direct SAP_URL', () => {
  const { config } = resolveConfig(['--url', 'http://sap.invalid']);
  expect(buildAdtConfig(config).forwardProxyFromEnv).toBe(true);
  expect(buildAdtConfig(config, undefined, undefined, { perUser: true }).forwardProxyFromEnv).toBe(false);
  expect(buildAdtConfig(config, undefined, async () => 'token-fixture').forwardProxyFromEnv).toBe(false);
  expect(buildAdtConfig({ ...config, url: '' }).forwardProxyFromEnv).toBe(false);
});

it('reports malformed proxy settings without leaking their contents or connecting directly', async () => {
  let connections = 0;
  const origin = await listen(
    createServer((_req, res) => {
      connections++;
      res.end('direct');
    }),
  );
  vi.stubEnv('HTTP_PROXY', 'http://fixture:sensitive-credential@[invalid');
  await expect(async () => sapClient(`http://${origin}`).get('/sap/bc/adt/test')).rejects.toMatchObject({
    name: 'AdtNetworkError',
    message: 'ADT network error: Invalid HTTP_PROXY or HTTPS_PROXY value. Use an absolute http:// or https:// URL.',
    cause: undefined,
  });
  expect(connections).toBe(0);
});
