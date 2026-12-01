import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { enforceBlockedDataSources, parseCdsDependencyGraph } from '../../../src/adt/data-source-policy.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../../fixtures/xml/cds-dependency-graph-${name}.xml`, import.meta.url), 'utf8');

const classic = fixture('758-classic-union');
const nestedView = fixture('758-union-nested-view');
const origin = 'ZARC1_SET_DEMO';
const typeEntry = (type: string) => `<abapsource:entry abapsource:key="TYPE">${type}</abapsource:entry>`;

describe('CDS set-operation lineage', () => {
  it.each([
    ['758-classic-union', ['DEMO_JOIN1', 'DEMO_JOIN2', 'DEMO_JOIN3']],
    ['758-union-view-entity', ['DEMO_JOIN1', 'DEMO_JOIN2', 'DEMO_JOIN3']],
    ['758-union-nesting', Array(4).fill('DEMO_DBTAB_CHILD')],
    ['btp-except', ['SFLIGHT', 'SFLIGHT']],
    ['btp-intersect', ['SFLIGHT', 'SPFLI']],
  ] as const)('retains the source of every operand in %s', (name, sources) => {
    const graph = parseCdsDependencyGraph(fixture(name));
    expect(graph.children.map((node) => [node.kind, node.name])).toEqual(sources.map((source) => ['TABLE', source]));
  });

  it('accepts the four-property classic UNION operands of the 750 element-info graph', () => {
    const graph = parseCdsDependencyGraph(fixture('750-classic-union'));
    expect(graph.aliases).toEqual(['ZARC1_SET_LEGACY_DEMO', 'ZARC1SETLEGACY']);
    expect(graph.children.map(({ name }) => name)).toEqual(['SCARR', 'SFLIGHT', 'SPFLI']);
  });

  it('keeps the classic SQL view alias and ignores operand labels when authorizing', async () => {
    const graph = parseCdsDependencyGraph(classic);
    const readTableReplacement = vi.fn(async () => undefined);
    const resolver = {
      resolveDirectSource: async (name: string) => ({ kind: 'cds' as const, name, ddlSource: graph.name }),
      readCdsDependencyGraph: async () => graph,
      readTableReplacement,
    };
    expect(graph.aliases).toEqual(['DEMO_CDS_UNION', 'DEMO_CDS_UIO']);
    await expect(
      enforceBlockedDataSources(['DEMO_CDS_UIO'], ['SELECT', 'UNION', 'UNION_ALL'], resolver),
    ).resolves.toBeUndefined();
    expect(readTableReplacement.mock.calls).toEqual([['DEMO_JOIN1'], ['DEMO_JOIN2'], ['DEMO_JOIN3']]);
  });

  it.each([
    ['SCARR', [origin, 'SCARR']],
    ['SFLIGHT', [origin, 'DEMO_CDS_INTERSECT', 'SFLIGHT']],
    ['SPFLI', [origin, 'DEMO_CDS_INTERSECT', 'SPFLI']],
  ] as const)('denies a blocked %s through real source names', async (blocked, sourcePath) => {
    const graph = parseCdsDependencyGraph(nestedView);
    expect(graph.children.find((node) => node.name === 'DEMO_CDS_SPFLI_ENTITY')?.children[0]?.name).toBe('SPFLI');
    const resolver = {
      resolveDirectSource: async (name: string) => ({ kind: 'cds' as const, name, ddlSource: graph.name }),
      readCdsDependencyGraph: async () => graph,
      readTableReplacement: vi.fn(),
    };
    await expect(enforceBlockedDataSources([origin], [blocked], resolver)).rejects.toMatchObject({
      code: 'DATA_SOURCE_BLOCKED',
      matchedSource: blocked,
      sourcePath,
    });
    expect(resolver.readTableReplacement).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown operator', classic.replace(typeEntry('UNION'), typeEntry('FUTURE_SET'))],
    ['unknown source within an operand', classic.replace(typeEntry('TABLE'), typeEntry('FUTURE_SOURCE'))],
    ['repeated initial SELECT', classic.replace(typeEntry('UNION'), typeEntry('SELECT'))],
    ['flat list on a view entity', classic.replace(typeEntry('CDS_VIEW'), typeEntry('CDS_VIEW_ENTITY'))],
    ['nonclassic operator', classic.replaceAll('>UNION<', '>INTERSECT<')],
    ['inconsistent label', classic.replace('>UNION ALL<', '>OTHER LABEL<')],
    [
      'extra source identity',
      classic.replace('<abapsource:elementInfo>', '<abapsource:elementInfo adtcore:name="SCARR">'),
    ],
    ['extra operand property', classic.replace(typeEntry('SELECT'), typeEntry('SELECT') + typeEntry('SELECT'))],
    ['operand with an access-control state', classic.replace(/(>SELECT<.{0,80}"AC_STATE">)NA</, '$1NONE<')],
    ['five-property operand without AC_STATE', classic.replace(/(>SELECT<.{0,80}")AC_STATE(">)/, '$1OTHER$2')],
    ['mixed sources and operands', classic.replace(typeEntry('UNION'), typeEntry('CDS_VIEW'))],
    [
      'empty operand',
      classic.replace(/<abapsource:elementInfo [^>]+adtcore:name="DEMO_JOIN2">[\s\S]*?<\/abapsource:elementInfo>/, ''),
    ],
  ] as const)('refuses %s', (_, xml) => {
    expect(xml).not.toBe(classic);
    expect(() => parseCdsDependencyGraph(xml)).toThrow(/operand|unsupported kind FUTURE_SOURCE/);
  });

  it('accepts the access-control branch beside the operands, not inside one', () => {
    // Sibling layout seen live on 758/816 (I_BPRELATIONSHIPUNION); the branch is the 758 capture.
    const close = '</abapsource:elementInfo>';
    const dcl = fixture('758-dcl').trimEnd();
    const branch = dcl.slice(
      dcl.lastIndexOf('<abapsource:elementInfo', dcl.indexOf('adtcore:name="RELATED_OBJECTS_TREE"')),
      -close.length,
    );
    const rootEnd = classic.lastIndexOf(close);
    const operandEnd = classic.lastIndexOf(close, rootEnd - 1);
    const graph = parseCdsDependencyGraph(classic.slice(0, rootEnd) + branch + classic.slice(rootEnd));
    expect(graph.accessControlled).toBe(true);
    expect(graph.children.map(({ name }) => name)).toEqual(['DEMO_JOIN1', 'DEMO_JOIN2', 'DEMO_JOIN3']);
    expect(() => parseCdsDependencyGraph(classic.slice(0, operandEnd) + branch + classic.slice(operandEnd))).toThrow(
      /unsupported kind RELATED_OBJECTS_TREE/,
    );
  });

  it('counts anonymous operand wrappers toward the graph node limit', () => {
    const rootEnd = classic.lastIndexOf('</abapsource:elementInfo>');
    const lastOperand = classic.slice(classic.lastIndexOf('\n  <abapsource:elementInfo>\n'), rootEnd);
    // The capture has seven raw nodes. A repeated operand adds a wrapper and one table.
    const tooManyNodes = classic.slice(0, rootEnd) + lastOperand.repeat(497) + classic.slice(rootEnd);
    expect(() => parseCdsDependencyGraph(tooManyNodes)).toThrow(/exceeds node limit/);
  });
});
