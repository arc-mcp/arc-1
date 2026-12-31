/** Native SAP oracle and cleanup for disposable local IAM E2E fixtures. */
import assert from 'node:assert/strict';
import type { AdtClient } from '../../src/adt/client.js';
import { deleteObject, lockObject, unlockObject } from '../../src/adt/crud.js';
import { DataResponseBudget } from '../../src/adt/data-result-context.js';
import { AdtApiError, extractExceptionType } from '../../src/adt/errors.js';
import type { AdtHttpClient } from '../../src/adt/http.js';
import { checkOperation, OperationType } from '../../src/adt/safety.js';
import { parseXml } from '../../src/adt/xml-parser.js';

export type IamType = 'SIA1' | 'SIA6' | 'SIA7';
export interface Fixture {
  type: IamType;
  name: string;
  packages: string[];
}
export interface Member {
  businessCatalogAppAssignmentID: string;
  businessCatalogID: string;
  appID: string;
}

const base = '/sap/bc/adt/aps/cloud/iam/';
const mime = 'application/vnd.sap.adt.blues.v1+xml';
const path = (f: Fixture) => `${base}${f.type.toLowerCase()}/${encodeURIComponent(f.name.toLowerCase())}`;
interface Definition {
  '@_type': string;
  '@_name': string;
  '@_createdBy': string;
  '@_description'?: string;
  packageRef: { '@_name': string };
  content: Record<string, unknown>;
}

export class IamFixtures {
  private readonly reserved: Fixture[] = [];
  private user = '';
  constructor(
    private readonly sap: AdtClient,
    private readonly packages: string[],
  ) {}

  async preflight(serviceUrl: string, isolatedTarget: string | undefined) {
    // Publishing or deleting even one test catalog can publish catalogs outside these packages.
    const url = URL.parse(serviceUrl);
    const target = /^([A-Z][A-Z0-9]{2})@([^@]+)$/.exec(isolatedTarget ?? '');
    assert(
      target && url?.protocol === 'https:' && !url.username && !url.password && target[2] === url.host,
      'Confirm an isolated test system with TEST_BTP_IAM_ISOLATED_TARGET=SID@host. SAP may publish every catalog on the system.',
    );
    checkOperation(this.sap.safety, OperationType.Read, 'GetSystemInformation');
    const response = await this.sap.http.get(
      '/sap/bc/adt/core/http/systeminformation',
      { Accept: 'application/vnd.sap.adt.core.http.systeminformation.v1+json' },
      { responseBudget: new DataResponseBudget(16 * 1024, 'system-information', true) },
    );
    const info = JSON.parse(response.body);
    assert(info?.systemID === target[1], 'The connected SAP system ID differs from the confirmed isolated target.');
    assert(typeof info.userName === 'string' && info.userName.trim(), 'Expected a named SAP author');
    this.user = info.userName.trim();
    for (const name of this.packages) {
      assert(/^[ZY][A-Z0-9_]{0,29}$/.test(name), 'Expected an exact customer fixture package');
      const body = (
        await this.sap.http.get(`/sap/bc/adt/packages/${name.toLowerCase()}`, {
          Accept: 'application/vnd.sap.adt.packages.v2+xml',
        })
      ).body;
      const p = parseXml(body).package as {
        '@_name': string;
        '@_responsible': string;
        attributes: { '@_packageType': string; '@_recordChanges': string };
        transport: { softwareComponent: { '@_name': string } };
      };
      assert(
        p['@_name'] === name &&
          p['@_responsible'] === this.user &&
          p.attributes['@_packageType'] === 'development' &&
          p.attributes['@_recordChanges'] === 'false' &&
          p.transport.softwareComponent['@_name'] === 'ZLOCAL',
        'Expected a caller-owned local ZLOCAL development package',
      );
    }
  }

  async read(f: Fixture, http = this.sap.http) {
    try {
      const r = await http.get(path(f), { Accept: mime }, { suppressNotFoundLog: true });
      assert.equal(r.headers['content-type']?.split(';')[0], mime);
      const object = parseXml(r.body)[f.type.toLowerCase()] as Definition;
      assert(
        object['@_type'] === f.type &&
          object['@_name'] === f.name &&
          object['@_createdBy'] === this.user &&
          f.packages.includes(object.packageRef['@_name']),
        `Unexpected ownership for ${f.type} ${f.name}`,
      );
      return { object, xml: r.body };
    } catch (e) {
      if (
        e instanceof AdtApiError &&
        e.statusCode === 404 &&
        e.path === path(f) &&
        extractExceptionType(e.responseBody ?? '') === 'ExceptionResourceNotFound'
      )
        return null;
      throw e;
    }
  }

  async reserve(type: IamType, name: string, packages = this.packages.slice(0, 1)) {
    assert(/^ZARC1_I[A-F0-9]{12}_[A-Z0-9_]+$/.test(name) && packages.every((p) => this.packages.includes(p)));
    const f = { type, name, packages };
    assert.equal(await this.read(f), null, 'Fixture name was already occupied');
    this.reserved.push(f);
    console.info('Reserved disposable IAM fixture', type, name);
    return f;
  }

  async members(catalog: Fixture, http = this.sap.http) {
    assert.equal(catalog.type, 'SIA1');
    const contentType = 'application/vnd.sap.adt.iam.bucapps+xml';
    const response = await http.get(`${base}sia1/$bucapps?name=${encodeURIComponent(catalog.name)}`, {
      Accept: contentType,
    });
    assert.equal(response.headers['content-type']?.split(';')[0], contentType);
    const root = parseXml(response.body).bucapps as { bucapp?: Member | Member[] } | '';
    assert(
      root === '' ||
        (root &&
          typeof root === 'object' &&
          !Array.isArray(root) &&
          Object.keys(root).every((k) => k.startsWith('@_') || k === 'bucapp')),
      'Unexpected native membership document',
    );
    const rows = root === '' ? undefined : root.bucapp;
    return rows === undefined ? [] : Array.isArray(rows) ? rows : [rows];
  }

  async locked<T>(f: Fixture, work: (session: AdtHttpClient, handle: string, stored: Definition) => Promise<T>) {
    assert(this.reserved.includes(f) && (await this.read(f)));
    return this.sap.http.withStatefulSession(async (session) => {
      const lock = await lockObject(session, this.sap.safety, path(f), 'MODIFY', '921', 'btp');
      assert(lock.lockHandle);
      try {
        assert(!lock.corrNr, 'The fixture unexpectedly belongs to a transport');
        const current = await this.read(f, session);
        assert(current);
        return await work(session, lock.lockHandle, current.object);
      } finally {
        await unlockObject(session, path(f), lock.lockHandle);
      }
    });
  }

  async publishEmpty(catalog: Fixture) {
    assert(this.reserved.includes(catalog) && (await this.read(catalog)));
    assert.deepEqual(await this.members(catalog), []);
    const mime = 'application/vnd.sap.adt.iam.publishing+xml';
    await this.sap.http.post(
      `${base}sia1/$publish?businessCatalogID=${catalog.name}`,
      undefined,
      mime,
      { Accept: mime },
      { retryTransientErrors: false },
    );
    assert.equal((await this.read(catalog))?.object.content.publishStatus, 'p');
  }

  async cleanup() {
    const failures: unknown[] = [];
    // All links precede all parents, including names with an uncertain create outcome.
    for (const type of ['SIA7', 'SIA1', 'SIA6'])
      for (const f of this.reserved.filter((f) => f.type === type)) await this.remove(f).catch((e) => failures.push(e));
    if (failures.length) throw new AggregateError(failures, 'Some disposable IAM fixtures remain');
    this.reserved.length = 0;
  }

  private async remove(f: Fixture) {
    if (!(await this.read(f))) return;
    await this.locked(f, async (session, handle, current) => {
      if (f.type === 'SIA1')
        assert.deepEqual(await this.members(f, session), [], 'Unexpected membership during cleanup');
      if (f.type === 'SIA7') {
        for (const [kind, id] of [
          ['SIA1', current.content.businessCatalogID],
          ['SIA6', current.content.appID],
        ] as const) {
          assert(
            this.reserved.some((parent) => parent.type === kind && parent.name === id),
            'Assignment refers outside this run',
          );
        }
      }
      await deleteObject(session, this.sap.safety, path(f), handle);
    });
    assert.equal(await this.read(f), null, `Cleanup did not remove ${f.name}`);
  }
}
