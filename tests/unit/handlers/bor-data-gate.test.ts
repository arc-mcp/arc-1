import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSafetyConfig, deriveUserSafetyFromProfile, unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { API_KEY_PROFILES } from '../../../src/server/config.js';
import { multiTargetSafety } from '../../../src/server/destination-registry.js';
import { multiTargetInvocationDecision } from '../../../src/server/multi-target-tools.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
import { userSafetyFromToken } from '../../../src/server/user-package-authorization.js';
import { mockResponse } from '../../helpers/mock-fetch.js';
import { AdtClient, mockFetch } from './setup-undici-mock.js';

const { handleToolCall } = await import('../../../src/handlers/dispatch.js');

const SWOTLV_EMPTY_XML = `<abap><values><COLUMNS>
  <COLUMN><METADATA name="VERB"/><DATASET/></COLUMN>
</COLUMNS></values></abap>`;

const SWOTLV_CATALOG_XML = `<abap><values><COLUMNS>
  <COLUMN><METADATA name="VERB"/><DATASET><DATA>DISPLAY</DATA></DATASET></COLUMN>
  <COLUMN><METADATA name="PROGNAME"/><DATASET><DATA>SDVBAK01</DATA></DATASET></COLUMN>
  <COLUMN><METADATA name="FORMNAME"/><DATASET><DATA>DISPLAY</DATA></DATASET></COLUMN>
  <COLUMN><METADATA name="DESCRIPT"/><DATASET><DATA>Display</DATA></DATASET></COLUMN>
</COLUMNS></values></abap>`;

const SWOTLV_METHOD_XML = `<abap><values><COLUMNS>
  <COLUMN><METADATA name="PROGNAME"/><DATASET><DATA>SDVBAK01</DATA></DATASET></COLUMN>
  <COLUMN><METADATA name="FORMNAME"/><DATASET><DATA>DISPLAY</DATA></DATASET></COLUMN>
</COLUMNS></values></abap>`;

describe('SAPRead SOBJ data access gate', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockFetch.mockReset();
  });

  it.each([undefined, 'DISPLAY'])('blocks method %s without data preview or SQL before SAP I/O', async (method) => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: defaultSafetyConfig() });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'SOBJ', name: 'BUS2032', method });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('BOR object lookup (SOBJ) requires data access permissions');
    expect(result.content[0]?.text).toContain('SAP_ALLOW_DATA_PREVIEW=true');
    expect(result.content[0]?.text).toContain('SAP_ALLOW_FREE_SQL=true');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('redacts config variable names in the gate error when minimalErrors is enabled', async () => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: defaultSafetyConfig() });
    const result = await handleToolCall(client, { ...DEFAULT_CONFIG, minimalErrors: true }, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('BOR object lookup (SOBJ)');
    expect(result.content[0]?.text).not.toContain('SAP_ALLOW_DATA_PREVIEW');
    expect(result.content[0]?.text).not.toContain('SAP_ALLOW_FREE_SQL');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('requires read scope at dispatch so data-only callers cannot read BOR method program source', async () => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: unrestrictedSafetyConfig() });
    const denied = await handleToolCall(
      client,
      DEFAULT_CONFIG,
      'SAPRead',
      { type: 'SOBJ', name: 'BUS2032', method: 'DISPLAY' },
      { token: 'test', clientId: 'data-only', scopes: ['data'] },
    );
    expect(denied.isError).toBe(true);
    expect(denied.content[0]?.text).toContain('Insufficient scope: \'read\' required for SAPRead(type="SOBJ")');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['viewer', true, false, false],
    ['viewer-data', true, false, true],
    ['viewer-sql', false, true, true],
    ['viewer-data', false, true, false],
  ] as const)('checks profile %s under preview=%s SQL=%s', async (profile, allowDataPreview, allowFreeSQL, allowed) => {
    const { safety, scopes } = API_KEY_PROFILES[profile]!;
    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: deriveUserSafetyFromProfile({ ...defaultSafetyConfig(), allowDataPreview, allowFreeSQL }, safety),
    });
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));
    const result = await handleToolCall(
      client,
      DEFAULT_CONFIG,
      'SAPRead',
      { type: 'SOBJ', name: 'BUS2032' },
      { token: 'test', clientId: `api-key:${profile}`, scopes },
    );
    expect(result.isError).toBe(allowed ? undefined : true);
    if (!allowed) expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    [true, false, ['read', 'data'], true],
    [false, true, ['read', 'sql'], true],
    [false, true, ['read', 'data'], false],
    [true, false, ['read'], false],
    [false, false, ['read', 'sql'], false],
  ] as const)(
    'checks target preview=%s SQL=%s with scopes %j',
    async (allowDataPreview, allowFreeSQL, scopes, allowed) => {
      const config = { ...DEFAULT_CONFIG, allowDataPreview, allowFreeSQL };
      const args = { type: 'SOBJ', name: 'BUS2032' };
      const auth = { token: 'test', clientId: 'target-user', scopes: [...scopes] };
      const safety = userSafetyFromToken(multiTargetSafety(config, []), auth, config);
      const client = new AdtClient({ baseUrl: 'https://sap.example', safety });
      if (allowed) expect(multiTargetInvocationDecision('SAPRead', args, config)).toBe('allowed');
      mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
      mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));
      const result = await handleToolCall(client, config, 'SAPRead', args, auth);
      expect(result.isError).toBe(allowed ? undefined : true);
      if (!allowed) expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it.each(['SAPRead', 'SAP'])('honors SAPRead.SOBJ denial through %s', async (tool) => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: unrestrictedSafetyConfig() });
    const config = { ...DEFAULT_CONFIG, denyActions: ['SAPRead.SOBJ'] };
    const args = { type: 'SOBJ', name: 'BUS2032' };
    const result =
      tool === 'SAP'
        ? await handleToolCall(client, { ...config, toolMode: 'hyperfocused' }, tool, { action: 'read', ...args })
        : await handleToolCall(client, config, tool, args);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Action 'SAPRead.SOBJ' is denied by server policy");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    [true, false, undefined],
    [false, true, '*'],
    [true, true, '   '],
    [true, false, ' * '],
  ] as const)('lists methods with preview=%s SQL=%s method=%s', async (allowDataPreview, allowFreeSQL, method) => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));
    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview, allowFreeSQL },
    });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: ' /ns/bus2032 ',
      method,
    });
    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]?.text);
    expect(parsed.columns).toEqual(['VERB', 'PROGNAME', 'FORMNAME', 'DESCRIPT']);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.VERB).toBe('DISPLAY');
    const [url, init] = mockFetch.mock.calls[1]!;
    expect(String(url)).toContain('/sap/bc/adt/datapreview/freestyle?rowNumber=100');
    expect((init as RequestInit).body).toBe(
      "SELECT VERB, PROGNAME, FORMNAME, DESCRIPT FROM SWOTLV WHERE LOBJTYPE = '/NS/BUS2032'",
    );
  });

  it.each(['allowDataPreview', 'allowFreeSQL'] as const)('reads method source with %s alone', async (flag) => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_METHOD_XML));
    mockFetch.mockResolvedValueOnce(mockResponse(200, 'REPORT sdvbak01.\nFORM display.\nENDFORM.'));
    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), [flag]: true },
    });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'bus2032',
      method: 'display',
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('=== BOR bus2032.display (program: SDVBAK01, form: DISPLAY) ===');
    expect(result.content[0]?.text).toContain('FORM display.');
    const [url, init] = mockFetch.mock.calls[1]!;
    expect(String(url)).toContain('/sap/bc/adt/datapreview/freestyle?rowNumber=1');
    expect((init as RequestInit).body).toBe(
      "SELECT PROGNAME, FORMNAME FROM SWOTLV WHERE LOBJTYPE = 'BUS2032' AND VERB = 'DISPLAY'",
    );
    expect(String(mockFetch.mock.calls[2]![0]).toLowerCase()).toContain('/programs/programs/sdvbak01/source/main');
  });

  it('returns clear not-found errors when BOR object or method does not exist', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_EMPTY_XML));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_EMPTY_XML));

    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview: true, allowFreeSQL: false },
    });

    const missingObject = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'ZNO_SUCH_BOR',
    });
    expect(missingObject.isError).toBe(true);
    expect(missingObject.content[0]?.text).toContain('No BOR methods found for object type "ZNO_SUCH_BOR"');

    const missingMethod = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
      method: 'NO_SUCH_METHOD',
    });
    expect(missingMethod.isError).toBe(true);
    expect(missingMethod.content[0]?.text).toContain('BOR method "NO_SUCH_METHOD" not found on object type "BUS2032"');
  });

  it.each([
    ['   ', undefined, 'object'],
    ['BU S2032', undefined, 'object'],
    ['BUſ2032', undefined, 'object'],
    ['BUS2032', 'DI SPLAY', 'method'],
    ['BUS2032', 'DISPLAY; DROP', 'method'],
    ['BUS2032', '??', 'method'],
    ['BUS2032', 'DI*', 'method'],
  ])('rejects invalid BOR identifiers before I/O (%s, %s)', async (name, method, field) => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: unrestrictedSafetyConfig() });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'SOBJ', name, method });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(`Invalid BOR ${field} name`);
    if (field === 'method') expect(result.content[0]?.text).toContain('Omit method to list all methods');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'data-preview', allowDataPreview: true, allowFreeSQL: false },
    { label: 'free-SQL', allowDataPreview: false, allowFreeSQL: true },
  ])('enforces blockedDataSources on SWOTLV on the $label path', async ({ allowDataPreview, allowFreeSQL }) => {
    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: {
        ...defaultSafetyConfig(),
        allowDataPreview,
        allowFreeSQL,
        blockedDataSources: ['SWOTLV'],
      },
    });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('SAPRead(type="SOBJ")');
    expect(result.content[0]?.text).toContain('SWOTLV');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
