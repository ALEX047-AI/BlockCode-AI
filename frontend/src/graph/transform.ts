/**
 * Чистые преобразования GraphModel: фильтры и поиск, свёртка групп и пучки рёбер,
 * окрестность для фокуса, поиск циклов. Не зависят от React — покрыты тестами.
 */
import type { EdgeVariant, GEdge, GNode, GraphModel, GraphNodeKind } from './types';

/* --------------------------------------------------------------- фильтры */

export interface GraphFilters {
  /** Скрытые виды узлов. */
  hiddenNodeKinds: GraphNodeKind[];
  /** Скрытые варианты рёбер. */
  hiddenEdgeVariants: EdgeVariant[];
  /** Произвольные скрытые значения признаков ребра (например, origin:execution, confidence:inferred). */
  hiddenEdgeTags: string[];
}

export const EMPTY_FILTERS: GraphFilters = { hiddenNodeKinds: [], hiddenEdgeVariants: [], hiddenEdgeTags: [] };

/** Теги ребра для фильтров берутся из edge.data.tags (string[]). */
export function edgeTags(e: GEdge): string[] {
  const t = e.data?.tags;
  return Array.isArray(t) ? (t as string[]) : [];
}

export function applyFilters(model: GraphModel, f: GraphFilters): GraphModel {
  const hk = new Set(f.hiddenNodeKinds);
  const hv = new Set(f.hiddenEdgeVariants);
  const ht = new Set(f.hiddenEdgeTags);
  const nodes = model.nodes.filter((n) => !hk.has(n.kind));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = model.edges.filter(
    (e) => ids.has(e.source) && ids.has(e.target) && !hv.has(e.variant) && !edgeTags(e).some((t) => ht.has(t)),
  );
  const usedGroups = new Set(nodes.map((n) => n.group).filter(Boolean) as string[]);
  return { nodes, edges, groups: model.groups.filter((g) => usedGroups.has(g.id)) };
}

/** Поиск по подписи/подзаголовку/данным `search`; пустой запрос — нет совпадений. */
export function searchGraph(model: GraphModel, query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: [number, string][] = [];
  for (const n of model.nodes) {
    const label = n.label.toLowerCase();
    const extra = `${n.sublabel ?? ''} ${typeof n.data?.search === 'string' ? n.data.search : ''}`.toLowerCase();
    let s = -1;
    if (label === q) s = 0;
    else if (label.startsWith(q)) s = 1;
    else if (label.includes(q)) s = 2;
    else if (extra.includes(q)) s = 3;
    if (s >= 0) scored.push([s, n.id]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
  return scored.map((x) => x[1]);
}

/* ---------------------------------------------------- свёртка и пучки */

export const GROUP_NODE_PREFIX = 'group:';

/**
 * Свернуть группы: узлы свёрнутой группы заменяются одним узлом-группой,
 * рёбра переадресуются, параллельные рёбра между свёрнутыми группами собираются в пучок «×N».
 */
export function collapseGroups(model: GraphModel, collapsed: Iterable<string>): GraphModel {
  const set = new Set(collapsed);
  if (set.size === 0) return model;
  const remap = new Map<string, string>();
  const nodes: GNode[] = [];
  const groupCounts = new Map<string, number>();
  for (const n of model.nodes) {
    if (n.group && set.has(n.group)) {
      remap.set(n.id, GROUP_NODE_PREFIX + n.group);
      groupCounts.set(n.group, (groupCounts.get(n.group) ?? 0) + 1);
    } else nodes.push(n);
  }
  for (const g of model.groups) {
    const count = groupCounts.get(g.id);
    if (!count) continue;
    nodes.push({
      id: GROUP_NODE_PREFIX + g.id,
      kind: 'mod',
      label: `${g.label} ×${count}`,
      sublabel: g.sublabel,
      group: null,
      data: { collapsedGroup: g.id, count },
    });
  }
  const edges = bundleEdges(
    model.edges.map((e) => ({ ...e, source: remap.get(e.source) ?? e.source, target: remap.get(e.target) ?? e.target })),
    (e) => remap.has(e.source) || remap.has(e.target) || e.source.startsWith(GROUP_NODE_PREFIX) || e.target.startsWith(GROUP_NODE_PREFIX),
  ).filter((e) => e.source !== e.target || !e.source.startsWith(GROUP_NODE_PREFIX));
  const groups = model.groups.filter((g) => !set.has(g.id));
  return { nodes, edges, groups };
}

/**
 * Объединить параллельные рёбра (одинаковые source→target) в пучок.
 * `force` — рёбра, которые объединяются всегда (между свёрнутыми группами), даже разных вариантов.
 */
export function bundleEdges(edges: GEdge[], force: (e: GEdge) => boolean = () => false): GEdge[] {
  const out: GEdge[] = [];
  const byKey = new Map<string, GEdge[]>();
  for (const e of edges) {
    const key = force(e) ? `${e.source}→${e.target}` : `${e.source}→${e.target}#${e.variant}`;
    const list = byKey.get(key);
    if (list) list.push(e);
    else byKey.set(key, [e]);
  }
  for (const [key, list] of byKey) {
    if (list.length === 1) {
      out.push(list[0]);
      continue;
    }
    const variants = new Set(list.map((e) => e.variant));
    // Однородный пучок динамических/AI-рёбер сохраняет свой смысл; остальное — нейтральный пучок.
    const only = variants.size === 1 ? list[0].variant : null;
    const variant: EdgeVariant = only === 'dynamic' || only === 'aiInferred' ? only : 'bundle';
    const count = list.reduce((s, e) => s + (e.members?.length ?? 1), 0);
    out.push({
      id: `bundle:${key}`,
      source: list[0].source,
      target: list[0].target,
      variant,
      label: `×${count}`,
      count,
      cycle: list.some((e) => e.cycle),
      members: list.flatMap((e) => e.members ?? [e.id]),
      data: { tags: [...new Set(list.flatMap(edgeTags))], variants: [...variants] },
    });
  }
  return out;
}

/** Порог читаемости: при большем числе узлов группы сворачиваются автоматически. */
export const LARGE_GRAPH_NODES = 150;

/** Группы для автосвёртки больших графов (все, кроме явно раскрытых пользователем). */
export function autoCollapsedGroups(model: GraphModel, expanded: Iterable<string>, threshold = LARGE_GRAPH_NODES): string[] {
  if (model.nodes.length <= threshold) return [];
  const keep = new Set(expanded);
  return model.groups.map((g) => g.id).filter((id) => !keep.has(id));
}

/* ----------------------------------------------------------- фокус */

export type FocusDepth = 1 | 2 | 'all';

/** Узлы в пределах depth шагов от center (рёбра без учёта направления). */
export function neighborhood(edges: GEdge[], center: string, depth: FocusDepth): Set<string> | null {
  if (depth === 'all') return null;
  const adj = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const l = adj.get(a);
    if (l) l.push(b);
    else adj.set(a, [b]);
  };
  for (const e of edges) {
    link(e.source, e.target);
    link(e.target, e.source);
  }
  const seen = new Set([center]);
  let frontier = [center];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier) for (const nb of adj.get(id) ?? []) if (!seen.has(nb)) {
      seen.add(nb);
      next.push(nb);
    }
    frontier = next;
  }
  return seen;
}

/* ----------------------------------------------------------- циклы */

/** Компоненты сильной связности (Тарьян, итеративно). Возвращает только компоненты размером > 1. */
export function stronglyConnected(nodeIds: string[], edges: { source: string; target: string }[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of edges) if (adj.has(e.source) && adj.has(e.target) && e.source !== e.target) adj.get(e.source)!.push(e.target);
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  for (const start of nodeIds) {
    if (idx.has(start)) continue;
    const work: [string, number][] = [[start, 0]];
    while (work.length) {
      const top = work[work.length - 1];
      const [v, i] = top;
      if (i === 0) {
        idx.set(v, index);
        low.set(v, index);
        index++;
        stack.push(v);
        onStack.add(v);
      }
      const nbrs = adj.get(v)!;
      if (i < nbrs.length) {
        top[1] = i + 1;
        const w = nbrs[i];
        if (!idx.has(w)) work.push([w, 0]);
        else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent)!, low.get(v)!));
      }
      if (low.get(v) === idx.get(v)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== v);
        if (comp.length > 1) out.push(comp.reverse());
      }
    }
  }
  return out;
}

/** Пометить рёбра, лежащие на циклах (обе вершины в одной компоненте сильной связности). */
export function markCycles(model: GraphModel): { model: GraphModel; cycles: string[][] } {
  const cycles = stronglyConnected(model.nodes.map((n) => n.id), model.edges);
  if (cycles.length === 0) return { model, cycles };
  const compOf = new Map<string, number>();
  cycles.forEach((c, i) => c.forEach((id) => compOf.set(id, i)));
  const edges = model.edges.map((e) => {
    const a = compOf.get(e.source);
    return a !== undefined && a === compOf.get(e.target) && e.source !== e.target ? { ...e, cycle: true } : e;
  });
  return { model: { ...model, edges }, cycles };
}
