/**
 * Mob-7: AI-workflow на телефоне. StepListEditor — список шагов с отступами для веток; узел
 * открывается листом (заголовок, параметры, удаление); «+ Узел» из /workflows/node-types.
 * «Граф» — только просмотр. Сохранение (PUT), проверка, тест-запуск и Human Approval.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Play, Plus, Save, Trash2, X } from 'lucide-react';
import { Banner, Button, EmptyState, Input, SegmentedControl, SkeletonRows, StatusDot, TextArea } from '../../ds';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import type { NodeType, Workflow, WorkflowRun } from '../../api/types';
import { toast } from '../../state/notifications';
import { mapi, mk, useNodeTypes, useWorkflows } from '../data';
import { useMt } from '../i18n';
import { buildSteps, insertStepAfter, removeStep, stepSummary, updateStep, type StepRow } from '../lib/workflow';
import { AppBar, BottomActions, ListRow, MSheet, SectionTitle, errText } from '../ui';

export default function WorkflowsScreen({ pid }: { pid: string }) {
  const [params] = useSearchParams();
  const wid = params.get('w');
  if (wid) return <WorkflowEditor key={wid} pid={pid} wid={wid} />;
  return <WorkflowList pid={pid} />;
}

function WorkflowList({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const wfs = useWorkflows(pid);
  const demos = useMutation({ mutationFn: () => mapi.demoWorkflows(pid), onSuccess: () => void qc.invalidateQueries({ queryKey: mk.workflows(pid) }) });
  const list = wfs.data ?? [];
  return (
    <div className="bc-m-screen" data-testid="m-workflows">
      <AppBar title={mt('wf.title')} subtitle={pid} onBack={() => navigate(`/?p=${encodeURIComponent(pid)}`)} />
      <div className="bc-m-scroll" data-m-scroll>
        {wfs.isLoading && <div className="bc-m-pad"><SkeletonRows rows={4} height={36} /></div>}
        {wfs.error && <div className="bc-m-pad"><Banner kind="err">{errText(wfs.error)}</Banner></div>}
        {!wfs.isLoading && list.length === 0 && (
          <EmptyState
            icon={Bot}
            title={mt('wf.empty')}
            description={mt('wf.emptyDesc')}
            actions={<Button size="lg" loading={demos.isPending} onClick={() => demos.mutate()}>{mt('wf.demos')}</Button>}
          />
        )}
        {demos.error && <div className="bc-m-pad"><Banner kind="err">{errText(demos.error)}</Banner></div>}
        {list.map((w) => (
          <ListRow key={w.id} icon={Bot} title={w.name} subtitle={`${mt('wf.steps', { count: w.nodes.length })}${w.description ? ` · ${w.description}` : ''}`} chevron onTap={() => navigate(`?w=${encodeURIComponent(w.id)}`)} data-testid={`m-wf-${w.id}`} />
        ))}
      </div>
    </div>
  );
}

const STATUS_TONE: Record<string, 'ok' | 'err' | 'warn' | 'acc' | 'fg3'> = {
  ok: 'ok',
  error: 'err',
  blocked: 'warn',
  waiting: 'warn',
  awaiting_approval: 'warn',
  running: 'acc',
  pending: 'fg3',
  skipped: 'fg3',
  cancelled: 'fg3',
};

function WorkflowEditor({ pid, wid }: { pid: string; wid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const remote = useQuery({ queryKey: ['project', pid, 'workflow', wid], queryFn: ({ signal }) => api.getWorkflow(pid, wid, signal) });
  const nodeTypes = useNodeTypes();
  const [wf, setWf] = useState<Workflow | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<'steps' | 'graph'>('steps');
  const [open, setOpen] = useState<{ id: string; anchor: HTMLElement | null } | null>(null);
  const [adding, setAdding] = useState<string | null | false>(false);
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [input, setInput] = useState('');
  useEffect(() => {
    if (remote.data && !wf) setWf(remote.data);
  }, [remote.data, wf]);
  const edit = (fn: (w: Workflow) => Workflow) => {
    setWf((w) => (w ? fn(w) : w));
    setDirty(true);
  };
  const steps = useMemo(() => (wf ? buildSteps(wf) : []), [wf]);
  const types = new Map((nodeTypes.data ?? []).map((t) => [t.type, t]));
  const save = useMutation({
    mutationFn: () => api.putWorkflow(pid, wid, wf as Workflow),
    onSuccess: (w) => {
      setWf(w);
      setDirty(false);
      qc.setQueryData(['project', pid, 'workflow', wid], w);
      void qc.invalidateQueries({ queryKey: mk.workflows(pid) });
      toast.ok(mt('wf.saved'), { message: w.name });
    },
  });
  const validate = useMutation({ mutationFn: () => api.validateWorkflow(pid, wid) });
  const start = useMutation({
    mutationFn: async () => {
      if (dirty) await save.mutateAsync();
      let parsed: unknown = input;
      try {
        parsed = input.trim() ? JSON.parse(input) : {};
      } catch {
        parsed = input;
      }
      return api.runWorkflow(pid, wid, parsed);
    },
    onSuccess: (r) => {
      setRun(r);
      void qc.invalidateQueries({ queryKey: ['inbox'] });
    },
  });
  const approve = useMutation({
    mutationFn: (ok: boolean) => api.approveWorkflowRun(run!.id, ok),
    onSuccess: (r) => {
      setRun(r);
      void qc.invalidateQueries({ queryKey: ['inbox'] });
    },
  });
  const node = wf && open ? wf.nodes.find((n) => n.id === open.id) : null;

  return (
    <div className="bc-m-screen" data-testid="m-wf-editor">
      <AppBar title={wf?.name ?? wid} subtitle={dirty ? mt('wf.unsaved') : mt('wf.steps', { count: wf?.nodes.length ?? 0 })} onBack={() => navigate(`/p/${encodeURIComponent(pid)}/agents`)} />
      <div className="bc-m-pad">
        <SegmentedControl label={mt('wf.mode')} value={mode} onChange={setMode} options={[{ value: 'steps', label: mt('wf.modeSteps') }, { value: 'graph', label: mt('wf.modeGraph') }]} />
      </div>
      <div className="bc-m-scroll" data-m-scroll>
        {remote.isLoading && <div className="bc-m-pad"><SkeletonRows rows={8} height={36} /></div>}
        {remote.error && <div className="bc-m-pad"><Banner kind="err">{errText(remote.error)}</Banner></div>}
        {validate.data && (
          <div className="bc-m-pad">
            <Banner kind={validate.data.ok ? 'ok' : 'err'} title={validate.data.ok ? mt('wf.valid') : mt('wf.invalid', { count: validate.data.issues.length })}>
              {validate.data.issues.map((i, k) => <div key={k}>{i.message}</div>)}
            </Banner>
          </div>
        )}
        {save.error && <div className="bc-m-pad"><Banner kind="err" title={isApiError(save.error) && save.error.status === 409 ? mt('wf.conflict') : mt('wf.saveFailed')}>{errText(save.error)}</Banner></div>}
        {wf && mode === 'steps' && (
          <StepListEditor
            steps={steps}
            types={types}
            run={run}
            onOpen={(id, el) => setOpen({ id, anchor: el })}
            onAddAfter={(id) => setAdding(id)}
          />
        )}
        {wf && mode === 'graph' && <WorkflowGraph wf={wf} run={run} />}
        <SectionTitle>{mt('wf.testRun')}</SectionTitle>
        <div className="bc-m-pad bc-m-stack">
          <TextArea className="bc-m-lineinput bc-mono" rows={2} value={input} placeholder={'{"code": "print(1)"}'} aria-label={mt('wf.input')} onChange={(e) => setInput(e.target.value)} />
          {start.error && <Banner kind="err">{errText(start.error)}</Banner>}
          {run && (
            <div className="bc-m-stack" data-testid="m-wf-run">
              <StatusDot status={STATUS_TONE[run.status] ?? 'fg3'}>{`${run.id} · ${mt(`wf.status.${run.status}`)}`}</StatusDot>
              {run.status === 'awaiting_approval' && (
                <div className="bc-m-sheetactions">
                  <Button size="lg" variant="primary" icon={Check} loading={approve.isPending} onClick={() => approve.mutate(true)}>{mt('wf.approve')}</Button>
                  <Button size="lg" variant="danger" icon={X} loading={approve.isPending} onClick={() => approve.mutate(false)}>{mt('wf.reject')}</Button>
                </div>
              )}
              {run.output !== undefined && run.output !== null && <pre className="bc-m-pyview bc-mono bc-m-pyview--short">{typeof run.output === 'string' ? run.output : JSON.stringify(run.output, null, 2)}</pre>}
              {run.log.slice(-6).map((l, i) => (
                <span key={i} className="bc-faint bc-mono">{`${l.node_id}: ${l.message}`}</span>
              ))}
            </div>
          )}
        </div>
      </div>
      <BottomActions>
        <Button size="lg" icon={Plus} onClick={() => setAdding(null)} data-testid="m-wf-add">{mt('wf.addNode')}</Button>
        <Button size="lg" onClick={() => validate.mutate()} loading={validate.isPending}>{mt('wf.validate')}</Button>
        <Button size="lg" icon={Save} disabledReason={dirty ? undefined : mt('wf.noChanges')} loading={save.isPending} onClick={() => save.mutate()} data-testid="m-wf-save">{mt('common.save')}</Button>
        <Button size="lg" variant="primary" icon={Play} loading={start.isPending} onClick={() => start.mutate()} data-testid="m-wf-run-btn">{mt('wf.run')}</Button>
      </BottomActions>
      <MSheet open={!!node} onClose={() => setOpen(null)} anchor={open?.anchor} title={node ? node.title || node.type : ''} data-testid="m-step-sheet">
        {node && wf && (
          <StepEditor
            key={node.id}
            node={node}
            type={types.get(node.type)}
            onChange={(patch) => edit((w) => updateStep(w, node.id, patch))}
            onDelete={() => {
              edit((w) => removeStep(w, node.id));
              setOpen(null);
            }}
          />
        )}
      </MSheet>
      <MSheet open={adding !== false} onClose={() => setAdding(false)} title={mt('wf.addNode')}>
        {(nodeTypes.data ?? []).filter((t) => t.type !== 'Trigger').map((t) => (
          <ListRow
            key={t.type}
            title={t.title}
            subtitle={`${t.type} · ${t.category}${t.requires.length ? ` · ${mt('wf.requires', { list: t.requires.join(', ') })}` : ''}`}
            data-testid={`m-nodetype-${t.type}`}
            onTap={() => {
              const r = insertStepAfter(wf as Workflow, adding || null, t.type, t.title, { in: t.inputs[0]?.name ?? 'in', out: t.outputs[0]?.name ?? 'out' });
              setWf(r.wf);
              setDirty(true);
              setAdding(false);
            }}
          />
        ))}
      </MSheet>
    </div>
  );
}

export interface StepListEditorProps {
  steps: StepRow[];
  types: Map<string, NodeType>;
  run?: WorkflowRun | null;
  onOpen: (id: string, el: HTMLElement | null) => void;
  onAddAfter: (id: string) => void;
}

/** Список шагов: ветки — отступом с меткой порта; повторное вхождение — строка-ссылка. */
export function StepListEditor({ steps, types, run, onOpen, onAddAfter }: StepListEditorProps) {
  const mt = useMt();
  return (
    <div role="list" className="bc-m-steps" data-testid="m-step-list">
      {steps.map((s, i) => {
        const st = run?.node_states[s.id]?.status;
        return (
          <div key={`${s.id}-${i}`} role="listitem" className={`bc-m-step${s.ref ? ' bc-m-step--ref' : ''}`} style={{ paddingLeft: `calc(var(--space-3) + ${s.depth} * var(--space-6))` }} data-testid={`m-step-${s.id}${s.ref ? '-ref' : ''}`} data-depth={s.depth}>
            {s.branch && <span className="bc-m-branch">{mt('wf.branch', { port: s.branch })}</span>}
            <ListRow
              title={<span className="bc-m-inline"><span className="bc-m-step__type">{s.node.type}</span>{s.node.title || s.id}</span>}
              subtitle={s.ref ? mt('wf.seeAbove') : stepSummary(s.node) || types.get(s.node.type)?.title}
              trailing={st ? <StatusDot status={STATUS_TONE[st] ?? 'fg3'}>{mt(`wf.status.${st}`)}</StatusDot> : undefined}
              onTap={s.ref ? undefined : () => onOpen(s.id, null)}
              onLongPress={s.ref ? undefined : () => onAddAfter(s.id)}
            />
          </div>
        );
      })}
    </div>
  );
}

function StepEditor({ node, type, onChange, onDelete }: { node: Workflow['nodes'][number]; type: NodeType | undefined; onChange: (p: { title?: string; config?: Record<string, unknown> }) => void; onDelete: () => void }) {
  const mt = useMt();
  const props = (type?.config_schema?.properties ?? {}) as Record<string, { type?: string; title?: string; description?: string }>;
  const keys = [...new Set([...Object.keys(props), ...Object.keys(node.config ?? {})])];
  return (
    <div className="bc-m-stack" data-testid="m-step-editor">
      <label className="bc-m-field">
        <span className="bc-label">{mt('wf.stepTitle')}</span>
        <Input className="bc-m-input" sans defaultValue={node.title ?? ''} onBlur={(e) => e.target.value !== (node.title ?? '') && onChange({ title: e.target.value })} />
      </label>
      {keys.map((k) => {
        const v = node.config?.[k];
        const kind = props[k]?.type;
        if (kind === 'boolean' || typeof v === 'boolean') {
          return (
            <label key={k} className="bc-check">
              <input type="checkbox" defaultChecked={v === true} onChange={(e) => onChange({ config: { ...node.config, [k]: e.target.checked } })} />
              <span>{props[k]?.title ?? k}</span>
            </label>
          );
        }
        const isObj = v !== null && typeof v === 'object';
        const text = v === undefined || v === null ? '' : isObj ? JSON.stringify(v) : String(v);
        return (
          <label key={k} className="bc-m-field">
            <span className="bc-label">{props[k]?.title ?? k}</span>
            <TextArea
              className="bc-m-lineinput bc-mono"
              rows={text.length > 40 || text.includes('\n') ? 3 : 1}
              defaultValue={text}
              onBlur={(e) => {
                const raw = e.target.value;
                if (raw === text) return;
                let val: unknown = raw;
                if (kind === 'number' || kind === 'integer' || typeof v === 'number') val = Number(raw);
                else if (isObj || kind === 'object' || kind === 'array') {
                  try {
                    val = JSON.parse(raw);
                  } catch {
                    val = raw;
                  }
                }
                onChange({ config: { ...node.config, [k]: val } });
              }}
            />
          </label>
        );
      })}
      <Button size="lg" variant="danger" icon={Trash2} onClick={onDelete}>{mt('wf.deleteStep')}</Button>
    </div>
  );
}

/** «Граф» — только просмотр: узлы по сохранённым позициям, рёбра линиями. */
function WorkflowGraph({ wf, run }: { wf: Workflow; run: WorkflowRun | null }) {
  const mt = useMt();
  const xs = wf.nodes.map((n) => n.position.x);
  const ys = wf.nodes.map((n) => n.position.y);
  const minX = Math.min(0, ...xs);
  const minY = Math.min(0, ...ys);
  const W = Math.max(...xs, 0) - minX + 160;
  const H = Math.max(...ys, 0) - minY + 80;
  const pos = new Map(wf.nodes.map((n) => [n.id, { x: n.position.x - minX + 10, y: n.position.y - minY + 10 }]));
  return (
    <div className="bc-m-pad" data-testid="m-wf-graph">
      <div className="bc-m-graphwrap">
        <svg className="bc-m-minimap" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={mt('wf.graphAria', { name: wf.name })}>
          {wf.edges.map((e) => {
            const a = pos.get(e.source);
            const b = pos.get(e.target);
            if (!a || !b) return null;
            return <line key={e.id} className="bc-m-minimap__edge" x1={a.x + 140} y1={a.y + 20} x2={b.x} y2={b.y + 20} />;
          })}
          {wf.nodes.map((n) => {
            const p = pos.get(n.id)!;
            const st = run?.node_states[n.id]?.status;
            return (
              <g key={n.id} className={`bc-m-minimap__node${st === 'error' ? ' bc-m-minimap__node--err' : ''}`}>
                <rect x={p.x} y={p.y} width={140} height={40} rx={6} />
                <text x={p.x + 70} y={p.y + 25} textAnchor="middle">{(n.title || n.type).slice(0, 18)}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="bc-faint bc-m-para">{mt('wf.graphReadOnly')}</p>
    </div>
  );
}
