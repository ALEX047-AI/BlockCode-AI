/**
 * Автоматическая раскладка ELK (layered). По умолчанию — в web worker (elk-worker.min.js как
 * классический воркер); если воркер недоступен или не ответил — честный откат в основной поток
 * (elk.bundled.js). Движок можно подменить (тесты, другие алгоритмы) через setLayoutEngine.
 */
import type { ELKConstructorArguments, ElkExtendedEdge, ElkNode, ELK as ElkApi } from 'elkjs/lib/elk-api';
import { estimateNodeSize } from './styles';
import type { Box, GraphModel, LayoutDirection, LayoutResult } from './types';

export type LayoutEngine = (graph: ElkNode) => Promise<ElkNode>;

interface EngineHandle {
  run: LayoutEngine;
  kind: LayoutResult['engine'];
}

let override: LayoutEngine | null = null;
let cached: Promise<EngineHandle> | null = null;
let mainCached: Promise<EngineHandle> | null = null;

/** Подменить движок раскладки (null — вернуть ELK). */
export function setLayoutEngine(engine: LayoutEngine | null): void {
  override = engine;
}

/** Сбросить созданные движки (тесты). */
export function resetLayoutEngines(): void {
  cached = null;
  mainCached = null;
}

const WORKER_TIMEOUT_MS = 8000;

type ElkCtor = new (args?: ELKConstructorArguments) => ElkApi;

/** CJS-модуль elkjs: конструктор может оказаться в default или default.default. */
function pickCtor(m: unknown): ElkCtor {
  let c = m as { default?: unknown };
  for (let i = 0; i < 3 && typeof c !== 'function' && c && 'default' in c; i++) c = c.default as { default?: unknown };
  return c as unknown as ElkCtor;
}

function mainThreadEngine(): Promise<EngineHandle> {
  mainCached ??= import('elkjs/lib/elk.bundled.js').then((m) => {
    const ELK = pickCtor(m);
    const elk = new ELK();
    return { run: (g: ElkNode) => elk.layout(g), kind: 'main' as const };
  });
  return mainCached;
}

async function workerEngine(): Promise<EngineHandle> {
  if (typeof Worker === 'undefined') return mainThreadEngine();
  try {
    const [api, { default: workerUrl }] = await Promise.all([
      import('elkjs/lib/elk-api.js'),
      import('elkjs/lib/elk-worker.min.js?url'),
    ]);
    const ELK = pickCtor(api);
    const elk = new ELK({ workerFactory: () => new Worker(workerUrl) });
    return { run: (g: ElkNode) => elk.layout(g), kind: 'worker' };
  } catch {
    return mainThreadEngine();
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('layout timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function runLayout(graph: ElkNode): Promise<{ out: ElkNode; kind: LayoutResult['engine'] }> {
  if (override) return { out: await override(graph), kind: 'custom' };
  cached ??= workerEngine();
  const h = await cached;
  try {
    return { out: await withTimeout(h.run(graph), WORKER_TIMEOUT_MS), kind: h.kind };
  } catch (e) {
    if (h.kind !== 'worker') throw e;
    // Воркер не отвечает (CSP, ошибка загрузки) — дальше считаем в основном потоке.
    cached = mainThreadEngine();
    const m = await cached;
    return { out: await m.run(graph), kind: m.kind };
  }
}

export interface LayoutOptions {
  direction?: LayoutDirection;
  /** Расстояние между слоями. */
  layerGap?: number;
  nodeGap?: number;
}

export function nodeSize(n: GraphModel['nodes'][number]): { width: number; height: number } {
  if (n.width && n.height) return { width: n.width, height: n.height };
  return estimateNodeSize(n.label, n.sublabel, n.lens?.length ?? 0);
}

/** Построить вход ELK из модели (группы — составные узлы). */
export function toElkGraph(model: GraphModel, opts: LayoutOptions = {}): ElkNode {
  const direction = opts.direction ?? 'RIGHT';
  const groupIds = new Set(model.groups.map((g) => g.id));
  const groupChildren = new Map<string, ElkNode[]>();
  const root: ElkNode[] = [];
  for (const n of model.nodes) {
    const size = nodeSize(n);
    const elkNode: ElkNode = { id: n.id, width: size.width, height: size.height };
    if (n.group && groupIds.has(n.group)) {
      const list = groupChildren.get(n.group) ?? [];
      list.push(elkNode);
      groupChildren.set(n.group, list);
    } else root.push(elkNode);
  }
  for (const g of model.groups) {
    const children = groupChildren.get(g.id);
    if (!children?.length) continue;
    root.push({
      id: `__group__${g.id}`,
      children,
      layoutOptions: { 'elk.padding': '[top=40,left=20,bottom=20,right=20]' },
    });
  }
  const ids = new Set(model.nodes.map((n) => n.id));
  const edges: ElkExtendedEdge[] = model.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target)
    .map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] }));
  return {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(opts.layerGap ?? 70),
      'elk.spacing.nodeNode': String(opts.nodeGap ?? 26),
      'elk.spacing.componentComponent': '48',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: root,
    edges,
  };
}

/** Разобрать результат ELK: группы — абсолютные координаты, узлы — относительно своей группы. */
export function fromElkGraph(out: ElkNode): Omit<LayoutResult, 'engine' | 'ms'> {
  const nodes: Record<string, Box> = {};
  const groups: Record<string, Box> = {};
  for (const c of out.children ?? []) {
    const box: Box = { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 };
    if (c.id.startsWith('__group__')) {
      groups[c.id.slice('__group__'.length)] = box;
      for (const k of c.children ?? []) nodes[k.id] = { x: k.x ?? 0, y: k.y ?? 0, width: k.width ?? 0, height: k.height ?? 0 };
    } else nodes[c.id] = box;
  }
  return { nodes, groups };
}

/** Раскладка модели. Узлы без группы — в абсолютных координатах. */
export async function layoutGraph(model: GraphModel, opts: LayoutOptions = {}): Promise<LayoutResult> {
  const t0 = performance.now();
  const { out, kind } = await runLayout(toElkGraph(model, opts));
  return { ...fromElkGraph(out), engine: kind, ms: Math.round(performance.now() - t0) };
}

/** Ключ раскладки: меняется только при изменении структуры (не при выделении/фокусе). */
export function layoutKey(model: GraphModel, direction: LayoutDirection): string {
  const n = model.nodes.map((x) => `${x.id}@${x.group ?? ''}:${nodeSize(x).width}x${nodeSize(x).height}`).join('|');
  const e = model.edges.map((x) => `${x.source}>${x.target}`).join('|');
  return `${direction}#${n}#${e}`;
}
