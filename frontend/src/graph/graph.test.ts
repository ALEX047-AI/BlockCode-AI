/** Общий графовый модуль: стили рёбер, фильтры/поиск, пучки и свёртка, фокус, циклы, ELK, экспорт. */
import tokens from '../ds/tokens.json';
import {
  EDGE_STYLES,
  applyFilters,
  autoCollapsedGroups,
  bundleEdges,
  collapseGroups,
  edgeStyle,
  edgeVariantOf,
  fromElkGraph,
  graphToSvg,
  layoutGraph,
  markCycles,
  neighborhood,
  resetLayoutEngines,
  searchGraph,
  setLayoutEngine,
  stronglyConnected,
  toElkGraph,
  toReactFlow,
  type GEdge,
  type GNode,
  type GraphModel,
} from './index';

const n = (id: string, kind: GNode['kind'] = 'mod', group: string | null = null, label = id): GNode => ({ id, kind, label, group });
const e = (id: string, source: string, target: string, variant: GEdge['variant'] = 'confirmed', extra: Partial<GEdge> = {}): GEdge => ({ id, source, target, variant, ...extra });

function sample(): GraphModel {
  return {
    nodes: [n('a', 'mod', 'p'), n('b', 'mod', 'p'), n('c', 'cls', 'q'), n('d', 'fn', 'q'), n('x', 'ext')],
    edges: [e('ab', 'a', 'b'), e('ac', 'a', 'c', 'heuristic'), e('bc', 'b', 'c', 'aiInferred'), e('cd', 'c', 'd', 'dynamic', { data: { tags: ['origin:execution'] } }), e('dx', 'd', 'x')],
    groups: [{ id: 'p', label: 'p' }, { id: 'q', label: 'q' }],
  };
}

describe('стили рёбер (tokens.json semantic.edge)', () => {
  it('совпадают с токенами дизайна: сплошная/пунктир/точки и цвета', () => {
    const sem = (tokens as unknown as { semantic: { edge: Record<string, { style: string; color: string; width: number }> } }).semantic.edge;
    for (const k of ['confirmed', 'heuristic', 'aiInferred', 'dynamic', 'focus'] as const) {
      expect(EDGE_STYLES[k].stroke).toBe(`var(--${sem[k].color})`);
      expect(EDGE_STYLES[k].width).toBe(sem[k].width);
      expect(!!EDGE_STYLES[k].dash).toBe(sem[k].style !== 'solid');
    }
    expect(EDGE_STYLES.dynamic.linecap).toBe('round');
  });

  it('вариант по confidence/dynamic/AI', () => {
    expect(edgeVariantOf({ confidence: 'confirmed' })).toBe('confirmed');
    expect(edgeVariantOf({ confidence: 'inferred' })).toBe('heuristic');
    expect(edgeVariantOf({ confidence: 'inferred', aiInferred: true })).toBe('aiInferred');
    expect(edgeVariantOf({ confidence: 'confirmed', dynamic: true })).toBe('dynamic');
  });

  it('цикл окрашивает ребро в --err, фокус остаётся --acc', () => {
    expect(edgeStyle('confirmed', true).stroke).toBe('var(--err)');
    expect(edgeStyle('focus', true).stroke).toBe('var(--acc)');
  });
});

describe('фильтры и поиск', () => {
  it('скрытые виды узлов убирают инцидентные рёбра и пустые группы', () => {
    const m = applyFilters(sample(), { hiddenNodeKinds: ['cls', 'fn'], hiddenEdgeVariants: [], hiddenEdgeTags: [] });
    expect(m.nodes.map((x) => x.id)).toEqual(['a', 'b', 'x']);
    expect(m.edges.map((x) => x.id)).toEqual(['ab']);
    expect(m.groups.map((g) => g.id)).toEqual(['p']);
  });

  it('фильтр по варианту и тегу (origin)', () => {
    const m = applyFilters(sample(), { hiddenNodeKinds: [], hiddenEdgeVariants: ['aiInferred'], hiddenEdgeTags: ['origin:execution'] });
    expect(m.edges.map((x) => x.id).sort()).toEqual(['ab', 'ac', 'dx']);
  });

  it('поиск ранжирует точное → префикс → вхождение → данные', () => {
    const model: GraphModel = {
      nodes: [
        { id: '1', kind: 'fn', label: 'evaluate_all' },
        { id: '2', kind: 'fn', label: 'evaluate' },
        { id: '3', kind: 'fn', label: 're_evaluate' },
        { id: '4', kind: 'fn', label: 'other', data: { search: 'calculator.evaluate.helper' } },
      ],
      edges: [],
      groups: [],
    };
    expect(searchGraph(model, 'evaluate')).toEqual(['2', '1', '3', '4']);
    expect(searchGraph(model, '  ')).toEqual([]);
  });
});

describe('пучки и свёртка групп', () => {
  it('параллельные рёбра собираются в пучок ×N', () => {
    const out = bundleEdges([e('1', 'a', 'b'), e('2', 'a', 'b'), e('3', 'a', 'b', 'heuristic')], () => true);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe('×3');
    expect(out[0].variant).toBe('bundle');
    expect(out[0].members).toEqual(['1', '2', '3']);
  });

  it('однородный пучок динамических рёбер сохраняет стиль dynamic', () => {
    const out = bundleEdges([e('1', 'a', 'b', 'dynamic'), e('2', 'a', 'b', 'dynamic')]);
    expect(out[0].variant).toBe('dynamic');
  });

  it('свёрнутая группа заменяется узлом, рёбра переадресуются, внутренние исчезают', () => {
    const m = collapseGroups(sample(), ['p']);
    expect(m.nodes.some((x) => x.id === 'group:p')).toBe(true);
    expect(m.nodes.some((x) => x.id === 'a')).toBe(false);
    // a→c и b→c сходятся в пучок group:p → c
    const bundle = m.edges.find((x) => x.source === 'group:p' && x.target === 'c');
    expect(bundle?.count).toBe(2);
    expect(bundle?.label).toBe('×2');
    expect(m.edges.some((x) => x.source === x.target)).toBe(false);
    expect(m.groups.map((g) => g.id)).toEqual(['q']);
  });

  it('автосвёртка только при числе узлов больше 150', () => {
    const big: GraphModel = { nodes: Array.from({ length: 151 }, (_, i) => n(`n${i}`, 'fn', i % 2 ? 'g1' : 'g2')), edges: [], groups: [{ id: 'g1', label: 'g1' }, { id: 'g2', label: 'g2' }] };
    expect(autoCollapsedGroups(big, [])).toEqual(['g1', 'g2']);
    expect(autoCollapsedGroups(big, ['g2'])).toEqual(['g1']);
    expect(autoCollapsedGroups({ ...big, nodes: big.nodes.slice(0, 150) }, [])).toEqual([]);
  });
});

describe('фокус и циклы', () => {
  it('окрестность 1/2 шага и весь граф', () => {
    const edges = sample().edges;
    expect([...neighborhood(edges, 'a', 1)!].sort()).toEqual(['a', 'b', 'c']);
    expect([...neighborhood(edges, 'a', 2)!].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(neighborhood(edges, 'a', 'all')).toBeNull();
  });

  it('компоненты сильной связности и пометка рёбер цикла', () => {
    expect(stronglyConnected(['a', 'b', 'c'], [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }, { source: 'b', target: 'c' }])).toEqual([['a', 'b']]);
    const { model, cycles } = markCycles({ nodes: [n('a'), n('b'), n('c')], edges: [e('1', 'a', 'b'), e('2', 'b', 'a'), e('3', 'b', 'c')], groups: [] });
    expect(cycles).toHaveLength(1);
    expect(model.edges.filter((x) => x.cycle).map((x) => x.id)).toEqual(['1', '2']);
  });
});

describe('ELK-раскладка', () => {
  afterEach(() => {
    setLayoutEngine(null);
    resetLayoutEngines();
  });

  it('группы становятся составными узлами, рёбра — на корне (INCLUDE_CHILDREN)', () => {
    const g = toElkGraph(sample(), { direction: 'DOWN' });
    expect(g.layoutOptions?.['elk.direction']).toBe('DOWN');
    expect(g.layoutOptions?.['elk.hierarchyHandling']).toBe('INCLUDE_CHILDREN');
    const grp = g.children?.find((c) => c.id === '__group__p');
    expect(grp?.children?.map((c) => c.id)).toEqual(['a', 'b']);
    expect(g.edges).toHaveLength(5);
  });

  it('результат разбирается: группы абсолютно, узлы относительно группы (мок движка)', async () => {
    setLayoutEngine(async (graph) => ({
      ...graph,
      children: graph.children?.map((c, i) => ({ ...c, x: i * 100, y: 10, width: c.width ?? 200, height: c.height ?? 100, children: c.children?.map((k, j) => ({ ...k, x: 5 + j * 50, y: 40 })) })),
    }));
    const res = await layoutGraph(sample());
    expect(res.engine).toBe('custom');
    expect(res.groups.p).toBeDefined();
    expect(res.nodes.a).toMatchObject({ x: 5, y: 40 });
    expect(res.nodes.x.width).toBeGreaterThan(0);
  });

  it('настоящий ELK без Worker считает в основном потоке и честно сообщает это', async () => {
    const res = await layoutGraph(sample(), { direction: 'RIGHT' });
    expect(res.engine).toBe('main');
    // слева направо: источник a левее цели b внутри группы
    expect(res.nodes.a.x).toBeLessThan(res.nodes.b.x);
    expect(Object.keys(res.groups).sort()).toEqual(['p', 'q']);
  }, 20000);

  it('fromElkGraph без групп', () => {
    expect(fromElkGraph({ id: 'root', children: [{ id: 'z', x: 1, y: 2, width: 3, height: 4 }] })).toEqual({ nodes: { z: { x: 1, y: 2, width: 3, height: 4 } }, groups: {} });
  });
});

describe('React Flow и экспорт', () => {
  const layout = {
    nodes: { a: { x: 10, y: 40, width: 150, height: 48 }, b: { x: 10, y: 120, width: 150, height: 48 }, c: { x: 10, y: 40, width: 150, height: 48 }, d: { x: 200, y: 40, width: 150, height: 48 }, x: { x: 700, y: 0, width: 150, height: 48 } },
    groups: { p: { x: 0, y: 0, width: 200, height: 200 }, q: { x: 300, y: 0, width: 400, height: 120 } },
    engine: 'custom' as const,
    ms: 1,
  };

  it('узлы групп идут перед детьми, фокус приглушает остальное, рёбра выделенного — focus', () => {
    const { nodes, edges } = toReactFlow({ model: sample(), layout, direction: 'RIGHT', selectedId: 'a', focus: new Set(['a', 'b']) });
    expect(nodes[0].id).toBe('grp:p');
    expect(nodes.find((x) => x.id === 'a')?.parentId).toBe('grp:p');
    expect((nodes.find((x) => x.id === 'd')?.data as { dim: boolean }).dim).toBe(true);
    const ab = edges.find((x) => x.id === 'ab')!;
    expect(ab.data?.focus).toBe(true);
    expect((ab.markerEnd as { color: string }).color).toBe('var(--acc)');
    expect(edges.find((x) => x.id === 'cd')?.data?.dim).toBe(true);
  });

  it('SVG-экспорт содержит узлы, группы и стили рёбер', () => {
    const svg = graphToSvg(sample(), layout, 'RIGHT', (v) => v.replace('var(--', '[').replace(')', ']'));
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('data-id="a"');
    expect(svg).toContain('stroke="[ok]"'); // dynamic
    expect(svg).toContain('stroke-dasharray="6 4"');
    // абсолютная координата ребёнка группы q: 300 + 10
    expect(svg).toContain('x="310"');
  });
});
