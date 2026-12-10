/**
 * Backend Designer: сервисы и функции (параметры, возвращаемый тип, LogicSpec из поддерживаемого
 * backend-набора операций), связи «маршрут → функция → сущность» — граф React Flow или список.
 */
import { memo, useMemo, useState } from 'react';
import { Background, BackgroundVariant, Handle, Position, ReactFlow, ReactFlowProvider, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button, Field, IconButton, Input, SegmentedControl, Select, TextArea } from '../../ds';
import { LOGIC_OPS, PARAM_TYPES, type AppModel, type LogicStep, type ServiceFunction } from './types';
import { addFunction, addService, issuesFor, removeFunction, removeService, routesUsingFunction, updateFunction, updateService } from './model';
import { useAppBuilder } from './store';
import { usePT } from './i18n';
import { IssueList, JsonEdit, PaneTitle } from './parts';

/* ------------------------------------------------------------- список */

export function ServiceList() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  return (
    <div className="ab-list" data-testid="ab-services">
      <PaneTitle
        actions={
          <IconButton
            size="sm"
            icon={Plus}
            label={pt('backend.addService')}
            onClick={() => {
              const r = addService(model);
              s.set({ model: r.model, service: r.id, fn: null });
            }}
          />
        }
      >
        {pt('backend.services')}
      </PaneTitle>
      {model.backend.services.map((svc) => (
        <div key={svc.id} className="ab-list__group">
          <div className={`ab-list__head${s.service === svc.id && !s.fn ? ' is-on' : ''}`}>
            <button type="button" className="ab-list__btn" onClick={() => s.set({ service: svc.id, fn: null })}>
              <span className="ab-badge ab-badge--svc">svc</span> {svc.name}
              {issuesFor(s.serverIssues, `backend.${svc.id}`).length > 0 && <span className="ab-tone--err"> ●</span>}
            </button>
            <IconButton
              size="sm"
              icon={Plus}
              label={pt('backend.addFunction')}
              onClick={() => {
                const r = addFunction(model, svc.id);
                s.set({ model: r.model, service: svc.id, fn: r.id });
              }}
            />
          </div>
          {svc.functions.map((fn) => (
            <button
              key={fn.id}
              type="button"
              className={`ab-list__item${s.service === svc.id && s.fn === fn.id ? ' is-on' : ''}`}
              onClick={() => s.set({ service: svc.id, fn: fn.id })}
              data-testid={`ab-fn-${svc.id}-${fn.id}`}
            >
              <span className="ab-mono">{fn.name}({fn.params.map((p) => p.name).join(', ')})</span>
              <span className="ab-muted ab-mono"> → {fn.returns}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------- граф */

interface BNodeData extends Record<string, unknown> {
  kind: 'route' | 'fn' | 'entity';
  title: string;
  sub: string;
  selected: boolean;
}
type BNode = Node<BNodeData, 'b'>;

const BackendNode = memo(function BackendNode({ data }: NodeProps<BNode>) {
  return (
    <div className={`ab-bnode ab-bnode--${data.kind}${data.selected ? ' is-on' : ''}`}>
      {data.kind !== 'route' && <Handle type="target" position={Position.Left} isConnectable={false} />}
      <div className="ab-bnode__kind">{data.kind === 'route' ? 'API' : data.kind === 'fn' ? 'Service' : 'Table'}</div>
      <div className="ab-bnode__title">{data.title}</div>
      <div className="ab-bnode__sub">{data.sub}</div>
      {data.kind !== 'entity' && <Handle type="source" position={Position.Right} isConnectable={false} />}
    </div>
  );
});
const bnodeTypes = { b: BackendNode };

/** Узлы и рёбра графа связей backend (чистая функция — проверяется в тестах). */
export function backendGraph(model: AppModel, sel: { service: string | null; fn: string | null }): { nodes: BNode[]; edges: Edge[] } {
  const nodes: BNode[] = [];
  const edges: Edge[] = [];
  model.api.routes.forEach((r, i) => nodes.push({ id: `r:${r.id}`, type: 'b', position: { x: 0, y: i * 84 }, data: { kind: 'route', title: `${r.method} ${r.path}`, sub: r.handler.kind === 'crud' ? `crud · ${r.handler.op}` : 'service', selected: false } }));
  let y = 0;
  for (const svc of model.backend.services) {
    for (const fn of svc.functions) {
      nodes.push({ id: `f:${svc.id}.${fn.id}`, type: 'b', position: { x: 320, y }, data: { kind: 'fn', title: `${svc.name}.${fn.name}`, sub: `(${fn.params.map((p) => `${p.name}: ${p.type}`).join(', ')}) → ${fn.returns}`, selected: sel.service === svc.id && sel.fn === fn.id } });
      y += 84;
      for (const st of fn.logic.steps ?? []) {
        if (typeof st.entity === 'string' && model.db.entities.some((e) => e.id === st.entity)) {
          const id = `e:f:${svc.id}.${fn.id}->${st.entity}`;
          if (!edges.some((e) => e.id === id)) edges.push({ id, source: `f:${svc.id}.${fn.id}`, target: `d:${st.entity}`, label: st.op, className: 'ab-edge' });
        }
      }
    }
  }
  model.db.entities.forEach((e, i) => nodes.push({ id: `d:${e.id}`, type: 'b', position: { x: 660, y: i * 84 }, data: { kind: 'entity', title: e.table, sub: e.name, selected: false } }));
  for (const r of model.api.routes) {
    if (r.handler.kind === 'service') {
      const target = `f:${r.handler.service_id}.${r.handler.function_id}`;
      if (nodes.some((n) => n.id === target)) edges.push({ id: `e:${r.id}`, source: `r:${r.id}`, target, className: 'ab-edge' });
    } else if (r.handler.entity && nodes.some((n) => n.id === `d:${r.handler.entity}`)) {
      edges.push({ id: `e:${r.id}`, source: `r:${r.id}`, target: `d:${r.handler.entity}`, label: r.handler.op ?? '', className: 'ab-edge ab-edge--crud' });
    }
  }
  return { nodes, edges };
}

function BackendGraphInner() {
  const s = useAppBuilder();
  const g = useMemo(() => backendGraph(s.model!, { service: s.service, fn: s.fn }), [s.model, s.service, s.fn]);
  return (
    <ReactFlow
      nodes={g.nodes}
      edges={g.edges}
      nodeTypes={bnodeTypes}
      nodesDraggable={false}
      nodesConnectable={false}
      fitView
      fitViewOptions={{ padding: '10%' }}
      onNodeClick={(_, n) => {
        if (n.id.startsWith('f:')) {
          const [svc, fn] = n.id.slice(2).split('.');
          s.set({ service: svc, fn });
        } else if (n.id.startsWith('r:')) s.set({ section: 'api', route: n.id.slice(2) });
        else if (n.id.startsWith('d:')) s.set({ section: 'db', entity: n.id.slice(2), field: null });
      }}
    >
      <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
    </ReactFlow>
  );
}

export function BackendCanvas() {
  const pt = usePT();
  const s = useAppBuilder();
  const [view, setView] = useState<'graph' | 'list'>('graph');
  const model = s.model!;
  return (
    <div className="ab-canvas" data-testid="ab-backend">
      <div className="ab-canvas__bar">
        <span className="ab-muted">{pt('backend.graph')}</span>
        <SegmentedControl<'graph' | 'list'> label={pt('backend.graph')} value={view} onChange={setView} options={[{ value: 'graph', label: pt('backend.graphView') }, { value: 'list', label: pt('backend.list') }]} />
      </div>
      {view === 'graph' ? (
        <div className="ab-flow">
          <ReactFlowProvider>
            <BackendGraphInner />
          </ReactFlowProvider>
        </div>
      ) : (
        <table className="ab-table">
          <thead>
            <tr>
              <th>API</th>
              <th>{pt('api.handler')}</th>
              <th>{pt('db.entities')}</th>
            </tr>
          </thead>
          <tbody>
            {model.api.routes.map((r) => {
              const svc = model.backend.services.find((x) => x.id === r.handler.service_id);
              const fn = svc?.functions.find((f) => f.id === r.handler.function_id);
              const ents = r.handler.kind === 'crud' ? [r.handler.entity] : (fn?.logic.steps ?? []).map((st) => st.entity).filter((e): e is string => typeof e === 'string');
              return (
                <tr key={r.id}>
                  <td className="ab-mono">{r.method} {r.path}</td>
                  <td className="ab-mono">{r.handler.kind === 'crud' ? `crud.${r.handler.op}` : `${svc?.name ?? '?'}.${fn?.name ?? '?'}`}</td>
                  <td className="ab-mono">{Array.from(new Set(ents)).join(', ') || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ------------------------------------------------------- FunctionEditor */

function StepEditor({ step, index, count, onChange, onMove, onRemove }: { step: LogicStep; index: number; count: number; onChange: (s: LogicStep) => void; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  const pt = usePT();
  const { op, ...rest } = step;
  return (
    <div className="ab-step">
      <div className="ab-step__head">
        <span className="ab-mono ab-muted">{index + 1}.</span>
        <Select value={op} options={LOGIC_OPS.map((o) => ({ value: o, label: o }))} onChange={(v) => onChange({ ...rest, op: v })} aria-label={pt('backend.stepOp')} />
        <IconButton size="sm" icon={ArrowUp} label={pt('ui.moveUp')} disabled={index === 0} onClick={() => onMove(-1)} />
        <IconButton size="sm" icon={ArrowDown} label={pt('ui.moveDown')} disabled={index === count - 1} onClick={() => onMove(1)} />
        <IconButton size="sm" icon={Trash2} label={pt('actions.remove')} onClick={onRemove} />
      </div>
      <JsonEdit label={pt('backend.stepJson')} value={rest} rows={Math.min(6, Math.max(2, Object.keys(rest).length + 2))} onChange={(v) => onChange({ ...(v && typeof v === 'object' ? (v as Record<string, unknown>) : {}), op })} />
    </div>
  );
}

export function FunctionEditor() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  const svc = model.backend.services.find((x) => x.id === s.service);
  const fn = svc?.functions.find((f) => f.id === s.fn);
  if (!svc) return <div className="ab-muted ab-pad">{pt('backend.none')}</div>;
  if (!fn) {
    return (
      <div className="ab-pad ab-stack" data-testid="ab-service-editor">
        <Input label={pt('backend.serviceName')} className="ab-mono" value={svc.name} onChange={(e) => s.update((m) => updateService(m, svc.id, { name: e.target.value }))} />
        <IssueList issues={issuesFor(s.serverIssues, `backend.${svc.id}`)} />
        <div className="ab-row-actions">
          <Button size="sm" icon={Plus} onClick={() => { const r = addFunction(model, svc.id); s.set({ model: r.model, fn: r.id }); }}>
            {pt('backend.addFunction')}
          </Button>
          <Button size="sm" variant="danger" icon={Trash2} onClick={() => s.set({ model: removeService(model, svc.id), service: null })}>
            {pt('backend.removeService')}
          </Button>
        </div>
      </div>
    );
  }
  const patch = (p: Partial<ServiceFunction>) => s.update((m) => updateFunction(m, svc.id, fn.id, p));
  const steps = fn.logic.steps ?? [];
  const setSteps = (next: LogicStep[]) => patch({ logic: { ...fn.logic, steps: next } });
  const routes = routesUsingFunction(model, svc.id, fn.id);
  const returnOptions = Array.from(new Set(['json', 'text', 'int', 'float', 'bool', ...model.db.entities.map((e) => e.name), ...model.db.entities.map((e) => `list[${e.name}]`), fn.returns]));
  return (
    <div className="ab-pad ab-stack" data-testid="ab-fn-editor">
      <div className="ab-kicker">{pt('backend.signature')}</div>
      <div className="ab-code ab-mono">
        {svc.name}.{fn.name}({fn.params.map((p) => `${p.name}: ${p.type}`).join(', ')}) → {fn.returns}
      </div>
      <IssueList issues={issuesFor(s.serverIssues, `backend.${svc.id}.${fn.id}`)} />
      <Input label={pt('backend.fnName')} className="ab-mono" value={fn.name} onChange={(e) => patch({ name: e.target.value })} />
      <TextArea label={pt('backend.description')} rows={2} value={fn.description} onChange={(e) => patch({ description: e.target.value })} />
      <div className="ab-kicker">{pt('backend.params')}</div>
      {fn.params.map((p, i) => (
        <div key={i} className="ab-inline">
          <Input size="sm" className="ab-mono" value={p.name} aria-label={pt('api.paramName')} onChange={(e) => patch({ params: fn.params.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
          <Select value={p.type} options={PARAM_TYPES.map((t) => ({ value: t, label: t }))} onChange={(v) => patch({ params: fn.params.map((x, j) => (j === i ? { ...x, type: v } : x)) })} aria-label={pt('api.paramType')} />
          <IconButton size="sm" icon={Trash2} label={pt('actions.remove')} onClick={() => patch({ params: fn.params.filter((_, j) => j !== i) })} />
        </div>
      ))}
      <Button size="sm" variant="ghost" icon={Plus} onClick={() => patch({ params: [...fn.params, { name: `p${fn.params.length + 1}`, type: 'text' }] })}>
        {pt('backend.addParam')}
      </Button>
      <Field label={pt('backend.returns')}>
        <Select value={fn.returns} options={returnOptions.map((v) => ({ value: v, label: v }))} onChange={(v) => patch({ returns: v })} aria-label={pt('backend.returns')} />
      </Field>
      <div className="ab-kicker">{pt('backend.logic')}</div>
      <div className="ab-muted ab-small">{pt('backend.supported', { ops: LOGIC_OPS.join(', ') })}</div>
      {steps.map((st, i) => (
        <StepEditor
          key={i}
          step={st}
          index={i}
          count={steps.length}
          onChange={(next) => setSteps(steps.map((x, j) => (j === i ? next : x)))}
          onMove={(d) => {
            const next = [...steps];
            const [it] = next.splice(i, 1);
            next.splice(i + d, 0, it);
            setSteps(next);
          }}
          onRemove={() => setSteps(steps.filter((_, j) => j !== i))}
        />
      ))}
      <Button size="sm" variant="ghost" icon={Plus} onClick={() => setSteps([...steps, { op: 'return', value: null }])}>
        {pt('backend.addStep')}
      </Button>
      <div className="ab-muted">{routes.length ? pt('backend.usedBy', { routes: routes.map((r) => `${r.method} ${r.path}`).join(', ') }) : pt('backend.unused')}</div>
      <div className="ab-row-actions">
        <Button size="sm" variant="danger" icon={Trash2} onClick={() => s.set({ model: removeFunction(model, svc.id, fn.id), fn: null })}>
          {pt('backend.removeFunction')}
        </Button>
      </div>
    </div>
  );
}
