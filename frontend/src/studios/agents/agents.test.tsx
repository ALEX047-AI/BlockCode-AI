/** Agent Studio: типизация портов, сериализация, валидация, состояния запуска (run/approval/blocked). */
import { fireEvent, render, screen } from '@testing-library/react';
import {
  addEdge,
  addNode,
  aiAvailability,
  awaitingNode,
  blockedNodes,
  checkConnection,
  cycleEdges,
  emptyWorkflow,
  indexIssues,
  isRunActive,
  isRunFinal,
  localEdgeProblems,
  NODE_GLYPH,
  normalizeWorkflow,
  outputPorts,
  parseRunInput,
  parseUpgId,
  parseWorkflowFile,
  portsCompatible,
  removeNodes,
  resolveUpgEntity,
  sameWorkflow,
  serializeWorkflow,
  specMap,
  unavailableRequirement,
  WORKFLOW_FORMAT,
} from './model';
import { ApprovalCard, BlockedBanner, Diagnostics, RunBanner, RunLog } from './RunPanel';
import type { NodeTypeSpec, Workflow, WorkflowRun } from './types';
import './i18n';

const spec = (type: string, inputs: [string, string][], outputs: [string, string][], extra: Partial<NodeTypeSpec> = {}): NodeTypeSpec => ({
  type,
  title: type,
  category: 'flow',
  description: '',
  inputs: inputs.map(([name, t]) => ({ name, type: t })),
  outputs: outputs.map(([name, t]) => ({ name, type: t })),
  config_schema: { type: 'object', properties: {} },
  requires: [],
  ...extra,
});

const SPECS = specMap([
  spec('Input', [], [['out', 'any']]),
  spec('Output', [['in', 'any']], []),
  spec('Condition', [['in', 'any']], [['true', 'any'], ['false', 'any'], ['result', 'bool']]),
  spec('Text', [['in', 'text']], [['out', 'text']]),
  spec('Json', [['in', 'json']], [['out', 'json']]),
  spec('Router', [['in', 'any']], [['default', 'any']]),
  spec('LLM', [['in', 'text']], [['out', 'text']], { category: 'ai', requires: ['llm'] }),
]);

function wf(nodes: [string, string, Record<string, unknown>?][], edges: [string, string, string, string][] = []): Workflow {
  return {
    ...emptyWorkflow('t'),
    id: 'wf_t',
    nodes: nodes.map(([id, type, config]) => ({ id, type, title: null, config: config ?? {}, position: { x: 0, y: 0 } })),
    edges: edges.map(([s, sp, t, tp], i) => ({ id: `e${i}`, source: s, source_port: sp, target: t, target_port: tp })),
  };
}

function run(partial: Partial<WorkflowRun>): WorkflowRun {
  return { id: 'r1', workflow_id: 'wf_t', status: 'running', input: null, node_states: {}, log: [], started_at: '', steps: 0, llm_calls: 0, ...partial } as WorkflowRun;
}

describe('типизация портов', () => {
  it('any совместим со всем, иначе типы равны', () => {
    expect(portsCompatible('any', 'json')).toBe(true);
    expect(portsCompatible('text', 'any')).toBe(true);
    expect(portsCompatible('text', 'text')).toBe(true);
    expect(portsCompatible('bool', 'text')).toBe(false);
  });

  it('запрещает связь bool → text с причиной typeMismatch', () => {
    const w = wf([['c', 'Condition'], ['t', 'Text']]);
    const r = checkConnection(w, SPECS, { source: 'c', sourceHandle: 'result', target: 't', targetHandle: 'in' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.key).toBe('typeMismatch');
    expect(!r.ok && r.params?.src).toContain('bool');
  });

  it('разрешает text → text и добавляет ребро с уникальным id', () => {
    const w = wf([['a', 'Text'], ['b', 'Text']]);
    const r1 = addEdge(w, SPECS, { source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' });
    expect(r1.check.ok).toBe(true);
    expect(r1.wf.edges).toHaveLength(1);
    expect(r1.wf.edges[0]).toMatchObject({ source: 'a', source_port: 'out', target: 'b', target_port: 'in' });
  });

  it('запрещает петлю, дубликат и несуществующий порт', () => {
    const w = wf([['a', 'Text'], ['b', 'Text']], [['a', 'out', 'b', 'in']]);
    expect(checkConnection(w, SPECS, { source: 'a', target: 'a', sourceHandle: 'out', targetHandle: 'in' })).toMatchObject({ ok: false, key: 'self' });
    expect(checkConnection(w, SPECS, { source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'in' })).toMatchObject({ ok: false, key: 'duplicate' });
    expect(checkConnection(w, SPECS, { source: 'a', target: 'b', sourceHandle: 'nope', targetHandle: 'in' })).toMatchObject({ ok: false, key: 'noSourcePort' });
    expect(checkConnection(w, SPECS, { source: 'a', target: 'b', sourceHandle: 'out', targetHandle: 'x' })).toMatchObject({ ok: false, key: 'noTargetPort' });
  });

  it('addEdge не меняет граф при некорректной связи', () => {
    const w = wf([['t', 'Text'], ['j', 'Json']]);
    const r = addEdge(w, SPECS, { source: 't', sourceHandle: 'out', target: 'j', targetHandle: 'in' });
    expect(r.check.ok).toBe(false);
    expect(r.wf).toBe(w);
  });

  it('Router получает динамические выходы из config.routes', () => {
    const w = wf([['r', 'Router', { routes: ['calc', 'chat'] }], ['o', 'Output']]);
    expect(outputPorts(w.nodes[0], SPECS).map((p) => p.name)).toEqual(['default', 'calc', 'chat']);
    expect(checkConnection(w, SPECS, { source: 'r', sourceHandle: 'chat', target: 'o', targetHandle: 'in' }).ok).toBe(true);
  });

  it('localEdgeProblems находит несовместимые и висячие рёбра', () => {
    const w = wf([['c', 'Condition'], ['t', 'Text']], [['c', 'result', 't', 'in'], ['c', 'true', 'ghost', 'in']]);
    const p = localEdgeProblems(w, SPECS);
    expect(p.get('e0')).toBe('port_type_mismatch');
    expect(p.get('e1')).toBe('dangling');
  });
});

describe('сериализация графа', () => {
  it('экспорт → импорт сохраняет граф', () => {
    const w = wf([['in', 'Input', { name: 'text' }], ['out', 'Output']], [['in', 'out', 'out', 'in']]);
    w.nodes[0].position = { x: 10.6, y: 20.2 };
    const text = serializeWorkflow(w);
    expect(JSON.parse(text).format).toBe(WORKFLOW_FORMAT);
    const back = parseWorkflowFile(text);
    expect(back.nodes[0].position).toEqual({ x: 11, y: 20 });
    expect(back.edges).toEqual(normalizeWorkflow(w).edges);
    expect(sameWorkflow(back, w)).toBe(true);
  });

  it('импорт голого workflow без обёртки и с дефолтами', () => {
    const back = parseWorkflowFile(JSON.stringify({ name: 'x', nodes: [{ id: 'a', type: 'Input' }], edges: [] }));
    expect(back.name).toBe('x');
    expect(back.nodes[0].config).toEqual({});
    expect(back.limits.max_steps).toBe(100);
    expect(back.permissions.allow_llm).toBe(false);
  });

  it('импорт отклоняет не-JSON и файл без nodes/edges', () => {
    expect(() => parseWorkflowFile('{oops')).toThrow(/JSON/);
    expect(() => parseWorkflowFile('{"a":1}')).toThrow(/nodes/);
  });

  it('удаление узла убирает связанные рёбра; addNode даёт уникальные id', () => {
    let w = wf([['a', 'Text'], ['b', 'Text']], [['a', 'out', 'b', 'in']]);
    w = removeNodes(w, ['b']);
    expect(w.edges).toHaveLength(0);
    const r1 = addNode(w, SPECS.Text, { x: 0, y: 0 });
    const r2 = addNode(r1.wf, SPECS.Text, { x: 0, y: 0 });
    expect(r1.id).not.toBe(r2.id);
  });
});

describe('отображение валидации', () => {
  it('indexIssues группирует по узлам, рёбрам и глобально', () => {
    const idx = indexIssues([
      { level: 'error', code: 'a', message: 'm', node_id: 'n1' },
      { level: 'warning', code: 'b', message: 'm', edge_id: 'e1' },
      { level: 'error', code: 'c', message: 'm' },
    ]);
    expect(idx.errors).toBe(2);
    expect(idx.warnings).toBe(1);
    expect(idx.nodes.get('n1')).toHaveLength(1);
    expect(idx.edges.get('e1')).toHaveLength(1);
    expect(idx.global).toHaveLength(1);
  });

  it('cycleEdges подсвечивает только рёбра цикла', () => {
    const w = wf([['a', 'Text'], ['b', 'Text'], ['c', 'Text'], ['d', 'Text']], [['a', 'out', 'b', 'in'], ['b', 'out', 'c', 'in'], ['c', 'out', 'b', 'in'], ['c', 'out', 'd', 'in']]);
    expect([...cycleEdges(w)].sort()).toEqual(['e1', 'e2']);
  });

  it('Diagnostics показывает проблемы и выбирает узел по клику', () => {
    const onSelect = vi.fn();
    render(<Diagnostics issues={[{ level: 'error', code: 'cycle', message: 'Цикл в графе', node_id: 'b' }]} onSelect={onSelect} />);
    fireEvent.click(screen.getByText(/Цикл в графе/));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ node_id: 'b' }));
  });
});

describe('состояния запуска', () => {
  const w = wf([['in', 'Input'], ['approve', 'Output', { message: 'Подтвердите' }], ['llm', 'LLM']], [['in', 'out', 'approve', 'in']]);

  it('глифы и активность run', () => {
    expect(NODE_GLYPH.ok).toBe('✓');
    expect(NODE_GLYPH.running).toBe('●');
    expect(NODE_GLYPH.error).toBe('✕');
    expect(NODE_GLYPH.waiting).toBe('⏸');
    expect(isRunActive(run({ status: 'running' }))).toBe(true);
    expect(isRunFinal(run({ status: 'awaiting_approval' }))).toBe(false);
    expect(isRunFinal(run({ status: 'blocked' }))).toBe(true);
  });

  it('awaitingNode берёт awaiting_node или узел в waiting', () => {
    expect(awaitingNode(run({ status: 'awaiting_approval', awaiting_node: 'approve' } as Partial<WorkflowRun>))).toBe('approve');
    expect(awaitingNode(run({ status: 'awaiting_approval', node_states: { approve: { status: 'waiting' } } }))).toBe('approve');
    expect(awaitingNode(run({ status: 'ok' }))).toBeNull();
  });

  it('ApprovalCard показывает вход и передаёт решение с комментарием', () => {
    const onDecide = vi.fn();
    const r = run({ status: 'awaiting_approval', awaiting_node: 'approve', node_states: { in: { status: 'ok', output: '12/(3-3)' }, approve: { status: 'waiting' } } } as Partial<WorkflowRun>);
    render(<ApprovalCard run={r} wf={w} busy={false} onDecide={onDecide} />);
    expect(screen.getByText('Подтвердите')).toBeTruthy();
    expect(screen.getByText('12/(3-3)')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ок' } });
    fireEvent.click(screen.getByTestId('ag-approve'));
    expect(onDecide).toHaveBeenCalledWith(true, 'ок');
    fireEvent.click(screen.getByTestId('ag-reject'));
    expect(onDecide).toHaveBeenLastCalledWith(false, 'ок');
  });

  it('blockedNodes: LLM без AI помечается needsAi с причиной', () => {
    const r = run({ status: 'blocked', blocked_reason: 'AI не подключён', node_states: { llm: { status: 'blocked', error: 'AI не подключён' } } } as Partial<WorkflowRun>);
    expect(blockedNodes(r, w, SPECS)).toEqual([{ nodeId: 'llm', reason: 'AI не подключён', needsAi: true }]);
  });

  it('RunBanner для blocked предлагает «Подключить AI» и повтор, без отмены', () => {
    const r = run({ status: 'blocked', blocked_reason: 'AI не подключён', node_states: { llm: { status: 'blocked', error: 'AI не подключён' } } } as Partial<WorkflowRun>);
    render(<RunBanner run={r} wf={w} specs={SPECS} onCancel={vi.fn()} onRerun={vi.fn()} cancelling={false} />);
    expect(screen.getByTestId('ag-runbanner').dataset.status).toBe('blocked');
    expect(screen.getByTestId('ag-run-connect-ai')).toBeTruthy();
    expect(screen.getByTestId('ag-rerun')).toBeTruthy();
    expect(screen.queryByTestId('ag-cancel')).toBeNull();
  });

  it('RunBanner для running даёт отмену', () => {
    const onCancel = vi.fn();
    render(<RunBanner run={run({ status: 'running' })} wf={w} specs={SPECS} onCancel={onCancel} onRerun={vi.fn()} cancelling={false} />);
    fireEvent.click(screen.getByTestId('ag-cancel'));
    expect(onCancel).toHaveBeenCalled();
  });

  it('BlockedBanner выводит причину блокировки', () => {
    const r = run({ status: 'blocked', node_states: { llm: { status: 'blocked', error: 'AI не подключён для agents_llm' } } });
    render(<BlockedBanner run={r} wf={w} specs={SPECS} />);
    expect(screen.getByText(/agents_llm/)).toBeTruthy();
  });

  it('RunLog выводит t_ms и сообщения', () => {
    const r = run({ status: 'ok', log: [{ t_ms: 1234, node_id: 'in', level: 'info', message: 'старт узла' }] });
    render(<RunLog run={r} wf={w} onSelectNode={vi.fn()} />);
    const log = screen.getByTestId('ag-runlog');
    expect(log.textContent).toContain('старт узла');
    expect(log.textContent).toMatch(/1[.,]23|1234/);
  });

  it('parseRunInput: JSON или строка', () => {
    expect(parseRunInput('{"a":1}')).toEqual({ a: 1 });
    expect(parseRunInput('привет')).toBe('привет');
    expect(parseRunInput('  ')).toBeNull();
  });
});

describe('AI и UPG', () => {
  it('aiAvailability: unconfigured → не готов с причиной', () => {
    expect(aiAvailability({ enabled: true, status: 'unconfigured', profile: null }).ready).toBe(false);
    expect(aiAvailability({ enabled: false, status: 'ok', profile: {} }).reason).toMatch(/отключ/);
    expect(aiAvailability({ enabled: true, status: 'ok', profile: { id: 'p' } }).ready).toBe(true);
  });

  it('unavailableRequirement помечает LLM-узел без AI', () => {
    const w = wf([['llm', 'LLM'], ['t', 'Text']]);
    const ai = aiAvailability({ enabled: true, status: 'unconfigured' });
    expect(unavailableRequirement(w.nodes[0], SPECS, ai)).toBeTruthy();
    expect(unavailableRequirement(w.nodes[1], SPECS, ai)).toBeNull();
  });

  it('UPG id → workflow и узел', () => {
    expect(parseUpgId('workflow:p1:wf_a')).toEqual({ kind: 'workflow', pid: 'p1', key: 'wf_a' });
    const list = [wf([['llm', 'LLM']])];
    expect(resolveUpgEntity('workflow:p1:wf_t', list)).toMatchObject({ wid: 'wf_t' });
    expect(parseUpgId('module:p1:x')).toBeNull();
  });
});
