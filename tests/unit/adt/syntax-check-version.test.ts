import { describe, expect, it, vi } from 'vitest';
import { storedCheckVersionAttr } from '../../../src/adt/devtools.js';
import type { AdtHttpClient } from '../../../src/adt/http.js';

const http = (get: () => Promise<unknown>) => ({ get: vi.fn(get) }) as unknown as AdtHttpClient;
const meta = (version: string) => async () => ({ body: `<program:abapProgram adtcore:version="${version}"/>` });

describe('storedCheckVersionAttr', () => {
  it.each([
    ['program without any draft', '/sap/bc/adt/programs/programs/ZP', meta('active'), ' chkrun:version="active"', 1],
    ['program with a draft', '/sap/bc/adt/programs/programs/ZP', meta('inactive'), ' chkrun:version="inactive"', 1],
    [
      'include without any draft',
      '/sap/bc/adt/programs/includes/ZI',
      async () => ({ body: '<include:abapInclude adtcore:version="active"/>' }),
      ' chkrun:version="active"',
      1,
    ],
    [
      'failed probe fails closed',
      '/sap/bc/adt/programs/programs/ZP',
      async () => Promise.reject(new Error('404')),
      ' chkrun:version="inactive"',
      1,
    ],
    ['program collection (no name)', '/sap/bc/adt/programs/programs/', meta('active'), ' chkrun:version="inactive"', 0],
    ['function group', '/sap/bc/adt/functions/groups/ZG', meta('active'), '', 0],
    ['function module', '/sap/bc/adt/functions/groups/ZG/fmodules/ZF', meta('active'), ' chkrun:version="inactive"', 0],
    ['DDIC object', '/sap/bc/adt/ddic/structures/zs', meta('active'), ' chkrun:version="inactive"', 0],
  ] as const)('inactive %s', async (_label, uri, get, attr, probes) => {
    const client = http(get);
    expect(await storedCheckVersionAttr(client, uri, 'inactive')).toBe(attr);
    expect(client.get).toHaveBeenCalledTimes(probes);
    if (probes) expect(vi.mocked(client.get).mock.calls[0]?.[0]).toBe(`${uri}?version=inactive`);
  });

  it('probes an include checked in a main-program context at its own metadata URI', async () => {
    const client = http(meta('active'));
    const uri = '/sap/bc/adt/programs/includes/ZI?context=%2Fsap%2Fbc%2Fadt%2Fprograms%2Fprograms%2Fzp';
    expect(await storedCheckVersionAttr(client, uri, 'inactive')).toBe(' chkrun:version="active"');
    expect(vi.mocked(client.get).mock.calls[0]?.[0]).toBe('/sap/bc/adt/programs/includes/ZI?version=inactive');
  });

  it.each([
    ["<?xml version='1.0'?><program:abapProgram adtcore:version='active'/>", ' chkrun:version="active"'],
    [
      '<!-- adtcore:version="active" --><p:abapProgram><c adtcore:version="active"/></p:abapProgram>',
      ' chkrun:version="inactive"',
    ],
    ['<feed adtcore:version="active"/>', ' chkrun:version="inactive"'],
    ['<program:abapProgram adtcore:version="active">', ' chkrun:version="inactive"'],
  ])('reads only the root version attribute: %s', async (body, attr) => {
    expect(
      await storedCheckVersionAttr(
        http(async () => ({ body })),
        '/sap/bc/adt/programs/programs/ZP',
        'inactive',
      ),
    ).toBe(attr);
  });

  it('bounds a single-object probe with its own response budget', async () => {
    const client = http(meta('active'));
    await storedCheckVersionAttr(client, '/sap/bc/adt/programs/programs/ZP', 'inactive');
    expect(vi.mocked(client.get).mock.calls[0]?.[2]?.responseBudget?.limitBytes).toBe(512 * 1024);
  });

  it('never probes an active check', async () => {
    const client = http(meta('inactive'));
    expect(await storedCheckVersionAttr(client, '/sap/bc/adt/programs/programs/ZP', 'active')).toBe(
      ' chkrun:version="active"',
    );
    expect(client.get).not.toHaveBeenCalled();
  });
});
