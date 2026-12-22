/**
 * Редактор универсальных блоков (DOM). Блок — строка кода с подсветкой; составной блок показывает
 * вложенные тела с направляющей. Перетаскивание (между телами, из палитры), клавиатура, сворачивание,
 * правка текста на месте. Режим «как код» плавно убирает оформление блоков — остаётся сам код.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, GripVertical, TriangleAlert } from 'lucide-react';
import { bodiesOf, headline, type UBlock, type UBody, type UDocument } from '../model';
import { tokenize } from '../highlight';
import {
  blockAtPath, bodyInside, duplicateBlock, indentBlock, insertBlock, locate, moveBlock, newStatement, outdentBlock,
  pathOf, removeBlock, setText, shiftBlock, type BlockPath,
} from '../edit';
import { fillTemplate } from '../custom';
import './ub.css';

export const DND_BLOCK = 'application/x-ub-block';
export const DND_SNIPPET = 'application/x-ub-snippet';

export interface BlockEditorProps {
  doc: UDocument;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Новая версия документа; select — путь блока, который выделить после повторного разбора. */
  onChange: (next: UDocument, select?: BlockPath | null) => void;
  onUndo: () => void;
  onRedo: () => void;
  /** Блоки без оформления: видно сам код (анимация перегонки). */
  asCode?: boolean;
  /** Свёрнутые блоки (ключ — путь `a.b.c`). */
  collapsed: ReadonlySet<string>;
  onToggleCollapse: (key: string, open?: boolean) => void;
  onContextMenu?: (e: MouseEvent, blockId: string) => void;
  /** Блоки, которые подсвечиваются (например, по строкам кода под курсором). */
  highlight?: ReadonlySet<string>;
  /** Начать правку текста блока по пути (после вставки из палитры); start/end — выделение. */
  editRequest?: { path: BlockPath; start: number; end: number } | null;
  onEditRequestDone?: () => void;
  readOnly?: boolean;
}

interface DropTarget {
  bodyId: string;
  index: number;
}

interface Editing {
  id: string;
  part: number;
  value: string;
  sel?: [number, number];
}

const pathKey = (p: BlockPath | null) => (p ? p.join('.') : '');

/** Видимые блоки по порядку (свёрнутые тела пропускаются) — для навигации стрелками. */
function visibleBlocks(doc: UDocument, collapsed: ReadonlySet<string>): UBlock[] {
  const out: UBlock[] = [];
  const visit = (body: UBody, prefix: number[]) => {
    body.blocks.forEach((b, i) => {
      out.push(b);
      const path = [...prefix, i];
      if (collapsed.has(path.join('.'))) return;
      bodiesOf(b).forEach((child, ord) => visit(child, [...path, ord]));
    });
  };
  visit(doc.root, []);
  return out;
}

function Code({ text, lang }: { text: string; lang: string }) {
  const tokens = useMemo(() => tokenize(text, lang), [text, lang]);
  return (
    <code className="ub-code">
      {tokens.map((t, i) => (t.kind === 'text' ? <Fragment key={i}>{t.text}</Fragment> : <span key={i} className={`ub-t-${t.kind}`}>{t.text}</span>))}
    </code>
  );
}

export function BlockEditor(props: BlockEditorProps) {
  const { doc, selected, onSelect, onChange, collapsed, onToggleCollapse, asCode, readOnly } = props;
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const dragId = useRef<string | null>(null);

  // Правка по запросу (вставка из палитры).
  useEffect(() => {
    const req = props.editRequest;
    if (!req) return;
    const found = blockAtPath(doc, req.path);
    if (found && typeof found.parts[0] === 'string') {
      onSelect(found.id);
      setEditing({ id: found.id, part: 0, value: found.parts[0], sel: [req.start, req.end] });
    }
    props.onEditRequestDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.editRequest, doc]);

  // Выделенный блок виден.
  useEffect(() => {
    if (!selected) return;
    root.current?.querySelector<HTMLElement>(`[data-ub-id="${selected}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const apply = useCallback(
    (fn: () => UDocument | null, select?: (next: UDocument) => BlockPath | null) => {
      if (readOnly) return;
      let next: UDocument | null;
      try {
        next = fn();
      } catch {
        return;
      }
      if (next) onChange(next, select ? select(next) : undefined);
    },
    [onChange, readOnly],
  );

  const commitEdit = useCallback(() => {
    if (!editing) return;
    const { id, part, value } = editing;
    setEditing(null);
    apply(() => setText(doc, id, part, value), (n) => pathOf(n, id));
    root.current?.focus();
  }, [editing, apply, doc]);

  /* ------------------------------------------------------------ клавиатура */

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) props.onRedo();
      else props.onUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      props.onRedo();
      return;
    }
    const list = visibleBlocks(doc, collapsed);
    const idx = selected ? list.findIndex((b) => b.id === selected) : -1;
    const sel = idx >= 0 ? list[idx] : null;
    const selPath = sel ? pathOf(doc, sel.id) : null;
    const key = pathKey(selPath);
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        if (sel && e.altKey) {
          const d = e.key === 'ArrowUp' ? -1 : 1;
          apply(() => shiftBlock(doc, sel.id, d), (n) => pathOf(n, sel.id));
          return;
        }
        const next = list[Math.max(0, Math.min(list.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))] ?? list[0];
        if (next) onSelect(next.id);
        return;
      }
      case 'Home':
        e.preventDefault();
        if (list[0]) onSelect(list[0].id);
        return;
      case 'End':
        e.preventDefault();
        if (list.length) onSelect(list[list.length - 1].id);
        return;
      case 'ArrowLeft':
        if (!sel) return;
        e.preventDefault();
        if (bodiesOf(sel).length && !collapsed.has(key)) onToggleCollapse(key, false);
        else if (selPath && selPath.length > 1) {
          const parent = blockAtPath(doc, selPath.slice(0, -2));
          if (parent) onSelect(parent.id);
        }
        return;
      case 'ArrowRight':
        if (!sel) return;
        e.preventDefault();
        if (collapsed.has(key)) onToggleCollapse(key, true);
        else if (bodiesOf(sel)[0]?.blocks[0]) onSelect(bodiesOf(sel)[0].blocks[0].id);
        return;
      case 'Enter':
      case 'F2':
        if (!sel || readOnly) return;
        e.preventDefault();
        if (typeof sel.parts[0] === 'string') setEditing({ id: sel.id, part: 0, value: sel.parts[0] });
        return;
      case 'Delete':
      case 'Backspace':
        if (!sel) return;
        e.preventDefault();
        apply(() => removeBlock(doc, sel.id).doc, () => (selPath ? selPath.map((v, i) => (i === selPath.length - 1 ? Math.max(0, v - 1) : v)) : null));
        return;
      case 'Tab':
        if (!sel) return;
        e.preventDefault();
        apply(() => (e.shiftKey ? outdentBlock(doc, sel.id) : indentBlock(doc, sel.id)), (n) => pathOf(n, sel.id));
        return;
      case 'Escape':
        onSelect(null);
        return;
      default:
        if (mod && e.key.toLowerCase() === 'd' && sel) {
          e.preventDefault();
          apply(() => duplicateBlock(doc, sel.id), () => (selPath ? [...selPath.slice(0, -1), selPath[selPath.length - 1] + 1] : null));
        }
    }
  };

  /* ------------------------------------------------------- перетаскивание */

  const onDragOverBlock = (e: DragEvent, block: UBlock, bodyId: string, index: number) => {
    if (readOnly) return;
    const types = e.dataTransfer.types;
    if (!types.includes(DND_BLOCK) && !types.includes(DND_SNIPPET)) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = e.clientY > rect.top + Math.min(rect.height / 2, 14);
    const target = { bodyId, index: after ? index + 1 : index };
    if (!drop || drop.bodyId !== target.bodyId || drop.index !== target.index) setDrop(target);
    e.dataTransfer.dropEffect = types.includes(DND_BLOCK) ? 'move' : 'copy';
    void block;
  };

  const onDragOverEmpty = (e: DragEvent, bodyId: string) => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    if (!drop || drop.bodyId !== bodyId || drop.index !== 0) setDrop({ bodyId, index: 0 });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const target = drop;
    setDrop(null);
    if (!target || readOnly) return;
    const blockId = e.dataTransfer.getData(DND_BLOCK);
    const snippet = e.dataTransfer.getData(DND_SNIPPET);
    if (blockId) {
      const at = locate(doc, blockId);
      const src = at ? blockAtPath(doc, pathOf(doc, blockId) ?? []) : null;
      if (!src || bodyInside(src, target.bodyId)) return;
      apply(() => moveBlock(doc, blockId, target.bodyId, target.index), (n) => pathOf(n, blockId));
    } else if (snippet) {
      const block = newStatement(snippet);
      apply(() => insertBlock(doc, target.bodyId, target.index, block), (n) => pathOf(n, block.id));
    }
  };

  /* ---------------------------------------------------------------- вывод */

  const renderText = (block: UBlock, part: number, text: string, cls: string) => {
    if (editing && editing.id === block.id && editing.part === part) {
      return (
        <InlineEditor
          key={`${block.id}:${part}`}
          value={editing.value}
          sel={editing.sel}
          label={t('bcUb:edit.label')}
          onChange={(value) => setEditing({ ...editing, value, sel: undefined })}
          onCommit={commitEdit}
          onCancel={() => {
            setEditing(null);
            root.current?.focus();
          }}
        />
      );
    }
    return (
      <div
        className={cls}
        onDoubleClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          onSelect(block.id);
          setEditing({ id: block.id, part, value: text });
        }}
      >
        <Code text={text} lang={doc.lang} />
      </div>
    );
  };

  const renderBody = (body: UBody, prefix: number[]) => (
    <div className="ub-body" data-ub-body={body.id}>
      {body.blocks.length === 0 ? (
        <div
          className={`ub-empty${drop && drop.bodyId === body.id ? ' is-drop' : ''}`}
          onDragOver={(e) => onDragOverEmpty(e, body.id)}
          onDrop={onDrop}
        >
          {t('bcUb:empty.body')}
        </div>
      ) : (
        body.blocks.map((b, i) => renderBlock(b, [...prefix, i], body.id, i))
      )}
      {drop && drop.bodyId === body.id && drop.index === body.blocks.length && body.blocks.length > 0 && <div className="ub-drop ub-drop--end" />}
    </div>
  );

  const renderBlock = (block: UBlock, path: number[], bodyId: string, index: number) => {
    const key = path.join('.');
    const bodies = bodiesOf(block);
    const isCollapsed = collapsed.has(key);
    const isSel = selected === block.id;
    const lines = block.parts.filter((p): p is string => typeof p === 'string');
    let bodyOrd = 0;
    return (
      <Fragment key={block.id}>
        {drop && drop.bodyId === bodyId && drop.index === index && <div className="ub-drop" />}
        <div
          className={[
            'ub-block', `ub-k-${block.kind}`, isSel ? 'is-sel' : '', block.error ? 'is-error' : '',
            props.highlight?.has(block.id) ? 'is-hl' : '', bodies.length ? 'is-compound' : '', block.gapBefore ? `has-gap gap-${block.gapBefore}` : '',
          ].filter(Boolean).join(' ')}
          data-ub-id={block.id}
          data-ub-kind={block.kind}
          role="treeitem"
          aria-selected={isSel}
          aria-expanded={bodies.length ? !isCollapsed : undefined}
          aria-level={path.length / 2 + 0.5}
          aria-label={headline(block)}
          draggable={!readOnly && !editing}
          onDragStart={(e) => {
            e.stopPropagation();
            dragId.current = block.id;
            e.dataTransfer.setData(DND_BLOCK, block.id);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => {
            dragId.current = null;
            setDrop(null);
          }}
          onDragOver={(e) => onDragOverBlock(e, block, bodyId, index)}
          onDrop={onDrop}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(block.id);
            root.current?.focus({ preventScroll: true });
          }}
          onContextMenu={(e) => {
            e.stopPropagation();
            onSelect(block.id);
            props.onContextMenu?.(e, block.id);
          }}
        >
          <div className="ub-head">
            <span className="ub-grip" aria-hidden>
              <GripVertical size={12} />
            </span>
            {bodies.length > 0 ? (
              <button
                type="button"
                className="ub-chev"
                aria-label={isCollapsed ? t('bcUb:expand') : t('bcUb:collapse')}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCollapse(key);
                }}
              >
                {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              </button>
            ) : (
              <span className="ub-chev ub-chev--none" />
            )}
            {block.kind === 'custom' && block.custom && !asCode ? (
              <CustomFields
                block={block}
                readOnly={readOnly}
                onCommit={(values) => props.onChange(setText(doc, block.id, 0, fillTemplate(block.custom!.template, values)))}
              />
            ) : (
              renderText(block, 0, lines[0] ?? '', 'ub-text')
            )}
            {block.error && (
              <span className="ub-errmark" title={t('bcUb:error')}>
                <TriangleAlert size={12} />
              </span>
            )}
            {isCollapsed && <span className="ub-more">{t('bcUb:collapsed', { count: countBlocks(block) })}</span>}
          </div>
          {!isCollapsed &&
            block.parts.slice(1).map((part, i) => {
              const partIndex = i + 1;
              if (typeof part !== 'string') {
                const ord = bodyOrd++;
                return <Fragment key={part.id}>{renderBody(part, [...path, ord])}</Fragment>;
              }
              if (!part) return null;
              const tail = partIndex === block.parts.length - 1;
              return (
                <Fragment key={`t${partIndex}`}>
                  {renderText(block, partIndex, part, tail && /^[\s)};\]]*$/.test(part) ? 'ub-text ub-tail' : 'ub-text ub-joint')}
                </Fragment>
              );
            })}
        </div>
      </Fragment>
    );
  };

  return (
    <div
      ref={root}
      className={`ub-editor${asCode ? ' ub-as-code' : ''}${readOnly ? ' is-readonly' : ''}`}
      role="tree"
      aria-label={t('bcUb:tree')}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onClick={() => onSelect(null)}
      onDragLeave={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node)) setDrop(null);
      }}
      onDragOver={(e) => {
        // Пустое место под последним блоком — в конец файла.
        if (readOnly) return;
        e.preventDefault();
        if (!drop || drop.bodyId !== doc.root.id || drop.index !== doc.root.blocks.length) setDrop({ bodyId: doc.root.id, index: doc.root.blocks.length });
      }}
      onDrop={onDrop}
    >
      {renderBody(doc.root, [])}
    </div>
  );
}

function countBlocks(block: UBlock): number {
  return bodiesOf(block).reduce((n, b) => n + b.blocks.length + b.blocks.reduce((m, c) => m + countBlocks(c), 0), 0);
}

function InlineEditor({ value, sel, label, onChange, onCommit, onCancel }: {
  value: string;
  sel?: [number, number];
  label: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const [a, b] = sel ?? [value.length, value.length];
    el.setSelectionRange(Math.min(a, value.length), Math.min(b, value.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rows = value.split('\n').length;
  const cols = Math.max(8, ...value.split('\n').map((l) => l.length + 2));
  return (
    <textarea
      ref={ref}
      className="ub-input"
      aria-label={label}
      value={value}
      rows={rows}
      cols={cols}
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          onCommit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
    />
  );
}

/** Свой блок: имя и поля мест подстановки. Правка поля пересобирает код по шаблону. */
function CustomFields({ block, readOnly, onCommit }: { block: UBlock; readOnly?: boolean; onCommit: (values: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const use = block.custom!;
  const [draft, setDraft] = useState(use.values);
  useEffect(() => setDraft(use.values), [use.values]);
  const commit = () => {
    if (Object.keys(draft).some((k) => draft[k] !== use.values[k]) && Object.values(draft).every((v) => v.trim())) onCommit(draft);
    else setDraft(use.values);
  };
  return (
    <div className="ub-custom" data-testid="ub-custom">
      <span className="ub-custom-name" title={t('bcUb:custom.badge')}>{use.name}</span>
      {Object.keys(use.values).map((name) => (
        <label key={name} className="ub-custom-field">
          <span className="ub-custom-label">{name}</span>
          <input
            className="ub-custom-input"
            value={draft[name] ?? ''}
            readOnly={readOnly}
            size={Math.max(3, Math.min(40, (draft[name] ?? '').length + 1))}
            aria-label={name}
            data-testid={`ub-field-${name}`}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                setDraft(use.values);
                (e.target as HTMLInputElement).blur();
              }
            }}
            onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
            onBlur={commit}
          />
        </label>
      ))}
    </div>
  );
}
