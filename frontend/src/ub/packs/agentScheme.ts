/**
 * Схема агента из блоков: блоки `agent.…` Python-файла (набор «ИИ и агенты») по порядку становятся
 * цепочкой узлов Agent Studio — Запуск → … → Результат. Схема создаётся в проекте как обычный workflow;
 * запуск, разрешения и проверки — средствами Agent Studio.
 */
import { walk, type UDocument } from '../model';

/** Узел и связь в формате Agent Studio (docs/API/CONTRACT.md, /workflows). */
export interface SchemeNode {
  id: string;
  type: string;
  title: string | null;
  config: Record<string, unknown>;
  position: { x: number; y: number };
}
export interface SchemeEdge {
  id: string;
  source: string;
  source_port: string;
  target: string;
  target_port: string;
}
export interface AgentScheme {
  id: string;
  name: string;
  description: string;
  version: number;
  nodes: SchemeNode[];
  edges: SchemeEdge[];
  permissions: { tools: string[]; api_hosts: string[]; allow_llm: boolean; allow_restricted_code: boolean };
  limits: { max_steps: number; timeout_s: number; max_llm_calls: number };
}

/** Значение поля: строковый литерал Python → текст; иначе — как написано. */
export function literal(v: string): string {
  const s = v.trim();
  const m = /^[rRuUbBfF]?("""|'''|"|')([\s\S]*)\1$/.exec(s);
  if (!m) return s;
  return m[2].replace(/\\(["'\\nt])/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

/** Агентские блоки файла по порядку (имя переменной агента не важно). */
function agentSteps(doc: UDocument) {
  const out: { def: string; values: Record<string, string> }[] = [];
  for (const { block } of walk(doc.root)) {
    const c = block.custom;
    if (c && c.defId.startsWith('ai.agent.')) out.push({ def: c.defId.slice('ai.agent.'.length), values: c.values });
  }
  return out;
}

/** Есть ли в файле схема агента (блок «Агент» и хотя бы один шаг). */
export function hasAgentScheme(doc: UDocument): boolean {
  const steps = agentSteps(doc);
  return steps.some((s) => s.def === 'new') && steps.some((s) => s.def !== 'new');
}

/** Собрать схему Agent Studio из блоков файла. */
export function agentSchemeFromDoc(doc: UDocument, file: string): AgentScheme {
  const steps = agentSteps(doc);
  const name = literal(steps.find((s) => s.def === 'new')?.values['название'] ?? '') || file;
  const nodes: SchemeNode[] = [];
  const edges: SchemeEdge[] = [];
  const tools = new Set<string>();
  let llm = false;
  // Порт, из которого идёт поток к следующему узлу (у подтверждения — «approved»).
  let prev: { id: string; port: string } | null = null;
  const add = (type: string, config: Record<string, unknown>, outPort = 'out') => {
    const id = `n${nodes.length + 1}`;
    nodes.push({ id, type, title: null, config, position: { x: 80 + nodes.length * 240, y: 160 } });
    if (prev) edges.push({ id: `e${edges.length + 1}`, source: prev.id, source_port: prev.port, target: id, target_port: 'in' });
    prev = { id, port: outPort };
  };
  add('Trigger', { kind: 'manual' });
  let hasOutput = false;
  for (const s of steps) {
    const v = (k: string) => literal(s.values[k] ?? '');
    switch (s.def) {
      case 'input': add('Input', { name: v('имя').replace(/[^A-Za-z0-9_]/g, '_') || 'input', type: 'any', required: false }); break;
      case 'prompt': add('Prompt', { template: v('шаблон') }); break;
      case 'llm': llm = true; add('LLM', { system: v('роль') }); break;
      case 'tool': tools.add(v('инструмент')); add('Tool', { tool: v('инструмент'), args: {} }); break;
      case 'remember': add('Memory', { op: 'set', key: v('ключ'), scope: 'workflow' }); break;
      case 'recall': add('Memory', { op: 'get', key: v('ключ'), scope: 'workflow' }); break;
      case 'transform': add('Transform', { ops: [{ op: v('операция') }] }); break;
      case 'approve': add('Human Approval', { message: v('вопрос') }, 'approved'); break;
      case 'output': hasOutput = true; add('Output', { name: v('имя') }); prev = null; break;
      default: break;
    }
  }
  if (!hasOutput) add('Output', { name: 'result' });
  return {
    id: `wf_blocks_${Date.now().toString(36)}`,
    name,
    description: `Собрано из блоков файла ${file}`,
    version: 1,
    nodes,
    edges,
    permissions: { tools: [...tools], api_hosts: [], allow_llm: llm, allow_restricted_code: false },
    limits: { max_steps: 50, timeout_s: 60, max_llm_calls: 5 },
  };
}
