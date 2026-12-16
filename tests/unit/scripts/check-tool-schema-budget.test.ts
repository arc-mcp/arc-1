import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import {
  checkToolSchemaBudgets,
  collectDescriptionStats,
  estimateTokens,
  formatToolSchemaBudgetReport,
  measureToolDefinitions,
  TOOL_SCHEMA_SCENARIOS,
  type ToolSchemaScenario,
} from '../../../scripts/ci/check-tool-schema-budget.js';
import { getToolDefinitions } from '../../../src/handlers/tools.js';
import { SYSTEM_LABEL_MAX_LENGTH } from '../../../src/server/config.js';
import { createServer } from '../../../src/server/server.js';
import { DEFAULT_CONFIG } from '../../../src/server/types.js';

describe('check-tool-schema-budget', () => {
  it.each([30, SYSTEM_LABEL_MAX_LENGTH])(
    'keeps the full tool list within budget with a %i-character ASCII label',
    async (length) => {
      const { config, budget } = TOOL_SCHEMA_SCENARIOS.find((scenario) => scenario.name === 'standard-full-git')!;
      const systemLabel = 'X'.repeat(length);
      const server = createServer({ ...config, systemLabel });
      const client = new Client({ name: 'budget-test', version: '1' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        const { tools } = await client.listTools();
        expect(tools).toHaveLength(12);
        expect(tools.every((tool) => tool.description?.startsWith(`SAP system: ${systemLabel}. `))).toBe(true);
        expect(Buffer.byteLength(JSON.stringify({ tools }))).toBeLessThanOrEqual(budget.maxTotalWireBytes!);
      } finally {
        await client.close();
        await server.close();
      }
    },
  );

  it.each(['standard-default', 'standard-full-git', 'btp-full-git'])(
    'measures the actually enabled relations branch of %s',
    (name) => {
      const base = TOOL_SCHEMA_SCENARIOS.find((scenario) => scenario.name === name)!;
      const enabled = TOOL_SCHEMA_SCENARIOS.find((scenario) => scenario.name === `${name}-live-relations`)!;
      expect(enabled).toBeDefined();
      const definitions = getToolDefinitions(enabled.config, enabled.textSearchAvailable, enabled.resolvedFeatures);
      const navigation = definitions.find((tool) => tool.name === 'SAPNavigate')!;
      expect(navigation.inputSchema).toHaveProperty('properties.action.enum', expect.arrayContaining(['relations']));
      for (const name of ['direction', 'depth', 'expandPackages']) {
        expect(navigation.inputSchema).toHaveProperty(`properties.${name}`);
      }
      expect(measureToolDefinitions(enabled).schemaBytes).toBe(measureToolDefinitions(base).schemaBytes);
      expect(enabled.budget.maxTotalWireBytes).toBe(base.budget.maxTotalWireBytes);
      expect(enabled.budget.maxPerToolWireBytes).toBe(base.budget.maxPerToolWireBytes);
      expect(enabled.budget.maxTotalWireBytes).toBe(name === 'standard-default' ? 50_000 : 75_384);
      expect(enabled.budget.maxPerToolWireBytes).toBe(name === 'standard-full-git' ? 23_850 : 23_000);
      const diagnose = definitions.find((tool) => tool.name === 'SAPDiagnose')!;
      expect(diagnose.inputSchema).toHaveProperty('properties.objects.maxItems', 20);
      expect(navigation.description).toContain('Coverage unknown');
      expect(navigation.description).toContain('not source-call/runtime proof');
      expect(navigation.description).toContain('no uri/source');

      // Exceed actual headroom so the guard remains tested after deliberate budget changes.
      const inflated = structuredClone(definitions);
      const schema = inflated.find((tool) => tool.name === 'SAPNavigate')!.inputSchema as {
        properties: { direction: { description: string } };
      };
      const ceiling = Math.max(enabled.budget.schemaTokenEstimate * 4, enabled.budget.maxTotalWireBytes!);
      schema.properties.direction.description += 'x'.repeat(ceiling - measureToolDefinitions(enabled).schemaBytes + 1);
      const { offenders } = checkToolSchemaBudgets([{ ...enabled, definitions: inflated }]);
      expect(offenders).toEqual(expect.arrayContaining([expect.objectContaining({ metric: 'schemaTokenEstimate' })]));
      expect(offenders).toEqual(expect.arrayContaining([expect.objectContaining({ metric: 'maxTotalWireBytes' })]));
    },
  );

  it('keeps read-only, aggregate and hyperfocused wire ceilings unchanged', () => {
    for (const scenario of TOOL_SCHEMA_SCENARIOS) {
      // Write surfaces (single-target full and ADR-0011 pinned) use the write wall.
      if (scenario.name.includes('full-git') || scenario.name === 'multi-target-pinned-write') continue;
      expect(scenario.budget.maxTotalWireBytes).toBe(scenario.name === 'hyperfocused-default' ? 4_000 : 50_000);
      expect(scenario.budget.maxPerToolWireBytes).toBe(scenario.name === 'hyperfocused-default' ? 4_000 : 23_000);
    }
  });

  it('estimates tokens with the CI byte/4 heuristic', () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(1)).toBe(1);
    expect(estimateTokens(8)).toBe(2);
    expect(estimateTokens(9)).toBe(3);
  });

  it('counts only string-valued description fields recursively', () => {
    const stats = collectDescriptionStats({
      description: 'top',
      properties: {
        description: {
          type: 'string',
          description: 'schema field named description',
        },
        nested: [{ description: 'nested' }, { description: 42 }],
      },
    });

    expect(stats).toEqual({
      count: 3,
      bytes: Buffer.byteLength('topschema field named descriptionnested', 'utf8'),
      tokenEstimate: 10,
    });
  });

  it('passes the current ARC-1 tool schema scenarios under their ratchet budgets', () => {
    const { measurements, offenders } = checkToolSchemaBudgets();

    expect(offenders).toEqual([]);
    expect(measurements.map((measurement) => measurement.scenario)).toEqual(
      TOOL_SCHEMA_SCENARIOS.map((scenario) => scenario.name),
    );
    expect(measurements.find((measurement) => measurement.scenario === 'hyperfocused-default')).toMatchObject({
      tools: 1,
      schemaTokenEstimate: expect.any(Number),
    });
  });

  it('flags the hard wire-byte walls as WALL offenders (issue #520 client-safety guard)', () => {
    const scenario: ToolSchemaScenario = {
      name: 'tiny-wire-wall',
      config: DEFAULT_CONFIG,
      textSearchAvailable: true,
      budget: {
        // Token budgets generous so only the wire walls trip.
        schemaTokenEstimate: 1_000_000,
        descriptionTokenEstimate: 1_000_000,
        descriptionCount: 1_000_000,
        maxTotalWireBytes: 1,
        maxPerToolWireBytes: 1,
      },
    };

    const { measurements, offenders } = checkToolSchemaBudgets([scenario]);
    const metrics = offenders.map((offender) => offender.metric);
    expect(metrics).toContain('maxTotalWireBytes');
    expect(metrics).toContain('maxPerToolWireBytes');
    const report = formatToolSchemaBudgetReport(measurements, offenders);
    expect(report).toContain('WALL');
    expect(report).toContain('wire-byte ceilings');
  });

  it('reports every metric that exceeds a scenario budget', () => {
    const scenario: ToolSchemaScenario = {
      name: 'tiny-budget',
      config: DEFAULT_CONFIG,
      textSearchAvailable: true,
      budget: {
        schemaTokenEstimate: 1,
        descriptionTokenEstimate: 1,
        descriptionCount: 1,
      },
    };

    const { measurements, offenders } = checkToolSchemaBudgets([scenario]);
    const report = formatToolSchemaBudgetReport(measurements, offenders);

    expect(offenders.map((offender) => offender.metric)).toEqual([
      'schemaTokenEstimate',
      'descriptionTokenEstimate',
      'descriptionCount',
    ]);
    expect(report).toContain('tiny-budget.schemaTokenEstimate');
    // The remediation hint must lead with trimming — raising a wall is the exception, not the fix.
    expect(report).toContain('Trim first');
  });
});
