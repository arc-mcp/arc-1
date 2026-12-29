import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalDataSourceName } from '../../../src/adt/data-source-name.js';
import { DataSourcePolicyError } from '../../../src/adt/data-source-policy.js';
import {
  INTERNAL_DATA_OPERATIONS,
  type InternalDataOperationId,
  internalDataSources,
  internalOperationDenial,
  internalOperationsBlockedBy,
  internalOperationWarning,
} from '../../../src/adt/internal-data-operations.js';

const srcDir = join(import.meta.dirname, '../../../src');
const read = (relative: string) => readFileSync(join(srcDir, relative), 'utf8');
const denied = new DataSourcePolicyError('DATA_SOURCE_BLOCKED', 'TADIR', ['TADIR'], 'blocked');

describe('internal data-operation registry', () => {
  it('marks application logs unavailable under any blocklist without asserting fixed table lineage', () => {
    expect(internalOperationsBlockedBy([])).toEqual([]);
    expect(internalOperationsBlockedBy(['Z_UNRELATED'])).toEqual([
      {
        id: 'application_log',
        blocked: [],
        operation: expect.objectContaining({
          criticality: 'core',
          consumer: 'SAPQuery(action="application_log")',
          denyOnActiveBlocklist: true,
          sources: [],
        }),
      },
    ]);
  });
  it('declares every source as an already-canonical name', () => {
    for (const [id, operation] of Object.entries(INTERNAL_DATA_OPERATIONS)) {
      if (!operation.denyOnActiveBlocklist) expect(operation.sources.length).toBeGreaterThan(0);
      for (const source of operation.sources) {
        expect(canonicalDataSourceName(source), `${id} declares ${source}`).toBe(source);
      }
    }
  });

  it('inventories exactly the sources ARC-1 reads for its own features', () => {
    expect(internalDataSources()).toEqual([
      'DD02L',
      'DDLDEPENDENCY',
      'SEOMETAREL',
      'STXH',
      'STXL',
      'SUAUTHVALTRC',
      'SWOTLV',
      'T002',
      'TADIR',
      'TOBJ',
      'TSTC',
      'TTXID',
      'TTXOB',
    ]);
  });

  // Guards the guard: if someone adds a fixed internal read without registering it, the operator
  // impact matrix in the docs silently goes stale. This checks the code still reads what we declare.
  it.each([
    ['TADIR', 'adt/client.ts'],
    ['SEOMETAREL', 'handlers/navigate.ts'],
    ['TSTC', 'handlers/read.ts'],
    ['SWOTLV', 'handlers/read.ts'],
    ['SUAUTHVALTRC', 'adt/authorization-trace.ts'],
    ['TOBJ', 'adt/authorization-trace.ts'],
    ['STXH', 'adt/stored-text/source.ts'],
    ['STXL', 'adt/stored-text/source.ts'],
    ['TTXOB', 'adt/stored-text/source.ts'],
    ['TTXID', 'adt/stored-text/source.ts'],
    ['T002', 'adt/stored-text/source.ts'],
  ])('registry source %s is really read by %s', (source, file) => {
    expect(internalDataSources()).toContain(source);
    expect(read(file).toUpperCase()).toContain(source);
  });

  it('maps a blocklist to the features it disables', () => {
    const hits = internalOperationsBlockedBy(['SEOMETAREL', 'USR02']);
    expect(hits.map(({ id, blocked }) => [id, blocked])).toEqual([
      ['class_hierarchy', ['SEOMETAREL']],
      ['interface_implementers', ['SEOMETAREL']],
      ['application_log', []],
    ]);
  });

  it('separates core denial from optional degradation', () => {
    const core: InternalDataOperationId[] = [
      'tadir_lookup_db',
      'class_hierarchy',
      'bor_method_lookup',
      'authorization_trace',
      'stored_text',
      'application_log',
    ];
    const optional: InternalDataOperationId[] = ['tran_program_enrichment', 'interface_implementers'];
    for (const id of core) expect(INTERNAL_DATA_OPERATIONS[id].criticality).toBe('core');
    for (const id of optional) expect(INTERNAL_DATA_OPERATIONS[id].criticality).toBe('optional');
  });

  it('gives a core denial the affected feature and an actionable alternative', () => {
    const message = internalOperationDenial('tadir_lookup_db', denied, false);
    expect(message).toContain('SAPSearch');
    expect(message).toContain('source="adt"');
    // Honest about what the alternative cannot do.
    expect(message).toContain('orphan/ghost TADIR rows');
  });

  it('marks every stored-text source as required by the public query action', () => {
    const sources = ['STXH', 'STXL', 'TTXOB', 'TTXID', 'T002'];
    expect(INTERNAL_DATA_OPERATIONS.stored_text).toMatchObject({
      sources,
      consumer: 'SAPQuery(action="long_text")',
      criticality: 'core',
    });
    for (const source of sources) {
      expect(internalOperationsBlockedBy([source])).toEqual([
        { id: 'stored_text', operation: INTERNAL_DATA_OPERATIONS.stored_text, blocked: [source] },
        { id: 'application_log', operation: INTERNAL_DATA_OPERATIONS.application_log, blocked: [] },
      ]);
    }
  });

  it('formats core denials through the minimal client-message contract', () => {
    const error = new DataSourcePolicyError('DATA_SOURCE_BLOCKED', 'TADIR', ['TADIR'], 'private diagnostic');
    const message = internalOperationDenial('tadir_lookup_db', error, true);

    expect(message).toContain('DATA_SOURCE_BLOCKED');
    expect(message).toContain('executed=false');
    expect(message).toContain('Affected: SAPSearch');
    expect(message).not.toContain('Source path');
    expect(message).not.toContain('private diagnostic');
    expect(message).not.toContain('SAP_BLOCKED_DATA_SOURCES');
  });

  it('gives an optional degradation an explicit incompleteness warning', () => {
    const warning = internalOperationWarning('interface_implementers', 'DATA_SOURCE_BLOCKED');
    expect(warning).toMatch(/^Incomplete result:/);
    expect(warning).toContain('SEOMETAREL');
    expect(warning).toContain('may be incomplete');
  });

  it('uses MAIN rather than local definitions for the hierarchy fallback', () => {
    const message = internalOperationDenial('class_hierarchy', denied, false);
    expect(message).toContain('grep="INTERFACES|INHERITING"');
    expect(message).toContain('MAIN');
    expect(message).toContain('not a complete subclass list');
    expect(message).not.toContain('include="definitions"');
  });

  it('explains why the authorization trace denies rather than partially answering', () => {
    const message = internalOperationDenial('authorization_trace', denied, false);
    expect(message).toContain('SUAUTHVALTRC');
    expect(message).toContain('TOBJ');
    expect(message).toMatch(/ambiguous|misleading/);
  });

  // The registry must never become a bypass: no caller-settable flag may reach it.
  it('exposes no caller-controlled internal-operation switch', () => {
    for (const file of ['handlers/schemas.ts', 'handlers/tools.ts']) {
      const text = read(file);
      expect(text).not.toMatch(/internalOperation|internal\s*:\s*z\.|["']internal["']\s*:/);
    }
  });

  it('no consumer still uses the refused filtered-preview path for SEOMETAREL', () => {
    for (const file of ['handlers/navigate.ts', 'handlers/where-used.ts']) {
      expect(read(file)).not.toContain("getTableContents('SEOMETAREL'");
    }
  });
});
