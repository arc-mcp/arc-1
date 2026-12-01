import { beforeEach, describe, expect, it } from 'vitest';
import type { AdtClient } from '../../../src/adt/client.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { resolveIncludeGroup, resolveIncludeGroupForMutation } = await import('../../../src/handlers/include-group.js');

const ref = (objectType: string, uri: string) => ({ objectType, objectName: 'LZARC1TOP', uri });
const clientWith = (matches: ReturnType<typeof ref>[]) =>
  ({ lookupObjects: async () => [{ name: 'LZARC1TOP', found: matches.length > 0, matches }] }) as unknown as AdtClient;
const grouped = (group: string) => ref('FUGR/I', `/sap/bc/adt/functions/groups/${group}/includes/lzarc1top`);

describe('resolveIncludeGroup', () => {
  it('returns the owning group of a function-group include', async () => {
    expect(await resolveIncludeGroup(clientWith([grouped('zarc1')]), 'LZARC1TOP', true)).toBe('ZARC1');
  });

  it('treats a flat PROG/I match and no match (when allowed) as standalone', async () => {
    const flat = ref('PROG/I', '/sap/bc/adt/programs/includes/LZARC1TOP');
    expect(await resolveIncludeGroup(clientWith([flat]), 'LZARC1TOP', true)).toBeUndefined();
    const namespaced = ref('PROG/I', '/sap/bc/adt/programs/includes/%2fns%2flgrouptop');
    expect(await resolveIncludeGroup(clientWith([namespaced]), '/NS/LGROUPTOP', false)).toBeUndefined();
    expect(await resolveIncludeGroup(clientWith([]), 'LZARC1TOP', true)).toBeUndefined();
  });

  it('accepts duplicate ownership evidence and refuses a grouped and standalone collision', async () => {
    const flat = ref('PROG/I', '/sap/bc/adt/programs/includes/LZARC1TOP');
    expect(await resolveIncludeGroup(clientWith([grouped('zarc1'), grouped('ZARC1')]), 'LZARC1TOP', true)).toBe(
      'ZARC1',
    );
    await expect(resolveIncludeGroup(clientWith([grouped('zarc1'), flat]), 'LZARC1TOP', true)).rejects.toThrow(
      'Provide "group" explicitly',
    );
  });

  it('fails closed on two different owners, an unexpected URI, or no match when not allowed', async () => {
    await expect(resolveIncludeGroup(clientWith([grouped('za'), grouped('zb')]), 'LZARC1TOP', true)).rejects.toThrow(
      'Provide "group" explicitly',
    );
    const odd = ref('FUGR/I', '/sap/bc/adt/functions/groups/zarc1/includes/other');
    await expect(resolveIncludeGroup(clientWith([odd]), 'LZARC1TOP', true)).rejects.toThrow('Provide "group"');
    await expect(resolveIncludeGroup(clientWith([]), 'LZARC1TOP', false)).rejects.toThrow('Provide "group"');
  });
});

describe('resolveIncludeGroupForMutation', () => {
  it('resolves a structural include and respects explicit groups', async () => {
    expect(await resolveIncludeGroupForMutation(clientWith([grouped('zarc1')]), 'LZARC1TOP', undefined)).toBe('ZARC1');
    const boom = {
      lookupObjects: async () => {
        throw new Error('must not look up');
      },
    } as unknown as AdtClient;
    expect(await resolveIncludeGroupForMutation(boom, 'LZARC1TOP', ' ZEXPLICIT ')).toBe('ZEXPLICIT');
    expect(await resolveIncludeGroupForMutation(boom, 'ZSTANDALONE', undefined)).toBeUndefined();
    expect(await resolveIncludeGroupForMutation(boom, '/NS/ZSTANDALONE', undefined)).toBeUndefined();
  });
  it('resolves namespaced groups from encoded include paths', async () => {
    const hit = ref('FUGR/I', '/sap/bc/adt/functions/groups/%2Fns%2Fgroup/includes/%2Fns%2Flgrouptop');
    expect(await resolveIncludeGroupForMutation(clientWith([hit]), '/NS/LGROUPTOP', undefined)).toBe('/NS/GROUP');
  });
  it.each([
    '/sap/bc/adt/functions/groups/zarc1/fmodules/lzarc1top',
    '/sap/bc/adt/functions/groups/zarc1/source/main',
    'https://foreign.example/sap/bc/adt/functions/groups/zarc1/includes/lzarc1top',
    '/sap/bc/adt/functions/groups/zarc1/includes/lzarc1top?x=1',
    '/sap/bc/adt/functions/groups/zarc1/includes/lzarc1top#start=1,0',
    '/sap/bc/adt/functions/groups/zarc1/includes/lzarc1top/source/main',
    '/sap/bc/adt/functions/groups/zarc1/includes/lzarc1top/',
  ])('refuses unverified owner evidence %s', async (uri) => {
    await expect(
      resolveIncludeGroupForMutation(clientWith([ref('FUGR/I', uri)]), 'LZARC1TOP', undefined),
    ).rejects.toThrow('Provide "group"');
  });
});

describe('include owner resolution through ADT quick search', () => {
  const generatedInclude = 'LZARC1U01';
  const moduleUri = '/sap/bc/adt/functions/groups/zarc1/fmodules/z_arc1_test_module';
  const groupHint = 'Provide "group" explicitly';

  function serveIncludeHit(name: string, uri: string) {
    mockFetch.mockImplementation(async () =>
      mockResponse(
        200,
        `<adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">
          <adtcore:objectReference adtcore:type="FUGR/I" adtcore:name="${name}" adtcore:uri="${uri}"/>
        </adtcore:objectReferences>`,
      ),
    );
  }

  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('accepts a bare question mark on a structural include URI as an empty query', async () => {
    serveIncludeHit('LZARC1TOP', `${grouped('zarc1').uri}?`);
    const client = createClient();

    await expect(resolveIncludeGroup(client, 'LZARC1TOP', false)).resolves.toBe('ZARC1');
    await expect(resolveIncludeGroupForMutation(client, 'LZARC1TOP', undefined)).resolves.toBe('ZARC1');
  });

  it('drops a decorated 7.50 generated include alias and leaves the mutation fallback available', async () => {
    serveIncludeHit(`${generatedInclude} (Include)`, moduleUri);
    const client = createClient();

    await expect(client.lookupObjects([generatedInclude])).resolves.toEqual([
      { name: generatedInclude, found: false, matches: [] },
    ]);
    await expect(resolveIncludeGroup(client, generatedInclude, false)).rejects.toThrow(groupHint);
    await expect(resolveIncludeGroupForMutation(client, generatedInclude, undefined)).resolves.toBeUndefined();
  });

  it('keeps an undecorated generated include alias in exact lookup and requires a group in both modes', async () => {
    serveIncludeHit(generatedInclude, moduleUri);
    const client = createClient();

    await expect(client.lookupObjects([generatedInclude])).resolves.toMatchObject([
      {
        name: generatedInclude,
        found: true,
        matches: [{ objectName: generatedInclude, objectType: 'FUGR/I', uri: moduleUri }],
      },
    ]);
    await expect(resolveIncludeGroup(client, generatedInclude, false)).rejects.toThrow(groupHint);
    await expect(resolveIncludeGroupForMutation(client, generatedInclude, undefined)).rejects.toThrow(groupHint);
  });
});
