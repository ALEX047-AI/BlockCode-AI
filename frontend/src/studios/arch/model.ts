/**
 * Построение GraphModel карты из реального UPG по режимам:
 * обзор, зависимости модулей, связи классов, вызовы функций, исполнение (динамические рёбра),
 * код на холсте. Id узлов модели = id сущностей UPG (кроме свёрнутых групп).
 */
import type { UPGEdge, UPGGraph, UPGNode } from '../../api/types';
import { edgeVariantOf, type GEdge, type GGroup, type GNode, type GraphModel, type GraphNodeKind, type LensItem } from '../../graph';

export type MapMode = 'overview' | 'modules' | 'classes' | 'calls' | 'exec' | 'canvas';
export const MAP_MODES: MapMode[] = ['overview', 'modules', 'classes', 'calls', 'exec', 'canvas'];
export type GroupBy = 'package' | 'file' | 'none';
export type Tr = (key: string, opts?: Record<string, unknown>) => string;

export interface BuildOptions {
  mode: MapMode;
  groupBy: GroupBy;
  tr: Tr;
  /** Узел с раскрытой линзой. */
  lensId?: string | null;
  /** Узлы, отмеченные ошибкой (например, кадры последнего упавшего запуска). */
  errorIds?: Set<string>;
  /** Предел фреймов кода в режиме «Код на холсте». */
  canvasLimit?: number;
}

export interface BuildResult {
  model: GraphModel;
  /** Всего кандидатов (для «Код на холсте» — до усечения). */
  total: number;
}

/* -------------------------------------------------------------- индекс */

export interface UpgIndex {
  graph: UPGGraph;
  byId: Map<string, UPGNode>;
  childrenOf: Map<string, UPGNode[]>;
  /** Модуль → пакет. */
  packageOfModule: Map<string, string>;
  /** Модуль по пути файла. */
  moduleByFile: Map<string, UPGNode>;
}

const CODE_KINDS = new Set(['Class', 'Function', 'Method', 'Variable']);

export function indexUpg(graph: UPGGraph): UpgIndex {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const childrenOf = new Map<string, UPGNode[]>();
  for (const n of graph.nodes) {
    if (!n.parent) continue;
    const l = childrenOf.get(n.parent);
    if (l) l.push(n);
    else childrenOf.set(n.parent, [n]);
  }
  const packages = graph.nodes.filter((n) => n.kind === 'Package');
  const packageOfModule = new Map<string, string>();
  for (const e of graph.edges) {
    if (e.kind !== 'CONTAINS') continue;
    if (byId.get(e.source)?.kind === 'Package' && byId.get(e.target)?.kind === 'Module') packageOfModule.set(e.target, e.source);
  }
  const moduleByFile = new Map<string, UPGNode>();
  for (const n of graph.nodes) {
    if (n.kind !== 'Module') continue;
    if (n.file) moduleByFile.set(n.file, n);
    if (packageOfModule.has(n.id)) continue;
    // __init__ пакета и вложенные модули без явного CONTAINS — по qualname.
    const pkg =
      packages.find((p) => p.qualname === n.qualname) ??
      packages.filter((p) => p.qualname && n.qualname.startsWith(`${p.qualname}.`)).sort((a, b) => b.qualname.length - a.qualname.length)[0];
    if (pkg) packageOfModule.set(n.id, pkg.id);
  }
  return { graph, byId, childrenOf, packageOfModule, moduleByFile };
}

/** Ближайший модуль-предок сущности. */
export function moduleOf(ix: UpgIndex, id: string): UPGNode | null {
  let cur = ix.byId.get(id);
  for (let i = 0; cur && i < 20; i++) {
    if (cur.kind === 'Module') return cur;
    cur = cur.parent ? ix.byId.get(cur.parent) : undefined;
  }
  return null;
}

/** Ближайший класс-предок (для методов). */
export function classOf(ix: UpgIndex, id: string): UPGNode | null {
  const n = ix.byId.get(id);
  if (!n) return null;
  if (n.kind === 'Class') return n;
  const p = n.parent ? ix.byId.get(n.parent) : undefined;
  return p?.kind === 'Class' ? p : null;
}

export function isExternal(n: UPGNode): boolean {
  return n.attrs?.external === true;
}

export function isAiNode(n: UPGNode): boolean {
  return n.attrs?.ai_inferred === true || n.attrs?.origin_ai === true;
}

export function isAiEdge(e: UPGEdge): boolean {
  return e.attrs?.ai_inferred === true;
}

export function isRejected(e: UPGEdge): boolean {
  return e.attrs?.review === 'rejected';
}

/** Вид узла карты по виду сущности UPG. */
export function kindOf(n: UPGNode): GraphNodeKind {
  if (isExternal(n)) return 'ext';
  switch (n.kind) {
    case 'Project':
    case 'Package':
    case 'Module':
    case 'File':
      return 'mod';
    case 'Class':
      return 'cls';
    case 'Function':
    case 'Method':
    case 'APIEndpoint':
      return 'fn';
    case 'Variable':
    case 'DataModel':
      return 'dat';
    case 'UIComponent':
      return 'ui';
    case 'Agent':
    case 'Tool':
    case 'Workflow':
      return 'ag';
    default:
      return 'ext';
  }
}

/** Теги ребра для фильтров (origin/confidence/review). */
export function upgEdgeTags(e: UPGEdge): string[] {
  const tags = [`origin:${e.origin}`, `confidence:${e.confidence}`];
  if (isAiEdge(e)) tags.push('origin:ai');
  if (isRejected(e)) tags.push('review:rejected');
  return tags;
}

export function toGEdge(e: UPGEdge, extra: Partial<GEdge> = {}): GEdge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    // Связь AI, подтверждённая пользователем, показывается как подтверждённая (тег origin:ai сохраняется)
    variant: edgeVariantOf({ dynamic: e.dynamic, aiInferred: isAiEdge(e) && e.attrs?.review !== 'confirmed', confidence: e.confidence }),
    members: [e.id],
    data: { tags: upgEdgeTags(e), upg: [e.id] },
    ...extra,
  };
}

/* --------------------------------------------------------- группы */

function groupFor(ix: UpgIndex, n: UPGNode, groupBy: GroupBy): { id: string; label: string } | null {
  if (groupBy === 'none' || isExternal(n)) return null;
  if (groupBy === 'file') {
    if (n.kind === 'Module' || n.kind === 'File') {
      const dir = n.file?.includes('/') ? n.file.slice(0, n.file.lastIndexOf('/')) : null;
      return dir ? { id: `dir:${dir}`, label: `${dir}/` } : null;
    }
    return n.file ? { id: `file:${n.file}`, label: n.file } : null;
  }
  const mod = n.kind === 'Module' ? n : moduleOf(ix, n.id);
  if (!mod) return null;
  const pkgId = ix.packageOfModule.get(mod.id);
  if (!pkgId) return n.kind === 'Module' ? null : { id: mod.id, label: mod.qualname || mod.name };
  const pkg = ix.byId.get(pkgId);
  return { id: pkgId, label: pkg?.qualname || pkg?.name || pkgId };
}

function attachGroups(ix: UpgIndex, nodes: GNode[], groupBy: GroupBy, tr: Tr): GGroup[] {
  const groups = new Map<string, GGroup & { n: number }>();
  for (const gn of nodes) {
    const u = ix.byId.get(gn.id);
    if (!u) continue;
    const g = groupFor(ix, u, groupBy);
    if (!g) continue;
    gn.group = g.id;
    const cur = groups.get(g.id);
    if (cur) cur.n++;
    else groups.set(g.id, { ...g, n: 1 });
  }
  // Группа из одного узла — шум: узел остаётся без рамки.
  const out: GGroup[] = [];
  for (const g of groups.values()) {
    if (g.n < 2) {
      for (const gn of nodes) if (gn.group === g.id) gn.group = null;
      continue;
    }
    out.push({ id: g.id, label: g.label, sublabel: tr('arch.sub.items', { count: g.n }) });
  }
  return out;
}

/* ------------------------------------------------------- рёбра */

/** Склеить рёбра с одинаковой парой (например, IMPORTS + DEPENDS_ON) — первое по приоритету. */
function dedupePairs(edges: GEdge[]): GEdge[] {
  const seen = new Map<string, GEdge>();
  for (const e of edges) {
    const key = `${e.source}→${e.target}`;
    const prev = seen.get(key);
    if (!prev) seen.set(key, e);
    else prev.members = [...(prev.members ?? [prev.id]), ...(e.members ?? [e.id])];
  }
  return [...seen.values()];
}

function shortName(n: UPGNode): string {
  if (n.kind === 'Method') {
    const parts = (n.qualname || n.name).split('.');
    return parts.slice(-2).join('.');
  }
  if (n.kind === 'Module' || n.kind === 'Package') return n.qualname || n.name;
  return n.name;
}

function membersSub(ix: UpgIndex, mod: UPGNode, tr: Tr): string {
  const kids = ix.childrenOf.get(mod.id) ?? [];
  const classes = kids.filter((k) => k.kind === 'Class').length;
  const functions = kids.filter((k) => k.kind === 'Function').length;
  return tr('arch.sub.members', { classes, functions });
}

function lensFor(ix: UpgIndex, id: string, counts?: Map<string, number>): LensItem[] {
  const kids = (ix.childrenOf.get(id) ?? []).filter((k) => CODE_KINDS.has(k.kind));
  return kids
    .sort((a, b) => (a.range?.line ?? 0) - (b.range?.line ?? 0))
    .map((k) => ({ id: k.id, label: k.kind === 'Function' || k.kind === 'Method' ? `${k.name}()` : k.name, kind: kindOf(k), badge: counts?.get(k.id) ? `${counts.get(k.id)}×` : undefined }));
}

/** Сумма динамических вызовов по цели (для бейджей «12×»). */
export function dynamicCounts(graph: UPGGraph): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of graph.edges) {
    if (!e.dynamic || e.kind !== 'CALLS' || isRejected(e)) continue;
    const c = typeof e.attrs?.count === 'number' ? e.attrs.count : 1;
    m.set(e.target, (m.get(e.target) ?? 0) + c);
  }
  return m;
}

function gnode(n: UPGNode, extra: Partial<GNode> = {}): GNode {
  return {
    id: n.id,
    kind: kindOf(n),
    label: shortName(n),
    ai: isAiNode(n),
    data: { search: `${n.qualname} ${n.file ?? ''}`, upgKind: n.kind },
    ...extra,
  };
}

/* --------------------------------------------------------- режимы */

function buildOverview(ix: UpgIndex, o: BuildOptions): GraphModel {
  const { graph } = ix;
  const unitOf = new Map<string, string>();
  const nodes = new Map<string, GNode>();
  const pkgCount = new Map<string, number>();
  for (const n of graph.nodes) {
    if (n.kind !== 'Module' || isExternal(n)) continue;
    const pkg = ix.packageOfModule.get(n.id);
    unitOf.set(n.id, pkg ?? n.id);
    if (pkg) pkgCount.set(pkg, (pkgCount.get(pkg) ?? 0) + 1);
    else nodes.set(n.id, gnode(n, { sublabel: o.tr('arch.sub.module') + ' · ' + membersSub(ix, n, o.tr) }));
  }
  for (const [pkg, count] of pkgCount) {
    const p = ix.byId.get(pkg);
    if (p) nodes.set(pkg, gnode(p, { sublabel: o.tr('arch.sub.modules', { count }), lens: o.lensId === pkg ? modulesLens(ix, pkg) : undefined }));
  }
  for (const n of graph.nodes) {
    if (['Agent', 'Tool', 'Workflow', 'UIComponent', 'DataModel', 'APIEndpoint'].includes(n.kind)) {
      nodes.set(n.id, gnode(n, { sublabel: n.kind }));
      unitOf.set(n.id, n.id);
    }
  }
  const lift = (id: string): string | null => {
    if (unitOf.has(id)) return unitOf.get(id)!;
    const mod = moduleOf(ix, id);
    return mod ? unitOf.get(mod.id) ?? null : null;
  };
  const agg = new Map<string, GEdge>();
  for (const e of graph.edges) {
    if (e.kind === 'CONTAINS' || e.kind === 'CALLS' || e.kind === 'READS' || e.kind === 'WRITES' || e.kind === 'INHERITS' || e.kind === 'EXECUTES') continue;
    const s = lift(e.source);
    const t = lift(e.target);
    if (!s || !t || s === t || !nodes.has(s) || !nodes.has(t)) continue;
    const key = `${s}→${t}`;
    const prev = agg.get(key);
    if (prev) {
      prev.members!.push(e.id);
      (prev.data!.upg as string[]).push(e.id);
      const tags = new Set([...(prev.data!.tags as string[]), ...upgEdgeTags(e)]);
      prev.data!.tags = [...tags];
      // Достаточно одной подтверждённой связи, чтобы агрегат был подтверждённым.
      if (toGEdge(e).variant === 'confirmed') prev.variant = 'confirmed';
    } else agg.set(key, toGEdge(e, { id: `ov:${key}`, source: s, target: t }));
  }
  for (const e of agg.values()) {
    const modulePairs = new Set((e.data!.upg as string[]).map((id) => {
      const u = graph.edges.find((x) => x.id === id);
      return u ? `${u.source}>${u.target}` : id;
    }));
    if (modulePairs.size > 1) e.label = `×${modulePairs.size}`;
  }
  return { nodes: [...nodes.values()], edges: [...agg.values()], groups: [] };
}

function modulesLens(ix: UpgIndex, pkgId: string): LensItem[] {
  return [...ix.packageOfModule.entries()]
    .filter(([, p]) => p === pkgId)
    .map(([m]) => ix.byId.get(m))
    .filter((m): m is UPGNode => !!m)
    .map((m) => ({ id: m.id, label: m.qualname, kind: 'mod' as const }));
}

function buildModules(ix: UpgIndex, o: BuildOptions): GraphModel {
  const nodes: GNode[] = ix.graph.nodes
    .filter((n) => n.kind === 'Module')
    .map((n) => gnode(n, { kind: isExternal(n) ? 'ext' : 'mod', sublabel: isExternal(n) ? o.tr('arch.sub.external') : membersSub(ix, n, o.tr), lens: o.lensId === n.id ? lensFor(ix, n.id) : undefined }));
  const ids = new Set(nodes.map((n) => n.id));
  const pri = (k: string) => (k === 'IMPORTS' ? 0 : 1);
  const edges = dedupePairs(
    ix.graph.edges
      .filter((e) => (e.kind === 'IMPORTS' || e.kind === 'DEPENDS_ON') && ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
      .sort((a, b) => pri(a.kind) - pri(b.kind))
      .map((e) => toGEdge(e)),
  );
  return { nodes, edges, groups: attachGroups(ix, nodes, o.groupBy, o.tr) };
}

function buildClasses(ix: UpgIndex, o: BuildOptions): GraphModel {
  const classes = ix.graph.nodes.filter((n) => n.kind === 'Class');
  const nodes: GNode[] = classes.map((n) => {
    const methods = (ix.childrenOf.get(n.id) ?? []).filter((k) => k.kind === 'Method').length;
    return gnode(n, {
      sublabel: isExternal(n) ? o.tr('arch.sub.external') : o.tr('arch.sub.classMembers', { count: methods }),
      lens: o.lensId === n.id ? lensFor(ix, n.id) : undefined,
    });
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges: GEdge[] = [];
  for (const e of ix.graph.edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue;
    if (e.kind === 'INHERITS') edges.push(toGEdge(e, { label: o.tr('arch.edge.inherits') }));
    else if (e.kind === 'USES' || e.kind === 'IMPLEMENTS' || e.kind === 'DEPENDS_ON') edges.push(toGEdge(e, { label: o.tr('arch.edge.uses') }));
  }
  // «Использует»: метод класса A вызывает класс B или его метод (вывод из CALLS — эвристика).
  const used = new Map<string, GEdge>();
  for (const e of ix.graph.edges) {
    if (e.kind !== 'CALLS' || isRejected(e)) continue;
    const a = classOf(ix, e.source);
    const b = classOf(ix, e.target);
    if (!a || !b || a.id === b.id) continue;
    const key = `${a.id}→${b.id}`;
    if (edges.some((x) => x.source === a.id && x.target === b.id)) continue;
    const prev = used.get(key);
    if (prev) prev.members!.push(e.id);
    else
      used.set(key, {
        id: `uses:${key}`,
        source: a.id,
        target: b.id,
        variant: e.dynamic ? 'dynamic' : 'heuristic',
        label: o.tr('arch.edge.uses'),
        members: [e.id],
        data: { tags: [...upgEdgeTags(e), 'confidence:inferred'], upg: [e.id], derived: 'CALLS' },
      });
  }
  edges.push(...used.values());
  return { nodes, edges, groups: attachGroups(ix, nodes, o.groupBy, o.tr) };
}

function isTopFunction(ix: UpgIndex, n: UPGNode): boolean {
  if (n.kind !== 'Function' && n.kind !== 'Method') return false;
  const p = n.parent ? ix.byId.get(n.parent) : undefined;
  return !p || p.kind === 'Module' || p.kind === 'Class';
}

function fnSub(n: UPGNode, o: BuildOptions): string {
  const base = n.kind === 'Method' ? o.tr('arch.sub.method') : o.tr('arch.sub.function');
  const file = n.file ? n.file.split('/').pop() : '';
  return n.range ? `${base} · ${file}:${n.range.line}` : base;
}

function callEdges(ix: UpgIndex, ids: Set<string>, withLabels: boolean): GEdge[] {
  const out = new Map<string, GEdge>();
  const dyn = new Map<string, number>();
  for (const e of ix.graph.edges) {
    if (e.kind !== 'CALLS' || !ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue;
    const key = `${e.source}→${e.target}`;
    if (e.dynamic) {
      dyn.set(key, (dyn.get(key) ?? 0) + (typeof e.attrs?.count === 'number' ? e.attrs.count : 1));
      if (!out.has(key)) out.set(key, toGEdge(e));
      continue;
    }
    const prev = out.get(key);
    const g = toGEdge(e);
    if (!prev || prev.variant === 'dynamic') {
      // Статическая связь важнее: динамическую сохраняем как участника.
      if (prev) g.members = [...(g.members ?? []), ...(prev.members ?? [])];
      out.set(key, g);
    } else prev.members = [...(prev.members ?? []), e.id];
  }
  if (withLabels) for (const [key, c] of dyn) {
    const e = out.get(key);
    if (e) {
      e.label = `${c}×`;
      e.count = c;
    }
  }
  return [...out.values()];
}

function buildCalls(ix: UpgIndex, o: BuildOptions): GraphModel {
  const counts = dynamicCounts(ix.graph);
  const fns = ix.graph.nodes.filter((n) => isTopFunction(ix, n));
  const fnIds = new Set(fns.map((n) => n.id));
  // Классы, которые вызываются (конструкторы), — тоже участники графа вызовов.
  const calledClasses = new Set<string>();
  for (const e of ix.graph.edges) if (e.kind === 'CALLS' && fnIds.has(e.source) && ix.byId.get(e.target)?.kind === 'Class') calledClasses.add(e.target);
  const recursive = new Set(ix.graph.edges.filter((e) => e.kind === 'CALLS' && e.source === e.target).map((e) => e.source));
  const nodes: GNode[] = [
    ...fns.map((n) =>
      gnode(n, {
        label: `${shortName(n)}()`,
        sublabel: fnSub(n, o),
        badge: counts.get(n.id) ? `${counts.get(n.id)}×${recursive.has(n.id) ? ' ↻' : ''}` : recursive.has(n.id) ? '↻' : undefined,
        error: o.errorIds?.has(n.id),
      }),
    ),
    ...[...calledClasses].map((id) => {
      const n = ix.byId.get(id)!;
      return gnode(n, { sublabel: o.tr('arch.sub.class'), badge: counts.get(id) ? `${counts.get(id)}×` : undefined });
    }),
  ];
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: callEdges(ix, ids, true), groups: attachGroups(ix, nodes, o.groupBy === 'package' ? 'file' : o.groupBy, o.tr) };
}

function buildExec(ix: UpgIndex, o: BuildOptions): GraphModel {
  const dynEdges = ix.graph.edges.filter((e) => e.dynamic && (e.kind === 'CALLS' || e.kind === 'EXECUTES') && !isRejected(e));
  const counts = dynamicCounts(ix.graph);
  const ids = new Set<string>();
  for (const e of dynEdges) {
    ids.add(e.source);
    ids.add(e.target);
  }
  // EXECUTES идут от модуля точки входа ко всему вызванному — показываем только к корневым вызовам.
  const calledByCalls = new Set(dynEdges.filter((e) => e.kind === 'CALLS').map((e) => e.target));
  const edges: GEdge[] = [];
  for (const e of dynEdges) {
    if (e.source === e.target) continue;
    if (e.kind === 'EXECUTES' && calledByCalls.has(e.target)) continue;
    const c = typeof e.attrs?.count === 'number' ? e.attrs.count : undefined;
    edges.push(toGEdge(e, { label: c ? `${c}×` : undefined, count: c }));
  }
  const used = new Set<string>();
  for (const e of edges) {
    used.add(e.source);
    used.add(e.target);
  }
  const nodes: GNode[] = [];
  for (const id of ids) {
    if (!used.has(id)) continue;
    const n = ix.byId.get(id);
    if (!n) continue;
    const isFn = n.kind === 'Function' || n.kind === 'Method';
    nodes.push(
      gnode(n, {
        label: isFn ? `${shortName(n)}()` : shortName(n),
        sublabel: n.kind === 'Module' ? o.tr('arch.sub.entry') : counts.get(id) ? o.tr('arch.sub.calls', { count: counts.get(id) }) : fnSub(n, o),
        error: o.errorIds?.has(id),
      }),
    );
  }
  return { nodes, edges, groups: attachGroups(ix, nodes, o.groupBy === 'package' ? 'none' : o.groupBy, o.tr) };
}

export const CANVAS_LINE_PX = 18;
export const CANVAS_MAX_LINES = 16;

function buildCanvas(ix: UpgIndex, o: BuildOptions): { model: GraphModel; total: number } {
  const all = ix.graph.nodes.filter((n) => isTopFunction(ix, n) && n.range && n.file).sort((a, b) => (a.file! < b.file! ? -1 : a.file! > b.file! ? 1 : a.range!.line - b.range!.line));
  const limit = o.canvasLimit ?? 40;
  const fns = all.slice(0, limit);
  const nodes: GNode[] = fns.map((n) => {
    const from = n.range!.line;
    const to = n.range!.end_line ?? from;
    const lines = Math.min(CANVAS_MAX_LINES, to - from + 1);
    return gnode(n, {
      label: `${shortName(n)}()`,
      sublabel: `${n.file}:${from}`,
      view: 'bccode',
      width: 440,
      height: 34 + lines * CANVAS_LINE_PX + 8,
      error: o.errorIds?.has(n.id),
      data: { search: `${n.qualname} ${n.file}`, upgKind: n.kind, file: n.file, line: from, endLine: to },
    });
  });
  const ids = new Set(nodes.map((n) => n.id));
  return { model: { nodes, edges: callEdges(ix, ids, false), groups: attachGroups(ix, nodes, o.groupBy === 'none' ? 'none' : 'file', o.tr) }, total: all.length };
}

/** Построить модель карты для режима. */
export function buildMapModel(graph: UPGGraph, o: BuildOptions, ix: UpgIndex = indexUpg(graph)): BuildResult {
  switch (o.mode) {
    case 'overview': {
      const m = buildOverview(ix, o);
      return { model: m, total: m.nodes.length };
    }
    case 'modules': {
      const m = buildModules(ix, o);
      return { model: m, total: m.nodes.length };
    }
    case 'classes': {
      const m = buildClasses(ix, o);
      return { model: m, total: m.nodes.length };
    }
    case 'calls': {
      const m = buildCalls(ix, o);
      return { model: m, total: m.nodes.length };
    }
    case 'exec': {
      const m = buildExec(ix, o);
      return { model: m, total: m.nodes.length };
    }
    case 'canvas':
      return buildCanvas(ix, o);
  }
}

/** Режим, в котором сущность видна (для reveal на карте). */
export function modeForEntity(n: UPGNode | null | undefined, current: MapMode): MapMode {
  if (!n) return current;
  const k = n.kind;
  const fits: Record<MapMode, (k: string) => boolean> = {
    overview: (x) => ['Package', 'Agent', 'Tool', 'Workflow', 'UIComponent', 'DataModel', 'APIEndpoint'].includes(x),
    modules: (x) => x === 'Module',
    classes: (x) => x === 'Class',
    calls: (x) => x === 'Function' || x === 'Method',
    exec: () => false,
    canvas: (x) => x === 'Function' || x === 'Method',
  };
  if (fits[current](k)) return current;
  if (k === 'Module' || k === 'File') return 'modules';
  if (k === 'Class') return 'classes';
  if (k === 'Function' || k === 'Method') return 'calls';
  return 'overview';
}

/** Сущность, которую показывает узел текущего режима (File → Module и т. п.). */
export function mapEntityId(ix: UpgIndex, id: string, mode: MapMode): string {
  const n = ix.byId.get(id);
  if (!n) return id;
  if (n.kind === 'File') return ix.moduleByFile.get(n.file ?? '')?.id ?? id;
  if (n.kind === 'Variable' || n.kind === 'Parameter' || n.kind === 'Import' || n.kind === 'Expression') {
    const mod = moduleOf(ix, id);
    if (mode === 'modules' && mod) return mod.id;
    const parent = n.parent ? ix.byId.get(n.parent) : null;
    return parent && (parent.kind === 'Function' || parent.kind === 'Method' || parent.kind === 'Class') ? parent.id : mod?.id ?? id;
  }
  return id;
}

/** Узлы UPG, соответствующие кадрам трассировки ошибки: (file, func) → Function/Method. */
export function resolveFrame(ix: UpgIndex, file: string, func: string): UPGNode | null {
  const mod = ix.moduleByFile.get(file);
  if (!mod) return null;
  if (func === '<module>') return mod;
  const qual = mod.qualname ? `${mod.qualname}.${func}` : func;
  return ix.graph.nodes.find((n) => (n.kind === 'Function' || n.kind === 'Method' || n.kind === 'Class') && n.qualname === qual) ?? null;
}
