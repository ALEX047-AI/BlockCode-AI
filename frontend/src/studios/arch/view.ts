/**
 * Конвейер вида карты (чистая функция): модель режима → фильтры → циклы → свёртка/пучки → поиск/фокус.
 */
import type { UPGGraph } from '../../api/types';
import {
  applyFilters,
  autoCollapsedGroups,
  collapseGroups,
  markCycles,
  neighborhood,
  searchGraph,
  LARGE_GRAPH_NODES,
  type GraphModel,
} from '../../graph';
import { buildMapModel, type UpgIndex, indexUpg, type Tr } from './model';
import type { MapViewState } from './store';

export interface MapView {
  /** Модель режима до фильтров (для счётчиков). */
  base: GraphModel;
  /** Итоговая модель для холста. */
  model: GraphModel;
  matches: string[];
  focus: Set<string> | null;
  cycles: string[][];
  /** Группы, свёрнутые автоматически (большой граф). */
  autoCollapsed: string[];
  total: number;
}

export function computeMapView(
  graph: UPGGraph,
  s: Pick<MapViewState, 'mode' | 'groupBy' | 'hiddenNodeKinds' | 'hiddenEdgeVariants' | 'hiddenEdgeTags' | 'query' | 'selectedId' | 'focusDepth' | 'lensId' | 'collapsed' | 'expanded'>,
  tr: Tr,
  opts: { errorIds?: Set<string>; ix?: UpgIndex; threshold?: number } = {},
): MapView {
  const ix = opts.ix ?? indexUpg(graph);
  const { model: base, total } = buildMapModel(graph, { mode: s.mode, groupBy: s.groupBy, tr, lensId: s.lensId, errorIds: opts.errorIds }, ix);
  const filtered = applyFilters(base, { hiddenNodeKinds: s.hiddenNodeKinds, hiddenEdgeVariants: s.hiddenEdgeVariants, hiddenEdgeTags: s.hiddenEdgeTags });
  const { model: withCycles, cycles } = s.mode === 'calls' || s.mode === 'exec' || s.mode === 'canvas' ? { model: filtered, cycles: [] as string[][] } : markCycles(filtered);
  const autoCollapsed = autoCollapsedGroups(withCycles, s.expanded, opts.threshold ?? LARGE_GRAPH_NODES);
  const collapsedSet = new Set([...autoCollapsed, ...s.collapsed]);
  const model = collapseGroups(withCycles, collapsedSet);
  const matches = searchGraph(model, s.query);
  const focus = s.selectedId && model.nodes.some((n) => n.id === s.selectedId) ? neighborhood(model.edges, s.selectedId, s.focusDepth) : null;
  return { base, model, matches, focus, cycles, autoCollapsed, total };
}

/** Счётчики для панели фильтров: по видам узлов и вариантам рёбер базовой модели. */
export function countKinds(m: GraphModel): { nodes: Record<string, number>; edges: Record<string, number>; tags: Record<string, number> } {
  const nodes: Record<string, number> = {};
  const edges: Record<string, number> = {};
  const tags: Record<string, number> = {};
  for (const n of m.nodes) nodes[n.kind] = (nodes[n.kind] ?? 0) + 1;
  for (const e of m.edges) {
    edges[e.variant] = (edges[e.variant] ?? 0) + 1;
    const t = e.data?.tags;
    if (Array.isArray(t)) for (const x of t as string[]) tags[x] = (tags[x] ?? 0) + 1;
  }
  return { nodes, edges, tags };
}
