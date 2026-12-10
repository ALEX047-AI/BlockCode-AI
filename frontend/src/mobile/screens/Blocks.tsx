/**
 * Mob-6: упрощённые блоки — BlockListEditor. Вертикальный список инструкций из /blocks/from-python
 * с отступами: перетаскивание за ⠿ (и ↑/↓ с клавиатуры), «+ блок сюда» из словаря /blocks/vocabulary
 * или строкой Python, правка поля/слота в листе. Генерация — /blocks/to-python (эталонный генератор),
 * сохранение — PUT с base_version: ручные правки кода, сделанные после загрузки блоков, не затираются
 * молча (409 → выбор), перед записью показывается объём изменений.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Blocks as BlocksIcon, FileCode, Plus, Save, Trash2 } from 'lucide-react';
import { Banner, Button, ContextMenu, EmptyState, Input, SegmentedControl, Select, SkeletonRows, type MenuEntry } from '../../ds';
import { api } from '../../api/api';
import { http } from '../../api/http';
import { isApiError } from '../../api/errors';
import { qk, useFileContent, useFiles } from '../../api/hooks';
import type { FileContent } from '../../api/types';
import { toast } from '../../state/notifications';
import { mapi, useVocabulary, type ToPythonResult } from '../data';
import { useMt } from '../i18n';
import {
  ensureVariable,
  findNodeById,
  flatten,
  fromWorkspace,
  insertBlocks,
  insertableBlocks,
  lineForBlock,
  mergeVariables,
  moveBlock,
  nudgeBlock,
  reId,
  removeBlock,
  setField,
  setValueInput,
  skeletonBlock,
  toWorkspace,
  vocabShape,
  type BlockTree,
  type ListRef,
  type RawBlock,
  type Row,
  type VocabBlock,
  type Vocabulary,
  type WorkspaceJson,
} from '../lib/blocks';
import { splitLines } from '../lib/wrap';
import { AppBar, BottomActions, ListRow, MSheet, SectionTitle, errText } from '../ui';

export default function BlocksScreen({ pid }: { pid: string }) {
  const [params] = useSearchParams();
  const path = params.get('f');
  if (!path) return <PickPythonFile pid={pid} />;
  return <BlocksForFile key={path} pid={pid} path={path} />;
}

function PickPythonFile({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const files = useFiles(pid);
  const py = (files.data ?? []).filter((f) => f.path.endsWith('.py'));
  return (
    <div className="bc-m-screen">
      <AppBar title={mt('blocks.title')} subtitle={pid} onBack={() => navigate(`/?p=${encodeURIComponent(pid)}`)} />
      <div className="bc-m-scroll" data-m-scroll>
        <SectionTitle>{mt('blocks.pickFile')}</SectionTitle>
        {files.isLoading && <div className="bc-m-pad"><SkeletonRows rows={6} height={32} /></div>}
        {!files.isLoading && py.length === 0 && <EmptyState icon={BlocksIcon} title={mt('blocks.noPython')} />}
        {py.map((f) => (
          <ListRow key={f.path} icon={FileCode} title={<span className="bc-mono">{f.path}</span>} chevron onTap={() => navigate(`?f=${encodeURIComponent(f.path)}`)} />
        ))}
      </div>
    </div>
  );
}

let idSeq = 0;
/** Уникальный префикс id для вставляемых блоков. */
function nextPrefix(): string {
  idSeq += 1;
  return `m${Date.now().toString(36)}${idSeq}-`;
}

/** Разобрать выражение Python в блок значения (через эталонный импорт /blocks/from-python). */
export async function parseExpression(expr: string): Promise<{ block: RawBlock; variables: WorkspaceJson['variables'] }> {
  const res = await mapi.fromPython(`__slot__ = ${expr}\n`, 'slot.py');
  const ws = res.workspace as WorkspaceJson;
  const top = ws.blocks?.blocks?.[0];
  if (res.unsupported.length || !top || top.type !== 'variables_set' || !top.inputs?.VALUE?.block || top.next) {
    throw new Error(res.unsupported[0]?.message ?? 'not_expression');
  }
  return { block: reId(top.inputs.VALUE.block, nextPrefix()), variables: (ws.variables ?? []).filter((v) => v.name !== '__slot__') };
}

/** Разобрать одну или несколько инструкций Python в блоки-инструкции. */
export async function parseStatements(code: string): Promise<{ blocks: RawBlock[]; variables: WorkspaceJson['variables'] }> {
  const res = await mapi.fromPython(code.endsWith('\n') ? code : `${code}\n`, 'snippet.py');
  if (res.unsupported.length) throw new Error(res.unsupported[0].message);
  const ws = res.workspace as WorkspaceJson;
  const prefix = nextPrefix();
  return { blocks: (ws.blocks?.blocks ?? []).map((b) => reId(b, prefix)), variables: ws.variables ?? [] };
}

/** Текст выражений во входах-значениях блока (генерация обёрток bc_expr_statement). */
async function valueTexts(block: RawBlock, variables: WorkspaceJson['variables']): Promise<Record<string, string>> {
  const entries = Object.entries(block.inputs ?? {}).filter(([, v]) => !!v.block);
  if (!entries.length) return {};
  const ws: WorkspaceJson = {
    blocks: {
      languageVersion: 0,
      blocks: entries.map(([name, v], i) => ({ type: 'bc_expr_statement', id: `wrap-${name}`, inputs: { VALUE: { block: v.block as RawBlock } }, x: 0, y: i * 40 })),
    },
    variables,
  };
  const res = await mapi.toPython(ws);
  const out: Record<string, string> = {};
  for (const [name] of entries) out[name] = lineForBlock(res.code, res.source_map, `wrap-${name}`) ?? '';
  return out;
}

/** Сколько строк различается (грубая оценка объёма изменений перед записью). */
export function changedLines(a: string, b: string): number {
  const la = splitLines(a);
  const lb = splitLines(b);
  let n = 0;
  for (let i = 0; i < Math.max(la.length, lb.length); i++) if (la[i] !== lb[i]) n++;
  return n;
}

function BlocksForFile({ pid, path }: { pid: string; path: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const file = useFileContent(pid, path);
  const vocabQ = useVocabulary();
  const vocab = vocabQ.data ?? null;
  const [base, setBase] = useState<FileContent | null>(null);
  const [tree, setTree] = useState<BlockTree | null>(null);
  const [dirty, setDirty] = useState(false);
  const [view, setView] = useState<'blocks' | 'py'>('blocks');
  const [selected, setSelected] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [slotSheet, setSlotSheet] = useState(false);
  const [insertAt, setInsertAt] = useState<{ list: ListRef; index: number; anchor: HTMLElement | null } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [confirm, setConfirm] = useState<{ code: string; changed: number } | null>(null);
  const [conflict, setConflict] = useState(false);

  // Импорт: текущий код файла → блоки (без сохранения).
  const imported = useQuery({
    queryKey: ['project', pid, 'mobile-blocks', path, base?.version ?? ''],
    enabled: !!base && !!vocab,
    queryFn: () => mapi.fromPython(base!.content, path, pid),
    staleTime: Infinity,
    retry: false,
  });
  useEffect(() => {
    if (file.data && !base) setBase(file.data);
  }, [file.data, base]);
  useEffect(() => {
    if (imported.data && vocab && !tree) setTree(fromWorkspace(imported.data.workspace as WorkspaceJson, vocabShape(vocab), vocab));
  }, [imported.data, vocab, tree]);

  const shapeOf = useMemo(() => vocabShape(vocab), [vocab]);
  const ws = useMemo(() => (tree ? toWorkspace(tree) : null), [tree]);
  // Предпросмотр Python для подписей строк и режима «Py» (эталонный генератор backend).
  const preview = useQuery({
    queryKey: ['mobile-blocks-preview', JSON.stringify(ws)],
    enabled: !!ws && dirty,
    queryFn: () => mapi.toPython(ws as WorkspaceJson),
    placeholderData: (prev) => prev,
    staleTime: Infinity,
    retry: false,
  });
  const labelSource: Pick<ToPythonResult, 'code' | 'source_map'> | null = dirty
    ? preview.data ?? null
    : imported.data && base
      ? { code: base.content, source_map: imported.data.source_map }
      : null;

  const update = useCallback((fn: (t: BlockTree) => BlockTree) => {
    setTree((t) => (t ? fn(t) : t));
    setDirty(true);
  }, []);

  const rows = useMemo(() => (tree ? flatten(tree) : []), [tree]);
  const defOf = (type: string) => vocab?.blocks.find((b) => b.type === type);

  const save = useMutation({
    mutationFn: async ({ code, version }: { code: string; version: string | null }) =>
      api.writeFile(pid, { path, content: code, base_version: version ?? undefined, source: 'blocks' }),
    onSuccess: async (meta, vars) => {
      qc.setQueryData(qk.file(pid, path), { path, content: vars.code, version: meta.version, language: meta.language });
      void qc.invalidateQueries({ queryKey: qk.graph(pid) });
      void qc.invalidateQueries({ queryKey: qk.files(pid) });
      // Состояние блоков на сервере синхронизируется с новым кодом (как у десктопной студии).
      await http('POST', `/projects/${encodeURIComponent(pid)}/blocks/import`, { query: { path } }).catch(() => undefined);
      setBase({ path, content: vars.code, version: meta.version, language: meta.language });
      setDirty(false);
      setConfirm(null);
      toast.ok(mt('blocks.saved'), { message: path });
    },
    onError: (e) => {
      if (isApiError(e) && e.status === 409) {
        setConfirm(null);
        setConflict(true);
      }
    },
  });

  const generate = useMutation({
    mutationFn: () => mapi.toPython(ws as WorkspaceJson),
    onSuccess: (res) => setConfirm({ code: res.code, changed: changedLines(base?.content ?? '', res.code) }),
  });

  const reloadFromCode = async () => {
    const fresh = await api.readFile(pid, path);
    qc.setQueryData(qk.file(pid, path), fresh);
    setConflict(false);
    setTree(null);
    setDirty(false);
    setBase(fresh);
  };
  const overwrite = async () => {
    const fresh = await api.readFile(pid, path);
    const res = await mapi.toPython(ws as WorkspaceJson);
    setConflict(false);
    save.mutate({ code: res.code, version: fresh.version });
  };

  const selNode = tree && selected ? findNodeById(tree, selected) : null;
  const menuItems: MenuEntry[] = menu
    ? [
        { id: 'up', label: mt('blocks.moveUp'), icon: ArrowUp, onSelect: () => update((t) => nudgeBlock(t, menu.id, -1)) },
        { id: 'down', label: mt('blocks.moveDown'), icon: ArrowDown, onSelect: () => update((t) => nudgeBlock(t, menu.id, 1)) },
        {
          id: 'insert',
          label: mt('blocks.insertBelow'),
          icon: Plus,
          onSelect: () => {
            const row = rows.find((r) => r.kind === 'block' && r.id === menu.id);
            if (row) setInsertAt({ list: row.list, index: row.index + 1, anchor: null });
          },
        },
        { separator: true, id: 'sep' },
        { id: 'delete', label: mt('blocks.delete'), icon: Trash2, danger: true, onSelect: () => update((t) => removeBlock(t, menu.id)) },
      ]
    : [];

  const loading = file.isLoading || vocabQ.isLoading || (imported.isLoading && !!base);
  const coverage = imported.data?.coverage;
  return (
    <div className="bc-m-screen" data-testid="m-blocks">
      <AppBar
        title={mt('blocks.titleFile', { name: path.split('/').pop() })}
        subtitle={dirty ? mt('blocks.unsaved') : path}
        onBack={() => navigate(`/p/${encodeURIComponent(pid)}/code?f=${encodeURIComponent(path)}`)}
      />
      <div className="bc-m-pad">
        <SegmentedControl label={mt('blocks.view')} value={view} onChange={setView} options={[{ value: 'blocks', label: mt('blocks.viewBlocks') }, { value: 'py', label: 'Py' }]} />
      </div>
      <div className="bc-m-scroll" data-m-scroll>
        {loading && <div className="bc-m-pad"><SkeletonRows rows={8} height={36} /></div>}
        {(file.error || vocabQ.error || imported.error) && (
          <div className="bc-m-pad"><Banner kind="err" title={mt('blocks.loadFailed')}>{errText(file.error ?? vocabQ.error ?? imported.error)}</Banner></div>
        )}
        {coverage && coverage.supported_statements < coverage.total_statements && (
          <div className="bc-m-pad">
            <Banner kind="warn">{mt('blocks.partial', { supported: coverage.supported_statements, total: coverage.total_statements })}</Banner>
          </div>
        )}
        {conflict && (
          <div className="bc-m-pad" data-testid="m-blocks-conflict">
            <Banner
              kind="err"
              title={mt('blocks.conflictTitle')}
              actions={
                <>
                  <Button size="sm" onClick={() => void reloadFromCode()}>{mt('blocks.reload')}</Button>
                  <Button size="sm" variant="danger" onClick={() => void overwrite()}>{mt('blocks.overwrite')}</Button>
                </>
              }
            >
              {mt('blocks.conflictDesc')}
            </Banner>
          </div>
        )}
        {save.error && !(isApiError(save.error) && save.error.status === 409) && <div className="bc-m-pad"><Banner kind="err">{errText(save.error)}</Banner></div>}
        {generate.error && <div className="bc-m-pad"><Banner kind="err">{errText(generate.error)}</Banner></div>}
        {tree && view === 'blocks' && (
          <BlockListEditor
            rows={rows}
            tree={tree}
            vocab={vocab}
            labelSource={labelSource}
            selected={selected}
            onSelect={(id, el) => {
              setSelected(id);
              setAnchor(el);
              setSlotSheet(true);
            }}
            onMenu={(id, pos) => setMenu({ ...pos, id })}
            onMove={(id, target) => update((t) => moveBlock(t, id, target))}
            onNudge={(id, dir) => update((t) => nudgeBlock(t, id, dir))}
            onInsertAt={(list, index, el) => setInsertAt({ list, index, anchor: el })}
          />
        )}
        {tree && view === 'py' && (
          <pre className="bc-m-pyview bc-mono" data-testid="m-blocks-py">{(dirty ? preview.data?.code : base?.content) ?? ''}</pre>
        )}
      </div>
      <BottomActions>
        <Button
          size="lg"
          variant="primary"
          icon={Save}
          className="bc-m-grow"
          loading={generate.isPending || save.isPending}
          data-testid="m-blocks-save"
          disabledReason={!dirty ? mt('blocks.noChanges') : undefined}
          onClick={() => generate.mutate()}
        >
          {mt('blocks.generateSave')}
        </Button>
      </BottomActions>

      <MSheet
        open={slotSheet && !!selNode}
        onClose={() => setSlotSheet(false)}
        anchor={anchor}
        title={selNode ? mt('blocks.blockSheet', { title: defOf(selNode.block.type)?.title || selNode.block.type }) : ''}
        data-testid="m-slot-sheet"
      >
        {selNode && tree && (
          <SlotEditor
            key={selNode.block.id + JSON.stringify(selNode.block.fields ?? {})}
            block={selNode.block}
            def={defOf(selNode.block.type)}
            tree={tree}
            readOnly={!!defOf(selNode.block.type)?.read_only}
            onField={(field, value) => update((t) => setField(t, selNode.block.id, field, value))}
            onVariable={(field, name) =>
              update((t) => {
                const r = ensureVariable(t, name);
                return setField(r.tree, selNode.block.id, field, { id: r.id });
              })
            }
            onValue={(input, block, vars) => update((t) => setValueInput(mergeVariables(t, vars ?? []), selNode.block.id, input, block))}
            onDelete={() => {
              update((t) => removeBlock(t, selNode.block.id));
              setSlotSheet(false);
            }}
          />
        )}
      </MSheet>

      <InsertSheet
        open={!!insertAt}
        anchor={insertAt?.anchor ?? null}
        vocab={vocab}
        onClose={() => setInsertAt(null)}
        onInsert={(blocks, vars) => {
          if (!insertAt) return;
          update((t) => insertBlocks(mergeVariables(t, vars ?? []), insertAt.list, insertAt.index, blocks, shapeOf, vocab));
          setInsertAt(null);
          if (blocks[0]) {
            setSelected(blocks[0].id);
            setSlotSheet(true);
          }
        }}
        tree={tree}
      />

      <MSheet
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={mt('blocks.confirmTitle')}
        footer={
          <>
            <Button size="lg" className="bc-m-grow" onClick={() => setConfirm(null)}>{mt('common.cancel')}</Button>
            <Button size="lg" variant="primary" className="bc-m-grow" loading={save.isPending} data-testid="m-blocks-confirm" onClick={() => confirm && save.mutate({ code: confirm.code, version: base?.version ?? null })}>
              {mt('common.save')}
            </Button>
          </>
        }
      >
        {confirm && (
          <>
            <p className="bc-m-para">{mt('blocks.confirmDesc', { count: confirm.changed, path })}</p>
            <pre className="bc-m-pyview bc-mono bc-m-pyview--short">{confirm.code}</pre>
          </>
        )}
      </MSheet>
      <ContextMenu state={menu} items={menuItems} onClose={() => setMenu(null)} label={mt('blocks.menu')} />
    </div>
  );
}

export interface BlockListEditorProps {
  rows: Row[];
  tree: BlockTree;
  vocab: Vocabulary | null;
  labelSource: Pick<ToPythonResult, 'code' | 'source_map'> | null;
  selected: string | null;
  onSelect: (id: string, el: HTMLElement) => void;
  onMenu: (id: string, pos: { x: number; y: number }) => void;
  onMove: (id: string, target: { list: ListRef; index: number }) => void;
  onNudge: (id: string, dir: -1 | 1) => void;
  onInsertAt: (list: ListRef, index: number, el: HTMLElement | null) => void;
}

/** Вертикальный список блоков: ⠿ — перетаскивание (указатель) или ↑/↓ (клавиатура). */
export function BlockListEditor({ rows, vocab, labelSource, selected, onSelect, onMenu, onMove, onNudge, onInsertAt }: BlockListEditorProps) {
  const mt = useMt();
  const listRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; over: number | null } | null>(null);
  const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({ timer: null, fired: false });
  const title = (type: string) => vocab?.blocks.find((b) => b.type === type)?.title || type;

  /** Индекс строки под указателем (по прямоугольникам строк). */
  const rowAt = (y: number): number | null => {
    const els = listRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (y >= r.top && y < r.bottom) return Number(el.dataset.row);
    }
    return els.length ? rows.length : null;
  };
  const targetFor = (i: number): { list: ListRef; index: number } => {
    const r = rows[i];
    if (!r) return { list: { parentId: null, input: null }, index: Number.MAX_SAFE_INTEGER };
    return { list: r.list, index: r.index };
  };

  const onHandleDown = (id: string) => (e: RPointerEvent<HTMLElement>) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ id, over: null });
  };
  const onHandleMove = (e: RPointerEvent<HTMLElement>) => {
    if (!drag) return;
    setDrag({ ...drag, over: rowAt(e.clientY) });
  };
  const onHandleUp = () => {
    if (drag && drag.over !== null) {
      const from = rows.findIndex((r) => r.kind === 'block' && r.id === drag.id);
      if (drag.over !== from) onMove(drag.id, targetFor(drag.over));
    }
    setDrag(null);
  };
  const onHandleKey = (id: string) => (e: RKeyboardEvent) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onNudge(id, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onNudge(id, 1);
    }
  };

  return (
    <div ref={listRef} className="bc-m-blocks" role="list" aria-label={mt('blocks.listAria')} data-testid="m-block-list">
      {rows.map((r, i) => {
        const indent = { paddingLeft: `calc(var(--space-3) + ${r.depth} * var(--space-5))` };
        const dropMark = drag && drag.over === i ? ' bc-m-block--drop' : '';
        if (r.kind === 'slot') {
          return (
            <div key={`slot-${r.list.parentId}-${r.list.input}`} data-row={i} className={`bc-m-blockslot${dropMark}`} style={indent} role="listitem">
              {r.branch && <span className="bc-m-branch">{mt('blocks.branch', { name: r.branch })}</span>}
              <button type="button" className="bc-m-addblock" onClick={(e) => onInsertAt(r.list, 0, e.currentTarget)} data-testid="m-add-block-slot">
                {mt('blocks.addHere')}
              </button>
            </div>
          );
        }
        const line = labelSource ? lineForBlock(labelSource.code, labelSource.source_map, r.id) : null;
        const isSel = selected === r.id;
        return (
          <div key={r.id} data-row={i} role="listitem" className={`bc-m-block${isSel ? ' bc-m-block--sel' : ''}${drag?.id === r.id ? ' bc-m-block--dragging' : ''}${dropMark}`} style={indent} data-block-id={r.id} data-testid={`m-block-${r.id}`}>
            {r.branch && <span className="bc-m-branch">{mt('blocks.branch', { name: r.branch })}</span>}
            <div className="bc-m-block__main">
              <button
                type="button"
                className="bc-m-handle"
                aria-label={mt('blocks.handle', { title: title(r.type) })}
                aria-keyshortcuts="ArrowUp ArrowDown"
                onPointerDown={onHandleDown(r.id)}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={onHandleKey(r.id)}
                data-testid={`m-handle-${r.id}`}
              >
                ⠿
              </button>
              <button
                type="button"
                className="bc-m-block__body"
                style={{ borderLeftColor: categoryColor(vocab?.blocks.find((b) => b.type === r.type)?.category) }}
                onClick={(e) => {
                  if (press.current.fired) {
                    press.current.fired = false;
                    return;
                  }
                  onSelect(r.id, e.currentTarget.closest('[data-row]') as HTMLElement);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  press.current.fired = true;
                  onMenu(r.id, { x: e.clientX, y: e.clientY });
                }}
                onPointerDown={(e) => {
                  const pos = { x: e.clientX, y: e.clientY };
                  press.current.fired = false;
                  press.current.timer = setTimeout(() => {
                    press.current.fired = true;
                    onMenu(r.id, pos);
                  }, 500);
                }}
                onPointerUp={() => press.current.timer && clearTimeout(press.current.timer)}
                onPointerLeave={() => press.current.timer && clearTimeout(press.current.timer)}
              >
                <span className="bc-m-block__code bc-mono">{line ?? title(r.type)}</span>
                <span className="bc-m-block__type">{title(r.type)}</span>
              </button>
            </div>
            {isSel && (
              <button type="button" className="bc-m-addblock" onClick={(e) => onInsertAt(r.list, r.index + 1, e.currentTarget)} data-testid="m-add-block-after">
                {mt('blocks.addHere')}
              </button>
            )}
          </div>
        );
      })}
      <div data-row={rows.length} className={`bc-m-blockslot${drag && drag.over === rows.length ? ' bc-m-block--drop' : ''}`}>
        <button type="button" className="bc-m-addblock" onClick={(e) => onInsertAt({ parentId: null, input: null }, Number.MAX_SAFE_INTEGER, e.currentTarget)} data-testid="m-add-block-end">
          {mt('blocks.addHere')}
        </button>
      </div>
    </div>
  );
}

const CATEGORY_VAR: Record<string, string> = {
  Logic: 'var(--b-logic)',
  Conditions: 'var(--b-logic)',
  Loops: 'var(--b-loop)',
  Mathematics: 'var(--b-math)',
  Variables: 'var(--b-var)',
  Functions: 'var(--b-fn)',
  Classes: 'var(--b-cls)',
  'Input/Output': 'var(--b-io)',
  Exceptions: 'var(--b-exc)',
  AI: 'var(--ai)',
};

function categoryColor(cat: string | undefined): string {
  return (cat && CATEGORY_VAR[cat]) || 'var(--line2)';
}

/* ------------------------------------------------------------ правка слота */

interface SlotEditorProps {
  block: RawBlock;
  def: VocabBlock | undefined;
  tree: BlockTree;
  readOnly: boolean;
  onField: (field: string, value: unknown) => void;
  onVariable: (field: string, name: string) => void;
  onValue: (input: string, block: RawBlock | null, vars?: WorkspaceJson['variables']) => void;
  onDelete: () => void;
}

function SlotEditor({ block, def, tree, readOnly, onField, onVariable, onValue, onDelete }: SlotEditorProps) {
  const mt = useMt();
  const valueInputs = useMemo(() => {
    const declared = (def?.inputs ?? []).filter((i) => i.kind === 'value' && !i.name.includes('…')).map((i) => i.name);
    const present = Object.keys(block.inputs ?? {});
    return [...new Set([...declared, ...present])];
  }, [def, block.inputs]);
  const texts = useQuery({
    queryKey: ['mobile-slot-texts', JSON.stringify(block.inputs ?? {})],
    queryFn: () => valueTexts(block, tree.variables),
    staleTime: Infinity,
    retry: false,
  });
  if (readOnly) {
    return (
      <>
        <Banner kind="info">{mt('blocks.readOnly')}</Banner>
        <pre className="bc-m-pyview bc-mono bc-m-pyview--short">{String(block.fields?.CODE ?? '')}</pre>
      </>
    );
  }
  return (
    <div className="bc-m-stack" data-testid="m-slot-editor">
      {(def?.fields ?? []).map((f) => {
        const raw = block.fields?.[f.name];
        if (f.kind === 'field_variable') {
          const vid = (raw as { id?: string } | undefined)?.id;
          const name = tree.variables.find((v) => v.id === vid)?.name ?? '';
          return <FieldText key={f.name} label={mt('blocks.variable')} value={name} mono onCommit={(v) => v.trim() && onVariable(f.name, v.trim())} />;
        }
        if (f.kind === 'field_dropdown' && f.options) {
          return (
            <Select
              key={f.name}
              label={f.name}
              value={String(raw ?? f.options[0][1])}
              options={f.options.map(([label, value]) => ({ value, label }))}
              onChange={(v) => onField(f.name, v)}
            />
          );
        }
        if (f.kind === 'field_number') {
          return <FieldText key={f.name} label={f.name} value={String(raw ?? 0)} mono onCommit={(v) => Number.isFinite(Number(v)) && onField(f.name, Number(v))} />;
        }
        return <FieldText key={f.name} label={f.name} value={String(raw ?? '')} mono onCommit={(v) => onField(f.name, v)} />;
      })}
      {valueInputs.map((name) => (
        <ValueSlot key={name} name={name} text={texts.data?.[name] ?? ''} loading={texts.isLoading} onValue={(b, vars) => onValue(name, b, vars)} />
      ))}
      <div className="bc-m-sheetactions">
        <Button size="lg" variant="danger" icon={Trash2} onClick={onDelete}>{mt('blocks.delete')}</Button>
      </div>
    </div>
  );
}

function FieldText({ label, value, mono, onCommit }: { label: string; value: string; mono?: boolean; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <label className="bc-m-field">
      <span className="bc-label">{label}</span>
      <Input className={`bc-m-input${mono ? '' : ''}`} sans={!mono} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onCommit(v)} onKeyDown={(e) => e.key === 'Enter' && onCommit(v)} />
    </label>
  );
}

/** Слот значения: выражение Python, разбирается эталонным импортом в блоки. */
function ValueSlot({ name, text, loading, onValue }: { name: string; text: string; loading: boolean; onValue: (b: RawBlock | null, vars?: WorkspaceJson['variables']) => void }) {
  const mt = useMt();
  const [v, setV] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const value = v ?? text;
  const apply = async () => {
    setErr(null);
    if (!value.trim()) {
      onValue(null);
      return;
    }
    setBusy(true);
    try {
      const r = await parseExpression(value.trim());
      onValue(r.block, r.variables);
      setV(null);
    } catch (e) {
      setErr(errText(e) === 'not_expression' ? mt('blocks.notExpression') : errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bc-m-field">
      <span className="bc-label">{mt('blocks.slot', { name })}</span>
      <div className="bc-m-inline">
        <Input className="bc-m-input" value={value} placeholder={loading ? mt('common.loading') : mt('blocks.emptySlot')} aria-label={mt('blocks.slot', { name })} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void apply()} data-testid={`m-slot-${name}`} />
        <Button size="lg" loading={busy} disabledReason={v === null ? mt('blocks.noChanges') : undefined} onClick={() => void apply()} data-testid={`m-slot-apply-${name}`}>
          {mt('blocks.apply')}
        </Button>
      </div>
      {err && <span className="bc-m-error">{err}</span>}
    </div>
  );
}

/* ---------------------------------------------------------- вставка блока */

function InsertSheet({ open, anchor, vocab, tree, onClose, onInsert }: { open: boolean; anchor: HTMLElement | null; vocab: Vocabulary | null; tree: BlockTree | null; onClose: () => void; onInsert: (blocks: RawBlock[], vars?: WorkspaceJson['variables']) => void }) {
  const mt = useMt();
  const [mode, setMode] = useState<'vocab' | 'python'>('vocab');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cat, setCat] = useState<string>('');
  const list = useMemo(() => insertableBlocks(vocab), [vocab]);
  const cats = useMemo(() => [...new Set(list.map((b) => b.category))], [list]);
  const shown = list.filter((b) => !cat || b.category === cat);
  const addFromVocab = (def: VocabBlock) => {
    const id = `${nextPrefix()}${def.type}`;
    const needsVar = def.fields.some((f) => f.kind === 'field_variable');
    if (needsVar && tree) {
      const r = ensureVariable(tree, 'x');
      onInsert([skeletonBlock(def, id, r.id)], r.tree.variables.filter((v) => v.id === r.id));
      return;
    }
    onInsert([skeletonBlock(def, id)]);
  };
  const addPython = async () => {
    setErr(null);
    setBusy(true);
    try {
      const r = await parseStatements(code);
      if (!r.blocks.length) throw new Error(mt('blocks.nothingParsed'));
      onInsert(r.blocks, r.variables);
      setCode('');
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <MSheet open={open} onClose={onClose} anchor={anchor} title={mt('blocks.insertTitle')} data-testid="m-insert-sheet">
      <SegmentedControl label={mt('blocks.insertMode')} value={mode} onChange={setMode} options={[{ value: 'vocab', label: mt('blocks.fromVocab') }, { value: 'python', label: mt('blocks.fromPython') }]} />
      {mode === 'python' ? (
        <div className="bc-m-stack">
          <textarea className="bc-m-lineinput bc-mono" rows={3} value={code} placeholder={'left = evaluate(node.left)'} aria-label={mt('blocks.fromPython')} onChange={(e) => setCode(e.target.value)} data-testid="m-insert-python" spellCheck={false} autoCapitalize="none" />
          {err && <span className="bc-m-error">{err}</span>}
          <Button size="lg" variant="primary" loading={busy} disabledReason={code.trim() ? undefined : mt('blocks.enterCode')} onClick={() => void addPython()} data-testid="m-insert-python-apply">
            {mt('blocks.insert')}
          </Button>
        </div>
      ) : (
        <>
          <div className="bc-m-chips" role="group" aria-label={mt('blocks.category')}>
            <button type="button" className={`bc-chip${!cat ? ' bc-chip--on' : ''}`} onClick={() => setCat('')}>{mt('blocks.all')}</button>
            {cats.map((c) => (
              <button key={c} type="button" className={`bc-chip${cat === c ? ' bc-chip--on' : ''}`} onClick={() => setCat(c)}>{c}</button>
            ))}
          </div>
          <div role="list">
            {shown.map((b) => (
              <ListRow key={b.type} role="listitem" data-testid={`m-vocab-${b.type}`} title={b.title || b.type} subtitle={<span className="bc-mono">{b.python.split('\n')[0]}</span>} onTap={() => addFromVocab(b)} />
            ))}
          </div>
        </>
      )}
    </MSheet>
  );
}
