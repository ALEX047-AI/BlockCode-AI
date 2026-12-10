/**
 * UI Designer: палитра 13 компонентов, ElementTree (вложенность, перетаскивание, ↑↓, удаление),
 * UiCanvas с DeviceSwitch desktop/tablet/mobile, PropsInspector (свойства/стили/события/адаптив).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Box,
  CheckSquare,
  Heading as HeadingIcon,
  Image as ImageIcon,
  LayoutPanelTop,
  ListChecks,
  MousePointerClick,
  Navigation as NavIcon,
  Plus,
  RectangleHorizontal,
  Table as TableIcon,
  TextCursorInput,
  Trash2,
  Type,
  FileInput,
  type LucideIcon,
} from 'lucide-react';
import { Button, Checkbox, Field, Icon, IconButton, Input, NumberInput, SegmentedControl, Select, Tabs } from '../../ds';
import { toast } from '../../state/notifications';
import type { AppModel, Device, UiEvent, UiNode } from './types';
import { UI_TYPES } from './types';
import {
  DEVICE_WIDTH,
  addPage,
  addUiNode,
  allUiNodes,
  eventChain,
  findNode,
  findParent,
  isContainer,
  issuesFor,
  moveUiNode,
  newUiNode,
  pageOfNode,
  removeUiNode,
  renameUiNode,
  setEvent,
  shiftUiNode,
  updateUiNode,
  type TreeResult,
} from './model';
import { useAppBuilder } from './store';
import { usePT, type PT } from './i18n';
import { IssueList, JsonEdit, KeyValueEditor, LinesField, PaneTitle } from './parts';

export const UI_TYPE_MIME = 'application/x-bc-ui-type';
export const UI_NODE_MIME = 'application/x-bc-ui-node';

export const UI_ICON: Record<string, LucideIcon> = {
  Container: Box,
  Text: Type,
  Heading: HeadingIcon,
  Button: MousePointerClick,
  Input: TextCursorInput,
  Textarea: FileInput,
  Select: ListChecks,
  Checkbox: CheckSquare,
  Image: ImageIcon,
  Card: RectangleHorizontal,
  Table: TableIcon,
  Form: LayoutPanelTop,
  Navigation: NavIcon,
};

const GROUPS: { id: 'layout' | 'input' | 'data'; types: string[] }[] = [
  { id: 'layout', types: ['Container', 'Card', 'Form', 'Navigation'] },
  { id: 'input', types: ['Input', 'Textarea', 'Select', 'Checkbox', 'Button'] },
  { id: 'data', types: ['Heading', 'Text', 'Table', 'Image'] },
];

function reportTree(res: TreeResult, pt: PT, type?: string): boolean {
  if (res.ok) return true;
  if (res.reason !== 'notFound') toast.warn(pt(`ui.${res.reason}`, { type: type ?? '' }));
  return false;
}

/** Контейнер, в который добавлять новый элемент: выделенный контейнер, его родитель или корень страницы. */
export function insertionTarget(model: AppModel, pageId: string | null, selected: string | null): string | null {
  const page = model.ui.pages.find((p) => p.id === pageId) ?? model.ui.pages[0];
  if (!page) return null;
  if (selected) {
    const node = findNode(page.root, selected);
    if (node && isContainer(node.type)) return node.id;
    const parent = node ? findParent(page.root, selected) : null;
    if (parent) return parent.parent.id;
  }
  return page.root.id;
}

/* ------------------------------------------------------------- палитра */

export function UiPalette() {
  const pt = usePT();
  const s = useAppBuilder();
  const add = (type: string) => {
    const m = s.model;
    if (!m) return;
    const target = insertionTarget(m, s.page, s.selectedNode);
    if (!target) return;
    const node = newUiNode(m, type);
    const res = addUiNode(m, target, node);
    if (reportTree(res, pt, type)) s.set({ model: res.model, selectedNode: node.id });
  };
  return (
    <div className="ab-palette" data-testid="ab-ui-palette">
      <PaneTitle>{pt('ui.palette')}</PaneTitle>
      {GROUPS.map((g) => (
        <div key={g.id} className="ab-palette__group">
          <div className="ab-kicker">{pt(`ui.groups.${g.id}`)}</div>
          <div className="ab-palette__grid">
            {g.types.map((type) => (
              <button
                key={type}
                type="button"
                className="ab-palette__item"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(UI_TYPE_MIME, type);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => add(type)}
                title={pt('ui.dropHint')}
                data-testid={`ab-palette-${type}`}
              >
                <Icon icon={UI_ICON[type]} size={14} />
                <span>{type}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="ab-muted ab-pad ab-small">{UI_TYPES.length} · {pt('ui.dropHint')}</div>
    </div>
  );
}

/* ------------------------------------------------------- ElementTree */

type DropPos = 'before' | 'after' | 'inside';

function dropPosition(e: DragEvent<HTMLElement>, container: boolean): DropPos {
  const r = e.currentTarget.getBoundingClientRect();
  const y = (e.clientY - r.top) / Math.max(1, r.height);
  if (container && y > 0.25 && y < 0.75) return 'inside';
  return y < 0.5 ? 'before' : 'after';
}

/** Применить перетаскивание (нового типа или существующего узла) относительно строки дерева. */
export function applyTreeDrop(model: AppModel, rowId: string, pos: DropPos, payload: { type?: string; nodeId?: string }): { res: TreeResult; newId?: string } {
  const page = pageOfNode(model, rowId);
  if (!page) return { res: { ok: false, reason: 'notFound', model } };
  let parentId: string;
  let index: number | undefined;
  if (pos === 'inside') parentId = rowId;
  else {
    const info = findParent(page.root, rowId);
    if (!info) {
      parentId = rowId; // корень: вставка внутрь
    } else {
      parentId = info.parent.id;
      index = pos === 'before' ? info.index : info.index + 1;
    }
  }
  if (payload.type) {
    const node = newUiNode(model, payload.type);
    return { res: addUiNode(model, parentId, node, index), newId: node.id };
  }
  if (payload.nodeId) return { res: moveUiNode(model, payload.nodeId, parentId, index) };
  return { res: { ok: false, reason: 'notFound', model } };
}

function TreeRow({ node, depth, model }: { node: UiNode; depth: number; model: AppModel }) {
  const pt = usePT();
  const s = useAppBuilder();
  const [over, setOver] = useState<DropPos | null>(null);
  const sel = s.selectedNode === node.id;
  const issues = issuesFor(s.serverIssues, `ui.${node.id}`);
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const pos = dropPosition(e, isContainer(node.type));
    setOver(null);
    const type = e.dataTransfer.getData(UI_TYPE_MIME) || undefined;
    const nodeId = e.dataTransfer.getData(UI_NODE_MIME) || undefined;
    if (nodeId === node.id) return;
    const { res, newId } = applyTreeDrop(model, node.id, pos, { type, nodeId });
    if (reportTree(res, pt, node.type)) s.set({ model: res.model, selectedNode: newId ?? nodeId ?? s.selectedNode });
  };
  return (
    <>
      <div
        className={`ab-tree__row${sel ? ' is-on' : ''}${over ? ` is-drop-${over}` : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        role="treeitem"
        aria-selected={sel}
        aria-level={depth + 1}
        tabIndex={sel ? 0 : -1}
        draggable={depth > 0}
        data-testid={`ab-tree-${node.id}`}
        onClick={() => s.set({ selectedNode: node.id })}
        onKeyDown={(e) => {
          if (e.key === 'Delete' && depth > 0) {
            const res = removeUiNode(model, node.id);
            if (reportTree(res, pt)) s.set({ model: res.model, selectedNode: null });
          }
        }}
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.setData(UI_NODE_MIME, node.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(dropPosition(e, isContainer(node.type)));
        }}
        onDragLeave={() => setOver(null)}
        onDrop={onDrop}
      >
        <Icon icon={UI_ICON[node.type] ?? Box} size={14} />
        <span className="ab-tree__name">{node.id}</span>
        {node.events.on_click && <span className="ab-tree__ev" title="on_click">⚡</span>}
        {issues.length > 0 && <span className="ab-tone--err" title={issues[0].message}>●</span>}
        {sel && depth > 0 && (
          <span className="ab-tree__actions">
            <IconButton size="sm" icon={ArrowUp} label={pt('ui.moveUp')} onClick={(e) => { e.stopPropagation(); const r = shiftUiNode(model, node.id, -1); if (reportTree(r, pt)) s.set({ model: r.model }); }} />
            <IconButton size="sm" icon={ArrowDown} label={pt('ui.moveDown')} onClick={(e) => { e.stopPropagation(); const r = shiftUiNode(model, node.id, 1); if (reportTree(r, pt)) s.set({ model: r.model }); }} />
            <IconButton size="sm" icon={Trash2} label={pt('ui.remove')} data-testid="ab-tree-delete" onClick={(e) => { e.stopPropagation(); const r = removeUiNode(model, node.id); if (reportTree(r, pt)) s.set({ model: r.model, selectedNode: null }); }} />
          </span>
        )}
      </div>
      {node.children.map((c) => (
        <TreeRow key={c.id} node={c} depth={depth + 1} model={model} />
      ))}
    </>
  );
}

export function ElementTree() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model;
  if (!model) return null;
  const page = model.ui.pages.find((p) => p.id === s.page) ?? model.ui.pages[0];
  return (
    <div className="ab-tree" data-testid="ab-element-tree">
      <PaneTitle
        actions={
          <IconButton
            size="sm"
            icon={Plus}
            label={pt('ui.addPage')}
            onClick={() => {
              const next = addPage(model);
              s.set({ model: next, page: next.ui.pages[next.ui.pages.length - 1].id });
            }}
          />
        }
      >
        {pt('ui.tree')}
      </PaneTitle>
      {model.ui.pages.length > 1 && (
        <div className="ab-pad-x">
          <Select value={page?.id ?? null} options={model.ui.pages.map((p) => ({ value: p.id, label: `${p.name} (${p.route})` }))} onChange={(v) => s.set({ page: v, selectedNode: null })} aria-label={pt('ui.page')} />
        </div>
      )}
      <div role="tree" aria-label={pt('ui.tree')} className="ab-tree__body">
        {page && <TreeRow node={page.root} depth={0} model={model} />}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- холст */

const STYLE_KEY = (k: string) => k.replace(/[_-]([a-z])/g, (_, c: string) => c.toUpperCase());

function cssOf(node: UiNode, device: Device): CSSProperties {
  const out: Record<string, unknown> = {};
  const apply = (src: Record<string, unknown> | undefined) => {
    for (const [k, v] of Object.entries(src ?? {})) if (typeof v === 'string' || typeof v === 'number') out[STYLE_KEY(k)] = v;
  };
  apply(node.style);
  // адаптив: tablet применяется и к mobile (как max-width в генераторе)
  if (device === 'tablet' || device === 'mobile') apply(node.responsive.tablet);
  if (device === 'mobile') apply(node.responsive.mobile);
  if (device === 'desktop') apply(node.responsive.desktop);
  return out as CSSProperties;
}

function UiElement({ node, model, device, onDropInto }: { node: UiNode; model: AppModel; device: Device; onDropInto: (target: string, e: DragEvent<HTMLElement>) => void }) {
  const selected = useAppBuilder((st) => st.selectedNode === node.id);
  const highlight = useAppBuilder((st) => st.highlight === node.id);
  const select = useAppBuilder((st) => st.set);
  const [over, setOver] = useState(false);
  const p = node.props;
  const children = node.children.map((c) => <UiElement key={c.id} node={c} model={model} device={device} onDropInto={onDropInto} />);
  const container = isContainer(node.type);
  let body: ReactNode;
  switch (node.type) {
    case 'Container':
      body = <div className={`ab-c-container ab-c-${p.direction === 'row' ? 'row' : 'col'}`}>{children}</div>;
      break;
    case 'Card':
      body = (
        <section className="ab-c-card">
          {p.title ? <h3 className="ab-c-card__title">{String(p.title)}</h3> : null}
          {children}
        </section>
      );
      break;
    case 'Form':
      body = <div className="ab-c-form">{children}</div>;
      break;
    case 'Heading': {
      const level = typeof p.level === 'number' && p.level >= 1 && p.level <= 6 ? p.level : 1;
      body = <div className={`ab-c-h ab-c-h${level}`}>{String(p.text ?? '')}</div>;
      break;
    }
    case 'Text':
      body = <p className={`ab-c-text${p.role === 'error' ? ' ab-c-text--error' : ''}`}>{String(p.text ?? '') || (p.role === 'error' ? 'Ошибка…' : ' ')}</p>;
      break;
    case 'Button':
      body = <span className={`ab-c-btn${p.variant === 'secondary' ? ' ab-c-btn--sec' : ''}`}>{String(p.text ?? p.label ?? 'Кнопка')}</span>;
      break;
    case 'Input':
    case 'Textarea':
    case 'Select':
      body = (
        <label className="ab-c-field">
          {p.label ? <span className="ab-c-label">{String(p.label)}</span> : null}
          <span className={`ab-c-input${node.type === 'Textarea' ? ' ab-c-input--area' : ''}`}>
            {node.type === 'Select' ? (Array.isArray(p.options) ? String((p.options as unknown[])[0] ?? '') : '') + ' ▾' : String(p.placeholder ?? '')}
          </span>
        </label>
      );
      break;
    case 'Checkbox':
      body = (
        <label className="ab-c-check">
          <span className={`ab-c-box${p.checked ? ' is-on' : ''}`} /> {String(p.label ?? '')}
        </label>
      );
      break;
    case 'Image':
      body = typeof p.src === 'string' && /^(https:|data:image\/)/.test(p.src) ? <img className="ab-c-img" src={p.src} alt={String(p.alt ?? '')} /> : <div className="ab-c-img ab-c-img--empty">{String(p.alt || 'Image')}</div>;
      break;
    case 'Table': {
      const cols = Array.isArray(p.columns) ? (p.columns as unknown[]).map((c) => (c && typeof c === 'object' ? String((c as { label?: string; field?: string }).label ?? (c as { field?: string }).field) : String(c))) : [];
      body = (
        <table className="ab-c-table">
          <thead>
            <tr>{cols.map((c, i) => <th key={i}>{c}</th>)}</tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={Math.max(1, cols.length)}>{String(p.empty_text ?? 'Нет данных')}</td>
            </tr>
          </tbody>
        </table>
      );
      break;
    }
    case 'Navigation':
      body = (
        <nav className="ab-c-nav">
          {model.ui.pages.map((pg) => (
            <span key={pg.id}>{pg.name}</span>
          ))}
        </nav>
      );
      break;
    default:
      body = <div className="ab-muted">{node.type}</div>;
  }
  return (
    <div
      className={`ab-el${selected ? ' is-selected' : ''}${highlight ? ' is-revealed' : ''}${over ? ' is-over' : ''}${container ? ' ab-el--container' : ''}`}
      style={cssOf(node, device)}
      data-ui-id={node.id}
      data-testid={`ab-el-${node.id}`}
      onClick={(e) => {
        e.stopPropagation();
        select({ selectedNode: node.id });
      }}
      onDragOver={
        container
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              setOver(true);
            }
          : undefined
      }
      onDragLeave={container ? () => setOver(false) : undefined}
      onDrop={
        container
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              setOver(false);
              onDropInto(node.id, e);
            }
          : undefined
      }
    >
      {selected && <span className="ab-el__tag">{node.id} · {node.type}</span>}
      {body}
    </div>
  );
}

export function DeviceSwitch() {
  const pt = usePT();
  const device = useAppBuilder((st) => st.device);
  const set = useAppBuilder((st) => st.set);
  return (
    <SegmentedControl<Device>
      label="Device"
      value={device}
      onChange={(v) => set({ device: v })}
      options={(['desktop', 'tablet', 'mobile'] as Device[]).map((d) => ({ value: d, label: pt(`ui.device.${d}`) }))}
    />
  );
}

/** Масштаб кадра устройства под доступную ширину. */
export function useFitScale(width: number): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScale(Math.min(1, Math.max(0.2, (el.clientWidth - 32) / width)));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  return [ref, scale];
}

export function UiCanvas() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  const page = model.ui.pages.find((p) => p.id === s.page) ?? model.ui.pages[0];
  const width = DEVICE_WIDTH[s.device];
  const [wrapRef, scale] = useFitScale(width);
  const onDropInto = (target: string, e: DragEvent<HTMLElement>) => {
    const type = e.dataTransfer.getData(UI_TYPE_MIME);
    const nodeId = e.dataTransfer.getData(UI_NODE_MIME);
    if (type) {
      const node = newUiNode(model, type);
      const res = addUiNode(model, target, node);
      if (reportTree(res, pt, type)) s.set({ model: res.model, selectedNode: node.id });
    } else if (nodeId && nodeId !== target) {
      const res = moveUiNode(model, nodeId, target);
      if (reportTree(res, pt)) s.set({ model: res.model });
    }
  };
  const sel = s.selectedNode ? allUiNodes(model).find((x) => x.node.id === s.selectedNode)?.node : null;
  return (
    <div className="ab-canvas" data-testid="ab-ui-canvas">
      <div className="ab-canvas__bar">
        <DeviceSwitch />
        <span className="ab-muted ab-mono">{Math.round(scale * 100)} %</span>
        {sel && <span className="ab-muted ab-mono">{pt('ui.size', { id: sel.id, type: sel.type })}</span>}
      </div>
      <div className="ab-canvas__wrap" ref={wrapRef} onClick={() => s.set({ selectedNode: null })}>
        <div className="ab-device" style={{ width, transform: `scale(${scale})` }} data-device={s.device}>
          {page ? <UiElement node={page.root} model={model} device={s.device} onDropInto={onDropInto} /> : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------- PropsInspector */

function PropsTab({ node, model }: { node: UiNode; model: AppModel }) {
  const pt = usePT();
  const update = useAppBuilder((st) => st.update);
  const setStore = useAppBuilder((st) => st.set);
  const p = node.props;
  const setProp = (k: string, v: unknown) => update((m) => updateUiNode(m, node.id, { props: { ...node.props, [k]: v } }));
  const [idDraft, setIdDraft] = useState(node.id);
  useEffect(() => setIdDraft(node.id), [node.id]);
  const str = (k: string, label: string) => <Input label={label} sans value={String(p[k] ?? '')} onChange={(e) => setProp(k, e.target.value)} data-testid={`ab-prop-${k}`} />;
  return (
    <div className="ab-stack">
      <Input
        label={pt('props.id')}
        className="ab-mono"
        value={idDraft}
        onChange={(e) => setIdDraft(e.target.value)}
        onBlur={() => {
          if (idDraft === node.id) return;
          const r = renameUiNode(model, node.id, idDraft);
          if (r.ok) setStore({ model: r.model, selectedNode: idDraft });
          else setIdDraft(node.id);
        }}
      />
      <div className="ab-muted ab-mono">{pt('props.type')}: {node.type}</div>
      {(node.type === 'Text' || node.type === 'Heading' || node.type === 'Button') && str('text', pt('props.text'))}
      {node.type === 'Heading' && <NumberInput label={pt('props.level')} value={typeof p.level === 'number' ? p.level : 1} min={1} max={6} onChange={(v) => setProp('level', v ?? 1)} />}
      {node.type === 'Button' && (
        <Field label={pt('props.variant')}>
          <Select value={String(p.variant ?? 'primary')} options={[{ value: 'primary', label: 'primary' }, { value: 'secondary', label: 'secondary' }]} onChange={(v) => setProp('variant', v)} aria-label={pt('props.variant')} />
        </Field>
      )}
      {node.type === 'Text' && (
        <Field label={pt('props.role')}>
          <Select value={p.role === 'error' ? 'error' : ''} options={[{ value: '', label: pt('props.roleNone') }, { value: 'error', label: pt('props.roleError') }]} onChange={(v) => setProp('role', v || undefined)} aria-label={pt('props.role')} />
        </Field>
      )}
      {['Input', 'Textarea', 'Select', 'Checkbox'].includes(node.type) && (
        <>
          {str('label', pt('props.label'))}
          {str('name', pt('props.name'))}
        </>
      )}
      {(node.type === 'Input' || node.type === 'Textarea') && str('placeholder', pt('props.placeholder'))}
      {node.type === 'Input' && (
        <Field label={pt('props.inputType')}>
          <Select value={String(p.input_type ?? 'text')} options={['text', 'number', 'email', 'password', 'search', 'tel', 'url', 'date'].map((v) => ({ value: v, label: v }))} onChange={(v) => setProp('input_type', v)} aria-label={pt('props.inputType')} />
        </Field>
      )}
      {node.type === 'Textarea' && <NumberInput label={pt('props.rows')} value={typeof p.rows === 'number' ? p.rows : 3} min={1} max={50} onChange={(v) => setProp('rows', v ?? 3)} />}
      {node.type === 'Select' && <LinesField label={pt('props.options')} value={Array.isArray(p.options) ? (p.options as unknown[]).map((o) => (o && typeof o === 'object' ? String((o as { value?: string }).value) : String(o))) : []} onChange={(v) => setProp('options', v)} />}
      {node.type === 'Checkbox' && <Checkbox checked={!!p.checked} onChange={(v) => setProp('checked', v)} label={pt('props.checked')} />}
      {node.type === 'Image' && (
        <>
          {str('src', pt('props.src'))}
          {str('alt', pt('props.alt'))}
        </>
      )}
      {node.type === 'Card' && str('title', pt('props.title'))}
      {node.type === 'Container' && (
        <Field label={pt('props.direction')}>
          <Select value={p.direction === 'row' ? 'row' : 'column'} options={[{ value: 'column', label: 'column' }, { value: 'row', label: 'row' }]} onChange={(v) => setProp('direction', v)} aria-label={pt('props.direction')} />
        </Field>
      )}
      {node.type === 'Table' && (
        <>
          <LinesField
            label={pt('props.columns')}
            value={Array.isArray(p.columns) ? (p.columns as unknown[]).map((c) => (c && typeof c === 'object' ? `${(c as { field?: string }).field}:${(c as { label?: string }).label ?? ''}` : String(c))) : []}
            onChange={(lines) => setProp('columns', lines.map((l) => { const [field, ...rest] = l.split(':'); return { field: field.trim(), label: (rest.join(':') || field).trim() }; }))}
            testId="ab-prop-columns"
          />
          {str('empty_text', pt('props.emptyText'))}
        </>
      )}
      {node.type === 'Navigation' && <JsonEdit label={pt('props.links')} value={p.links} onChange={(v) => setProp('links', v)} />}
    </div>
  );
}

function EventsTab({ node, model }: { node: UiNode; model: AppModel }) {
  const pt = usePT();
  const update = useAppBuilder((st) => st.update);
  const ev = node.events.on_click;
  const set = (next: UiEvent | null) => update((m) => setEvent(m, node.id, next));
  const targets = allUiNodes(model).map(({ node: n }) => ({ value: n.id, label: `${n.id} (${n.type})` }));
  const chain = eventChain(model, node);
  return (
    <div className="ab-stack" data-testid="ab-events">
      <div className="ab-kicker">{pt('props.event')}</div>
      <Field label={pt('props.action')}>
        <Select
          value={ev?.action ?? ''}
          options={[{ value: '', label: pt('props.actionNone') }, ...(['call_api', 'navigate', 'set_text'] as const).map((a) => ({ value: a, label: pt(`props.actions.${a}`) }))]}
          onChange={(v) => {
            if (!v) set(null);
            else if (v === 'call_api') set({ action: v, route_id: model.api.routes[0]?.id ?? null, target: null });
            else if (v === 'navigate') set({ action: v, target: model.ui.pages[0]?.id ?? null });
            else set({ action: v, target: null, value: '' });
          }}
          aria-label={pt('props.action')}
          id="ab-event-action"
        />
      </Field>
      {ev?.action === 'call_api' && (
        <>
          <Field label={pt('props.route')}>
            <Select value={ev.route_id ?? null} options={model.api.routes.map((r) => ({ value: r.id, label: `${r.method} ${r.path}` }))} onChange={(v) => set({ ...ev, route_id: v })} aria-label={pt('props.route')} />
          </Field>
          <Field label={pt('props.targetResult')}>
            <Select value={ev.target ?? ''} options={[{ value: '', label: '—' }, ...targets]} searchable onChange={(v) => set({ ...ev, target: v || null })} aria-label={pt('props.targetResult')} />
          </Field>
          <Input label={pt('props.format')} className="ab-mono" value={ev.format ?? ''} onChange={(e) => set({ ...ev, format: e.target.value || null })} />
        </>
      )}
      {ev?.action === 'navigate' && (
        <Field label={pt('props.page')}>
          <Select value={ev.target ?? null} options={model.ui.pages.map((p) => ({ value: p.id, label: `${p.name} (${p.route})` }))} onChange={(v) => set({ ...ev, target: v })} aria-label={pt('props.page')} />
        </Field>
      )}
      {ev?.action === 'set_text' && (
        <>
          <Field label={pt('props.target')}>
            <Select value={ev.target ?? null} options={targets} searchable onChange={(v) => set({ ...ev, target: v })} aria-label={pt('props.target')} />
          </Field>
          <Input label={pt('props.value')} value={ev.value ?? ''} onChange={(e) => set({ ...ev, value: e.target.value })} />
          <Checkbox checked={!!ev.append} onChange={(v) => set({ ...ev, append: v })} label={pt('props.append')} />
        </>
      )}
      {chain.length > 0 && <div className="ab-note ab-mono" data-testid="ab-event-chain">{pt('props.eventChain', { chain: chain.join(' → ') })}</div>}
    </div>
  );
}

export function PropsInspector() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model;
  const node = model && s.selectedNode ? allUiNodes(model).find((x) => x.node.id === s.selectedNode)?.node ?? null : null;
  if (!model || !node) return <div className="ab-muted ab-pad">{pt('props.none')}</div>;
  const issues = issuesFor(s.serverIssues, `ui.${node.id}`);
  return (
    <div className="ab-inspector" data-testid="ab-props">
      <Tabs<'props' | 'style' | 'events' | 'responsive'>
        label={pt('props.tabs.props')}
        value={s.propsTab}
        onChange={(v) => s.set({ propsTab: v })}
        items={[
          { id: 'props', label: pt('props.tabs.props') },
          { id: 'style', label: pt('props.tabs.style') },
          { id: 'events', label: pt('props.tabs.events'), badge: node.events.on_click ? 1 : undefined },
          { id: 'responsive', label: pt('props.tabs.responsive') },
        ]}
      />
      <div className="ab-pad">
        <IssueList issues={issues} />
        {s.propsTab === 'props' && <PropsTab node={node} model={model} />}
        {s.propsTab === 'style' && (
          <div className="ab-stack">
            <div className="ab-muted ab-small">{pt('props.styleHint')}</div>
            <KeyValueEditor value={node.style} onChange={(v) => s.update((m) => updateUiNode(m, node.id, { style: v }))} testId="ab-style" />
          </div>
        )}
        {s.propsTab === 'events' && <EventsTab node={node} model={model} />}
        {s.propsTab === 'responsive' && (
          <div className="ab-stack">
            <div className="ab-muted ab-small">{pt('props.responsiveHint')}</div>
            {(['desktop', 'tablet', 'mobile'] as Device[]).map((d) => (
              <div key={d}>
                <div className="ab-kicker">{pt(`ui.device.${d}`)}</div>
                <KeyValueEditor
                  value={node.responsive[d] ?? {}}
                  onChange={(v) => {
                    const responsive = { ...node.responsive };
                    if (Object.keys(v).length) responsive[d] = v;
                    else delete responsive[d];
                    s.update((m) => updateUiNode(m, node.id, { responsive }));
                  }}
                />
              </div>
            ))}
          </div>
        )}
        {node.id !== model.ui.pages.find((p) => p.root.id === node.id)?.root.id && (
          <div className="ab-row-actions">
            <Button size="sm" variant="danger" icon={Trash2} onClick={() => { const r = removeUiNode(model, node.id); if (reportTree(r, pt)) s.set({ model: r.model, selectedNode: null }); }}>
              {pt('ui.remove')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
