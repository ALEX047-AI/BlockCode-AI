/**
 * StepListEditor (Mob-7): workflow как список шагов. Порядок — обход от триггеров по рёбрам;
 * у узла с несколькими выходами (Condition, Router, Human Approval) ветки идут с отступом.
 * Режим «Граф» — только просмотр. Правки списка остаются корректным графом Workflow.
 */
import type { Workflow } from '../../api/types';

export type WfNode = Workflow['nodes'][number];
export type WfEdge = Workflow['edges'][number];

export interface StepRow {
  id: string;
  node: WfNode;
  depth: number;
  /** Порт ветки, если строка начинает ветку (true/false/approved…). */
  branch: string | null;
  /** Узел уже показан выше (слияние веток) — строка-ссылка. */
  ref: boolean;
}

function outgoing(wf: Workflow, id: string): WfEdge[] {
  return wf.edges.filter((e) => e.source === id);
}

/** Построить строки списка шагов. Недостижимые от триггера узлы — в конце, с глубиной 0. */
export function buildSteps(wf: Workflow): StepRow[] {
  const nodes = new Map(wf.nodes.map((n) => [n.id, n]));
  const incoming = new Set(wf.edges.map((e) => e.target));
  const starts = wf.nodes.filter((n) => n.type === 'Trigger' || !incoming.has(n.id));
  const seen = new Set<string>();
  const rows: StepRow[] = [];
  const visit = (id: string, depth: number, branch: string | null) => {
    const node = nodes.get(id);
    if (!node) return;
    if (seen.has(id)) {
      rows.push({ id, node, depth, branch, ref: true });
      return;
    }
    seen.add(id);
    rows.push({ id, node, depth, branch, ref: false });
    const outs = outgoing(wf, id);
    if (outs.length === 1) visit(outs[0].target, depth, null);
    else if (outs.length > 1) for (const e of outs) visit(e.target, depth + 1, e.source_port);
  };
  for (const s of starts) if (!seen.has(s.id)) visit(s.id, 0, null);
  for (const n of wf.nodes) if (!seen.has(n.id)) visit(n.id, 0, null);
  return rows;
}

function uniqueId(wf: Workflow, base: string): string {
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'node';
  let id = slug;
  let n = 2;
  while (wf.nodes.some((x) => x.id === id)) id = `${slug}_${n++}`;
  return id;
}

/**
 * Вставить шаг после afterId (или в конец основной цепочки): ребро afterId→new, прежние выходы
 * afterId с портом out переносятся на новый узел (вставка в цепочку, а не новая ветка).
 */
export function insertStepAfter(
  wf: Workflow,
  afterId: string | null,
  type: string,
  title: string,
  ports: { in: string; out: string } = { in: 'in', out: 'out' },
): { wf: Workflow; id: string } {
  const id = uniqueId(wf, type);
  const after = afterId ? wf.nodes.find((n) => n.id === afterId) : null;
  const tail = after ?? lastInChain(wf);
  const position = tail ? { x: tail.position.x + 200, y: tail.position.y } : { x: 0, y: 0 };
  const node: WfNode = { id, type, title, config: {}, position };
  let edges = [...wf.edges];
  if (tail) {
    const moved = edges.filter((e) => e.source === tail.id && outgoing(wf, tail.id).length === 1);
    edges = edges.map((e) => (moved.includes(e) ? { ...e, id: `e_${id}_${e.target}`, source: id, source_port: ports.out } : e));
    edges.push({ id: `e_${tail.id}_${id}`, source: tail.id, source_port: moved[0]?.source_port ?? 'out', target: id, target_port: ports.in });
  }
  return { wf: { ...wf, nodes: [...wf.nodes, node], edges }, id };
}

function lastInChain(wf: Workflow): WfNode | null {
  const rows = buildSteps(wf).filter((r) => !r.ref && r.depth === 0);
  const last = rows[rows.length - 1];
  return last ? last.node : null;
}

/** Удалить шаг; если у него был один вход и один выход — соседи соединяются напрямую. */
export function removeStep(wf: Workflow, id: string): Workflow {
  const ins = wf.edges.filter((e) => e.target === id);
  const outs = wf.edges.filter((e) => e.source === id);
  let edges = wf.edges.filter((e) => e.source !== id && e.target !== id);
  if (ins.length === 1 && outs.length === 1) {
    edges = [...edges, { id: `e_${ins[0].source}_${outs[0].target}`, source: ins[0].source, source_port: ins[0].source_port, target: outs[0].target, target_port: outs[0].target_port }];
  }
  return { ...wf, nodes: wf.nodes.filter((n) => n.id !== id), edges };
}

/** Изменить заголовок и конфигурацию шага. */
export function updateStep(wf: Workflow, id: string, patch: { title?: string; config?: Record<string, unknown> }): Workflow {
  return {
    ...wf,
    nodes: wf.nodes.map((n) => (n.id === id ? { ...n, ...(patch.title !== undefined ? { title: patch.title } : {}), ...(patch.config ? { config: patch.config } : {}) } : n)),
  };
}

/** Краткое описание конфигурации шага для строки списка. */
export function stepSummary(node: WfNode): string {
  const c = node.config ?? {};
  const pick = ['model', 'tool', 'template', 'system', 'message', 'name', 'url', 'op', 'kind'];
  for (const k of pick) {
    const v = c[k];
    if (typeof v === 'string' && v.trim()) return v.split('\n')[0].slice(0, 60);
  }
  return '';
}
