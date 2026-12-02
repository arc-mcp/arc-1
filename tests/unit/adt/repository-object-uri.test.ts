import { describe, expect, it } from 'vitest';
import { readRepositoryObjectUri } from '../../../src/adt/repository-object-uri.js';

describe('readRepositoryObjectUri', () => {
  it.each([
    ['functions/groups/zgroup/includes/lzgrouptop', 'function-group-include', 'ZGROUP', 'LZGROUPTOP'],
    [
      'functions/groups/%2Fns%2Fgroup/includes/%2fns%2flgrouptop',
      'function-group-include',
      '/NS/GROUP',
      '/NS/LGROUPTOP',
    ],
    ['functions/groups/zgroup/fmodules/zfunction', 'function-module', 'ZGROUP', 'ZFUNCTION'],
    ['functions/groups/%2Fns%2Fgroup/fmodules/%2fns%2ffunction', 'function-module', '/NS/GROUP', '/NS/FUNCTION'],
    ['programs/includes/zinclude', 'standalone-include', undefined, 'ZINCLUDE'],
    ['programs/includes/%2Fns%2Finclude', 'standalone-include', undefined, '/NS/INCLUDE'],
  ])('classifies %s by its URI', (path, kind, group, name) => {
    expect(readRepositoryObjectUri(`/sap/bc/adt/${path}`)).toEqual({
      kind,
      ...(group && { group }),
      name,
      hasSuffix: false,
    });
  });

  it.each(['/', '/source/main', '?version=active', '#start=1,0'])('keeps the identity before %s', (suffix) => {
    expect(readRepositoryObjectUri(`/sap/bc/adt/functions/groups/zgroup/fmodules/zfunction${suffix}`)).toEqual({
      kind: 'function-module',
      group: 'ZGROUP',
      name: 'ZFUNCTION',
      hasSuffix: true,
    });
  });

  it.each([
    '/sap/bc/adt/functions/groups/zgroup/source/main',
    '/sap/bc/adt/functions/groups/zgroup/includes/',
    '/sap/bc/adt/functions/groups/zgroup/fmodules/%zz',
    '/sap/bc/adt/programs/programs/zprog?object=/functions/groups/zgroup/fmodules/zfunction',
  ])('does not classify %s as a repository object', (uri) => {
    expect(readRepositoryObjectUri(uri)).toBeNull();
  });
});
