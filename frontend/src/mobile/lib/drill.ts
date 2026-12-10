/**
 * DrillDownList (Mob-6 «Архитектура», режим «Список»): уровни UPG проект → модули → классы →
 * функции/методы и соседи по направлениям (зависит от / используется в).
 */
import type { UPGEdge, UPGGraph, UPGNode, UpgEdgeKind, UpgNodeKind } from '../../api/types';

export const DRILL_KINDS: UpgNodeKind[] = ['Project', 'Module', 'Package', 'Class', 'Function', 'Method'];

/** Корень графа (узел Project) или null. */
export function rootOf(graph: UPGGraph | null | undefined): UPGNode | null {
  return graph?.nodes.find((n) => n.kind === 'Project') ?? null;
}

function byName(a: UPGNode, b: UPGNode): number {
  return a.name.localeCompare(b.name);
}

/** Внешние (неразрешённые) сущности — id вида kind:<pid>:external::Name. */
export function isExternal(n: UPGNode): boolean {
  return n.id.includes(':external::') || n.attrs?.external === true;
}

/**
 * Дочерние уровни: у проекта — модули (файлы-обёртки и пакеты пропускаются), у модуля —
 * классы и функции, у класса — методы. Остальное (параметры, импорты, переменные) не показывается.
 */
export function childrenOf(graph: UPGGraph | null | undefined, id: string): UPGNode[] {
  if (!graph) return [];
  const node = graph.nodes.find((n) => n.id === id);
  if (!node) return [];
  if (node.kind === 'Project') {
    return graph.nodes.filter((n) => n.kind === 'Module' && !isExternal(n)).sort(byName);
  }
  if (node.kind === 'Module' || node.kind === 'Package') {
    return graph.nodes.filter((n) => n.parent === id && (n.kind === 'Class' || n.kind === 'Function')).sort(byName);
  }
  if (node.kind === 'Class') {
    return graph.nodes.filter((n) => n.parent === id && (n.kind === 'Method' || n.kind === 'Function' || n.kind === 'Class')).sort(byName);
  }
  return [];
}

export interface Neighbor {
  edge: UPGEdge;
  node: UPGNode;
  kind: UpgEdgeKind;
  /** Связь выведена AI (рамка/метка --ai). */
  ai: boolean;
  /** Сколько параллельных связей свёрнуто в эту строку. */
  count: number;
}

export interface Neighbors {
  outgoing: Neighbor[];
  incoming: Neighbor[];
}

/** Соседи узла без CONTAINS, с объединением дублей (CALLS×N) и без отклонённых связей. */
export function neighborsOf(graph: UPGGraph | null | undefined, id: string): Neighbors {
  const empty: Neighbors = { outgoing: [], incoming: [] };
  if (!graph) return empty;
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const collect = (dir: 'out' | 'in'): Neighbor[] => {
    const map = new Map<string, Neighbor>();
    for (const e of graph.edges) {
      if (e.kind === 'CONTAINS' || e.attrs?.review === 'rejected') continue;
      const mine = dir === 'out' ? e.source : e.target;
      const other = dir === 'out' ? e.target : e.source;
      if (mine !== id || other === id) continue;
      const node = nodes.get(other);
      if (!node) continue;
      const key = `${e.kind}|${other}`;
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else map.set(key, { edge: e, node, kind: e.kind, ai: e.attrs?.ai_inferred === true, count: 1 });
    }
    // IMPORTS и DEPENDS_ON между модулями дублируют друг друга — оставляем DEPENDS_ON.
    const list = [...map.values()];
    const dep = new Set(list.filter((n) => n.kind === 'DEPENDS_ON').map((n) => n.node.id));
    return list.filter((n) => !(n.kind === 'IMPORTS' && dep.has(n.node.id))).sort((a, b) => a.kind.localeCompare(b.kind) || byName(a.node, b.node));
  };
  return { outgoing: collect('out'), incoming: collect('in') };
}

/** Путь от корня до узла по parent (для крошки), без File-обёрток. */
export function pathTo(graph: UPGGraph | null | undefined, id: string): UPGNode[] {
  if (!graph) return [];
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const out: UPGNode[] = [];
  let cur = nodes.get(id);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.kind !== 'File') out.unshift(cur);
    cur = cur.parent ? nodes.get(cur.parent) : undefined;
  }
  const root = rootOf(graph);
  if (root && out[0]?.id !== root.id) out.unshift(root);
  return out;
}

/** Ближайший узел, который можно «раскрыть» в DrillDownList (для внешнего выбора сущности). */
export function drillTarget(graph: UPGGraph | null | undefined, id: string): UPGNode | null {
  const path = pathTo(graph, id);
  for (let i = path.length - 1; i >= 0; i--) if (DRILL_KINDS.includes(path[i].kind)) return path[i];
  return null;
}

/** Короткое имя модуля: calculator.evaluator → evaluator. */
export function shortName(n: UPGNode): string {
  if (n.kind === 'Module') return n.name.split('.').pop() ?? n.name;
  return n.name;
}

/** Форма узла по типу (□ модуль, ◇ класс, ○ функция) — различается не только цветом. */
export function shapeGlyph(kind: UpgNodeKind): string {
  if (kind === 'Module' || kind === 'Package' || kind === 'Project' || kind === 'File') return '□';
  if (kind === 'Class') return '◇';
  if (kind === 'Function' || kind === 'Method') return '○';
  if (kind === 'Variable' || kind === 'DataModel') return '▬';
  if (kind === 'UIComponent') return '▢';
  if (kind === 'Agent' || kind === 'Workflow' || kind === 'Tool') return '⌂';
  return '·';
}

/** CSS-переменная цвета типа узла. */
export function kindColorVar(kind: UpgNodeKind): string {
  if (kind === 'Module' || kind === 'Package' || kind === 'Project' || kind === 'File') return 'var(--n-mod)';
  if (kind === 'Class') return 'var(--n-cls)';
  if (kind === 'Function' || kind === 'Method') return 'var(--n-fn)';
  if (kind === 'Variable' || kind === 'DataModel') return 'var(--n-dat)';
  if (kind === 'UIComponent') return 'var(--n-ui)';
  if (kind === 'Agent' || kind === 'Workflow' || kind === 'Tool') return 'var(--n-ag)';
  return 'var(--n-ext)';
}
