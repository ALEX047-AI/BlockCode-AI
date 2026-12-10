/**
 * Чистая логика Agent Studio: порты и их типы, проверка связей на лету, сериализация графа,
 * разбор результатов валидации и циклов, состояние запуска. Без React — покрыто тестами.
 */
import type {
  AiAvailability,
  Issue,
  JsonSchema,
  NodeState,
  NodeStatus,
  NodeTypeSpec,
  Port,
  RunStatus,
  WfEdge,
  WfNode,
  Workflow,
  WorkflowRun,
} from './types';

export const WORKFLOW_FORMAT = 'blockcode.workflow/1';

/* ------------------------------------------------------------------ порты */

export type SpecMap = Record<string, NodeTypeSpec>;

export function specMap(list: NodeTypeSpec[]): SpecMap {
  return Object.fromEntries(list.map((s) => [s.type, s]));
}

/** Выходы узла с учётом динамических портов Router (по одному на ключ routes). */
export function outputPorts(node: WfNode, specs: SpecMap): Port[] {
  const spec = specs[node.type];
  if (!spec) return [];
  const ports = [...spec.outputs];
  if (node.type === 'Router') {
    const routes = node.config.routes;
    if (Array.isArray(routes)) {
      for (const r of routes) {
        if (typeof r === 'string' && r && !ports.some((p) => p.name === r)) ports.push({ name: r, type: 'any' });
      }
    }
  }
  return ports;
}

export function inputPorts(node: WfNode, specs: SpecMap): Port[] {
  return specs[node.type]?.inputs ?? [];
}

/** Совместимость типов портов: any совместим со всем, иначе типы совпадают (как в backend). */
export function portsCompatible(src: string, dst: string): boolean {
  return src === 'any' || dst === 'any' || src === dst;
}

export interface ConnectionLike {
  source: string | null;
  target: string | null;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export type ConnCheck = { ok: true } | { ok: false; key: string; params?: Record<string, string> };

/** Проверка связи на лету (до добавления ребра). Ключи причин — agentsStudio.conn.*. */
export function checkConnection(wf: Workflow, specs: SpecMap, c: ConnectionLike): ConnCheck {
  if (!c.source || !c.target) return { ok: false, key: 'noNode' };
  if (c.source === c.target) return { ok: false, key: 'self' };
  const src = wf.nodes.find((n) => n.id === c.source);
  const dst = wf.nodes.find((n) => n.id === c.target);
  if (!src || !dst) return { ok: false, key: 'noNode' };
  const sp = c.sourceHandle ?? 'out';
  const tp = c.targetHandle ?? 'in';
  const sPort = outputPorts(src, specs).find((p) => p.name === sp);
  if (!sPort) return { ok: false, key: 'noSourcePort', params: { node: src.id, port: sp } };
  const tPort = inputPorts(dst, specs).find((p) => p.name === tp);
  if (!tPort) return { ok: false, key: 'noTargetPort', params: { node: dst.id, port: tp } };
  if (!portsCompatible(sPort.type, tPort.type)) {
    return { ok: false, key: 'typeMismatch', params: { src: `${src.id}.${sp}: ${sPort.type}`, dst: `${dst.id}.${tp}: ${tPort.type}` } };
  }
  if (wf.edges.some((e) => e.source === src.id && e.source_port === sp && e.target === dst.id && e.target_port === tp)) {
    return { ok: false, key: 'duplicate' };
  }
  return { ok: true };
}

export function edgeIdFor(source: string, sp: string, target: string, existing: WfEdge[]): string {
  const base = `e_${source}_${sp}_${target}`.slice(0, 60);
  let id = base;
  let i = 2;
  while (existing.some((e) => e.id === id)) id = `${base}_${i++}`;
  return id;
}

/** Добавить связь, если она допустима. */
export function addEdge(wf: Workflow, specs: SpecMap, c: ConnectionLike): { wf: Workflow; check: ConnCheck } {
  const check = checkConnection(wf, specs, c);
  if (!check.ok) return { wf, check };
  const sp = c.sourceHandle ?? 'out';
  const tp = c.targetHandle ?? 'in';
  const edge: WfEdge = { id: edgeIdFor(c.source!, sp, c.target!, wf.edges), source: c.source!, source_port: sp, target: c.target!, target_port: tp };
  return { wf: { ...wf, edges: [...wf.edges, edge] }, check };
}

/* ------------------------------------------------------------------- узлы */

/** id нового узла: slug типа + номер. */
export function newNodeId(wf: Workflow, type: string): string {
  const base = type.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'node';
  let i = 1;
  while (wf.nodes.some((n) => n.id === `${base}_${i}`)) i++;
  return `${base}_${i}`;
}

/** Конфигурация по умолчанию из config_schema: значения default и пустые обязательные поля. */
export function defaultConfig(spec: NodeTypeSpec): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const props = spec.config_schema.properties ?? {};
  for (const [k, s] of Object.entries(props)) {
    if (s.default !== undefined) out[k] = s.default;
  }
  for (const k of spec.config_schema.required ?? []) {
    if (k in out) continue;
    const s = props[k] ?? {};
    if (s.enum && s.enum.length) out[k] = s.enum[0];
    else if (s.type === 'array') out[k] = [];
    else if (s.type === 'object') out[k] = {};
    else if (s.type === 'string') out[k] = '';
  }
  return out;
}

export function addNode(wf: Workflow, spec: NodeTypeSpec, position: { x: number; y: number }): { wf: Workflow; id: string } {
  const id = newNodeId(wf, spec.type);
  const node: WfNode = { id, type: spec.type, title: spec.title, config: defaultConfig(spec), position };
  return { wf: { ...wf, nodes: [...wf.nodes, node] }, id };
}

export function removeNodes(wf: Workflow, ids: string[]): Workflow {
  const set = new Set(ids);
  return {
    ...wf,
    nodes: wf.nodes.filter((n) => !set.has(n.id)),
    edges: wf.edges.filter((e) => !set.has(e.source) && !set.has(e.target)),
  };
}

export function removeEdges(wf: Workflow, ids: string[]): Workflow {
  const set = new Set(ids);
  return { ...wf, edges: wf.edges.filter((e) => !set.has(e.id)) };
}

export function updateNode(wf: Workflow, id: string, patch: Partial<WfNode>): Workflow {
  return { ...wf, nodes: wf.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

/** Перенос позиций из холста; связи Router с исчезнувшими ключами удаляются при смене routes. */
export function moveNodes(wf: Workflow, positions: Record<string, { x: number; y: number }>): Workflow {
  return { ...wf, nodes: wf.nodes.map((n) => (positions[n.id] ? { ...n, position: { x: Math.round(positions[n.id].x), y: Math.round(positions[n.id].y) } } : n)) };
}

/** Убрать рёбра, порты которых больше не существуют (например, после правки routes у Router). */
export function pruneDanglingEdges(wf: Workflow, specs: SpecMap): Workflow {
  const edges = wf.edges.filter((e) => {
    const s = wf.nodes.find((n) => n.id === e.source);
    const d = wf.nodes.find((n) => n.id === e.target);
    if (!s || !d) return false;
    if (!specs[s.type] || !specs[d.type]) return true;
    return outputPorts(s, specs).some((p) => p.name === e.source_port) && inputPorts(d, specs).some((p) => p.name === e.target_port);
  });
  return edges.length === wf.edges.length ? wf : { ...wf, edges };
}

export function emptyWorkflow(name: string): Workflow {
  return {
    id: `wf_${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`,
    name,
    description: '',
    version: 1,
    nodes: [
      { id: 'trigger', type: 'Trigger', title: 'Trigger', config: { kind: 'manual' }, position: { x: 0, y: 0 } },
      { id: 'out', type: 'Output', title: 'Output', config: { name: 'result' }, position: { x: 320, y: 0 } },
    ],
    edges: [{ id: 'e_trigger_out_out', source: 'trigger', source_port: 'out', target: 'out', target_port: 'in' }],
    permissions: { tools: [], api_hosts: [], allow_llm: false, allow_restricted_code: false },
    limits: { max_steps: 100, timeout_s: 30, max_llm_calls: 5 },
  };
}

/* ------------------------------------------------------------ сериализация */

/** Нормализация (стабильный порядок полей, без лишних свойств) — то, что уходит в backend и в файл. */
export function normalizeWorkflow(wf: Workflow): Workflow {
  return {
    id: wf.id,
    name: wf.name,
    description: wf.description ?? '',
    version: Number(wf.version) || 1,
    nodes: wf.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title ?? null,
      config: n.config ?? {},
      position: { x: Math.round(n.position?.x ?? 0), y: Math.round(n.position?.y ?? 0) },
    })),
    edges: wf.edges.map((e) => ({ id: e.id, source: e.source, source_port: e.source_port || 'out', target: e.target, target_port: e.target_port || 'in' })),
    permissions: {
      tools: [...(wf.permissions?.tools ?? [])],
      api_hosts: [...(wf.permissions?.api_hosts ?? [])],
      allow_llm: !!wf.permissions?.allow_llm,
      allow_restricted_code: !!wf.permissions?.allow_restricted_code,
      allow_http_localhost: !!wf.permissions?.allow_http_localhost,
    },
    limits: {
      max_steps: wf.limits?.max_steps ?? 100,
      timeout_s: wf.limits?.timeout_s ?? 30,
      max_llm_calls: wf.limits?.max_llm_calls ?? 5,
    },
  };
}

export function serializeWorkflow(wf: Workflow): string {
  return JSON.stringify({ format: WORKFLOW_FORMAT, workflow: normalizeWorkflow(wf) }, null, 2);
}

/** Разбор файла экспорта: принимает обёртку {format, workflow} или голый workflow. */
export function parseWorkflowFile(text: string): Workflow {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Файл не является JSON');
  }
  const obj = (data && typeof data === 'object' && 'workflow' in (data as object) ? (data as { workflow: unknown }).workflow : data) as Partial<Workflow> | null;
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) {
    throw new Error('В файле нет workflow (ожидаются nodes и edges)');
  }
  for (const n of obj.nodes) {
    if (!n || typeof n.id !== 'string' || typeof n.type !== 'string') throw new Error('Узел без id или type');
  }
  for (const e of obj.edges) {
    if (!e || typeof e.source !== 'string' || typeof e.target !== 'string') throw new Error('Связь без source или target');
  }
  return normalizeWorkflow({
    id: typeof obj.id === 'string' && obj.id ? obj.id : emptyWorkflow('').id,
    name: typeof obj.name === 'string' ? obj.name : 'Импорт',
    description: typeof obj.description === 'string' ? obj.description : '',
    version: Number(obj.version) || 1,
    nodes: obj.nodes.map((n) => ({ ...n, config: n.config ?? {}, position: n.position ?? { x: 0, y: 0 } })),
    edges: obj.edges.map((e, i) => ({ ...e, id: e.id || `e_${i}` })),
    permissions: { tools: [], api_hosts: [], allow_llm: false, allow_restricted_code: false, ...(obj.permissions ?? {}) },
    limits: { max_steps: 100, timeout_s: 30, max_llm_calls: 5, ...(obj.limits ?? {}) },
  });
}

export function sameWorkflow(a: Workflow | null, b: Workflow | null): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(normalizeWorkflow(a)) === JSON.stringify(normalizeWorkflow(b));
}

/* --------------------------------------------------------------- валидация */

export interface IssueIndex {
  nodes: Map<string, Issue[]>;
  edges: Map<string, Issue[]>;
  global: Issue[];
  errors: number;
  warnings: number;
}

export function indexIssues(issues: Issue[]): IssueIndex {
  const idx: IssueIndex = { nodes: new Map(), edges: new Map(), global: [], errors: 0, warnings: 0 };
  for (const i of issues) {
    if (i.level === 'error') idx.errors++;
    else idx.warnings++;
    if (i.edge_id) idx.edges.set(i.edge_id, [...(idx.edges.get(i.edge_id) ?? []), i]);
    if (i.node_id) idx.nodes.set(i.node_id, [...(idx.nodes.get(i.node_id) ?? []), i]);
    if (!i.edge_id && !i.node_id) idx.global.push(i);
  }
  return idx;
}

/** Рёбра, лежащие на циклах (сильно связные компоненты, алгоритм Тарьяна). */
export function cycleEdges(wf: Workflow): Set<string> {
  const ids = wf.nodes.map((n) => n.id);
  const adj = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of wf.edges) adj.get(e.source)?.push(e.target);
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const comp = new Map<string, number>();
  let compN = 0;
  const strong = (v: string) => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      let w: string;
      do {
        w = stack.pop()!;
        on.delete(w);
        comp.set(w, compN);
      } while (w !== v);
      compN++;
    }
  };
  for (const id of ids) if (!idx.has(id)) strong(id);
  const out = new Set<string>();
  for (const e of wf.edges) {
    if (e.source === e.target) out.add(e.id);
    else if (comp.has(e.source) && comp.get(e.source) === comp.get(e.target)) out.add(e.id);
  }
  return out;
}

/** Типы портов рёбер, несовместимые на клиенте (до ответа backend). */
export function localEdgeProblems(wf: Workflow, specs: SpecMap): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of wf.edges) {
    const s = wf.nodes.find((n) => n.id === e.source);
    const d = wf.nodes.find((n) => n.id === e.target);
    if (!s || !d) {
      out.set(e.id, 'dangling');
      continue;
    }
    if (!specs[s.type] || !specs[d.type]) continue;
    const sp = outputPorts(s, specs).find((p) => p.name === e.source_port);
    const dp = inputPorts(d, specs).find((p) => p.name === e.target_port);
    if (!sp || !dp) out.set(e.id, 'unknown_port');
    else if (!portsCompatible(sp.type, dp.type)) out.set(e.id, 'port_type_mismatch');
  }
  return out;
}

/* ------------------------------------------------------------------ запуск */

export const NODE_GLYPH: Record<NodeStatus, string> = {
  pending: '',
  running: '●',
  ok: '✓',
  error: '✕',
  skipped: '–',
  waiting: '⏸',
  blocked: '⊘',
};

export type Tone = 'ok' | 'acc' | 'warn' | 'err' | 'fg3';

export const NODE_TONE: Record<NodeStatus, Tone> = {
  pending: 'fg3',
  running: 'acc',
  ok: 'ok',
  error: 'err',
  skipped: 'fg3',
  waiting: 'warn',
  blocked: 'warn',
};

export const RUN_TONE: Record<RunStatus, Tone> = {
  running: 'acc',
  ok: 'ok',
  error: 'err',
  cancelled: 'fg3',
  awaiting_approval: 'warn',
  blocked: 'warn',
};

export function isRunActive(run: WorkflowRun | null | undefined): boolean {
  return !!run && run.status === 'running';
}

export function isRunFinal(run: WorkflowRun | null | undefined): boolean {
  return !!run && run.status !== 'running' && run.status !== 'awaiting_approval';
}

/** Узел, ожидающий решения Human Approval. */
export function awaitingNode(run: WorkflowRun | null | undefined): string | null {
  if (!run || run.status !== 'awaiting_approval') return null;
  if (run.awaiting_node) return run.awaiting_node;
  return Object.entries(run.node_states).find(([, s]) => s.status === 'waiting')?.[0] ?? null;
}

export interface BlockedInfo {
  nodeId: string;
  reason: string;
  needsAi: boolean;
}

/** Заблокированные узлы запуска с причиной; needsAi — узел требует AI (LLM). */
export function blockedNodes(run: WorkflowRun | null | undefined, wf: Workflow | null, specs: SpecMap): BlockedInfo[] {
  if (!run) return [];
  const out: BlockedInfo[] = [];
  for (const [id, st] of Object.entries(run.node_states)) {
    if (st.status !== 'blocked') continue;
    const node = wf?.nodes.find((n) => n.id === id);
    const requires = node ? specs[node.type]?.requires ?? [] : [];
    out.push({
      nodeId: id,
      reason: st.error || run.blocked_reason || '',
      needsAi: requires.includes('llm') || node?.type === 'LLM' || /\bAI\b/.test(st.error ?? ''),
    });
  }
  return out;
}

/** Вход узла: выходы источников активных входящих рёбер (по состояниям запуска). */
export function nodeInputs(wf: Workflow, run: WorkflowRun | null, nodeId: string): { from: string; port: string; value: unknown }[] {
  if (!run) return [];
  return wf.edges
    .filter((e) => e.target === nodeId)
    .map((e) => ({ e, st: run.node_states[e.source] as NodeState | undefined }))
    .filter(({ st }) => st && st.status === 'ok')
    .map(({ e, st }) => ({ from: e.source, port: e.source_port, value: st!.output }));
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  return (ms / 1000).toFixed(2);
}

/** Вход тестового запуска: JSON, если разбирается, иначе строка. Пустая строка — null. */
export function parseRunInput(text: string): unknown {
  const s = text.trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return text;
  }
}

export function stringifyValue(v: unknown): string {
  if (v === undefined) return '—';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** Пример входа для демо-workflows. */
export function sampleInput(wf: Workflow | null): string {
  if (!wf) return '';
  const input = wf.nodes.find((n) => n.type === 'Input');
  const name = String(input?.config.name ?? '');
  if (wf.id === 'calc_assistant') return 'привет, что ты умеешь?';
  if (name === 'text') return 'BlockCode AI — веб-IDE. Она объединяет блоки, код и агентов. Это демо.';
  if (name === 'code') return 'def add(a, b):\n    return a + b\n';
  if (name === 'question') return 'сколько будет 2 + 2';
  return '';
}

/* --------------------------------------------------------------- AI и UPG */

/** Требует ли узел недоступную интеграцию (сейчас — AI для LLM). */
export function unavailableRequirement(node: WfNode, specs: SpecMap, ai: AiAvailability): string | null {
  const req = specs[node.type]?.requires ?? (node.type === 'LLM' ? ['llm'] : []);
  if (req.includes('llm') && !ai.ready) return ai.reason ?? 'AI не настроен';
  return null;
}

export function aiAvailability(status: { enabled: boolean; status: string; profile?: unknown } | undefined | null): AiAvailability {
  if (!status) return { ready: false, reason: 'Состояние AI неизвестно' };
  if (!status.enabled) return { ready: false, reason: 'AI отключён в настройках' };
  if (!status.profile || status.status === 'unconfigured') return { ready: false, reason: 'AI не настроен: нет активного профиля' };
  if (status.status !== 'ok' && status.status !== 'connecting') return { ready: false, reason: `Профиль AI недоступен (${status.status})` };
  return { ready: true, reason: null };
}

/** UPG-идентификаторы Agent Studio: workflow:pid:wid, agent:pid:wid, tool:pid:name. */
export function parseUpgId(entityId: string): { kind: 'workflow' | 'agent' | 'tool'; pid: string; key: string } | null {
  const m = /^(workflow|agent|tool):([^:]+):(.+)$/.exec(entityId);
  if (!m) return null;
  return { kind: m[1] as 'workflow' | 'agent' | 'tool', pid: m[2], key: m[3] };
}

/** Найти workflow и узел для сущности UPG. */
export function resolveUpgEntity(entityId: string, workflows: Workflow[]): { wid: string; nodeId: string | null } | null {
  const parsed = parseUpgId(entityId);
  if (!parsed) return null;
  if (parsed.kind === 'tool') {
    for (const wf of workflows) {
      const node = wf.nodes.find((n) => n.type === 'Tool' && n.config.tool === parsed.key);
      if (node) return { wid: wf.id, nodeId: node.id };
    }
    return null;
  }
  const wf = workflows.find((w) => w.id === parsed.key);
  if (!wf) return null;
  const llm = parsed.kind === 'agent' ? wf.nodes.find((n) => n.type === 'LLM') : undefined;
  return { wid: wf.id, nodeId: llm?.id ?? null };
}

/* ------------------------------------------------------------- палитра */

export const PALETTE_GROUPS: { id: 'flow' | 'model' | 'logic' | 'integrations' | 'control'; types: string[] }[] = [
  { id: 'flow', types: ['Trigger', 'Input', 'Output'] },
  { id: 'model', types: ['Prompt', 'LLM', 'Memory'] },
  { id: 'logic', types: ['Condition', 'Router', 'Transform', 'Structured Output'] },
  { id: 'integrations', types: ['Tool', 'API Request', 'Restricted Code'] },
  { id: 'control', types: ['Human Approval'] },
];

/** Категория backend → CSS-переменная полосы узла. */
export function categoryColor(category: string): string {
  switch (category) {
    case 'flow':
      return 'var(--n-mod)';
    case 'data':
      return 'var(--n-dat)';
    case 'ai':
      return 'var(--ai)';
    case 'tools':
      return 'var(--n-fn)';
    default:
      return 'var(--n-ext)';
  }
}

/** Строка-сводка конфигурации для тела узла. */
export function nodeSummary(node: WfNode): string {
  const c = node.config;
  switch (node.type) {
    case 'Input':
      return `${String(c.name ?? '?')}: ${String(c.type ?? 'any')}`;
    case 'Output':
      return String(c.name ?? '');
    case 'Tool':
      return String(c.tool ?? '');
    case 'LLM':
      return String(c.model || c.profile_id || 'модель по умолчанию');
    case 'Condition':
      return `${String(c.path ?? 'value')} ${String(c.op ?? '')} ${c.value === undefined ? '' : JSON.stringify(c.value)}`.trim();
    case 'Router':
      return Array.isArray(c.routes) ? c.routes.join(' / ') : '';
    case 'Memory':
      return `${String(c.op ?? 'set')} ${String(c.key ?? '')} (${String(c.scope ?? 'run')})`;
    case 'API Request':
      return `${String(c.method ?? 'GET')} ${String(c.url ?? '')}`;
    case 'Transform':
      return Array.isArray(c.ops) ? c.ops.map((o) => (o as { op?: string }).op).join(' → ') : '';
    case 'Prompt':
      return String(c.template ?? '').split('\n')[0].slice(0, 40);
    case 'Human Approval':
      return String(c.message ?? '').slice(0, 40);
    case 'Restricted Code':
      return `${String(c.code ?? '').split('\n').length} строк`;
    case 'Structured Output': {
      const req = (c.schema as JsonSchema | undefined)?.required;
      return Array.isArray(req) ? `{${req.join(', ')}}` : 'JSON';
    }
    default:
      return '';
  }
}
