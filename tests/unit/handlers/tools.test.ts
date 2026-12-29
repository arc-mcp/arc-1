import { describe, expect, it } from 'vitest';
import { MAX_GREP_PATTERN_LENGTH } from '../../../src/context/grep.js';
import { getToolDefinitions } from '../../../src/handlers/tools.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

describe('Tool Definitions', () => {
  it('returns tools for default config', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    expect(tools.length).toBeGreaterThan(0);
  });

  it('always includes SAPRead and SAPSearch', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const names = tools.map((t) => t.name);
    expect(names).toContain('SAPRead');
    expect(names).toContain('SAPSearch');
  });

  it.each(['onprem', 'btp'] as const)(
    'puts metadata format and hierarchy prerequisites in %s tool descriptions',
    (systemType) => {
      const tools = getToolDefinitions({ ...DEFAULT_CONFIG, systemType });
      expect(tools.find((tool) => tool.name === 'SAPRead')!.description).toContain('DDIC metadata: omit format');
      expect(tools.find((tool) => tool.name === 'SAPNavigate')!.description).toContain(
        'requires data/SQL opt-in + matching scope',
      );
      expect(tools.find((tool) => tool.name === 'SAPNavigate')!.description).toContain('class MAIN with SAPRead');
    },
  );

  it('exposes the SAPRead grep parameter on both on-prem and BTP tool schemas', () => {
    for (const config of [DEFAULT_CONFIG, { ...DEFAULT_CONFIG, systemType: 'btp' as const }]) {
      const sapRead = getToolDefinitions(config).find((t) => t.name === 'SAPRead');
      const props = (sapRead!.inputSchema as Record<string, any>).properties;
      expect(props.grep).toBeDefined();
      expect(props.grep.type).toBe('string');
      expect(props.grep.maxLength).toBe(MAX_GREP_PATTERN_LENGTH);
    }
  });

  it.each(['onprem', 'btp'] as const)('distinguishes global MAIN from local class includes on %s', (systemType) => {
    const read = getToolDefinitions({ ...DEFAULT_CONFIG, systemType }).find((tool) => tool.name === 'SAPRead')!;
    expect(read.description).toContain('Global class declaration/implementation: MAIN');
    expect(read.description).toContain('definitions/implementations contain local helpers');
    const props = (read.inputSchema as Record<string, any>).properties;
    expect(props.include.description).toContain('omit include or use main');
    expect(props.include.description).toContain('Explicit include wins');
  });

  it.each(['onprem', 'btp'] as const)(
    'preserves context-first understanding and targeted source guidance on %s',
    (systemType) => {
      for (const relationsAllowed of [false, true]) {
        const tools = getToolDefinitions({
          ...DEFAULT_CONFIG,
          systemType,
          denyActions: relationsAllowed ? [] : ['SAPNavigate.relations'],
        });
        const read = tools.find((tool) => tool.name === 'SAPRead')!.description!;
        const context = tools.find((tool) => tool.name === 'SAPContext')!.description!;
        expect(read).toContain('specs, reviews or pre-change context, prefer SAPContext first');
        expect(tools.find((tool) => tool.name === 'SAPRead')!.inputSchema.properties).toHaveProperty('method');
        expect(context).toContain('Primary tool for understanding ABAP/CDS objects');
        expect(context).toContain('KTD when available');
        expect(context).toContain('"What does <object> do?" / "Explain" / "deps before editing"');
        expect(context).toContain('not SAP-native relationships or a complete inventory');
      }
    },
  );

  it('registers all implemented tools', () => {
    const tools = getToolDefinitions({
      ...DEFAULT_CONFIG,
      allowWrites: true,
      allowFreeSQL: true,
      allowTransportWrites: true,
    });
    const names = tools.map((t) => t.name);
    // All implemented tools should be registered
    expect(names).toContain('SAPRead');
    expect(names).toContain('SAPSearch');
    expect(names).toContain('SAPQuery');
    expect(names).toContain('SAPLint');
    expect(names).toContain('SAPWrite');
    expect(names).toContain('SAPActivate');
    expect(names).toContain('SAPNavigate');
    expect(names).toContain('SAPDiagnose');
    expect(names).toContain('SAPTransport');
    // SAPContext and SAPManage are now implemented
    expect(names).toContain('SAPContext');
    expect(names).toContain('SAPManage');
  });

  it.each(['onprem', 'btp'] as const)('keeps general consumer lookup unfiltered in %s guidance', (systemType) => {
    const nav = getToolDefinitions({ ...DEFAULT_CONFIG, systemType }).find((tool) => tool.name === 'SAPNavigate')!;
    const props = (nav.inputSchema as Record<string, any>).properties;
    expect(props.objectType.description).toContain('Omit for all consumer types');
    expect(nav.inputSchema.required).not.toContain('objectType');
  });

  it('hides write tools in read-only mode but keeps SAPManage read actions', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: false });
    const names = tools.map((t) => t.name);
    expect(names).not.toContain('SAPWrite');
    expect(names).not.toContain('SAPActivate');
    expect(names).toContain('SAPManage');
    // Navigate, Diagnose, and SAPContext should still be available
    expect(names).toContain('SAPNavigate');
    expect(names).toContain('SAPDiagnose');
    expect(names).toContain('SAPContext');
  });

  it('SAPManage exposes only read actions when writes are disabled', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: false });
    const sapManage = tools.find((t) => t.name === 'SAPManage')!;
    const schema = sapManage.inputSchema as Record<string, any>;
    const actionEnum: string[] = schema.properties.action.enum;

    expect(actionEnum).toEqual([
      'features',
      'probe',
      'cache_stats',
      'flp_list_catalogs',
      'flp_list_groups',
      'flp_list_tiles',
    ]);
  });

  it('SAPTransport is always registered when featureTransport is not off (read actions always available)', () => {
    // Default: featureTransport='auto' — tool is registered
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: false, allowTransportWrites: false });
    const names = tools.map((t) => t.name);
    expect(names).toContain('SAPTransport');
  });

  it('SAPTransport is registered even when allowTransportWrites is off (read actions still work)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, allowTransportWrites: false });
    const sapTransport = tools.find((t) => t.name === 'SAPTransport')!;
    const actionEnum = (sapTransport.inputSchema as Record<string, any>).properties.action.enum as string[];
    expect(actionEnum).toEqual(['list', 'get', 'diff', 'check', 'history', 'layers', 'targets']);
  });

  it('SAPTransport exposes create/modify checks and documents the request categories', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, allowTransportWrites: true });
    const sapTransport = tools.find((tool) => tool.name === 'SAPTransport')!;
    const schema = sapTransport.inputSchema as Record<string, any>;

    expect(schema.properties.operation.enum).toEqual(['create', 'modify']);
    expect(schema.properties.operation.description).toContain('default');
    expect(schema.properties.requestType.enum).toEqual(['K', 'W', 'T']);
    expect(schema.properties.type.description).toContain('use requestType');
    expect(schema.properties.requestType.description).toContain('Workbench (default)');
    expect(schema.properties.requestType.description).toContain('T Transport of Copies');
    expect(schema.properties.action.enum).toContain('include_objects');
    expect(schema.properties.action.description).toContain('include_objects copies source objects');
    expect(schema.properties.action.description).toContain('requestType T: groups first');
    expect(schema.properties).toHaveProperty('source');
    expect(sapTransport.description).toContain('Customizing W');
  });

  it('SAPTransport offers Transport of Copies only on-premise, and include_objects only with transport writes', () => {
    const transport = (config: Partial<typeof DEFAULT_CONFIG>) =>
      getToolDefinitions({ ...DEFAULT_CONFIG, ...config }).find((tool) => tool.name === 'SAPTransport')!;
    const btp = transport({ allowWrites: true, allowTransportWrites: true, systemType: 'btp' });
    const btpSchema = btp.inputSchema as Record<string, any>;
    expect(btpSchema.properties.requestType.enum).toEqual(['K', 'W']);
    expect(btpSchema.properties.action.enum).not.toContain('include_objects');
    expect(btpSchema.properties).not.toHaveProperty('source');
    expect(btpSchema.properties.action.description).not.toContain('requestType T');

    const readOnly = transport({ allowWrites: false }).inputSchema as Record<string, any>;
    expect(readOnly.properties.requestType.enum).toEqual(['K', 'W', 'T']);
    expect(readOnly.properties.action.enum).not.toContain('include_objects');
    expect(readOnly.properties).not.toHaveProperty('source');
  });

  it('SAPTransport documents history as current assignment status, not complete history', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: false, allowTransportWrites: false });
    const sapTransport = tools.find((tool) => tool.name === 'SAPTransport')!;
    const schema = sapTransport.inputSchema as Record<string, any>;

    expect(sapTransport.description).toContain('current object lock plus assignment candidates');
    expect(sapTransport.description).toContain('not complete transport history');
    expect(schema.properties.action.description).toContain('not complete transport history');
    expect(schema.properties.maxResults.description).toContain('assignment candidates');
  });

  it('SAPTransport includes write actions only when both write gates are enabled', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, allowTransportWrites: true });
    const sapTransport = tools.find((t) => t.name === 'SAPTransport')!;
    const actionEnum = (sapTransport.inputSchema as Record<string, any>).properties.action.enum as string[];
    expect(actionEnum).toContain('create');
    expect(actionEnum).toContain('release_recursive');
  });

  it('SAPTransport is hidden only when featureTransport=off', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, featureTransport: 'off' });
    const names = tools.map((t) => t.name);
    expect(names).not.toContain('SAPTransport');
  });

  it('hides SAPGit when neither gCTS nor abapGit is available', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG, undefined, {
      gcts: { id: 'gcts', available: false, mode: 'auto' },
      abapGit: { id: 'abapGit', available: false, mode: 'auto' },
    } as any);
    const names = tools.map((t) => t.name);
    expect(names).not.toContain('SAPGit');
  });

  it('shows SAPGit when gCTS is available', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG, undefined, {
      gcts: { id: 'gcts', available: true, mode: 'auto' },
      abapGit: { id: 'abapGit', available: false, mode: 'auto' },
    } as any);
    const names = tools.map((t) => t.name);
    expect(names).toContain('SAPGit');
  });

  it('shows SAPGit when abapGit is available', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG, undefined, {
      gcts: { id: 'gcts', available: false, mode: 'auto' },
      abapGit: { id: 'abapGit', available: true, mode: 'auto' },
    } as any);
    const names = tools.map((t) => t.name);
    expect(names).toContain('SAPGit');
  });

  it('SAPGit schema includes only read actions when git writes are disabled', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG, undefined, {
      gcts: { id: 'gcts', available: true, mode: 'auto' },
      abapGit: { id: 'abapGit', available: true, mode: 'auto' },
    } as any);
    const sapGit = tools.find((t) => t.name === 'SAPGit');
    expect(sapGit).toBeDefined();
    const schema = sapGit!.inputSchema as Record<string, any>;
    const actions: string[] = schema.properties.action.enum;
    expect(actions).toContain('list_repos');
    expect(actions).not.toContain('external_info');
    expect(actions).not.toContain('commit');
    expect(actions).not.toContain('unlink');
    expect(schema.properties.backend.enum).toEqual(['gcts', 'abapgit']);
  });

  it('SAPGit schema includes write actions only when both write gates are enabled', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, allowGitWrites: true }, undefined, {
      gcts: { id: 'gcts', available: true, mode: 'auto' },
      abapGit: { id: 'abapGit', available: true, mode: 'auto' },
    } as any);
    const sapGit = tools.find((t) => t.name === 'SAPGit');
    expect(sapGit).toBeDefined();
    const schema = sapGit!.inputSchema as Record<string, any>;
    const actions: string[] = schema.properties.action.enum;
    expect(actions).toContain('external_info');
    expect(actions).toContain('list_repos');
    expect(actions).not.toContain('commit');
    expect(actions).toContain('unlink');
    expect(schema.properties.backend.enum).toEqual(['gcts', 'abapgit']);
  });

  it('all tools have required schema properties', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    for (const tool of tools) {
      expect(tool.name).toBeTruthy();
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema).toBeDefined();
      expect(tool.inputSchema.type).toBe('object');
    }
  });

  it('SAPManage exposes package and FLP actions', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapManage = tools.find((t) => t.name === 'SAPManage')!;
    const schema = sapManage.inputSchema as Record<string, any>;
    const actionEnum: string[] = schema.properties.action.enum;

    expect(actionEnum).toContain('create_package');
    expect(actionEnum).toContain('delete_package');
    expect(actionEnum).toContain('flp_list_catalogs');
    expect(actionEnum).toContain('flp_list_groups');
    expect(actionEnum).toContain('flp_list_tiles');
    expect(actionEnum).toContain('flp_create_catalog');
    expect(actionEnum).toContain('flp_create_group');
    expect(actionEnum).toContain('flp_create_tile');
    expect(actionEnum).toContain('flp_add_tile_to_group');
    expect(actionEnum).toContain('flp_delete_catalog');
  });

  it('includes SAPLint but hides SAPQuery by default (allowFreeSQL=false)', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const names = tools.map((t) => t.name);
    expect(names).toContain('SAPLint');
    expect(names).not.toContain('SAPQuery');
  });

  it('shows SAPQuery when allowFreeSQL=true', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowFreeSQL: true });
    const names = tools.map((t) => t.name);
    expect(names).toContain('SAPQuery');
  });

  it('documents TABLE_QUERY IN values as raw values that ARC-1 quotes', () => {
    const sapRead = getToolDefinitions(DEFAULT_CONFIG).find((t) => t.name === 'SAPRead')!;
    const schema = sapRead.inputSchema as Record<string, any>;
    const whereDescription = schema.properties.where.description as string;

    expect(whereDescription).toContain('bare comma-separated values');
    expect(whereDescription).toContain('ARC-1 quotes/escapes them');
    expect(whereDescription).toContain('"261,262"');
    expect(whereDescription).not.toContain('single-quoted literals');
  });

  it('documents the live-verified TABLE_QUERY and TABLE_CONTENTS limitations on SAP_BASIS 758', () => {
    const sapRead = getToolDefinitions(DEFAULT_CONFIG).find((t) => t.name === 'SAPRead')!;
    const schema = sapRead.inputSchema as Record<string, any>;

    expect(schema.properties.maxRows.description).toContain('Returned row cap');
    expect(schema.properties.sqlFilter.description).toContain('broken on 758');
    expect(schema.properties.sqlFilter.description).toContain('TABLE_QUERY where');
    expect(schema.properties.where.description).toContain('Use <> for inequality. SAP may reject !=');
    expect(schema.properties.where.description).toContain('STARTS_WITH (literal prefix)');
    expect(schema.properties.where.description).not.toContain('Ops: =, !=');
  });

  it('documents VERSION_SOURCE canonical-path enforcement', () => {
    const sapRead = getToolDefinitions(DEFAULT_CONFIG).find((t) => t.name === 'SAPRead')!;
    const description = (sapRead.inputSchema as Record<string, any>).properties.versionUri.description as string;

    expect(description).toContain('canonical source/revision URI');
    expect(description).toContain('unrelated ADT endpoints');
    expect(description).toContain('traversal');
    expect(description).toContain('fragments');
  });

  it('documents action-specific SAPDiagnose result formats', () => {
    const diagnose = getToolDefinitions(DEFAULT_CONFIG).find((t) => t.name === 'SAPDiagnose')!;
    const resultFormat = (diagnose.inputSchema as Record<string, any>).properties.resultFormat;

    expect(resultFormat.enum).toEqual(['legacy', 'structured', 'junit']);
    expect(resultFormat.description).toContain('unittest: legacy|structured|junit');
    expect(resultFormat.description).toContain('atc: legacy|structured');
    expect(resultFormat.description).toContain('other actions reject it');
  });

  it('advertises exact-by-default DEVC package AUnit scope', () => {
    const diagnose = getToolDefinitions(DEFAULT_CONFIG).find((tool) => tool.name === 'SAPDiagnose')!;
    const schema = diagnose.inputSchema as Record<string, any>;

    expect(diagnose.description).toContain('CLAS/PROG/FUGR or DEVC');
    expect(schema.properties.type.description).toContain('DEVC');
    expect(schema.properties.includeSubpackages).toEqual({ type: 'boolean' });
  });

  it('describes SAPRead sqlFilter as condition-only expression', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const sapRead = tools.find((t) => t.name === 'SAPRead')!;
    const schema = sapRead.inputSchema as Record<string, any>;
    const sqlFilterDescription = schema.properties.sqlFilter.description as string;
    expect(sqlFilterDescription).toContain('condition expression only');
    expect(sqlFilterDescription).toContain('no WHERE');
    expect(sqlFilterDescription).toContain('no SELECT');
  });

  it('SAPRead exposes server-driven object types (816)', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const sapRead = tools.find((t) => t.name === 'SAPRead')!;
    const schema = sapRead.inputSchema as Record<string, any>;
    const typeEnum: string[] = schema.properties.type.enum;
    for (const t of ['DESD', 'EVTB', 'EVTO', 'DTSC', 'CSNM', 'COTA', 'DSFD', 'DTDC', 'UIAD'])
      expect(typeEnum).toContain(t);
    expect(schema.properties.type.description).toContain('Server-driven: discovery-gated XML metadata');
  });

  it('SAPWrite exposes server-driven object types (write — 816)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    const typeEnum: string[] = schema.properties.type.enum;
    for (const t of ['DESD', 'EVTB', 'EVTO', 'DTSC', 'CSNM', 'COTA', 'DSFD', 'DTDC', 'UIAD'])
      expect(typeEnum).toContain(t);
    expect(sapWrite.description).toContain('Server-driven objects');
  });

  it('SAPRead schema includes source version controls', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const sapRead = tools.find((t) => t.name === 'SAPRead')!;
    const schema = sapRead.inputSchema as Record<string, any>;
    expect(schema.properties.version.enum).toEqual(['active', 'inactive', 'auto']);
    expect(schema.properties.force_refresh.type).toBe('boolean');
    expect(schema.properties.version.description).toContain(
      'TYPE, XSLT and server-driven types reject unconfirmed explicit versions',
    );
  });

  it('SAPRead schema exposes includeSignature flag for FUNC (issue #252)', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const sapRead = tools.find((t) => t.name === 'SAPRead')!;
    const schema = sapRead.inputSchema as Record<string, any>;
    expect(schema.properties.includeSignature).toBeDefined();
    expect(schema.properties.includeSignature.type).toBe('boolean');
    expect(schema.properties.includeSignature.description).toContain('FUNC');
    expect(schema.properties.includeSignature.description).toMatch(/signature|importing/i);
  });

  it('SAPWrite schema exposes structured parameters array for FUNC (issue #252)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    expect(schema.properties.parameters).toBeDefined();
    expect(schema.properties.parameters.type).toBe('array');
    const item = schema.properties.parameters.items;
    expect(item.properties.kind.enum).toEqual([
      'importing',
      'exporting',
      'changing',
      'tables',
      'exceptions',
      'raising',
    ]);
    expect(item.required).toContain('kind');
    expect(item.required).toContain('name');
  });

  it('SAPWrite schema exposes creation-time FUNC processing metadata on-prem only', () => {
    const onPrem = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true }).find((t) => t.name === 'SAPWrite')!
      .inputSchema as Record<string, any>;
    expect(onPrem.properties.processingType.enum).toEqual(['normal', 'rfc', 'update']);
    expect(onPrem.properties.updateTaskKind.enum).toEqual([
      'startImmediate',
      'immediateStartNoRestart',
      'startDelayed',
    ]);
    expect(onPrem.properties.objects.items.properties.group).toBeDefined();
    expect(onPrem.properties.objects.items.properties.processingType.enum).toEqual(['normal', 'rfc', 'update']);
    expect(onPrem.properties.objects.items.properties.parameters.items.properties.kind.enum).toContain('importing');

    const btp = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, systemType: 'btp' }).find(
      (t) => t.name === 'SAPWrite',
    )!.inputSchema as Record<string, any>;
    expect(btp.properties.processingType).toBeUndefined();
    expect(btp.properties.updateTaskKind).toBeUndefined();
  });

  it('SAPWrite type and include descriptions track the supported schema surface', () => {
    const onPremTools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const onPremSchema = onPremTools.find((t) => t.name === 'SAPWrite')!.inputSchema as Record<string, any>;
    const onPremDescription = onPremTools.find((t) => t.name === 'SAPWrite')!.description;
    const onPremTypeEnum: string[] = onPremSchema.properties.type.enum;
    const onPremTypeDescription: string = onPremSchema.properties.type.description;

    // As on BTP, the enum is the complete type list; property help no longer repeats it.
    for (const type of ['DCLS', 'SRVB', 'SKTD', 'TABL/DT', 'TABL/DS', 'MSAG', 'RONT', 'NONT', 'SOD1', 'SOD2']) {
      expect(onPremTypeEnum).toContain(type);
    }
    expect(onPremTypeDescription).toContain('KTD aliases SKTD');
    expect(onPremDescription).toContain('DCLS');
    expect(onPremTypeDescription).toContain('change_method_visibility');
    // include is CLAS-ONLY and is dropped (not rejected) for the surgery actions, which
    // operate on /source/main — see the normalizer drop in object-types.ts (issue #360).
    expect(onPremSchema.properties.include.description).toContain('CLAS-ONLY');
    expect(onPremSchema.properties.include.description).toContain('change_method_visibility');
    expect(onPremSchema.properties.source.description).toContain('change_method_visibility');
    expect(onPremSchema.properties.source.description).toContain('`extend view`');
    expect(onPremSchema.properties.source.description).toContain('`extend view entity`');
    expect(onPremSchema.properties.source.description).toContain('Standard ABAP package');

    const btpTools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, systemType: 'btp' });
    const btpDescription = btpTools.find((t) => t.name === 'SAPWrite')!.description;
    const btpSchema = btpTools.find((t) => t.name === 'SAPWrite')!.inputSchema as Record<string, any>;
    // The enum is the complete type list; duplicating it in property help drifts as types are added.
    for (const type of ['DCLS', 'SRVB', 'SKTD', 'MSAG', 'TTYP']) {
      expect(btpSchema.properties.type.enum).toContain(type);
    }
    expect(btpDescription).toContain('DCLS');
    expect(btpSchema.properties.source.description).toContain('`extend view entity`');
    expect(btpSchema.properties.source.description).toContain('not legacy `extend view`');
  });

  it('SAPWrite schema exposes class-section surgery actions (issue #303)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    const actionEnum: string[] = schema.properties.action.enum;
    expect(actionEnum).toContain('edit_class_definition');
    expect(actionEnum).toContain('add_method');
    expect(actionEnum).toContain('edit_method_signature');
    expect(actionEnum).toContain('delete_method');
    expect(actionEnum).toContain('change_method_visibility');
  });

  it.each(['edit_unit', 'add_unit'])('SAPWrite exposes %s only on-prem', (action) => {
    const onPremTools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, systemType: 'onprem' });
    const onPremSchema = onPremTools.find((tool) => tool.name === 'SAPWrite')!.inputSchema as Record<string, any>;
    expect(onPremSchema.properties.action.enum).toContain(action);
    expect(onPremSchema.properties.unit.description).toMatch(/FORM(?:\/| or )MODULE/i);
    expect(onPremSchema.properties.source.description).toContain(action);

    const btpTools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, systemType: 'btp' });
    const btpSchema = btpTools.find((tool) => tool.name === 'SAPWrite')!.inputSchema as Record<string, any>;
    expect(btpSchema.properties.action.enum).not.toContain(action);
    expect(btpSchema.properties.unit).toBeUndefined();
    expect(btpSchema.properties.source.description).not.toContain(action);
  });

  it('SAPWrite schema exposes visibility + abstract for add_method (issue #303)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    expect(schema.properties.visibility).toBeDefined();
    expect(schema.properties.visibility.enum).toEqual(['public', 'protected', 'private']);
    expect(schema.properties.abstract).toBeDefined();
    expect(schema.properties.abstract.type).toBe('boolean');
  });

  it('SAPWrite action description mentions class-section surgery (issue #303)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    const desc: string = schema.properties.action.description;
    expect(desc).toMatch(/edit_class_definition/);
    expect(desc).toMatch(/add_method/);
  });

  it('SAPWrite leads with a MINIMAL PAYLOAD guide to discourage GPT/OpenAI over-population (issue #360)', () => {
    for (const btp of [false, true]) {
      const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, systemType: btp ? 'btp' : 'onprem' });
      const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
      expect(sapWrite.description).toMatch(/MINIMAL PAYLOAD/);
      // Steers away from the two most-polluted patterns from the live report.
      expect(sapWrite.description).toMatch(/do NOT send `include` unless type=CLAS/i);
      expect(sapWrite.description).toMatch(/delete needs only \{action, type, name\}/i);
    }
  });

  it('SAPWrite avoids nullable JSON Schema unions for Copilot Eclipse compatibility (issue #520)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    const props = schema.properties;

    expect(props.action.type).toBe('string');
    expect(props.dataType.type).toBe('string');
    expect(props.length.type).toBe('number');
    expect(props.signExists.type).toBe('boolean');
    expect(props.odataVersion.type).toBe('string');
    expect(props.odataVersion.enum).toEqual(['V2', 'V4']);
    expect(props.odataVersion.enum).not.toContain(null);

    const itemProps = props.objects.items.properties;
    expect(itemProps.type.type).toBe('string');
    expect(itemProps.name.type).toBe('string');
    expect(itemProps.source.type).toBe('string');

    const typeArrays: string[] = [];
    const walk = (node: unknown, path = '$') => {
      if (!node || typeof node !== 'object') return;
      const record = node as Record<string, unknown>;
      if (Array.isArray(record.type)) typeArrays.push(path);
      for (const [key, value] of Object.entries(record)) walk(value, `${path}.${key}`);
    };
    walk(schema);
    expect(typeArrays).toEqual([]);
  });

  it('default tool schemas contain no nullable JSON Schema type arrays (issue #520)', () => {
    const tools = getToolDefinitions({
      ...DEFAULT_CONFIG,
      allowWrites: true,
      allowFreeSQL: true,
      allowTransportWrites: true,
      allowGitWrites: true,
    });

    const typeArrays: string[] = [];
    const walk = (node: unknown, path = '$') => {
      if (!node || typeof node !== 'object') return;
      const record = node as Record<string, unknown>;
      if (Array.isArray(record.type)) typeArrays.push(path);
      for (const [key, value] of Object.entries(record)) walk(value, `${path}.${key}`);
    };
    for (const tool of tools) walk(tool.inputSchema, tool.name);
    expect(typeArrays).toEqual([]);
  });

  it('SAPWrite can opt into nullable optionals for OpenAI strict-mode compatibility (issue #360)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true }, undefined, undefined, {
      nullableOptionals: true,
    });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    const props = schema.properties;

    expect(props.action.type).toBe('string');
    expect(props.dataType.type).toEqual(['string', 'null']);
    expect(props.length.type).toEqual(['number', 'null']);
    expect(props.signExists.type).toEqual(['boolean', 'null']);
    expect(props.odataVersion.type).toEqual(['string', 'null']);
    expect(props.odataVersion.enum).toEqual(['V2', 'V4']);
    expect(props.odataVersion.enum).not.toContain(null);

    const itemProps = props.objects.items.properties;
    expect(itemProps.type.type).toBe('string');
    expect(itemProps.name.type).toBe('string');
    expect(itemProps.source.type).toEqual(['string', 'null']);
  });

  it('SAPWrite include field gives strong negative guidance (CLAS-only, do NOT send) — not "silently dropped" (issue #360)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    const includeDesc: string = schema.properties.include.description;
    expect(includeDesc).toContain('SFPF update');
    expect(includeDesc).not.toMatch(/Do NOT send unless type=CLAS/i);
    expect(includeDesc).toMatch(/CLAS-ONLY/);
    expect(includeDesc).toMatch(/Do NOT send/i);
    expect(includeDesc).toMatch(/OMIT it entirely/i);
    // The old "ignored (silently dropped)" wording invited callers to send it anyway.
    expect(includeDesc).not.toMatch(/silently dropped/i);
  });

  it('SAPWrite action description steers visibility changes to change_method_visibility, not delete+recreate (issue #303 follow-up)', () => {
    const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true });
    const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
    const schema = sapWrite.inputSchema as Record<string, any>;
    const desc: string = schema.properties.action.description;
    // The new action is documented...
    expect(desc).toMatch(/change_method_visibility/);
    // ...and delete_method carries a destructive warning steering toward it.
    expect(desc).toMatch(/destructive/i);
    expect(desc).toMatch(/preserved|preserves/i);
  });

  it('SAPLint exposes lint + formatter actions (atc/syntax moved to SAPDiagnose)', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const sapLint = tools.find((t) => t.name === 'SAPLint')!;
    const schema = sapLint.inputSchema as Record<string, any>;
    const actionEnum: string[] = schema.properties.action.enum;

    expect(actionEnum).toContain('lint');
    expect(actionEnum).not.toContain('atc');
    expect(actionEnum).not.toContain('syntax');
    expect(actionEnum).toContain('lint_and_fix');
    expect(actionEnum).toContain('list_rules');
    expect(actionEnum).toContain('format');
    expect(actionEnum).toContain('get_formatter_settings');
    expect(actionEnum).toContain('set_formatter_settings');
    expect(actionEnum).toHaveLength(6);
    expect(schema.properties.indentation).toBeDefined();
    expect(schema.properties.style).toBeDefined();
  });

  it('SAPLint description mentions SAPDiagnose for server-side checks', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const sapLint = tools.find((t) => t.name === 'SAPLint')!;
    expect(sapLint.description).toContain('SAPDiagnose');
  });

  describe('SAPContext discoverability — impact action must be findable by LLMs', () => {
    it('lists impact first in the action enum so LLMs anchor on it in ambiguous cases', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const schema = sapContext.inputSchema as Record<string, any>;
      const actionEnum: string[] = schema.properties.action.enum;
      expect(actionEnum[0]).toBe('impact');
      expect(actionEnum).toContain('deps');
      expect(actionEnum).toContain('usages');
    });

    it('SAPContext tool description contains blast-radius trigger phrases', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      // Trigger phrases that map the user's natural question to action="impact".
      expect(sapContext.description).toMatch(/blast.?radius/i);
      expect(sapContext.description).toMatch(/what breaks if/i);
      expect(sapContext.description).toMatch(/who consumes/i);
    });

    it('distinguishes exact behavior from requirements-sensitive context reads', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;

      expect(sapContext.description).toContain('source (not SAP-native relationships or a complete inventory)');
      expect(sapContext.description).toMatch(/KTD/i);
      expect(sapContext.description).toContain('Use SAPRead after SAPContext for exact source');
      expect(sapRead.description).toContain('prefer SAPContext first');
    });

    it('SAPContext action description steers LLMs away from SAPQuery-against-DDDDLSRC', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const schema = sapContext.inputSchema as Record<string, any>;
      const actionDesc: string = schema.properties.action.description;
      expect(actionDesc).toContain('DDDDLSRC');
      expect(actionDesc).toMatch(/impact/);
    });

    it('SAPQuery description redirects CDS impact questions to SAPContext(action="impact")', () => {
      // SAPQuery is only registered when free SQL is allowed.
      const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowFreeSQL: true });
      const sapQuery = tools.find((t) => t.name === 'SAPQuery')!;
      expect(sapQuery.description).toContain('DDDDLSRC');
      expect(sapQuery.description).toContain('SAPContext');
      expect(sapQuery.description).toMatch(/action="impact"/);
    });

    it('SAPNavigate description redirects CDS where-used questions to SAPContext(action="impact")', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapNavigate = tools.find((t) => t.name === 'SAPNavigate')!;
      expect(sapNavigate.description).toContain('SAPContext');
      expect(sapNavigate.description).toMatch(/action="impact"/);
      expect(sapNavigate.description).toMatch(/DDLS/);
    });

    it('SAPContext type property description marks type as optional for action="impact"', () => {
      // Regression for Sonnet 4.6 transcript: LLMs call
      //   SAPContext({ action: "impact", name: "I_COUNTRY" })
      // without `type` because impact is DDLS-only and the type is redundant.
      // The schema description must make that contract explicit so LLMs know
      // not to guess, and the handler defaults type=DDLS.
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const schema = sapContext.inputSchema as Record<string, any>;
      const typeDesc: string = schema.properties.type.description;
      expect(typeDesc).toMatch(/optional.*action="impact"|action="impact".*optional/i);
      expect(typeDesc).toMatch(/defaults to DDLS/i);
    });

    it('SAPContext exposes sibling consistency controls for impact', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const schema = sapContext.inputSchema as Record<string, any>;
      const siblingCheck = schema.properties.siblingCheck;
      const siblingMaxCandidates = schema.properties.siblingMaxCandidates;

      expect(siblingCheck).toBeDefined();
      expect(siblingCheck.type).toBe('boolean');
      expect(siblingCheck.description).toMatch(/default true/i);

      expect(siblingMaxCandidates).toBeDefined();
      expect(siblingMaxCandidates.type).toBe('number');
      expect(siblingMaxCandidates.description).toMatch(/default 4/i);
      expect(siblingMaxCandidates.description).toMatch(/hard cap 10/i);
    });

    it('SAPContext exposes includeKtd for dependency context', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const schema = sapContext.inputSchema as Record<string, any>;
      const includeKtd = schema.properties.includeKtd;

      expect(includeKtd).toBeDefined();
      expect(includeKtd.type).toBe('boolean');
      expect(includeKtd.description).toMatch(/KTD|SKTD/);
      expect(includeKtd.description).toMatch(/deps/);
    });
  });

  it('SAPDiagnose exposes runtime diagnostics + quickfix actions', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    const sapDiagnose = tools.find((t) => t.name === 'SAPDiagnose')!;
    const schema = sapDiagnose.inputSchema as Record<string, any>;
    const actionEnum: string[] = schema.properties.action.enum;

    expect(actionEnum).toContain('syntax');
    expect(actionEnum).toContain('unittest');
    expect(actionEnum).toContain('unittest_ci');
    expect(actionEnum).toContain('atc');
    expect(actionEnum).toContain('atc_ci');
    expect(actionEnum).toContain('atc_variants');
    expect(actionEnum).toContain('cds_testcases');
    expect(actionEnum).toContain('quickfix');
    expect(actionEnum).toContain('apply_quickfix');
    expect(actionEnum).toContain('object_state');
    expect(actionEnum).toContain('dumps');
    expect(actionEnum).toContain('traces');
    expect(actionEnum).toContain('system_messages');
    expect(actionEnum).toContain('gateway_errors');
    expect(sapDiagnose.description).toContain('No server-driven types');
    expect(schema.properties.source).toBeDefined();
    expect(schema.properties.sourceUri).toBeDefined();
    expect(schema.properties.line).toBeDefined();
    expect(schema.properties.column).toBeDefined();
    expect(schema.properties.proposalUri).toBeDefined();
    expect(schema.properties.proposalUserContent).toBeDefined();
    expect(schema.properties.proposalAffectedObjects).toBeDefined();
    expect(schema.properties.proposalAffectedObjects.items.required).toContain('uri');
    expect(schema.properties.sections).toBeDefined();
    expect(schema.properties.includeFullText).toBeDefined();
    expect(schema.properties.detailUrl).toBeDefined();
    expect(schema.properties.errorType).toBeDefined();
  });

  // ─── textSearch-based SAPSearch adaptation ───────────────────────

  describe('SAPSearch textSearch adaptation', () => {
    it('includes source_code in searchType when textSearch is available', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG, true);
      const sapSearch = tools.find((t) => t.name === 'SAPSearch')!;
      const schema = sapSearch.inputSchema as Record<string, any>;
      expect(schema.properties.searchType).toBeDefined();
      expect(schema.properties.searchType.enum).toContain('source_code');
      expect(schema.properties.searchType.enum).toContain('tadir_lookup');
      expect(schema.properties.names).toBeDefined();
      expect(schema.properties.objectTypes).toBeDefined();
      expect(schema.properties.objectType).toBeDefined();
      expect(schema.properties.packageName).toBeDefined();
    });

    it('omits source_code from SAPSearch when textSearch is unavailable', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG, false);
      const sapSearch = tools.find((t) => t.name === 'SAPSearch')!;
      const schema = sapSearch.inputSchema as Record<string, any>;
      expect(schema.properties.searchType).toBeDefined();
      expect(schema.properties.searchType.enum).not.toContain('source_code');
      expect(schema.properties.searchType.enum).toContain('tadir_lookup');
      expect(schema.properties.objectType).toBeDefined();
      expect(schema.properties.names).toBeDefined();
      expect(schema.properties.objectTypes).toBeDefined();
      expect(schema.properties.packageName).toBeUndefined();
    });

    it('includes source_code when textSearch is undefined (not yet probed)', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG);
      const sapSearch = tools.find((t) => t.name === 'SAPSearch')!;
      const schema = sapSearch.inputSchema as Record<string, any>;
      expect(schema.properties.searchType).toBeDefined();
      expect(schema.properties.searchType.enum).toContain('source_code');
      expect(schema.properties.searchType.enum).toContain('tadir_lookup');
    });

    it('SAPSearch description omits source_code mode when unavailable', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG, false);
      const sapSearch = tools.find((t) => t.name === 'SAPSearch')!;
      expect(sapSearch.description).not.toContain('source_code');
      expect(sapSearch.description).not.toContain('Source code search');
    });

    it('SAPSearch (onprem) exposes the source enum with adt/db/both for tadir_lookup', () => {
      const tools = getToolDefinitions(DEFAULT_CONFIG, true);
      const sapSearch = tools.find((t) => t.name === 'SAPSearch')!;
      const schema = sapSearch.inputSchema as Record<string, any>;
      expect(schema.properties.source).toBeDefined();
      expect(schema.properties.source.enum).toEqual(['adt', 'db', 'both']);
      expect(typeof schema.properties.source.description).toBe('string');
      expect(schema.properties.source.description.length).toBeGreaterThan(0);
      // Description must call out the sql-scope requirement so LLMs don't try 'db' on read-only profiles.
      expect(schema.properties.source.description).toMatch(/sql/i);
    });

    it('SAPSearch (btp) exposes the source enum with adt/db/both for tadir_lookup', () => {
      const tools = getToolDefinitions({ ...DEFAULT_CONFIG, systemType: 'btp' }, true);
      const sapSearch = tools.find((t) => t.name === 'SAPSearch')!;
      const schema = sapSearch.inputSchema as Record<string, any>;
      expect(schema.properties.source).toBeDefined();
      expect(schema.properties.source.enum).toEqual(['adt', 'db', 'both']);
    });
  });

  // ─── Schema Validation (Issue #47: OpenAI compatibility) ─────────

  it('every array property has an items definition (Issue #47)', () => {
    // OpenAI/GPT models reject tool schemas where array types lack `items`.
    // This caused Eclipse GitHub Copilot to fail with:
    // "Invalid schema for function: array schema missing items"
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    for (const tool of tools) {
      const schema = tool.inputSchema as Record<string, any>;
      if (schema.properties) {
        for (const [propName, propDef] of Object.entries(schema.properties as Record<string, any>)) {
          if (propDef.type === 'array') {
            expect(propDef.items, `Tool ${tool.name}, property ${propName}: array missing items`).toBeDefined();
          }
        }
      }
    }
  });

  it('all schemas have valid JSON Schema structure', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    for (const tool of tools) {
      const schema = tool.inputSchema as Record<string, any>;
      expect(schema.type).toBe('object');
      // properties should be an object if present
      if (schema.properties) {
        expect(typeof schema.properties).toBe('object');
      }
      // required should be an array if present
      if (schema.required) {
        expect(Array.isArray(schema.required)).toBe(true);
      }
    }
  });

  it('descriptions are non-empty and reasonable length', () => {
    const tools = getToolDefinitions(DEFAULT_CONFIG);
    for (const tool of tools) {
      expect(tool.description.length, `Tool ${tool.name} description too short`).toBeGreaterThan(10);
    }
  });

  // ─── BTP System Type Adaptation ─────────────────────────────────

  describe('BTP system type adaptation', () => {
    const btpConfig = { ...DEFAULT_CONFIG, allowWrites: true, allowFreeSQL: true, systemType: 'btp' as const };
    const onpremConfig = { ...DEFAULT_CONFIG, allowWrites: true, allowFreeSQL: true, systemType: 'onprem' as const };
    const autoConfig = { ...DEFAULT_CONFIG, allowWrites: true, allowFreeSQL: true, systemType: 'auto' as const };

    it('removes PROG, INCL, VIEW, TEXT_ELEMENTS, VARIANTS from SAPRead on BTP', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;
      const schema = sapRead.inputSchema as Record<string, any>;
      const typeEnum: string[] = schema.properties.type.enum;

      expect(typeEnum).not.toContain('PROG');
      expect(typeEnum).not.toContain('INCL');
      expect(typeEnum).not.toContain('VIEW');
      expect(typeEnum).not.toContain('TEXT_ELEMENTS');
      expect(typeEnum).not.toContain('VARIANTS');
      expect(typeEnum).not.toContain('SOBJ');
      expect(typeEnum).not.toContain('AUTH');
      expect(typeEnum).not.toContain('FTG2');
      expect(typeEnum).not.toContain('FEATURE_TOGGLE');
    });

    it('keeps CLAS, INTF, DDLS, DCLS, DDLX, BDEF, SRVD, SRVB, SKTD, KTD on BTP', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;
      const schema = sapRead.inputSchema as Record<string, any>;
      const typeEnum: string[] = schema.properties.type.enum;

      expect(typeEnum).toContain('CLAS');
      expect(typeEnum).toContain('INTF');
      expect(typeEnum).toContain('DDLS');
      expect(typeEnum).toContain('DCLS');
      // BAdI implementations: read and written on BTP for C1-released BAdIs.
      expect(typeEnum).toContain('ENHO');
      expect(typeEnum).toContain('DDLX');
      expect(typeEnum).toContain('BDEF');
      expect(typeEnum).toContain('SRVD');
      expect(typeEnum).toContain('SRVB');
      expect(typeEnum).toContain('SKTD');
      expect(typeEnum).toContain('KTD');
      expect(typeEnum).toContain('TABLE_CONTENTS');
    });

    it('includes all types on on-premise', () => {
      const tools = getToolDefinitions(onpremConfig);
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;
      const schema = sapRead.inputSchema as Record<string, any>;
      const typeEnum: string[] = schema.properties.type.enum;

      expect(typeEnum).toContain('PROG');
      expect(typeEnum).toContain('INCL');
      expect(typeEnum).toContain('VIEW');
      expect(typeEnum).toContain('TEXT_ELEMENTS');
      expect(typeEnum).toContain('VARIANTS');
      expect(typeEnum).toContain('SOBJ');
      expect(typeEnum).toContain('DDLX');
      expect(typeEnum).toContain('SRVB');
      expect(typeEnum).toContain('KTD');
      expect(typeEnum).toContain('AUTH');
      expect(typeEnum).toContain('FEATURE_TOGGLE');
      // FTG2 retained as deprecated alias for one minor — see
      // docs/research/abap-types/types/ftg2.md and audit-symmetry-and-ftg2-rename.md.
      expect(typeEnum).toContain('FTG2');
      expect(typeEnum).toContain('ENHO');
      // MSAG canonical + MESSAGES deprecated alias (docs/research/abap-types/types/msag.md)
      expect(typeEnum).toContain('MSAG');
      expect(typeEnum).toContain('MESSAGES');
    });

    it('includes DDLS, DCLS, DDLX, BDEF, SRVD, SRVB, SKTD/KTD, TABL, DOMA, DTEL in SAPWrite types on both BTP and on-prem', () => {
      for (const config of [btpConfig, onpremConfig]) {
        const tools = getToolDefinitions(config);
        const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
        const schema = sapWrite.inputSchema as Record<string, any>;
        const typeEnum: string[] = schema.properties.type.enum;

        expect(typeEnum).toContain('DDLS');
        expect(typeEnum).toContain('DCLS');
        expect(typeEnum).toContain('DDLX');
        expect(typeEnum).toContain('BDEF');
        expect(typeEnum).toContain('SRVD');
        expect(typeEnum).toContain('SRVB');
        expect(typeEnum).toContain('SKTD');
        expect(typeEnum).toContain('KTD');
        expect(typeEnum).toContain('TABL');
        expect(typeEnum).toContain('DOMA');
        expect(typeEnum).toContain('DTEL');
      }
    });

    it('SAPActivate schema includes objects array for batch activation', () => {
      const tools = getToolDefinitions(onpremConfig);
      const sapActivate = tools.find((t) => t.name === 'SAPActivate')!;
      const schema = sapActivate.inputSchema as Record<string, any>;

      expect(schema.properties.objects).toBeDefined();
      expect(schema.properties.objects.type).toBe('array');
      expect(schema.properties.objects.items).toBeDefined();
      expect(schema.properties.objects.items.properties.type).toBeDefined();
      expect(schema.properties.objects.items.properties.name).toBeDefined();
    });

    it('uses on-premise types when systemType is auto (default)', () => {
      const tools = getToolDefinitions(autoConfig);
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;
      const schema = sapRead.inputSchema as Record<string, any>;
      const typeEnum: string[] = schema.properties.type.enum;

      // auto mode = full tool set (on-premise superset)
      expect(typeEnum).toContain('PROG');
      expect(typeEnum).toContain('INCL');
    });

    it('removes PROG and INCL from SAPWrite on BTP', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
      const schema = sapWrite.inputSchema as Record<string, any>;
      const typeEnum: string[] = schema.properties.type.enum;

      expect(typeEnum).not.toContain('PROG');
      expect(typeEnum).not.toContain('INCL');
      expect(typeEnum).not.toContain('FUNC');
      expect(typeEnum).not.toContain('FUGR');
      expect(typeEnum).toContain('CLAS');
      expect(typeEnum).toContain('INTF');
      expect(typeEnum).toContain('TABL');
      expect(typeEnum).toContain('SRVB');
      expect(typeEnum).toContain('DOMA');
      expect(typeEnum).toContain('DTEL');
    });

    it('exposes FUGR + FUNC in on-premise SAPWrite type enum (issue #250)', () => {
      const tools = getToolDefinitions(onpremConfig);
      const sapWrite = tools.find((t) => t.name === 'SAPWrite')!;
      const schema = sapWrite.inputSchema as Record<string, any>;
      const typeEnum: string[] = schema.properties.type.enum;

      expect(typeEnum).toContain('FUGR');
      expect(typeEnum).toContain('FUNC');
      expect(schema.properties.group).toBeDefined();
      expect(sapWrite.description).toMatch(/FUGR/);
      expect(sapWrite.description).toMatch(/FUNC/);
      // The caveat about parameter management must be in the description so LLMs warn users.
      expect(sapWrite.description.toLowerCase()).toMatch(/parameter|signature/);
    });

    it('removes PROG and FUNC from SAPContext on BTP', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const schema = sapContext.inputSchema as Record<string, any>;
      const typeEnum: string[] = schema.properties.type.enum;

      expect(typeEnum).not.toContain('PROG');
      expect(typeEnum).not.toContain('FUNC');
      expect(typeEnum).toContain('CLAS');
      expect(typeEnum).toContain('INTF');
    });

    it('BTP SAPQuery description warns about blocked tables and suggests CDS views', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapQuery = tools.find((t) => t.name === 'SAPQuery')!;

      expect(sapQuery.description).toContain('BTP');
      expect(sapQuery.description).toContain('custom Z/Y tables');
      expect(sapQuery.description).toContain('blocked');
      expect(sapQuery.description).toContain('I_LANGUAGE');
    });

    it('on-premise SAPQuery keeps concise ABAP dialect and CDS-impact guidance', () => {
      const tools = getToolDefinitions(onpremConfig);
      const sapQuery = tools.find((t) => t.name === 'SAPQuery')!;

      expect(sapQuery.description).toContain('ABAP SQL SELECT');
      expect(sapQuery.description).toContain('DD02L/DD03L/TADIR/TFDIR/SWOTLV');
      expect(sapQuery.description).toContain('IN-lists auto-chunk in plain SELECTs');
      expect(sapQuery.description).toContain('sapReportedTotalRows is not a result total');
      expect(sapQuery.description).toContain('rowLimitReached: more may exist');
      expect(sapQuery.description).toContain('alias~field');
      expect(sapQuery.description).toContain('alias~*');
      expect(sapQuery.description).toContain('ASCENDING/DESCENDING');
      expect(sapQuery.description).toContain('no @/:/?');
      expect(sapQuery.description).toContain('maxRows, not TOP/LIMIT/OFFSET/FETCH');
      expect(sapQuery.description).toContain('CTE');
      expect(sapQuery.description).toContain('FULL JOIN');
      expect(sapQuery.description).toContain('JOIN/GROUP BY');
      expect(sapQuery.description).toContain('SAPContext(action="impact",type="DDLS")');
      expect(sapQuery.description).not.toContain('3605050');
      expect(sapQuery.description).not.toContain('stage multi-table');
    });

    it('BTP SAPTransport description mentions gCTS', () => {
      const tools = getToolDefinitions({ ...btpConfig, allowTransportWrites: true });
      const sapTransport = tools.find((t) => t.name === 'SAPTransport')!;

      expect(sapTransport.description).toContain('gCTS');
      expect(sapTransport.description).toContain('BTP');
    });

    it('BTP SAPRead description mentions BTP limitations', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;

      expect(sapRead.description).toContain('BTP');
      expect(sapRead.description).toContain('IF_OO_ADT_CLASSRUN');
    });

    it('BTP SAPSearch description mentions released objects', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapSearch = tools.find((t) => t.name === 'SAPSearch')!;

      expect(sapSearch.description).toContain('BTP');
      expect(sapSearch.description).toContain('released');
    });

    it('includes method but not expand_includes on BTP SAPRead', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;
      const schema = sapRead.inputSchema as Record<string, any>;

      // method is available on both BTP and on-prem (for CLAS method-level reads)
      expect(schema.properties.method).toBeDefined();
      // expand_includes is on-prem only (FUGR, PROG, INCL)
      expect(schema.properties.expand_includes).toBeUndefined();
    });

    it('includes method and expand_includes props on on-premise SAPRead', () => {
      const tools = getToolDefinitions(onpremConfig);
      const sapRead = tools.find((t) => t.name === 'SAPRead')!;
      const schema = sapRead.inputSchema as Record<string, any>;

      expect(schema.properties.method).toBeDefined();
      expect(schema.properties.expand_includes).toBeDefined();
    });

    it('does not include group prop in BTP SAPContext', () => {
      const tools = getToolDefinitions(btpConfig);
      const sapContext = tools.find((t) => t.name === 'SAPContext')!;
      const schema = sapContext.inputSchema as Record<string, any>;

      expect(schema.properties.group).toBeUndefined();
    });

    it('still passes schema validation for BTP tools', () => {
      const tools = getToolDefinitions(btpConfig);
      for (const tool of tools) {
        const schema = tool.inputSchema as Record<string, any>;
        expect(schema.type).toBe('object');
        expect(tool.description.length).toBeGreaterThan(10);
        // Check array items (Issue #47)
        if (schema.properties) {
          for (const [propName, propDef] of Object.entries(schema.properties as Record<string, any>)) {
            if (propDef.type === 'array') {
              expect(propDef.items, `BTP Tool ${tool.name}, property ${propName}: array missing items`).toBeDefined();
            }
          }
        }
      }
    });
  });

  // ─── Three-file sync coverage for messages + STRU (PR-β) ──────────
  describe('three-file sync invariants', () => {
    function getSAPWriteSchema(btp: boolean): Record<string, any> {
      const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, systemType: btp ? 'btp' : 'onprem' });
      const sapWrite = tools.find((t) => t.name === 'SAPWrite');
      if (!sapWrite) throw new Error('SAPWrite tool not found in definitions');
      return sapWrite.inputSchema as Record<string, any>;
    }

    it('exposes generate_behavior_implementation in the SAPWrite action enum (on-prem)', () => {
      const schema = getSAPWriteSchema(false);
      const action = schema.properties.action;
      expect(action.enum).toContain('generate_behavior_implementation');
      expect(action.description.toLowerCase()).toContain('generate_behavior_implementation');
    });

    it('exposes activate and dryRun parameters for generate_behavior_implementation (on-prem)', () => {
      const schema = getSAPWriteSchema(false);
      expect(schema.properties.activate).toBeDefined();
      expect(schema.properties.activate.type).toContain('boolean');
      expect(schema.properties.dryRun).toBeDefined();
      expect(schema.properties.dryRun.type).toContain('boolean');
    });

    it('exposes activateAtEnd parameter for batch_create on the on-prem SAPWrite schema', () => {
      const schema = getSAPWriteSchema(false);
      expect(schema.properties.activateAtEnd).toBeDefined();
      expect(schema.properties.activateAtEnd.type).toContain('boolean');
      const desc = String(schema.properties.activateAtEnd.description ?? '');
      expect(desc.length).toBeGreaterThan(0);
      // Description must call out batch_create + the composition-stack use case so LLMs
      // pick the right flag instead of repurposing the generate_behavior_implementation `activate`.
      expect(desc.toLowerCase()).toContain('batch_create');
      expect(desc.toLowerCase()).toMatch(/composition|cross-reference|interdependent|rap/);
    });

    it('exposes activateAtEnd parameter for batch_create on the BTP SAPWrite schema', () => {
      const schema = getSAPWriteSchema(true);
      expect(schema.properties.activateAtEnd).toBeDefined();
      expect(schema.properties.activateAtEnd.type).toContain('boolean');
      expect(String(schema.properties.activateAtEnd.description ?? '').length).toBeGreaterThan(0);
    });

    it('the SAPWrite tool description mentions generate_behavior_implementation (on-prem)', () => {
      const tools = getToolDefinitions({ ...DEFAULT_CONFIG, allowWrites: true, systemType: 'onprem' });
      const sapWrite = tools.find((t) => t.name === 'SAPWrite');
      expect(sapWrite?.description.toLowerCase()).toContain('generate_behavior_implementation');
    });

    it('exposes the messages property at top-level SAPWrite (on-prem)', () => {
      const schema = getSAPWriteSchema(false);
      const messages = schema.properties.messages;
      expect(messages).toBeDefined();
      expect(messages.type).toContain('array');
      expect(messages.items.required).toEqual(['number', 'shortText']);
      expect(messages.items.properties.number).toBeDefined();
      expect(messages.items.properties.shortText).toBeDefined();
    });

    it('exposes the messages property inside batch_create items (on-prem)', () => {
      const schema = getSAPWriteSchema(false);
      const batchObjects = schema.properties.objects;
      expect(batchObjects?.type).toContain('array');
      const item = batchObjects.items;
      expect(item.properties.messages).toBeDefined();
      expect(item.properties.messages.type).toContain('array');
      expect(item.properties.messages.items.required).toEqual(['number', 'shortText']);
    });

    it('exposes package and transport inside batch_create items (on-prem)', () => {
      const schema = getSAPWriteSchema(false);
      const item = schema.properties.objects.items;
      expect(item.properties.package).toBeDefined();
      expect(item.properties.package.type).toContain('string');
      expect(item.properties.transport).toBeDefined();
      expect(item.properties.transport.type).toContain('string');
    });

    it('exposes TTYP rowType fields at top-level and inside batch_create items with enum rowTypeKind', () => {
      for (const btp of [false, true]) {
        const schema = getSAPWriteSchema(btp);
        expect(schema.properties.rowType).toBeDefined();
        expect(schema.properties.rowType.type).toContain('string');
        expect(schema.properties.rowTypeKind).toBeDefined();
        expect(schema.properties.rowTypeKind.type).toContain('string');
        expect(schema.properties.rowTypeKind.enum).toEqual(['builtin', 'structure']);

        const item = schema.properties.objects.items;
        expect(item.properties.rowType).toBeDefined();
        expect(item.properties.rowType.type).toContain('string');
        expect(item.properties.rowTypeKind).toBeDefined();
        expect(item.properties.rowTypeKind.type).toContain('string');
        expect(item.properties.rowTypeKind.enum).toEqual(['builtin', 'structure']);
        for (const properties of [schema.properties, item.properties]) {
          for (const field of ['rowTypeLength', 'rowTypeDecimals']) {
            expect(properties[field]).toMatchObject({ type: 'integer', minimum: 0, maximum: 999999 });
          }
        }
      }
    });

    it('exposes the messages property at top-level SAPWrite (BTP)', () => {
      const schema = getSAPWriteSchema(true);
      expect(schema.properties.messages).toBeDefined();
      expect(schema.properties.messages.type).toContain('array');
    });

    it('exposes the CLAS include update property at top-level SAPWrite', () => {
      for (const btp of [false, true]) {
        const schema = getSAPWriteSchema(btp);
        const include = schema.properties.include;
        expect(include).toBeDefined();
        expect(include.type).toContain('string');
        // `layout` is the SFPF XDP upload (type=SFPF, action=update only; enforced in schemas.ts).
        expect(include.enum).toEqual(['definitions', 'implementations', 'macros', 'testclasses', 'layout']);
        // PR-D + issue #303: include= valid for update, edit_method, and the
        // four class-section surgery actions on CLAS.
        expect(include.description).toMatch(/edit_class_definition|edit_method/);
        expect(include.description).toContain('source/main');
        expect(include.description).toContain('version="inactive"');
        // Auto-detection guidance is part of the contract
        expect(include.description).toMatch(/auto-detects?/i);
      }
    });
  });
});
