import { useId, useMemo, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import { Icon, type LucideIcon } from './Icon';

/* ----------------------------------------------------------------- Panel */

export interface PanelProps {
  children: ReactNode;
  header?: ReactNode;
  flat?: boolean;
  className?: string;
  'aria-label'?: string;
}

export function Panel({ children, header, flat, className, 'aria-label': ariaLabel }: PanelProps) {
  return (
    <section className={`bc-panel${flat ? ' bc-panel--flat' : ''}${className ? ` ${className}` : ''}`} aria-label={ariaLabel}>
      {header}
      <div className="bc-panel__body">{children}</div>
    </section>
  );
}

export interface PanelHeaderProps {
  title: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  /** Двойной щелчок по заголовку сворачивает панель. */
  onToggleCollapse?: () => void;
}

/** Заголовок панели, высота 32. */
export function PanelHeader({ title, icon, actions, onToggleCollapse }: PanelHeaderProps) {
  return (
    <div className="bc-panel-header" onDoubleClick={onToggleCollapse}>
      {icon && <Icon icon={icon} size={14} />}
      <span className="bc-panel-header__title">{title}</span>
      {actions && <div className="bc-panel-header__actions">{actions}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Tabs */

export interface TabItem<V extends string = string> {
  id: V;
  label: ReactNode;
  icon?: LucideIcon;
  badge?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps<V extends string = string> {
  items: TabItem<V>[];
  value: V;
  onChange: (v: V) => void;
  label: string;
  /** id панели, которой управляет вкладка (aria-controls). */
  panelId?: string;
}

/** Вкладки (role=tablist), ←/→/Home/End, активная — акцентная линия снизу. */
export function Tabs<V extends string = string>({ items, value, onChange, label, panelId }: TabsProps<V>) {
  const base = useId();
  const enabled = items.filter((i) => !i.disabled);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = enabled.findIndex((x) => x.id === value);
    let next: TabItem<V> | undefined;
    if (e.key === 'ArrowRight') next = enabled[(i + 1) % enabled.length];
    else if (e.key === 'ArrowLeft') next = enabled[(i - 1 + enabled.length) % enabled.length];
    else if (e.key === 'Home') next = enabled[0];
    else if (e.key === 'End') next = enabled[enabled.length - 1];
    if (next) {
      e.preventDefault();
      onChange(next.id);
      const el = document.getElementById(`${base}-${next.id}`);
      el?.focus();
    }
  };
  return (
    <div className="bc-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
      {items.map((it) => (
        <button
          key={it.id}
          id={`${base}-${it.id}`}
          type="button"
          role="tab"
          className="bc-tab"
          aria-selected={it.id === value}
          aria-controls={panelId}
          tabIndex={it.id === value ? 0 : -1}
          disabled={it.disabled}
          onClick={() => onChange(it.id)}
        >
          {it.icon && <Icon icon={it.icon} size={14} />}
          {it.label}
          {it.badge !== undefined && <span className="bc-tab__badge">{it.badge}</span>}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Tree */

export interface TreeNode {
  id: string;
  label: ReactNode;
  icon?: LucideIcon;
  meta?: ReactNode;
  children?: TreeNode[];
}

export interface TreeProps {
  nodes: TreeNode[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onActivate?: (id: string) => void;
  defaultExpanded?: string[];
  label: string;
  onContextMenu?: (id: string, e: ReactMouseEvent) => void;
}

interface FlatRow {
  node: TreeNode;
  depth: number;
  parent: string | null;
}

/** Дерево (role=tree): строка --row-tree, ↑/↓ — перемещение, ←/→ — свернуть/развернуть, Enter — открыть. */
export function Tree({ nodes, selectedId, onSelect, onActivate, defaultExpanded = [], label, onContextMenu }: TreeProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(defaultExpanded));
  const [focusId, setFocusId] = useState<string | null>(selectedId ?? nodes[0]?.id ?? null);
  const base = useId();

  const rows = useMemo(() => {
    const out: FlatRow[] = [];
    const walk = (list: TreeNode[], depth: number, parent: string | null) => {
      for (const n of list) {
        out.push({ node: n, depth, parent });
        if (n.children && expanded.has(n.id)) walk(n.children, depth + 1, n.id);
      }
    };
    walk(nodes, 0, null);
    return out;
  }, [nodes, expanded]);

  const toggle = (id: string, open?: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      const want = open ?? !next.has(id);
      if (want) next.add(id);
      else next.delete(id);
      return next;
    });

  const focusRow = (id: string) => {
    setFocusId(id);
    document.getElementById(`${base}-${id}`)?.focus();
  };

  const onKey = (e: KeyboardEvent, row: FlatRow, index: number) => {
    const hasKids = !!row.node.children?.length;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (rows[index + 1]) focusRow(rows[index + 1].node.id);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (rows[index - 1]) focusRow(rows[index - 1].node.id);
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (hasKids && !expanded.has(row.node.id)) toggle(row.node.id, true);
        else if (hasKids && rows[index + 1]) focusRow(rows[index + 1].node.id);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (hasKids && expanded.has(row.node.id)) toggle(row.node.id, false);
        else if (row.parent) focusRow(row.parent);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        onSelect?.(row.node.id);
        if (hasKids) toggle(row.node.id);
        else onActivate?.(row.node.id);
        break;
      default:
        break;
    }
  };

  return (
    <ul className="bc-tree" role="tree" aria-label={label}>
      {rows.map((row, i) => {
        const hasKids = !!row.node.children?.length;
        const isFocus = (focusId ?? rows[0]?.node.id) === row.node.id;
        return (
          <li
            key={row.node.id}
            id={`${base}-${row.node.id}`}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={hasKids ? expanded.has(row.node.id) : undefined}
            aria-selected={selectedId === row.node.id}
            tabIndex={isFocus ? 0 : -1}
            className="bc-tree__row"
            style={{ paddingLeft: 4 + row.depth * 14 }}
            onClick={() => {
              setFocusId(row.node.id);
              onSelect?.(row.node.id);
              if (hasKids) toggle(row.node.id);
            }}
            onDoubleClick={() => !hasKids && onActivate?.(row.node.id)}
            onKeyDown={(e) => onKey(e, row, i)}
            onContextMenu={onContextMenu ? (e) => onContextMenu(row.node.id, e) : undefined}
          >
            <span className="bc-tree__twisty">
              {hasKids && <Icon icon={expanded.has(row.node.id) ? ChevronDown : ChevronRight} size={12} />}
            </span>
            {row.node.icon && <Icon icon={row.node.icon} size={14} />}
            <span className="bc-tree__label">{row.node.label}</span>
            {row.node.meta && <span className="bc-tree__meta">{row.node.meta}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/* ----------------------------------------------------------------- Table */

export type SortDir = 'asc' | 'desc';

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  sortable?: boolean;
  width?: number | string;
  align?: 'left' | 'right';
}

export interface TableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  selectedKey?: string | null;
  onSelect?: (row: T) => void;
  onActivate?: (row: T) => void;
  sort?: { key: string; dir: SortDir } | null;
  onSort?: (key: string) => void;
  label: string;
  onRowContextMenu?: (row: T, e: ReactMouseEvent) => void;
}

/** Таблица: строка 32, сортировка по заголовкам, выбор строки, Enter/двойной щелчок — открыть. */
export function Table<T>({ columns, rows, rowKey, selectedKey, onSelect, onActivate, sort, onSort, label, onRowContextMenu }: TableProps<T>) {
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, row: T, i: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onActivate?.(row);
    } else if (e.key === ' ') {
      e.preventDefault();
      onSelect?.(row);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = rows[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        onSelect?.(next);
        const tr = (e.currentTarget.parentElement?.children[i + (e.key === 'ArrowDown' ? 1 : -1)] ?? null) as HTMLElement | null;
        tr?.focus();
      }
    }
  };
  return (
    <div className="bc-table-wrap">
      <table className="bc-table" aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              const ariaSort = active ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : c.sortable ? 'none' : undefined;
              return (
                <th key={c.key} style={{ width: c.width, textAlign: c.align }} aria-sort={ariaSort} scope="col">
                  {c.sortable && onSort ? (
                    <button type="button" onClick={() => onSort(c.key)}>
                      {c.header}
                      {active && <Icon icon={sort?.dir === 'asc' ? ArrowUp : ArrowDown} size={12} />}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const k = rowKey(r);
            return (
              <tr
                key={k}
                tabIndex={selectedKey === k || (selectedKey == null && i === 0) ? 0 : -1}
                aria-selected={selectedKey === k}
                onClick={() => onSelect?.(r)}
                onDoubleClick={() => onActivate?.(r)}
                onKeyDown={(e) => onKey(e, r, i)}
                onContextMenu={onRowContextMenu ? (e) => onRowContextMenu(r, e) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} style={{ textAlign: c.align }}>
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
