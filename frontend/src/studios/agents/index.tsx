/**
 * Agent Studio (маршрут /p/:pid/agents; артборды Agent-Main, Agent-Run, Agent-States).
 * Центр — заголовок workflow и граф React Flow с проверкой типов портов на лету; панели дока —
 * палитра 14 типов и список агентов (слева), инспектор/PermissionMatrix/лимиты (справа),
 * журнал запуска, IoViewer, история и диагностика (снизу). Валидация на лету с подсветкой
 * узлов/рёбер/циклов, сохранение, импорт/экспорт JSON, тестовый запуск с опросом, Human Approval,
 * отмена, повтор, честное состояние blocked для LLM без AI. Проекция reveal 'agents'.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  useUpdateNodeInternals,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type NodeChangeset,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Bot, Download, ListTree, Play, Save, ScrollText, Workflow as WorkflowIcon } from 'lucide-react';
import { Button, Chip, Dialog, EmptyState, TextArea } from '../../ds';
import type { StudioProps } from '../../shell/StudioWorkspace';
import { useCommand } from '../../shell/commands';
import { registerBottomTab, registerDockPanel } from '../../shell/dockRegistry';
import { openAiConnectionManager } from '../../shell/events';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import { toast } from '../../state/notifications';
import { reveal, selectEntity, useRevealTarget } from '../../upg';
import { useAT } from './i18n';
import { activateDockPanels } from './dockActivate';
import { wfApi } from './api';
import type { Issue, Workflow } from './types';
import {
  addEdge,
  addNode,
  aiAvailability,
  awaitingNode,
  checkConnection,
  cycleEdges,
  emptyWorkflow,
  indexIssues,
  inputPorts,
  localEdgeProblems,
  moveNodes,
  normalizeWorkflow,
  outputPorts,
  parseRunInput,
  parseUpgId,
  parseWorkflowFile,
  removeEdges,
  removeNodes,
  resolveUpgEntity,
  sameWorkflow,
  sampleInput,
  serializeWorkflow,
  specMap,
  unavailableRequirement,
} from './model';
import { nodeTypes, type AgentFlowNode, type AgentNodeData } from './AgentNode';
import { DND_MIME } from './Palette';
import { ApprovalCard, BlockedBanner, RunBanner } from './RunPanel';
import { AgentsLeftPanel, AgentsRightPanel, AgentsRunPanel } from './panels';
import { useAgents } from './store';
import './agents.css';

/* Панели дока регистрируются при загрузке модуля студии (только для студии «Агенты»). */
registerDockPanel({ id: 'agents.palette', region: 'left', title: 'agentsStudio.dock.palette', titleKey: true, icon: Bot, studios: ['agents'], component: AgentsLeftPanel, order: -10 });
registerDockPanel({ id: 'agents.inspector', region: 'right', title: 'agentsStudio.dock.inspector', titleKey: true, icon: ListTree, studios: ['agents'], component: AgentsRightPanel, order: -10 });
registerBottomTab({ id: 'agents.run', title: 'agentsStudio.dock.run', titleKey: true, icon: ScrollText, studios: ['agents'], component: AgentsRunPanel, order: -10 });

const POLL_MS = 350;
let panelsActivated = false;

function errText(e: unknown): string {
  return isApiError(e) ? e.message : e instanceof Error ? e.message : String(e);
}

function downloadText(name: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Дождаться появления DOM-элемента (для reveal после переключения workflow). */
function waitForElement(selector: string, timeoutMs = 2500): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el || Date.now() - started > timeoutMs) resolve(el);
      else setTimeout(tick, 60);
    };
    tick();
  });
}

export default function AgentStudio({ pid }: StudioProps) {
  return (
    <ReactFlowProvider>
      <AgentStudioInner pid={pid} />
    </ReactFlowProvider>
  );
}

function AgentStudioInner({ pid }: StudioProps) {
  const at = useAT();
  const qc = useQueryClient();
  const flow = useReactFlow();
  const listKey = useMemo(() => ['agents', pid, 'workflows'] as const, [pid]);
  const s = useAgents();
  const { draft, saved, run, selected, selectedEdge, issues, workflows, activeId } = s;
  const set = s.set;

  // Сброс стора при смене проекта; вывести свои панели дока на передний план (один раз за сессию).
  useEffect(() => {
    if (useAgents.getState().pid !== pid) useAgents.getState().reset(pid);
    if (!panelsActivated) {
      panelsActivated = true;
      // без отмены в cleanup: StrictMode повторно монтирует эффект, а флаг уже выставлен
      activateDockPanels([
        ['left', 'agents.palette', 'agentsStudio.dock.palette'],
        ['right', 'agents.inspector', 'agentsStudio.dock.inspector'],
        ['bottom', 'agents.run', 'agentsStudio.dock.run'],
      ]);
    }
  }, [pid]);
  useEffect(() => () => useAgents.getState().set({ ctl: null }), []);

  /* ------------------------------------------------------------ данные */
  const typesQ = useQuery({ queryKey: ['agents', 'node-types'], queryFn: ({ signal }) => wfApi.nodeTypes(signal), staleTime: Infinity });
  const listQ = useQuery({ queryKey: listKey, queryFn: ({ signal }) => wfApi.list(pid, signal) });
  const aiQ = useQuery({ queryKey: ['ai', 'status'], queryFn: ({ signal }) => api.aiStatus(signal), staleTime: 15_000, retry: false });
  const specs = useMemo(() => specMap(typesQ.data ?? []), [typesQ.data]);
  const ai = useMemo(() => aiAvailability(aiQ.data), [aiQ.data]);
  useEffect(() => {
    set({ specs: typesQ.data ?? [], specsLoading: typesQ.isLoading, specsError: typesQ.error ? errText(typesQ.error) : null });
  }, [typesQ.data, typesQ.isLoading, typesQ.error, set]);
  useEffect(() => {
    set({ workflows: listQ.data ?? [], listLoading: listQ.isLoading });
    if (listQ.error) toast.err(at('toast.loadFailed'), { message: errText(listQ.error) });
  }, [listQ.data, listQ.isLoading, listQ.error, set, at]);
  useEffect(() => set({ ai }), [ai, set]);

  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Workflow | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const needFit = useRef(true);
  const nodesReady = useNodesInitialized();
  const dirty = !!draft && !sameWorkflow(draft, saved);

  const openWorkflow = useCallback(
    (wf: Workflow) => {
      const n = normalizeWorkflow(wf);
      useAgents.getState().set({ activeId: n.id, draft: n, saved: n, selected: null, selectedEdge: null, run: null, issues: [] });
      selectEntity(`workflow:${pid}:${n.id}`, 'agents');
      needFit.current = true;
    },
    [pid],
  );

  // Открыть workflow из адреса (?w=, например схему, собранную из блоков), иначе первый после загрузки списка.
  const [params, setParams] = useSearchParams();
  const wanted = params.get('w');
  useEffect(() => {
    const st = useAgents.getState();
    if (st.pid !== pid || !listQ.data?.length) return;
    const fromUrl = wanted ? listQ.data.find((w) => w.id === wanted) : undefined;
    if (fromUrl) {
      if (st.activeId !== fromUrl.id) openWorkflow(fromUrl);
      const next = new URLSearchParams(params);
      next.delete('w');
      setParams(next, { replace: true });
      return;
    }
    if (!st.activeId) openWorkflow(listQ.data[0]);
  }, [listQ.data, pid, openWorkflow, wanted, params, setParams]);

  /* ------------------------------------------------------ валидация */
  useEffect(() => {
    if (!draft) return;
    const ctrl = new AbortController();
    set({ validating: true });
    const timer = setTimeout(() => {
      wfApi
        .validateDraft(normalizeWorkflow(draft), ctrl.signal)
        .then((r) => set({ issues: r.issues }))
        .catch((e) => {
          if (!ctrl.signal.aborted) set({ issues: [{ level: 'warning', code: 'validate_unavailable', message: errText(e) }] });
        })
        .finally(() => {
          if (!ctrl.signal.aborted) set({ validating: false });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [draft, set]);
  const idx = useMemo(() => indexIssues(issues), [issues]);
  const cycles = useMemo(() => (draft ? cycleEdges(draft) : new Set<string>()), [draft]);
  const localProblems = useMemo(() => (draft ? localEdgeProblems(draft, specs) : new Map<string, string>()), [draft, specs]);

  /* --------------------------------------------------------- запуск */
  const [runDialog, setRunDialog] = useState(false);
  const [runInput, setRunInput] = useState('');
  const [starting, setStarting] = useState(false);
  const isSaved = !!activeId && workflows.some((w) => w.id === activeId);
  const runsQ = useQuery({
    queryKey: ['agents', pid, 'runs', activeId],
    queryFn: ({ signal }) => wfApi.runs(pid, activeId!, signal),
    enabled: isSaved,
  });
  useEffect(() => {
    set({ runs: [...(runsQ.data ?? [])].sort((a, b) => b.started_at.localeCompare(a.started_at)) });
  }, [runsQ.data, set]);
  /** Запуски, начатые в этой сессии студии (для них показываются тосты итога). */
  const ownRuns = useRef(new Set<string>());
  const lastNotified = useRef<string | null>(null);

  // Опрос состояния, пока запуск выполняется.
  useEffect(() => {
    if (!run || run.status !== 'running') return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      wfApi
        .getRun(run.id, ctrl.signal)
        .then((r) => {
          const cur = useAgents.getState().run;
          if (cur && cur.id === r.id) set({ run: r });
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) toast.err(at('run.failed'), { message: errText(e) });
        });
    }, POLL_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [run, at, set]);

  // Итог запуска: тост, переход к узлу и обновление истории.
  useEffect(() => {
    if (!run || run.status === 'running') return;
    const key = `${run.id}:${run.status}`;
    if (lastNotified.current === key) return;
    lastNotified.current = key;
    void qc.invalidateQueries({ queryKey: ['agents', pid, 'runs', run.workflow_id] });
    if (!ownRuns.current.has(run.id)) return; // открыт из истории — без тостов
    const status = at(`runStatus.${run.status}`);
    if (run.status === 'ok') toast.ok(at('run.finished', { status }));
    else if (run.status === 'awaiting_approval') {
      toast.info(at('run.finished', { status }), { message: run.awaiting_node ?? undefined });
      set({ selected: awaitingNode(run), bottomTab: 'io' });
    } else if (run.status === 'blocked') {
      toast.warn(at('run.blockedTitle'), { message: run.blocked_reason ?? undefined, action: { label: at('inspector.connectAi'), run: () => openAiConnectionManager() } });
      const b = Object.entries(run.node_states).find(([, st]) => st.status === 'blocked');
      if (b) set({ selected: b[0], rightTab: 'node' });
    } else if (run.status === 'error') toast.err(at('run.finished', { status }), { message: run.error ?? undefined });
  }, [run, at, qc, pid, set]);

  /* --------------------------------------------------------- действия */
  const persist = useCallback(async (): Promise<Workflow | null> => {
    const st = useAgents.getState();
    const cur = st.draft;
    if (!cur) return null;
    st.setBusy({ saving: true });
    try {
      const body = normalizeWorkflow(cur);
      const exists = st.workflows.some((w) => w.id === cur.id);
      const res = normalizeWorkflow(exists ? await wfApi.put(pid, body) : await wfApi.create(pid, body));
      const now = useAgents.getState().draft;
      set({ saved: res, draft: now && now.id === res.id ? { ...now, version: res.version } : now });
      qc.setQueryData<Workflow[]>(listKey, (old) => {
        const list = old ?? [];
        return list.some((w) => w.id === res.id) ? list.map((w) => (w.id === res.id ? res : w)) : [...list, res];
      });
      return res;
    } catch (e) {
      toast.err(at('toast.saveFailed'), { message: errText(e) });
      return null;
    } finally {
      useAgents.getState().setBusy({ saving: false });
    }
  }, [pid, qc, listKey, at, set]);

  const save = useCallback(async () => {
    const res = await persist();
    if (res) toast.ok(at('toast.saved'), { message: res.name });
  }, [persist, at]);

  const startRun = useCallback(
    async (inputText: string) => {
      const st = useAgents.getState();
      if (!st.draft) return;
      const errs = st.issues.filter((i) => i.level === 'error');
      if (errs.length) {
        toast.err(at('run.invalid'), { message: errs[0].message });
        set({ bottomTab: 'diagnostics' });
        return;
      }
      setStarting(true);
      try {
        const needSave = !sameWorkflow(st.draft, st.saved) || !st.workflows.some((w) => w.id === st.draft!.id);
        const wf = needSave ? await persist() : st.draft;
        if (!wf) return;
        const r = await wfApi.start(pid, wf.id, parseRunInput(inputText));
        ownRuns.current.add(r.id);
        set({ run: r, bottomTab: 'log' });
        setRunDialog(false);
      } catch (e) {
        toast.err(at('run.failed'), { message: errText(e) });
      } finally {
        setStarting(false);
      }
    },
    [at, persist, pid, set],
  );

  const ctl = useMemo(
    () => ({
      save,
      create: async () => {
        try {
          const res = await wfApi.create(pid, emptyWorkflow(at('newName')));
          qc.setQueryData<Workflow[]>(listKey, (old) => [...(old ?? []), res]);
          openWorkflow(res);
          toast.ok(at('toast.created'));
        } catch (e) {
          toast.err(at('toast.saveFailed'), { message: errText(e) });
        }
      },
      addDemos: async () => {
        useAgents.getState().setBusy({ demos: true });
        try {
          qc.setQueryData(listKey, await wfApi.demos(pid));
          toast.ok(at('toast.demos'));
        } catch (e) {
          toast.err(at('toast.loadFailed'), { message: errText(e) });
        } finally {
          useAgents.getState().setBusy({ demos: false });
        }
      },
      importFile: () => fileRef.current?.click(),
      exportJson: () => {
        const d = useAgents.getState().draft;
        if (d) downloadText(`${d.id}.workflow.json`, serializeWorkflow(d));
      },
      requestOpen: (id: string) => {
        const st = useAgents.getState();
        if (id === st.activeId) return;
        if (st.draft && !sameWorkflow(st.draft, st.saved)) {
          setPendingOpen(id);
          return;
        }
        const wf = st.workflows.find((w) => w.id === id);
        if (wf) openWorkflow(wf);
      },
      requestDelete: (wf: Workflow) => setDeleteTarget(wf),
      openRunDialog: () => {
        const d = useAgents.getState().draft;
        if (!d) return;
        setRunInput((cur) => cur || sampleInput(d));
        setRunDialog(true);
      },
      rerun: () => {
        const r = useAgents.getState().run;
        void startRun(r ? (typeof r.input === 'string' ? r.input : r.input == null ? '' : JSON.stringify(r.input)) : runInput);
      },
      cancelRun: async () => {
        const r = useAgents.getState().run;
        if (!r) return;
        useAgents.getState().setBusy({ cancelling: true });
        try {
          set({ run: await wfApi.cancel(r.id) });
        } catch (e) {
          toast.err(at('run.failed'), { message: errText(e) });
        } finally {
          useAgents.getState().setBusy({ cancelling: false });
        }
      },
      decide: async (approved: boolean, comment: string) => {
        const r = useAgents.getState().run;
        if (!r) return;
        useAgents.getState().setBusy({ deciding: true });
        try {
          const next = await wfApi.approve(r.id, approved, comment);
          ownRuns.current.add(next.id);
          set({ run: next });
          toast.info(approved ? at('approval.approved') : at('approval.rejected'));
        } catch (e) {
          toast.err(at('run.failed'), { message: errText(e) });
        } finally {
          useAgents.getState().setBusy({ deciding: false });
        }
      },
      addNodeOfType: (type: string, position?: { x: number; y: number }) => {
        const st = useAgents.getState();
        const spec = specs[type];
        if (!spec || !st.draft) return;
        const pos = position ?? { x: Math.max(0, ...st.draft.nodes.map((n) => n.position.x)) + 220, y: 0 };
        const res = addNode(st.draft, spec, pos);
        set({ draft: res.wf, selected: res.id, rightTab: 'node' });
      },
      focusIssue: (i: Issue) => {
        if (i.node_id) set({ selected: i.node_id, rightTab: 'node' });
        else if (i.edge_id) set({ selectedEdge: i.edge_id });
        const target = i.node_id ? useAgents.getState().draft?.nodes.find((n) => n.id === i.node_id) : null;
        if (target) void flow.setCenter(target.position.x + 100, target.position.y + 50, { zoom: flow.getZoom(), duration: 200 });
      },
      showOnMap: () => {
        const d = useAgents.getState().draft;
        if (d) reveal(`workflow:${pid}:${d.id}`, 'map');
      },
    }),
    [save, pid, at, qc, listKey, openWorkflow, startRun, runInput, specs, flow, set],
  );
  useEffect(() => set({ ctl }), [ctl, set]);

  const onImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wf = parseWorkflowFile(await file.text());
      const res = await wfApi.importJson(pid, { workflow: wf });
      qc.setQueryData<Workflow[]>(listKey, (old) => [...(old ?? []).filter((w) => w.id !== res.id), res]);
      openWorkflow(res);
      toast.ok(at('toast.imported'), { message: res.name });
    } catch (err) {
      toast.err(at('toast.importFailed'), { message: errText(err) });
    }
  };

  const confirmDelete = async () => {
    const wf = deleteTarget;
    setDeleteTarget(null);
    if (!wf) return;
    try {
      await wfApi.remove(pid, wf.id);
      const rest = useAgents.getState().workflows.filter((w) => w.id !== wf.id);
      qc.setQueryData(listKey, rest);
      if (wf.id === useAgents.getState().activeId) {
        set({ activeId: null, draft: null, saved: null, run: null });
        if (rest[0]) openWorkflow(rest[0]);
      }
      toast.ok(at('toast.deleted'), { message: wf.name });
    } catch (e) {
      toast.err(at('toast.saveFailed'), { message: errText(e) });
    }
  };

  /* --------------------------------------------------------- граф */
  const [flowNodes, setFlowNodes] = useState<AgentFlowNode[]>([]);
  const dragPositions = useRef<Record<string, { x: number; y: number }>>({});
  const states = run?.node_states;

  // Узлы монтируются только после загрузки типов: handle портов должны существовать при первом измерении.
  const specsReady = !!typesQ.data;
  useEffect(() => {
    if (!draft || !specsReady) {
      setFlowNodes([]);
      return;
    }
    setFlowNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      return draft.nodes.map((n) => {
        const old = byId.get(n.id);
        const st = states?.[n.id];
        const data: AgentNodeData = {
          node: n,
          spec: specs[n.type],
          inputs: inputPorts(n, specs),
          outputs: outputPorts(n, specs),
          status: st?.status === 'pending' ? undefined : st?.status,
          statusError: st?.error ?? null,
          issues: idx.nodes.get(n.id) ?? [],
          unavailable: unavailableRequirement(n, specs, ai),
          revealed: revealed === n.id,
        };
        return { ...(old ?? {}), id: n.id, type: 'agent' as const, position: old?.dragging ? old.position : n.position, data, selected: n.id === selected } as AgentFlowNode;
      });
    });
  }, [draft, specsReady, states, specs, idx, ai, selected, revealed]);

  // Вписать граф, когда узлы нового workflow измерены.
  useEffect(() => {
    if (nodesReady && needFit.current && flowNodes.length) {
      needFit.current = false;
      void flow.fitView({ padding: '12%', duration: 0 });
    }
  }, [nodesReady, flowNodes, flow]);

  // Рёбра — только между уже отрисованными узлами и существующими портами: иначе React Flow
  // предупреждает о ненайденных handle (узлы обновляются на рендер позже черновика, порты — после загрузки типов).
  const flowEdges: Edge[] = useMemo(() => {
    if (!draft) return [];
    const rendered = new Map(flowNodes.map((n) => [n.id, n.data]));
    return draft.edges
      .filter((e) => {
        const s = rendered.get(e.source);
        const t = rendered.get(e.target);
        return !!s && !!t && s.outputs.some((p) => p.name === e.source_port) && t.inputs.some((p) => p.name === e.target_port);
      })
      .map((e) => {
      const errs = (idx.edges.get(e.id) ?? []).filter((i) => i.level === 'error');
      const bad = errs.length > 0 || localProblems.has(e.id);
      const cyc = cycles.has(e.id);
      const srcStatus = states?.[e.source]?.status;
      const dst = states?.[e.target]?.status;
      const active = srcStatus === 'ok' && !!dst && dst !== 'skipped' && dst !== 'pending';
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.source_port,
        targetHandle: e.target_port,
        label: e.source_port !== 'out' ? e.source_port : undefined,
        selected: e.id === selectedEdge,
        animated: dst === 'running',
        className: ['ag-edge', bad && 'ag-edge--error', cyc && 'ag-edge--cycle', active && 'ag-edge--active'].filter(Boolean).join(' '),
        ariaLabel: `${e.source}.${e.source_port} → ${e.target}.${e.target_port}`,
      } satisfies Edge;
      });
  }, [draft, flowNodes, idx, cycles, localProblems, selectedEdge, states]);

  // Набор портов узла изменился (загрузились типы, правка routes у Router) — пересчитать handle.
  const updateInternals = useUpdateNodeInternals();
  const portsKey = useMemo(() => flowNodes.map((n) => `${n.id}:${n.data.inputs.map((p) => p.name).join(',')}/${n.data.outputs.map((p) => p.name).join(',')}`).join(';'), [flowNodes]);
  useEffect(() => {
    if (flowNodes.length) updateInternals(flowNodes.map((n) => n.id));
  }, [portsKey, updateInternals]);

  const onNodesChange = useCallback(
    (changes: NodeChangeset<AgentFlowNode>) => {
      const list = changes.toArray();
      setFlowNodes((ns) => changes.applyTo(ns));
      let commit = false;
      const removed: string[] = [];
      for (const c of list) {
        if (c.type === 'position') {
          if (c.position) dragPositions.current[c.id] = c.position;
          if (!c.dragging) commit = true;
        } else if (c.type === 'select') {
          if (c.selected) set({ selected: c.id, selectedEdge: null });
          else if (useAgents.getState().selected === c.id) set({ selected: null });
        } else if (c.type === 'remove') removed.push(c.id);
      }
      if (commit && Object.keys(dragPositions.current).length) {
        const pos = dragPositions.current;
        dragPositions.current = {};
        useAgents.getState().setDraft((d) => moveNodes(d, pos));
      }
      if (removed.length) useAgents.getState().setDraft((d) => removeNodes(d, removed));
    },
    [set],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<Edge>) => {
      const removed: string[] = [];
      for (const c of changes.toArray()) {
        if (c.type === 'select') {
          if (c.selected) set({ selectedEdge: c.id, selected: null });
          else if (useAgents.getState().selectedEdge === c.id) set({ selectedEdge: null });
        } else if (c.type === 'remove') removed.push(c.id);
      }
      if (removed.length) useAgents.getState().setDraft((d) => removeEdges(d, removed));
    },
    [set],
  );

  const isValidConnection = useCallback((c: Edge | Connection) => (draft ? checkConnection(draft, specs, c).ok : false), [draft, specs]);

  const onConnect = useCallback(
    (c: Connection) => {
      const d = useAgents.getState().draft;
      if (!d) return;
      const res = addEdge(d, specs, c);
      if (!res.check.ok) {
        toast.warn(at('canvas.connectRejected'), { message: at(`conn.${res.check.key}`, res.check.params) });
        return;
      }
      set({ draft: res.wf });
    },
    [specs, at, set],
  );

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const type = e.dataTransfer.getData(DND_MIME);
    if (!type) return;
    e.preventDefault();
    ctl.addNodeOfType(type, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };

  /* ---------------------------------------------------------- reveal */
  useRevealTarget('agents', {
    canReveal: (id) => (parseUpgId(id) ? true : 'reveal.reason.noAgent'),
    reveal: async (id) => {
      const list = qc.getQueryData<Workflow[]>(listKey) ?? (await wfApi.list(pid).catch(() => [] as Workflow[]));
      const target = resolveUpgEntity(id, list);
      if (!target) return null;
      const wf = list.find((w) => w.id === target.wid);
      if (wf && target.wid !== useAgents.getState().activeId) openWorkflow(wf);
      if (target.nodeId) {
        set({ selected: target.nodeId });
        setRevealed(target.nodeId);
        setTimeout(() => setRevealed(null), 2000);
        return waitForElement(`[data-testid="ag-node-${CSS.escape(target.nodeId)}"]`);
      }
      return waitForElement('[data-testid="ag-canvas"]');
    },
  });

  /* --------------------------------------------------------- команды */
  useCommand({ id: 'agents.save', title: at('header.save'), category: 'Agent Studio', keybinding: 'Ctrl+S', when: () => !!useAgents.getState().draft, run: () => void save() });
  useCommand({ id: 'agents.run', title: at('header.run'), category: 'Agent Studio', keybinding: 'Ctrl+Enter', when: () => !!useAgents.getState().draft, run: () => ctl.openRunDialog() });
  useCommand({ id: 'agents.export', title: at('header.export'), category: 'Agent Studio', when: () => !!useAgents.getState().draft, run: () => ctl.exportJson() });

  /* --------------------------------------------------------- рендер */
  const waiting = run && run.status === 'awaiting_approval' ? run : null;

  return (
    <div className="ag-studio" data-testid="agents-studio">
      <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void onImportFile(e)} data-testid="ag-import-input" />
      {draft ? (
        <>
          <header className="ag-header">
            <input className="ag-header__name" value={draft.name} aria-label={at('inspector.title')} onChange={(e) => s.setDraft((d) => ({ ...d, name: e.target.value }))} data-testid="ag-wf-name" />
            <span className="ag-muted ag-mono ag-nowrap">
              {at('header.version', { v: draft.version })} · {dirty ? at('header.draft') : at('header.saved')}
            </span>
            <span data-testid="ag-validation" data-errors={idx.errors} data-state={s.validating ? 'pending' : 'done'}>
              {s.validating ? (
                <Chip dot="fg3">{at('header.validating')}</Chip>
              ) : idx.errors ? (
                <Chip dot="err" onClick={() => set({ bottomTab: 'diagnostics' })}>
                  {at('header.validErr', { count: idx.errors })}
                </Chip>
              ) : (
                <Chip dot="ok">{at('header.validOk')}</Chip>
              )}
            </span>
            {!s.validating && idx.warnings > 0 && (
              <Chip dot="warn" onClick={() => set({ bottomTab: 'diagnostics' })}>
                {at('header.validWarn', { count: idx.warnings })}
              </Chip>
            )}
            <span className="ag-header__actions">
              <Button size="sm" variant="ghost" icon={Download} onClick={ctl.exportJson} data-testid="ag-export">
                {at('header.export')}
              </Button>
              <Button size="sm" icon={Save} onClick={() => void save()} loading={s.busy.saving} disabled={!dirty} data-testid="ag-save">
                {at('header.save')}
              </Button>
              <Button size="sm" variant="primary" icon={Play} onClick={ctl.openRunDialog} disabled={!!run && run.status === 'running'} data-testid="ag-run">
                {at('header.run')}
              </Button>
            </span>
          </header>
          {run && <RunBanner run={run} wf={draft} specs={specs} onCancel={() => void ctl.cancelRun()} onRerun={ctl.rerun} cancelling={s.busy.cancelling} />}
          {run && run.status === 'blocked' && (
            <div className="ag-banners">
              <BlockedBanner run={run} wf={draft} specs={specs} />
            </div>
          )}
          <div className="ag-canvas" data-testid="ag-canvas" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
            <ReactFlow<AgentFlowNode, Edge>
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              deleteKeyCode={['Delete']}
              fitView
              fitViewOptions={{ padding: '12%' }}
              minZoom={0.2}
              maxZoom={2}
              aria-label={at('canvas.label')}
            >
              <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable className="ag-minimap" style={{ width: 150, height: 96 }} />
            </ReactFlow>
            {waiting && (
              <div className="ag-approval-wrap">
                <ApprovalCard run={waiting} wf={draft} busy={s.busy.deciding} onDecide={(a, c) => void ctl.decide(a, c)} />
              </div>
            )}
          </div>
          <footer className="ag-status ag-mono">{at('header.summary', { name: draft.name, nodes: draft.nodes.length, edges: draft.edges.length })}</footer>
        </>
      ) : (
        <EmptyState
          icon={WorkflowIcon}
          title={at('canvas.empty')}
          actions={
            !s.listLoading && !workflows.length ? (
              <Button size="sm" onClick={() => void ctl.addDemos()} loading={s.busy.demos} data-testid="ag-add-demos-center">
                {at('list.addDemos')}
              </Button>
            ) : undefined
          }
        />
      )}

      <Dialog
        open={runDialog}
        onClose={() => setRunDialog(false)}
        title={at('run.dialogTitle')}
        footer={
          <>
            <Button onClick={() => setRunDialog(false)}>{at('actions.cancel')}</Button>
            <Button variant="primary" icon={Play} loading={starting} onClick={() => void startRun(runInput)} data-testid="ag-run-start">
              {at('run.start')}
            </Button>
          </>
        }
      >
        <TextArea label={at('run.input')} hint={at('run.inputHint')} rows={5} className="ag-mono" value={runInput} onChange={(e) => setRunInput(e.target.value)} data-testid="ag-run-input" />
        {dirty && <div className="ag-muted">{at('run.unsaved')}</div>}
        {idx.errors > 0 && <div className="ag-tone--err">{at('run.invalid')}</div>}
      </Dialog>

      <Dialog
        open={!!pendingOpen}
        onClose={() => setPendingOpen(null)}
        title={at('unsavedLeave')}
        footer={
          <>
            <Button
              variant="danger"
              onClick={() => {
                const wf = workflows.find((w) => w.id === pendingOpen);
                setPendingOpen(null);
                if (wf) openWorkflow(wf);
              }}
            >
              {at('actions.discard')}
            </Button>
            <Button
              variant="primary"
              icon={Save}
              onClick={async () => {
                const id = pendingOpen;
                setPendingOpen(null);
                if (await persist()) {
                  const wf = (qc.getQueryData<Workflow[]>(listKey) ?? []).find((w) => w.id === id);
                  if (wf) openWorkflow(wf);
                }
              }}
            >
              {at('header.save')}
            </Button>
          </>
        }
      >
        <div>{draft?.name}</div>
      </Dialog>

      <Dialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={at('list.delete')}
        footer={
          <Button variant="danger" onClick={() => void confirmDelete()} data-testid="ag-delete-confirm">
            {at('list.delete')}
          </Button>
        }
      >
        {deleteTarget ? at('list.deleteConfirm', { name: deleteTarget.name }) : null}
      </Dialog>
    </div>
  );
}
