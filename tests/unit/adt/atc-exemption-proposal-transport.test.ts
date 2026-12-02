import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, it, onTestFinished } from 'vitest';
import { readAtcExemptionProposal } from '../../../src/adt/atc-exemption-proposal.js';
import { AdtHttpClient } from '../../../src/adt/http.js';
import { defaultSafetyConfig } from '../../../src/adt/safety.js';

const runId = 'SYNTHETIC-RUN';
const worklistId = 'SYNTHETIC-WORKLIST';
const marker = 'synthetic-marker';
const worklistPath = `/sap/bc/adt/atc/worklists/${worklistId}`;
const proposalPath = '/sap/bc/adt/atc/exemptions/apply';
const proposalTarget = `${proposalPath}?markerId=${marker}`;
const prerequisites = new Map([
  ['/sap/bc/adt/system/components', '<feed><entry><id>SAP_BASIS</id><title>758;TEST;0002;Basis</title></entry></feed>'],
  [
    '/sap/bc/adt/atc/customizing',
    '<customizing><properties><property name="ciCheckFlavour" value="true"/>' +
      '<property name="isCCSTunnelEnabled" value="false"/>' +
      '<property name="isTransportableExemptionTypeUsed" value="false"/></properties></customizing>',
  ],
  [
    `/sap/bc/adt/atc/runs/${runId}`,
    '<run status="Completed"><link rel="http://www.sap.com/abap/checks/atc/relations/results/worklistid" ' +
      `href="${worklistPath}"/></run>`,
  ],
  [
    worklistPath,
    `<worklist id="${worklistId}" objectSetIsComplete="true"><objects><object type="CLAS" name="ZTEST">` +
      `<findings><finding quickfixInfo="${marker}"/></findings></object></objects></worklist>`,
  ],
]);

it.each([
  { status: 302, headers: { Location: '/redirected' } },
  { status: 503, headers: { 'Retry-After': '0' } },
])('sends an ATC exemption proposal GET exactly once when HTTP $status is returned', async ({ status, headers }) => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url === proposalTarget) {
      res.writeHead(status, headers).end();
    } else {
      const body = prerequisites.get(req.url ?? '');
      res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/xml' }).end(body);
    }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a local TCP listener');
  const http = new AdtHttpClient({ baseUrl: `http://127.0.0.1:${address.port}` });

  await expect(readAtcExemptionProposal(http, defaultSafetyConfig(), runId, worklistId, marker)).rejects.toMatchObject({
    name: 'AdtApiError',
    statusCode: status,
    path: proposalPath,
  });
  expect(requests).toEqual([...Array.from(prerequisites.keys(), (path) => `GET ${path}`), `GET ${proposalTarget}`]);
});
