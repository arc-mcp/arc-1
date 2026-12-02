import { expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { createClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

it('returns a unique hashed TTYP secondary key with components in stored order', async () => {
  const name = '/NS/KEYED_ROWS';
  const envelope = `<ttyp:tableType xmlns:ttyp="http://www.sap.com/dictionary/tabletype"
    xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="${name}" adtcore:type="TTYP/DA">
    <ttyp:rowType><ttyp:typeKind>dictionaryType</ttyp:typeKind><ttyp:typeName>/NS/ROW</ttyp:typeName></ttyp:rowType>
    <ttyp:accessType>standard</ttyp:accessType>
    <ttyp:primaryKey><ttyp:definition>standard</ttyp:definition><ttyp:kind>nonUnique</ttyp:kind></ttyp:primaryKey>
    <ttyp:secondaryKeys>
      <ttyp:allowed>notSpecified</ttyp:allowed>
      <ttyp:secondaryKey ttyp:identifier="Z_LOOKUP" ttyp:access="uniqueHashed" ttyp:definition="keyComponents">
        <ttyp:components><ttyp:component ttyp:name="FIELD_Z"/><ttyp:component ttyp:name="FIELD_A"/></ttyp:components>
      </ttyp:secondaryKey>
      <ttyp:secondaryKey ttyp:identifier="A_LOOKUP" ttyp:access="nonUniqueSorted" ttyp:definition="keyComponents">
        <ttyp:components><ttyp:component ttyp:name="FIELD_A"/></ttyp:components>
      </ttyp:secondaryKey>
    </ttyp:secondaryKeys>
  </ttyp:tableType>`;
  mockFetch.mockResolvedValueOnce(
    mockResponse(200, envelope, { 'content-type': 'application/vnd.sap.adt.tabletype.v1+xml' }),
  );

  const result = await handleToolCall(createClient(), DEFAULT_CONFIG, 'SAPRead', { type: 'TTYP', name });

  expect(result.isError).toBeUndefined();
  expect(JSON.parse(result.content[0]?.text ?? '')).toMatchObject({
    name,
    secondaryKeysAllowed: 'notSpecified',
    secondaryKeys: [
      { name: 'Z_LOOKUP', access: 'uniqueHashed', definition: 'keyComponents', components: ['FIELD_Z', 'FIELD_A'] },
      { name: 'A_LOOKUP', access: 'nonUniqueSorted', definition: 'keyComponents', components: ['FIELD_A'] },
    ],
    plainStandardTable: false,
  });
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [url, options] = mockFetch.mock.calls[0]!;
  expect(new URL(String(url)).pathname).toBe('/sap/bc/adt/ddic/tabletypes/%2FNS%2FKEYED_ROWS');
  expect(options.method).toBe('GET');
});
