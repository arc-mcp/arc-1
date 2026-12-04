import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdtToolHost } from '../../../src/embed/index.js';
import { logger } from '../../../src/server/logger.js';

type Certificate = { cert: string; key: string };
const READ_ZHELLO = { type: 'PROG', name: 'ZHELLO' };

/** Throwaway CA plus server and client certificates, made with the OpenSSL CLI like tests/helpers/saml-material.ts. */
function makeCertificates(dir: string) {
  const path = (name: string) => join(dir, name);
  const openssl = (...args: string[]) => execFileSync('openssl', args, { encoding: 'utf8' });
  writeFileSync(
    path('openssl.cnf'),
    '[req]\ndistinguished_name = dn\n[dn]\n[ca]\nbasicConstraints = critical,CA:true\nkeyUsage = critical,keyCertSign\n[leaf]\nsubjectAltName = IP:127.0.0.1\n',
  );
  const newKey = (name: string) => {
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const key = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    writeFileSync(path(`${name}.key`), key, { mode: 0o600 });
    return key;
  };
  newKey('ca');
  openssl(
    ...['req', '-new', '-x509', '-config', path('openssl.cnf'), '-extensions', 'ca', '-days', '1'],
    ...['-key', path('ca.key'), '-subj', '/CN=arc1-test-ca', '-out', path('ca.crt')],
  );
  let serial = 1;
  const leaf = (cn: string): Certificate => {
    const key = newKey(cn);
    openssl(
      'req',
      '-new',
      '-config',
      path('openssl.cnf'),
      '-key',
      path(`${cn}.key`),
      '-subj',
      `/CN=${cn}`,
      '-out',
      path(`${cn}.csr`),
    );
    const cert = openssl(
      ...['x509', '-req', '-in', path(`${cn}.csr`), '-CA', path('ca.crt'), '-CAkey', path('ca.key')],
      ...['-set_serial', String(++serial), '-days', '1', '-extfile', path('openssl.cnf'), '-extensions', 'leaf'],
    );
    return { cert, key };
  };
  return { ca: openssl('x509', '-in', path('ca.crt')), sap: leaf('sap'), alice: leaf('alice'), bob: leaf('bob') };
}

const dir = mkdtempSync(join(tmpdir(), 'arc1-embed-mtls-'));
const certificates = makeCertificates(dir);
/** One entry per SAP request: the CN of the client certificate on its TLS connection, and its session cookie. */
const seen: Array<{ path: string; cn: string; cookie?: string }> = [];
let server: Server;
let url: string;

beforeAll(async () => {
  // Requires a client certificate from the test CA, like ICM with icm/HTTPS/verify_client = 2.
  server = createServer(
    { ...certificates.sap, ca: certificates.ca, requestCert: true, rejectUnauthorized: true },
    (req, res) => {
      const cn = String((req.socket as TLSSocket).getPeerCertificate().subject?.CN);
      const path = String(req.url);
      seen.push({ path, cn, cookie: /SAP_SESSIONID_TST_001=(\w+)/.exec(req.headers.cookie ?? '')?.[1] });
      // The session belongs to the certificate that opened it, as with SAP's X.509 logon.
      res.setHeader('set-cookie', `SAP_SESSIONID_TST_001=${cn}; path=/`);
      if (path.startsWith('/sap/bc/adt/core/discovery')) {
        res.setHeader('x-csrf-token', 'T0K3N');
        res.end('<app:service xmlns:app="http://www.w3.org/2007/app"/>');
      } else if (path.startsWith('/sap/bc/adt/programs/programs/ZHELLO/source/main')) {
        res.end(`REPORT zhello. " served to ${cn}`);
      } else {
        res.statusCode = 404;
        res.end('not found');
      }
    },
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true });
});

/** The process does not trust the test CA, so only an `insecure` host reaches the server. */
async function callOnce(id: string, user: 'alice' | 'bob', insecure?: boolean) {
  const host = await createAdtToolHost({ id, url, insecure, clientCertificate: async () => certificates[user] });
  try {
    return await host.callTool('SAPRead', READ_ZHELLO, { user });
  } finally {
    await host.close();
  }
}

describe('arc-1/embed clientCertificate', () => {
  it("presents each caller's own certificate on every request of its call, logoff included", async () => {
    seen.length = 0;
    const resolved: string[] = [];
    const host = await createAdtToolHost({
      id: 'cert-two-callers',
      url,
      insecure: true,
      clientCertificate: async ({ user }) => {
        resolved.push(user);
        return certificates[user as 'alice' | 'bob'];
      },
    });
    try {
      const [alice, bob] = await Promise.all([
        host.callTool('SAPRead', READ_ZHELLO, { user: 'alice' }),
        host.callTool('SAPRead', READ_ZHELLO, { user: 'bob' }),
      ]);

      expect(resolved.sort()).toEqual(['alice', 'bob']);
      expect(JSON.stringify(alice.content)).toContain('served to alice');
      expect(JSON.stringify(bob.content)).toContain('served to bob');
      // Every later request of a call carries its session cookie, so one sent over the other caller's
      // connection would arrive with a cookie that names a different certificate.
      expect(seen.filter((request) => request.cookie !== undefined).length).toBeGreaterThan(2);
      expect(seen.filter((request) => request.cookie !== undefined && request.cookie !== request.cn)).toEqual([]);
      const logoffs = seen.filter((request) => request.path.startsWith('/sap/public/bc/icf/logoff'));
      expect(logoffs.map((request) => request.cn).sort()).toEqual(['alice', 'bob']);
    } finally {
      await host.close();
    }
  });

  it('refuses a SAP server certificate the process does not trust unless the host sets insecure', async () => {
    seen.length = 0;
    const verified = await callOnce('cert-verified', 'alice');
    expect(verified.isError).toBe(true);
    expect(JSON.stringify(verified.content)).toContain('SELF_SIGNED_CERT_IN_CHAIN');
    expect(seen).toEqual([]);

    expect((await callOnce('cert-insecure', 'alice', true)).isError).not.toBe(true);
  });

  it('keeps the certificate and key out of debug logs, audit events and errors', async () => {
    vi.stubEnv('ARC1_LOG_HTTP_DEBUG', 'true');
    const audit = vi.spyOn(logger, 'emitAudit').mockImplementation(() => undefined);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const results = [await callOnce('cert-debug-ok', 'alice', true), await callOnce('cert-debug-refused', 'alice')];
      expect(results.map((result) => result.isError === true)).toEqual([false, true]);
      expect(audit.mock.calls.some(([event]) => event.event === 'http_request')).toBe(true);
      const logged = JSON.stringify([audit.mock.calls, stderr.mock.calls, results]);
      const pemLines = `${certificates.alice.cert}${certificates.alice.key}`
        .split('\n')
        .filter((line) => line && !line.startsWith('-----'));
      expect(pemLines.filter((line) => logged.includes(line))).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      audit.mockRestore();
      stderr.mockRestore();
    }
  });

  it('refuses a host without requestHeaders or clientCertificate', async () => {
    await expect(createAdtToolHost({ id: 'cert-no-identity', url })).rejects.toThrow(
      'arc-1/embed needs requestHeaders or clientCertificate.',
    );
  });
});
