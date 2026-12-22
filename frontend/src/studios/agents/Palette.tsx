/** NodePalette (14 типов узлов по группам) и список workflows проекта. */
import { useMemo, useState, type DragEvent } from 'react';
import { FilePlus, FileUp, Sparkles, Trash2, Workflow as WorkflowIcon } from 'lucide-react';
import { Button, EmptyState, IconButton, Input, SkeletonRows } from '../../ds';
import type { NodeTypeSpec, Workflow } from './types';
import { PALETTE_GROUPS, categoryColor } from './model';
import { typeLabel, useAT } from './i18n';

export const DND_MIME = 'application/x-bc-node-type';

export function NodePalette({
  specs,
  loading,
  error,
  aiReady,
  onAdd,
  disabled,
}: {
  specs: NodeTypeSpec[];
  loading: boolean;
  error: string | null;
  aiReady: boolean;
  onAdd: (type: string) => void;
  disabled?: boolean;
}) {
  const at = useAT();
  const [q, setQ] = useState('');
  const byType = useMemo(() => Object.fromEntries(specs.map((s) => [s.type, s])), [specs]);
  const query = q.trim().toLowerCase();
  const groups = PALETTE_GROUPS.map((g) => ({
    ...g,
    items: g.types
      .map((t) => byType[t])
      .filter((s): s is NodeTypeSpec => !!s)
      .filter((s) => !query || s.type.toLowerCase().includes(query) || s.title.toLowerCase().includes(query) || typeLabel(at, s.type).toLowerCase().includes(query)),
  }));
  // Типы, которых нет в группах (на случай расширения backend), — в конец «Логики».
  const known = new Set(PALETTE_GROUPS.flatMap((g) => g.types));
  const extra = specs.filter((s) => !known.has(s.type));
  if (extra.length) groups[2].items.push(...extra);

  const onDragStart = (e: DragEvent<HTMLButtonElement>, type: string) => {
    e.dataTransfer.setData(DND_MIME, type);
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <div className="ag-palette" data-testid="ag-palette">
      <div className="ag-pane-title">{at('palette.title')}</div>
      <div className="ag-palette__search">
        <Input size="sm" search value={q} onChange={(e) => setQ(e.target.value)} placeholder={at('palette.search')} aria-label={at('palette.search')} />
      </div>
      {loading && <SkeletonRows rows={8} />}
      {error && <div className="ag-muted ag-pad">{at('palette.failed')}: {error}</div>}
      {groups.map((g) =>
        g.items.length ? (
          <div key={g.id} className="ag-palette__group">
            <div className="ag-kicker">{at(`palette.groups.${g.id}`)}</div>
            {g.items.map((s) => (
              <button
                key={s.type}
                type="button"
                className="ag-palette__item"
                draggable={!disabled}
                disabled={disabled}
                onDragStart={(e) => onDragStart(e, s.type)}
                onClick={() => onAdd(s.type)}
                title={`${s.description}\n${at('palette.addHint')}`}
                data-testid={`ag-palette-${s.type}`}
              >
                <span className="ag-palette__swatch" style={{ background: categoryColor(s.category) }} />
                <span className="ag-palette__name">{typeLabel(at, s.type)}</span>
                {s.requires.includes('llm') && !aiReady && <span className="ag-palette__req ag-tone--warn">{at('palette.needsAi')}</span>}
              </button>
            ))}
          </div>
        ) : null,
      )}
    </div>
  );
}

export function WorkflowList({
  workflows,
  loading,
  activeId,
  dirtyId,
  onOpen,
  onCreate,
  onImport,
  onDemos,
  onDelete,
  demosBusy,
}: {
  workflows: Workflow[];
  loading: boolean;
  activeId: string | null;
  dirtyId: string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onImport: () => void;
  onDemos: () => void;
  onDelete: (wf: Workflow) => void;
  demosBusy: boolean;
}) {
  const at = useAT();
  const hasDemos = workflows.some((w) => w.id === 'calc_assistant' || w.id === 'wf_text_analysis');
  return (
    <div className="ag-wflist" data-testid="ag-wflist">
      <div className="ag-pane-title">
        <span>{at('list.title')}</span>
        <span className="ag-pane-title__actions">
          <IconButton size="sm" variant="ghost" icon={FilePlus} label={at('list.create')} onClick={onCreate} />
          <IconButton size="sm" variant="ghost" icon={FileUp} label={at('list.import')} onClick={onImport} />
        </span>
      </div>
      {loading && <SkeletonRows rows={4} />}
      {!loading && workflows.length === 0 && (
        <EmptyState
          icon={WorkflowIcon}
          title={at('list.empty')}
          actions={
            <Button size="sm" icon={Sparkles} onClick={onDemos} loading={demosBusy} data-testid="ag-add-demos">
              {at('list.addDemos')}
            </Button>
          }
        />
      )}
      <ul className="ag-wflist__items" role="listbox" aria-label={at('list.title')}>
        {workflows.map((w) => (
          <li key={w.id} role="option" aria-selected={w.id === activeId} className={`ag-wflist__item${w.id === activeId ? ' is-on' : ''}`}>
            <button type="button" className="ag-wflist__open" onClick={() => onOpen(w.id)} data-testid={`ag-wf-${w.id}`}>
              <span className="ag-wflist__name">
                {w.name}
                {w.id === dirtyId && <span className="ag-dirty" aria-label="*">*</span>}
              </span>
              <span className="ag-wflist__meta">{at('list.nodes', { count: w.nodes.length })} · v{w.version}</span>
            </button>
            <IconButton size="sm" variant="ghost" icon={Trash2} label={at('list.delete')} onClick={() => onDelete(w)} />
          </li>
        ))}
      </ul>
      {!loading && workflows.length > 0 && !hasDemos && (
        <div className="ag-pad">
          <Button size="sm" variant="ghost" icon={Sparkles} onClick={onDemos} loading={demosBusy} data-testid="ag-add-demos">
            {at('list.addDemos')}
          </Button>
        </div>
      )}
    </div>
  );
}
