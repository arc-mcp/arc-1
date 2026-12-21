import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSafetyConfig, deriveUserSafetyFromProfile, unrestrictedSafetyConfig } from '../../../src/adt/safety.js';
import { API_KEY_PROFILES } from '../../../src/server/config.js';
import { multiTargetInvocationDecision } from '../../../src/server/multi-target-tools.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';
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

  it('refuses BOR method lookup without data preview or SQL permission before any SAP request', async () => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: defaultSafetyConfig() });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'SOBJ', name: 'BUS2032' });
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

  it('refuses BOR specific-method lookup without data preview or SQL permission before any SAP request', async () => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: defaultSafetyConfig() });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
      method: 'DISPLAY',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('BOR object lookup (SOBJ) requires data access permissions');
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

  it('enforces API-key profile intersection (viewer blocked, viewer-data and viewer-sql allowed)', async () => {
    const serverSafety = { ...defaultSafetyConfig(), allowDataPreview: true, allowFreeSQL: false };

    const viewerClient = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: deriveUserSafetyFromProfile(serverSafety, API_KEY_PROFILES.viewer!.safety),
    });
    const viewerDenied = await handleToolCall(
      viewerClient,
      DEFAULT_CONFIG,
      'SAPRead',
      { type: 'SOBJ', name: 'BUS2032' },
      { token: 'test', clientId: 'api-key:viewer', scopes: API_KEY_PROFILES.viewer!.scopes },
    );
    expect(viewerDenied.isError).toBe(true);
    expect(viewerDenied.content[0]?.text).toContain('BOR object lookup (SOBJ) requires data access permissions');
    expect(mockFetch).not.toHaveBeenCalled();

    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));
    const viewerDataClient = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: deriveUserSafetyFromProfile(serverSafety, API_KEY_PROFILES['viewer-data']!.safety),
    });
    const viewerDataAllowed = await handleToolCall(
      viewerDataClient,
      DEFAULT_CONFIG,
      'SAPRead',
      { type: 'SOBJ', name: 'BUS2032' },
      { token: 'test', clientId: 'api-key:viewer-data', scopes: API_KEY_PROFILES['viewer-data']!.scopes },
    );
    expect(viewerDataAllowed.isError).toBeUndefined();

    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));
    const viewerSqlClient = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: deriveUserSafetyFromProfile(
        { ...defaultSafetyConfig(), allowDataPreview: false, allowFreeSQL: true },
        API_KEY_PROFILES['viewer-sql']!.safety,
      ),
    });
    const viewerSqlAllowed = await handleToolCall(
      viewerSqlClient,
      DEFAULT_CONFIG,
      'SAPRead',
      { type: 'SOBJ', name: 'BUS2032' },
      { token: 'test', clientId: 'api-key:viewer-sql', scopes: API_KEY_PROFILES['viewer-sql']!.scopes },
    );
    expect(viewerSqlAllowed.isError).toBeUndefined();
  });

  it('keeps SOBJ reachable in multi-target mode when only allowFreeSQL is enabled', () => {
    expect(
      multiTargetInvocationDecision(
        'SAPRead',
        { type: 'SOBJ', name: 'BUS2032' },
        { ...DEFAULT_CONFIG, allowDataPreview: false, allowFreeSQL: true },
      ),
    ).toBe('allowed');
    expect(
      multiTargetInvocationDecision(
        'SAPRead',
        { type: 'SOBJ', name: 'BUS2032' },
        { ...DEFAULT_CONFIG, allowDataPreview: true, allowFreeSQL: false },
      ),
    ).toBe('allowed');
  });

  it('supports denying SAPRead.SOBJ via SAP_DENY_ACTIONS', async () => {
    const client = new AdtClient({ baseUrl: 'https://sap.example', safety: unrestrictedSafetyConfig() });
    const result = await handleToolCall(client, { ...DEFAULT_CONFIG, denyActions: ['SAPRead.SOBJ'] }, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Action 'SAPRead.SOBJ' is denied by server policy");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('lists BOR methods when only allowDataPreview is enabled (allowFreeSQL=false)', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));

    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview: true, allowFreeSQL: false },
    });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: '/NS/BUS2032',
    });

    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]?.text);
    expect(parsed.columns).toEqual(['VERB', 'PROGNAME', 'FORMNAME', 'DESCRIPT']);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.VERB).toBe('DISPLAY');

    const postCall = mockFetch.mock.calls[1]!;
    expect(String(postCall[0])).toContain('/sap/bc/adt/datapreview/freestyle?rowNumber=100');
    expect((postCall[1] as { body?: string }).body).toBe(
      "SELECT VERB, PROGNAME, FORMNAME, DESCRIPT FROM SWOTLV WHERE LOBJTYPE = '/NS/BUS2032'",
    );
  });

  it('reads a BOR method implementation when only allowDataPreview is enabled (allowFreeSQL=false)', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_METHOD_XML));
    mockFetch.mockResolvedValueOnce(mockResponse(200, 'REPORT sdvbak01.\nFORM display.\nENDFORM.'));

    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview: true, allowFreeSQL: false },
    });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
      method: 'DISPLAY',
    });

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('=== BOR BUS2032.DISPLAY (program: SDVBAK01, form: DISPLAY) ===');
    expect(result.content[0]?.text).toContain('FORM display.');

    const postCall = mockFetch.mock.calls[1]!;
    expect(String(postCall[0])).toContain('/sap/bc/adt/datapreview/freestyle?rowNumber=1');
    expect((postCall[1] as { body?: string }).body).toBe(
      "SELECT PROGNAME, FORMNAME FROM SWOTLV WHERE LOBJTYPE = 'BUS2032' AND VERB = 'DISPLAY'",
    );
    expect(String(mockFetch.mock.calls[2]![0]).toLowerCase()).toContain('/programs/programs/sdvbak01/source/main');
  });

  it('keeps working for both catalog and method reads when only allowFreeSQL is enabled', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_METHOD_XML));
    mockFetch.mockResolvedValueOnce(mockResponse(200, 'REPORT sdvbak01.\nFORM display.\nENDFORM.'));

    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview: false, allowFreeSQL: true },
    });
    const catalog = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
    });
    expect(catalog.isError).toBeUndefined();
    const parsed = JSON.parse(catalog.content[0]?.text);
    expect(parsed.rows).toHaveLength(1);
    const catalogCall = mockFetch.mock.calls[1]!;
    expect((catalogCall[1] as { body?: string }).body).toBe(
      "SELECT VERB, PROGNAME, FORMNAME, DESCRIPT FROM SWOTLV WHERE LOBJTYPE = 'BUS2032'",
    );

    const method = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'bus2032',
      method: 'display',
    });
    expect(method.isError).toBeUndefined();
    expect(method.content[0]?.text).toContain('=== BOR bus2032.display (program: SDVBAK01, form: DISPLAY) ===');
    const methodCall = mockFetch.mock.calls[2]!;
    expect(String(methodCall[0])).toContain('/sap/bc/adt/datapreview/freestyle?rowNumber=1');
    expect((methodCall[1] as { body?: string }).body).toBe(
      "SELECT PROGNAME, FORMNAME FROM SWOTLV WHERE LOBJTYPE = 'BUS2032' AND VERB = 'DISPLAY'",
    );
    expect(String(mockFetch.mock.calls[3]![0]).toLowerCase()).toContain('/programs/programs/sdvbak01/source/main');
  });

  it('works when both allowDataPreview and allowFreeSQL are enabled and treats whitespace-only method as catalog', async () => {
    mockFetch.mockResolvedValueOnce(mockResponse(200, '', { 'x-csrf-token': 'TOKEN123' }));
    mockFetch.mockResolvedValueOnce(mockResponse(200, SWOTLV_CATALOG_XML));

    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview: true, allowFreeSQL: true },
    });
    const result = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'bus2032',
      method: '   ',
    });

    expect(result.isError).toBeUndefined();
    const parsed = JSON.parse(result.content[0]?.text);
    expect(parsed.rows).toHaveLength(1);
    const postCall = mockFetch.mock.calls[1]!;
    expect((postCall[1] as { body?: string }).body).toBe(
      "SELECT VERB, PROGNAME, FORMNAME, DESCRIPT FROM SWOTLV WHERE LOBJTYPE = 'BUS2032'",
    );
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

  it('lists the method catalog for method="*", as SAPRead CLAS does', async () => {
    mockFetch.mockResolvedValue(
      mockResponse(200, '<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview"/>', {
        'x-csrf-token': 'TOKEN123',
      }),
    );
    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview: true, allowFreeSQL: false },
    });
    const bodies: string[] = [];
    for (const method of [undefined, '*']) {
      mockFetch.mockClear();
      await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'SOBJ', name: 'BUS2032', method });
      const post = mockFetch.mock.calls.find((call) => (call[1] as RequestInit)?.method === 'POST');
      bodies.push(String((post?.[1] as RequestInit)?.body));
    }
    expect(bodies[0]).toContain('SWOTLV');
    expect(bodies[1]).toBe(bodies[0]);
  });

  it('rejects empty BOR object names and invalid BOR method names before any SAP request', async () => {
    const client = new AdtClient({
      baseUrl: 'https://sap.example',
      safety: { ...defaultSafetyConfig(), allowDataPreview: true, allowFreeSQL: false },
    });

    const emptyName = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', { type: 'SOBJ', name: '   ' });
    expect(emptyName.isError).toBe(true);
    expect(emptyName.content[0]?.text).toContain('Invalid BOR object name');

    const badMethod = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
      method: 'DISPLAY; DROP',
    });
    expect(badMethod.isError).toBe(true);
    expect(badMethod.content[0]?.text).toContain('Invalid BOR method name');

    const symbolOnlyMethod = await handleToolCall(client, DEFAULT_CONFIG, 'SAPRead', {
      type: 'SOBJ',
      name: 'BUS2032',
      method: '??',
    });
    expect(symbolOnlyMethod.isError).toBe(true);
    expect(symbolOnlyMethod.content[0]?.text).toContain('Invalid BOR method name');
    expect(symbolOnlyMethod.content[0]?.text).toContain('Omit method to list all methods');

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
