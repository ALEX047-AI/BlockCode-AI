/**
 * Database Designer: сущности, поля (тип, PK, FK, nullable, unique, default), ER-диаграмма
 * TableBox на React Flow с рёбрами внешних ключей, FieldInspector с переименованием во всех слоях.
 */
import { memo, useEffect, useMemo, useState } from 'react';
import { Background, BackgroundVariant, Controls, Handle, Position, ReactFlow, ReactFlowProvider, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { KeyRound, Link2, Plus, Trash2 } from 'lucide-react';
import { Button, Checkbox, Field, Icon, IconButton, Input, Select } from '../../ds';
import { FIELD_TYPES, type AppModel, type Entity } from './types';
import { addEntity, addField, fkCandidates, fkProblems, issuesFor, removeEntity, removeField, renameField, updateEntity, updateField } from './model';
import { useAppBuilder } from './store';
import { usePT } from './i18n';
import { IssueList, JsonEdit, PaneTitle } from './parts';

export function EntityList() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  return (
    <div className="ab-list" data-testid="ab-entities">
      <PaneTitle
        actions={
          <IconButton
            size="sm"
            icon={Plus}
            label={pt('db.add')}
            onClick={() => {
              const r = addEntity(model);
              s.set({ model: r.model, entity: r.id, field: null });
            }}
            data-testid="ab-entity-add"
          />
        }
      >
        {pt('db.entities')}
      </PaneTitle>
      {model.db.entities.map((e) => (
        <div key={e.id} className="ab-list__group">
          <button type="button" className={`ab-list__head ab-list__btn${s.entity === e.id && !s.field ? ' is-on' : ''}`} onClick={() => s.set({ entity: e.id, field: null })} data-testid={`ab-entity-${e.id}`}>
            <span className="ab-badge ab-badge--tbl">tbl</span> {e.table} <span className="ab-muted">· {e.name}</span>
            {issuesFor(s.serverIssues, `db.${e.id}`).length > 0 && <span className="ab-tone--err"> ●</span>}
          </button>
          {e.fields.map((f) => (
            <button key={f.name} type="button" className={`ab-list__item${s.entity === e.id && s.field === f.name ? ' is-on' : ''}`} onClick={() => s.set({ entity: e.id, field: f.name })}>
              <span className="ab-mono">{f.name}</span>
              <span className="ab-muted ab-mono">
                {' '}
                {f.type}
                {f.nullable ? '?' : ''}
                {f.primary_key ? ' PK' : ''}
                {f.foreign_key ? ' FK' : ''}
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------- ER-диаграмма */

interface TableData extends Record<string, unknown> {
  entity: Entity;
  selectedField: string | null;
  selected: boolean;
  bad: Set<string>;
}
type TableNode = Node<TableData, 'table'>;

const TableBox = memo(function TableBox({ data }: NodeProps<TableNode>) {
  const select = useAppBuilder((st) => st.set);
  const e = data.entity;
  return (
    <div className={`ab-tablebox${data.selected ? ' is-on' : ''}`} data-testid={`ab-tablebox-${e.id}`}>
      <div className="ab-tablebox__head">
        <span className="ab-mono">{e.table}</span>
        <span className="ab-muted">{e.name}</span>
      </div>
      {e.fields.map((f) => (
        <div
          key={f.name}
          className={`ab-tablebox__row${data.selectedField === f.name && data.selected ? ' is-on' : ''}${data.bad.has(f.name) ? ' is-bad' : ''}`}
          onClick={(ev) => {
            ev.stopPropagation();
            select({ entity: e.id, field: f.name });
          }}
        >
          <Handle type="target" position={Position.Left} id={`in:${f.name}`} isConnectable={false} className="ab-th" />
          <span className="ab-tablebox__key">{f.primary_key ? <Icon icon={KeyRound} size={12} label="PK" /> : f.foreign_key ? <Icon icon={Link2} size={12} label="FK" /> : null}</span>
          <span className="ab-mono ab-tablebox__name">{f.name}</span>
          <span className="ab-mono ab-muted">
            {f.type}
            {f.nullable ? '?' : ''}
            {f.unique ? ' U' : ''}
          </span>
          <Handle type="source" position={Position.Right} id={`out:${f.name}`} isConnectable={false} className="ab-th" />
        </div>
      ))}
    </div>
  );
});
const erTypes = { table: TableBox };

/** Узлы и рёбра ER-диаграммы (чистая функция — проверяется в тестах). */
export function erGraph(model: AppModel, sel: { entity: string | null; field: string | null }): { nodes: TableNode[]; edges: Edge[] } {
  const problems = fkProblems(model);
  const nodes: TableNode[] = model.db.entities.map((e, i) => ({
    id: e.id,
    type: 'table',
    position: { x: (i % 3) * 300, y: Math.floor(i / 3) * 260 },
    data: { entity: e, selected: sel.entity === e.id, selectedField: sel.field, bad: new Set(problems.filter((p) => p.entity === e.id).map((p) => p.field)) },
  }));
  const edges: Edge[] = [];
  for (const e of model.db.entities) {
    for (const f of e.fields) {
      if (!f.foreign_key || !model.db.entities.some((x) => x.id === f.foreign_key!.entity)) continue;
      const bad = problems.some((p) => p.entity === e.id && p.field === f.name);
      edges.push({
        id: `fk:${e.id}.${f.name}`,
        source: e.id,
        sourceHandle: `out:${f.name}`,
        target: f.foreign_key.entity,
        targetHandle: `in:${f.foreign_key.field}`,
        label: 'N : 1',
        className: `ab-edge${bad ? ' ab-edge--bad' : ''}`,
      });
    }
  }
  return { nodes, edges };
}

function ErInner() {
  const s = useAppBuilder();
  const g = useMemo(() => erGraph(s.model!, { entity: s.entity, field: s.field }), [s.model, s.entity, s.field]);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const nodes = g.nodes.map((n) => (positions[n.id] ? { ...n, position: positions[n.id] } : n));
  return (
    <ReactFlow
      nodes={nodes}
      edges={g.edges}
      nodeTypes={erTypes}
      nodesConnectable={false}
      fitView
      fitViewOptions={{ padding: '12%' }}
      onNodesChange={(changes) => {
        for (const c of changes.toArray()) if (c.type === 'position' && c.position) setPositions((p) => ({ ...p, [c.id]: c.position! }));
      }}
      onNodeClick={(_, n) => s.set({ entity: n.id })}
    >
      <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export function DbCanvas() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  return (
    <div className="ab-canvas" data-testid="ab-db">
      <div className="ab-canvas__bar">
        <Button
          size="sm"
          icon={Plus}
          onClick={() => {
            const r = addEntity(model);
            s.set({ model: r.model, entity: r.id, field: null });
          }}
        >
          {pt('db.add')}
        </Button>
        <span className="ab-muted">{pt('db.er')} · SQLite</span>
      </div>
      <div className="ab-flow">
        <ReactFlowProvider>
          <ErInner />
        </ReactFlowProvider>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- FieldInspector */

function usages(model: AppModel, entityId: string): string[] {
  const out: string[] = [];
  for (const r of model.api.routes) if (r.handler.kind === 'crud' && r.handler.entity === entityId) out.push(`${r.method} ${r.path}`);
  for (const svc of model.backend.services) for (const fn of svc.functions) if ((fn.logic.steps ?? []).some((st) => st.entity === entityId)) out.push(`${svc.name}.${fn.name}`);
  return out;
}

export function FieldInspector() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  const ent = model.db.entities.find((e) => e.id === s.entity);
  const field = ent?.fields.find((f) => f.name === s.field);
  const [nameDraft, setNameDraft] = useState(field?.name ?? '');
  useEffect(() => setNameDraft(field?.name ?? ''), [field?.name]);
  if (!ent) return <div className="ab-muted ab-pad">{pt('db.none')}</div>;
  const refs = usages(model, ent.id);
  const fieldIssues = field ? issuesFor(s.serverIssues, `db.${ent.id}.${field.name}`) : [];
  const localFk = field ? fkProblems(model).filter((p) => p.entity === ent.id && p.field === field.name) : [];
  return (
    <div className="ab-pad ab-stack" data-testid="ab-field-inspector">
      <div className="ab-kicker">{pt('db.table')}</div>
      <div className="ab-inline">
        <Input label={pt('db.entityName')} className="ab-mono" value={ent.name} onChange={(e) => s.update((m) => updateEntity(m, ent.id, { name: e.target.value }))} />
        <Input label={pt('db.table')} className="ab-mono" value={ent.table} onChange={(e) => s.update((m) => updateEntity(m, ent.id, { table: e.target.value }))} />
      </div>
      <IssueList issues={issuesFor(s.serverIssues, `db.${ent.id}`).filter((i) => i.ref === `db.${ent.id}`)} />
      {refs.length > 0 && <div className="ab-muted">{pt('db.usedBy', { refs: refs.join(', ') })}</div>}
      <Button
        size="sm"
        variant="ghost"
        icon={Plus}
        onClick={() => {
          const r = addField(model, ent.id);
          s.set({ model: r.model, field: r.name });
        }}
        data-testid="ab-field-add"
      >
        {pt('db.addField')}
      </Button>
      {field && (
        <>
          <div className="ab-kicker">
            {pt('db.field')} · {ent.table}.{field.name}
          </div>
          <IssueList issues={[...fieldIssues, ...localFk.filter((p) => !fieldIssues.some((i) => i.code === p.code)).map((p) => ({ level: 'error' as const, code: p.code, message: p.message }))]} />
          <div className="ab-inline">
            <Input label={pt('db.name')} className="ab-mono" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} data-testid="ab-field-name" />
            <Button
              size="sm"
              disabled={nameDraft === field.name}
              onClick={() => {
                const r = renameField(model, ent.id, field.name, nameDraft);
                if (r.ok) s.set({ model: r.model, field: nameDraft });
                else setNameDraft(field.name);
              }}
              title={pt('db.renameHint')}
              data-testid="ab-field-rename"
            >
              {pt('db.rename')}
            </Button>
          </div>
          <Field label={pt('db.type')}>
            <Select value={field.type} options={FIELD_TYPES.map((t) => ({ value: t, label: t }))} onChange={(v) => s.update((m) => updateField(m, ent.id, field.name, { type: v }))} aria-label={pt('db.type')} id="ab-field-type" />
          </Field>
          <div className="ab-inline">
            <Checkbox checked={field.primary_key} onChange={(v) => s.update((m) => updateField(m, ent.id, field.name, { primary_key: v }))} label={pt('db.pk')} />
            <Checkbox checked={field.nullable} disabled={field.primary_key} onChange={(v) => s.update((m) => updateField(m, ent.id, field.name, { nullable: v }))} label={pt('db.nullable')} />
            <Checkbox checked={field.unique} onChange={(v) => s.update((m) => updateField(m, ent.id, field.name, { unique: v }))} label={pt('db.unique')} />
          </div>
          <Field label={pt('db.fk')}>
            <Select
              value={field.foreign_key ? `${field.foreign_key.entity}.${field.foreign_key.field}` : ''}
              options={[
                { value: '', label: pt('db.fkNone') },
                ...fkCandidates(model, field.type)
                  .filter((c) => c.entity !== ent.id || c.field !== field.name)
                  .map((c) => ({ value: `${c.entity}.${c.field}`, label: c.label })),
                ...(field.foreign_key && !fkCandidates(model, field.type).some((c) => c.entity === field.foreign_key!.entity && c.field === field.foreign_key!.field)
                  ? [{ value: `${field.foreign_key.entity}.${field.foreign_key.field}`, label: `${field.foreign_key.entity}.${field.foreign_key.field} (!)` }]
                  : []),
              ]}
              onChange={(v) => {
                const [entity, f] = v.split('.');
                s.update((m) => updateField(m, ent.id, field.name, { foreign_key: v ? { entity, field: f } : null }));
              }}
              aria-label={pt('db.fk')}
            />
          </Field>
          <JsonEdit label={pt('db.default')} value={field.default ?? undefined} rows={2} onChange={(v) => s.update((m) => updateField(m, ent.id, field.name, { default: v }))} />
          <div className="ab-row-actions">
            <Button size="sm" variant="danger" icon={Trash2} onClick={() => s.set({ model: removeField(model, ent.id, field.name), field: null })}>
              {pt('db.removeField')}
            </Button>
          </div>
        </>
      )}
      {!field && (
        <div className="ab-row-actions">
          <Button size="sm" variant="danger" icon={Trash2} onClick={() => s.set({ model: removeEntity(model, ent.id), entity: null })}>
            {pt('db.removeEntity')}
          </Button>
        </div>
      )}
    </div>
  );
}
