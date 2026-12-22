/**
 * Редактор универсальных блоков (DOM). Блок — строка кода с подсветкой; составной блок показывает
 * вложенные тела с направляющей. Перетаскивание (между телами, из палитры), клавиатура, сворачивание,
 * правка текста на месте. Режим «как код» плавно убирает оформление блоков — остаётся сам код.
 */
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { packNameKey } from '../packs/ai';
import { ChevronDown, ChevronRight, GripHorizontal, GripVertical, TriangleAlert } from 'lucide-react';
import { bodiesOf, headline, walk, type UBlock, type UBody, type UDocument } from '../model';
import { tokenize } from '../highlight';
import {
  blockAtPath, bodyInside, duplicateBlock, indentBlock, insertBlock, moveBlock, newStatement, outdentBlock,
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
  /** Раскладка: лента кода (по умолчанию) или холст — блоки верхнего уровня карточками в свободных местах. */
  layout?: 'document' | 'canvas';
  /** Места карточек на холсте (ключ — см. cardKeys). Порядок кода от мест не зависит. */
  positions?: Record<string, { x: number; y: number }>;
  onMoveCard?: (key: string, pos: { x: number; y: number }) => void;
  /** Ctrl/Cmd + щелчок по имени в блоке: перейти к определению. */
  onGotoDefinition?: (name: string) => void;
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

/* ------------------------------------------------------------- состояние вида */

/**
 * Изменчивое состояние вида (выделение, правка, место вставки, свёрнутые, подсветка) хранится вне React-дерева:
 * каждый блок подписан только на своё. Поэтому выделение или перетаскивание не перерисовывает весь файл,
 * а неизменившиеся после повторного разбора блоки не перерисовываются вовсе (адресация — по пути, не по id).
 */
interface ViewState {
  selKey: string | null;
  editing: (Editing & { key: string }) | null;
  drop: { bodyKey: string; index: number } | null;
  collapsed: ReadonlySet<string>;
  highlight: ReadonlySet<string>;
}

class ViewStore {
  state: ViewState = { selKey: null, editing: null, drop: null, collapsed: new Set(), highlight: new Set() };
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  set(patch: Partial<ViewState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
}

function useView<T>(store: ViewStore, select: (s: ViewState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.state));
}

/** Путь блока строкой `a.b.c`; тело — путь без последнего индекса блока. */
const keyOf = (p: readonly number[]) => p.join('.');
const parseKey = (k: string): BlockPath => (k ? k.split('.').map(Number) : []);

function bodyAt(doc: UDocument, bodyKey: string): UBody | null {
  if (!bodyKey) return doc.root;
  const p = parseKey(bodyKey);
  const owner = blockAtPath(doc, p.slice(0, -1));
  return owner ? bodiesOf(owner)[p[p.length - 1]] ?? null : null;
}

/** Блок не изменился для вида: тот же исходный текст и оформление (после разбора блоки всегда «чистые»). */
function sameBlock(a: UBlock, b: UBlock): boolean {
  if (a === b) return true;
  if (!a.origin || !b.origin || a.dirty || b.dirty) return false;
  return (
    a.kind === b.kind && a.origin.raw === b.origin.raw && a.origin.indent === b.origin.indent && a.gapBefore === b.gapBefore &&
    !!a.error === !!b.error && a.custom?.defId === b.custom?.defId && a.custom?.name === b.custom?.name &&
    JSON.stringify(a.custom?.values) === JSON.stringify(b.custom?.values)
  );
}

function sameBody(a: UBody, b: UBody): boolean {
  return a === b || (a.blocks.length === b.blocks.length && a.blocks.every((x, i) => sameBlock(x, b.blocks[i])));
}

/** Общие обработчики (стабильный объект; поля обновляются на каждом рендере редактора). */
interface Ctx {
  doc: UDocument;
  store: ViewStore;
  readOnly: boolean;
  t: (k: string, o?: Record<string, unknown>) => string;
  select: (key: string) => void;
  startEdit: (key: string, part: number, value: string) => void;
  commitEdit: () => void;
  cancelEdit: () => void;
  toggle: (key: string) => void;
  menu: (e: MouseEvent, key: string) => void;
  dragStart: (e: DragEvent, key: string) => void;
  dragEnd: () => void;
  dragOverBlock: (e: DragEvent, bodyKey: string, index: number) => void;
  dragOverEmpty: (e: DragEvent, bodyKey: string) => void;
  drop: (e: DragEvent) => void;
  customCommit: (key: string, values: Record<string, string>) => void;
  gotoDef?: (name: string) => void;
}

/* ------------------------------------------------------------------ редактор */

export function BlockEditor(props: BlockEditorProps) {
  const { doc, selected, onSelect, onChange, collapsed, onToggleCollapse, asCode, readOnly } = props;
  const { t, i18n } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const store = useMemo(() => new ViewStore(), []);
  const dragKey = useRef<string | null>(null);

  const selKey = useMemo(() => {
    const p = selected ? pathOf(doc, selected) : null;
    return p ? keyOf(p) : null;
  }, [doc, selected]);
  const hlKeys = useMemo(() => {
    const out = new Set<string>();
    props.highlight?.forEach((id) => {
      const p = pathOf(doc, id);
      if (p) out.add(keyOf(p));
    });
    return out;
  }, [doc, props.highlight]);
  // Синхронно до отрисовки детей: подписчики читают актуальное состояние.
  useLayoutEffect(() => {
    store.set({ selKey, collapsed, highlight: hlKeys });
  }, [store, selKey, collapsed, hlKeys]);
  const editing = useView(store, (s) => s.editing);
  const drop = useView(store, (s) => s.drop);
  const setEditing = (e: ViewState['editing']) => store.set({ editing: e });
  const setDrop = (d: ViewState['drop']) => {
    const cur = store.state.drop;
    if (cur === d || (cur && d && cur.bodyKey === d.bodyKey && cur.index === d.index)) return;
    store.set({ drop: d });
  };

  // Правка по запросу (вставка из палитры).
  useEffect(() => {
    const req = props.editRequest;
    if (!req) return;
    const found = blockAtPath(doc, req.path);
    if (found && typeof found.parts[0] === 'string') {
      onSelect(found.id);
      setEditing({ key: keyOf(req.path), id: found.id, part: 0, value: found.parts[0], sel: [req.start, req.end] });
    }
    props.onEditRequestDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.editRequest, doc]);

  // Выделенный блок виден.
  useEffect(() => {
    if (selKey === null) return;
    root.current?.querySelector<HTMLElement>(`[data-ub-path="${selKey}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [selKey]);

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

  const commitEdit = () => {
    const ed = store.state.editing;
    if (!ed) return;
    setEditing(null);
    const block = blockAtPath(doc, parseKey(ed.key));
    if (block) apply(() => setText(doc, block.id, ed.part, ed.value), (n) => pathOf(n, block.id));
    root.current?.focus();
  };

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
        if (typeof sel.parts[0] === 'string') setEditing({ key, id: sel.id, part: 0, value: sel.parts[0] });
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

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DND_BLOCK) || e.dataTransfer.types.includes(DND_SNIPPET);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const target = store.state.drop;
    setDrop(null);
    if (!target || readOnly) return;
    const body = bodyAt(doc, target.bodyKey);
    if (!body) return;
    const fromKey = e.dataTransfer.getData(DND_BLOCK);
    const snippet = e.dataTransfer.getData(DND_SNIPPET);
    if (fromKey !== '' && e.dataTransfer.types.includes(DND_BLOCK)) {
      const src = blockAtPath(doc, parseKey(fromKey));
      if (!src || bodyInside(src, body.id)) return;
      apply(() => moveBlock(doc, src.id, body.id, target.index), (n) => pathOf(n, src.id));
    } else if (snippet) {
      const block = newStatement(snippet);
      apply(() => insertBlock(doc, body.id, target.index, block), (n) => pathOf(n, block.id));
    }
  };

  /* --------------------------------------------------------------- контекст */

  const ctx = useRef<Ctx>(null as unknown as Ctx);
  ctx.current = {
    doc, store, readOnly: !!readOnly, t: (k, o) => String(t(k, o as never)),
    select: (key) => {
      const b = blockAtPath(doc, parseKey(key));
      onSelect(b ? b.id : null);
      if (document.activeElement !== root.current) root.current?.focus({ preventScroll: true });
    },
    startEdit: (key, part, value) => {
      if (readOnly) return;
      const b = blockAtPath(doc, parseKey(key));
      if (!b) return;
      onSelect(b.id);
      setEditing({ key, id: b.id, part, value });
    },
    commitEdit,
    cancelEdit: () => {
      setEditing(null);
      root.current?.focus();
    },
    toggle: (key) => onToggleCollapse(key),
    menu: (e, key) => {
      const b = blockAtPath(doc, parseKey(key));
      if (!b) return;
      onSelect(b.id);
      props.onContextMenu?.(e, b.id);
    },
    dragStart: (e, key) => {
      dragKey.current = key;
      e.dataTransfer.setData(DND_BLOCK, key);
      e.dataTransfer.effectAllowed = 'move';
    },
    dragEnd: () => {
      dragKey.current = null;
      setDrop(null);
    },
    dragOverBlock: (e, bodyKey, index) => {
      if (readOnly || !accepts(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const after = e.clientY > rect.top + Math.min(rect.height / 2, 14);
      setDrop({ bodyKey, index: after ? index + 1 : index });
      e.dataTransfer.dropEffect = e.dataTransfer.types.includes(DND_BLOCK) ? 'move' : 'copy';
    },
    dragOverEmpty: (e, bodyKey) => {
      if (readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      setDrop({ bodyKey, index: 0 });
    },
    drop: onDrop,
    gotoDef: props.onGotoDefinition,
    customCommit: (key, values) => {
      const b = blockAtPath(doc, parseKey(key));
      if (b?.custom) apply(() => setText(doc, b.id, 0, fillTemplate(b.custom!.template, values)), (n) => pathOf(n, b.id));
    },
  };
  // Перерисовать всё при смене режима, языка файла или интерфейса.
  // Свои блоки узнаются по набору шаблонов: при его смене меняются и вложенные блоки с тем же текстом.
  const customSig = useMemo(() => {
    let sig = '';
    for (const { block } of walk(doc.root)) if (block.custom) sig += `${block.custom.defId},`;
    return sig;
  }, [doc]);
  const ver = `${doc.lang}|${asCode ? 1 : 0}|${readOnly ? 1 : 0}|${i18n.language}|${customSig}`;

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
        setDrop({ bodyKey: '', index: doc.root.blocks.length });
      }}
      onDrop={onDrop}
      data-drop={drop ? 'on' : undefined}
    >
      {props.layout === 'canvas' ? (
        <CanvasView body={doc.root} ctx={ctx} ver={ver} asCode={!!asCode} positions={props.positions ?? {}} onMove={props.onMoveCard} />
      ) : (
        <BodyView body={doc.root} prefix="" ctx={ctx} ver={ver} asCode={!!asCode} />
      )}
    </div>
  );
}

type CtxRef = { current: Ctx };

/**
 * Ключи карточек холста: заголовок блока и номер повторения — место сохраняется при правках и перестановках.
 */
export function cardKeys(body: UBody): string[] {
  const seen = new Map<string, number>();
  return body.blocks.map((b) => {
    const h = headline(b);
    const n = seen.get(h) ?? 0;
    seen.set(h, n + 1);
    return n ? `${h}#${n}` : h;
  });
}

const CARD_W = 520;
const CARD_GAP = 32;

/** Раскладка по умолчанию: карточки по столбцам, высота — по числу строк блока. */
export function defaultPositions(
  body: UBody,
  keys: string[],
  cols = 3,
  measured: Record<string, number> = {},
): Record<string, { x: number; y: number }> {
  const heights = Array.from({ length: cols }, () => CARD_GAP);
  const out: Record<string, { x: number; y: number }> = {};
  body.blocks.forEach((b, i) => {
    // Высота — измеренная после первой отрисовки, до неё — оценка по числу строк.
    const h = measured[keys[i]] ?? Math.min(60, (b.origin?.raw ?? '').split('\n').length) * 26 + 30;
    const col = heights.indexOf(Math.min(...heights));
    out[keys[i]] = { x: CARD_GAP + col * (CARD_W + CARD_GAP), y: heights[col] };
    heights[col] += h + CARD_GAP / 2;
  });
  return out;
}

function CanvasView({ body, ctx, ver, asCode, positions, onMove }: {
  body: UBody;
  ctx: CtxRef;
  ver: string;
  asCode: boolean;
  positions: Record<string, { x: number; y: number }>;
  onMove?: (key: string, pos: { x: number; y: number }) => void;
}) {
  const keys = useMemo(() => cardKeys(body), [body]);
  // Число столбцов раскладки по умолчанию — по ширине видимой области.
  const box = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(2);
  useLayoutEffect(() => {
    const host = box.current?.closest('.ub-editor')?.parentElement;
    if (!host) return;
    const measure = () => setCols(Math.max(1, Math.floor((host.clientWidth - CARD_GAP) / (CARD_W + CARD_GAP))));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);
  const [measured, setMeasured] = useState<Record<string, number>>({});
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const next: Record<string, number> = {};
    let changed = false;
    el.querySelectorAll<HTMLElement>('[data-ub-card]').forEach((c) => {
      const k = c.dataset.ubCard ?? '';
      const h = Math.round(c.offsetHeight);
      next[k] = h;
      if (measured[k] !== h) changed = true;
    });
    if (changed) setMeasured(next);
  });
  const auto = useMemo(() => defaultPositions(body, keys, cols, measured), [body, keys, cols, measured]);
  const [dragging, setDragging] = useState<{ key: string; x: number; y: number } | null>(null);
  const pos = (k: string) => (dragging?.key === k ? dragging : positions[k] ?? auto[k] ?? { x: CARD_GAP, y: CARD_GAP });
  const extent = keys.reduce((m, k) => ({ x: Math.max(m.x, pos(k).x + CARD_W + 400), y: Math.max(m.y, pos(k).y + 800) }), { x: 0, y: 0 });

  const startMove = (e: ReactPointerEvent<HTMLDivElement>, key: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const start = pos(key);
    const ox = e.clientX;
    const oy = e.clientY;
    let last = start;
    const move = (ev: PointerEvent) => {
      last = { x: Math.max(0, Math.round(start.x + ev.clientX - ox)), y: Math.max(0, Math.round(start.y + ev.clientY - oy)) };
      setDragging({ key, ...last });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragging(null);
      if (last !== start) onMove?.(key, last);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={box} className="ub-canvas" style={{ width: extent.x, height: extent.y }} data-testid="ub-canvas">
      {body.blocks.map((b, i) => {
        const k = keys[i];
        const p = pos(k);
        return (
          <div key={k} className={`ub-card${dragging?.key === k ? ' is-moving' : ''}`} style={{ transform: `translate(${p.x}px, ${p.y}px)`, width: CARD_W }} data-ub-card={k}>
            <div
              className="ub-card-bar"
              onPointerDown={(e) => startMove(e, k)}
              title={ctx.current.t('bcUb:canvas.move')}
              aria-hidden
            >
              <GripHorizontal size={14} />
            </div>
            <BlockNode block={b} pathKey={String(i)} bodyKey="" index={i} ctx={ctx} ver={ver} asCode={asCode} />
          </div>
        );
      })}
    </div>
  );
}

interface BodyViewProps {
  body: UBody;
  /** Путь тела строкой ('' — корень файла). */
  prefix: string;
  ctx: CtxRef;
  ver: string;
  asCode: boolean;
}

const BodyView = memo(function BodyView({ body, prefix, ctx, ver, asCode }: BodyViewProps) {
  const store = ctx.current.store;
  const dropAt = useView(store, (s) => (s.drop && s.drop.bodyKey === prefix ? s.drop.index : -1));
  const n = body.blocks.length;
  return (
    <div className="ub-body" data-ub-body={prefix}>
      {n === 0 ? (
        <div
          className={`ub-empty${dropAt >= 0 ? ' is-drop' : ''}`}
          onDragOver={(e) => ctx.current.dragOverEmpty(e, prefix)}
          onDrop={(e) => ctx.current.drop(e)}
        >
          {ctx.current.t('bcUb:empty.body')}
        </div>
      ) : (
        body.blocks.map((b, i) => {
          const key = prefix ? `${prefix}.${i}` : String(i);
          return (
            <Fragment key={key}>
              {dropAt === i && <div className="ub-drop" />}
              <BlockNode block={b} pathKey={key} bodyKey={prefix} index={i} ctx={ctx} ver={ver} asCode={asCode} />
            </Fragment>
          );
        })
      )}
      {dropAt === n && n > 0 && <div className="ub-drop ub-drop--end" />}
    </div>
  );
}, (a, b) => a.prefix === b.prefix && a.ver === b.ver && a.ctx === b.ctx && sameBody(a.body, b.body));

interface BlockNodeProps {
  block: UBlock;
  pathKey: string;
  bodyKey: string;
  index: number;
  ctx: CtxRef;
  ver: string;
  asCode: boolean;
}

const BlockNode = memo(function BlockNode({ block, pathKey, bodyKey, index, ctx, ver, asCode }: BlockNodeProps) {
  const c = ctx.current;
  const store = c.store;
  const isSel = useView(store, (s) => s.selKey === pathKey);
  const isCollapsed = useView(store, (s) => s.collapsed.has(pathKey));
  const isHl = useView(store, (s) => s.highlight.has(pathKey));
  const editing = useView(store, (s) => (s.editing && s.editing.key === pathKey ? s.editing : null));
  const anyEditing = useView(store, (s) => !!s.editing);
  const bodies = bodiesOf(block);
  const depth = pathKey.split('.').length;
  const lines = block.parts.filter((p): p is string => typeof p === 'string');
  const lang = c.doc.lang;

  const text = (part: number, value: string, cls: string) => {
    if (editing && editing.part === part) {
      return (
        <InlineEditor
          key={`${pathKey}:${part}`}
          value={editing.value}
          sel={editing.sel}
          label={c.t('bcUb:edit.label')}
          onChange={(v) => store.set({ editing: { ...editing, value: v, sel: undefined } })}
          onCommit={() => ctx.current.commitEdit()}
          onCancel={() => ctx.current.cancelEdit()}
        />
      );
    }
    return (
      <div
        className={cls}
        onClick={(e) => {
          if (!(e.ctrlKey || e.metaKey) || !ctx.current.gotoDef) return;
          const name = wordAt(e.clientX, e.clientY);
          if (!name) return;
          e.stopPropagation();
          e.preventDefault();
          ctx.current.gotoDef(name);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          ctx.current.startEdit(pathKey, part, value);
        }}
      >
        <Code text={value} lang={lang} />
      </div>
    );
  };

  let bodyOrd = 0;
  return (
    <div
      className={[
        'ub-block', `ub-k-${block.kind}`, isSel ? 'is-sel' : '', block.error ? 'is-error' : '',
        isHl ? 'is-hl' : '', bodies.length ? 'is-compound' : '', block.gapBefore ? `has-gap gap-${block.gapBefore}` : '',
        depth === 1 ? 'is-top' : '',
      ].filter(Boolean).join(' ')}
      data-ub-path={pathKey}
      data-ub-kind={block.kind}
      role="treeitem"
      aria-selected={isSel}
      aria-expanded={bodies.length ? !isCollapsed : undefined}
      aria-level={(depth + 1) / 2}
      aria-label={headline(block)}
      draggable={!c.readOnly && !anyEditing}
      onDragStart={(e) => {
        e.stopPropagation();
        ctx.current.dragStart(e, pathKey);
      }}
      onDragEnd={() => ctx.current.dragEnd()}
      onDragOver={(e) => ctx.current.dragOverBlock(e, bodyKey, index)}
      onDrop={(e) => ctx.current.drop(e)}
      onClick={(e) => {
        e.stopPropagation();
        ctx.current.select(pathKey);
      }}
      onContextMenu={(e) => {
        e.stopPropagation();
        ctx.current.menu(e, pathKey);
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
            aria-label={isCollapsed ? c.t('bcUb:expand') : c.t('bcUb:collapse')}
            onClick={(e) => {
              e.stopPropagation();
              ctx.current.toggle(pathKey);
            }}
          >
            {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          </button>
        ) : (
          <span className="ub-chev ub-chev--none" />
        )}
        {block.kind === 'custom' && block.custom && !asCode ? (
          <CustomFields block={block} readOnly={c.readOnly} onCommit={(values) => ctx.current.customCommit(pathKey, values)} />
        ) : (
          text(0, lines[0] ?? '', 'ub-text')
        )}
        {block.error && (
          <span className="ub-errmark" title={c.t('bcUb:error')}>
            <TriangleAlert size={12} />
          </span>
        )}
        {isCollapsed && <span className="ub-more">{c.t('bcUb:collapsed', { count: countBlocks(block) })}</span>}
      </div>
      {!isCollapsed &&
        block.parts.slice(1).map((part, i) => {
          const partIndex = i + 1;
          if (typeof part !== 'string') {
            const ord = bodyOrd++;
            return <BodyView key={`b${ord}`} body={part} prefix={`${pathKey}.${ord}`} ctx={ctx} ver={ver} asCode={asCode} />;
          }
          if (!part) return null;
          const tail = partIndex === block.parts.length - 1;
          return (
            <Fragment key={`t${partIndex}`}>
              {text(partIndex, part, tail && /^[\s)};\]]*$/.test(part) ? 'ub-text ub-tail' : 'ub-text ub-joint')}
            </Fragment>
          );
        })}
    </div>
  );
}, (a, b) =>
  a.pathKey === b.pathKey && a.bodyKey === b.bodyKey && a.index === b.index && a.ver === b.ver && a.asCode === b.asCode && a.ctx === b.ctx && sameBlock(a.block, b.block));

/** Имя (идентификатор) под точкой экрана. */
function wordAt(x: number, y: number): string | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  let node: Node | null = null;
  let offset = 0;
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    if (p) ({ offsetNode: node, offset } = p);
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (r) ({ startContainer: node, startOffset: offset } = r);
  }
  const text = node?.nodeType === 3 ? node.textContent ?? '' : '';
  if (!text) return null;
  const isW = (c: string) => /[\p{L}\p{N}_$]/u.test(c);
  let a = offset;
  let b = offset;
  while (a > 0 && isW(text[a - 1])) a--;
  while (b < text.length && isW(text[b])) b++;
  const w = text.slice(a, b);
  return /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(w) ? w : null;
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
      <span className="ub-custom-name" title={t('bcUb:custom.badge')}>
        {packNameKey(use.defId) ? t(packNameKey(use.defId)!, { defaultValue: use.name }) : use.name}
      </span>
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
