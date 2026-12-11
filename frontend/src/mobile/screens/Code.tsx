/**
 * Mob-2 / Mob-5: файлы проекта, просмотр кода с переносом строк (исходные номера, у перенесённых
 * частей номера нет), правка строки с панелью символов Python над клавиатурой и сохранением
 * через PUT с base_version (409 — честный конфликт, правка не теряется).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Blocks, ChevronDown, ChevronRight, File, FileCode, FilePlus, Folder, Map as MapIcon, Pencil, Search, Sparkles, X } from 'lucide-react';
import { Banner, Button, ContextMenu, EmptyState, Icon, IconButton, Input, SkeletonRows, StatusDot, type MenuEntry } from '../../ds';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import { qk, useFileContent, useFiles, useSaveFile } from '../../api/hooks';
import type { Diagnostic, FileContent, FileMeta } from '../../api/types';
import { useProjectStore } from '../../state/project';
import { toast } from '../../state/notifications';
import { useUiStore } from '../../state/ui';
import { useMt } from '../i18n';
import { gutterWidth, splitLines, wrapContent, type WrappedRow } from '../lib/wrap';
import { sliceTokens, tokenizeLine } from '../lib/highlight';
import { PY_SYMBOLS, applySymbol, getLine, replaceLine, type EditState } from '../lib/lineEdit';
import { AppBar, BottomActions, ListRow, MSheet, errText } from '../ui';

export default function CodeScreen({ pid }: { pid: string }) {
  const [params, setParams] = useSearchParams();
  const path = params.get('f');
  const line = Number(params.get('line')) || null;
  const edit = Number(params.get('edit')) || null;
  if (path && edit) {
    return (
      <LineEditorScreen
        pid={pid}
        path={path}
        line={edit}
        onDone={() => {
          const next = new URLSearchParams(params);
          next.delete('edit');
          next.set('line', String(edit));
          setParams(next, { replace: true });
        }}
      />
    );
  }
  if (path) return <CodeViewScreen pid={pid} path={path} focusLine={line} />;
  return <FilesScreen pid={pid} />;
}

/* ------------------------------------------------------------------ файлы */

interface DirEntry {
  dirs: Map<string, DirEntry>;
  files: FileMeta[];
}

export function buildDirs(files: FileMeta[]): DirEntry {
  const root: DirEntry = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let cur = root;
    for (const part of parts.slice(0, -1)) {
      let next = cur.dirs.get(part);
      if (!next) {
        next = { dirs: new Map(), files: [] };
        cur.dirs.set(part, next);
      }
      cur = next;
    }
    cur.files.push(f);
  }
  return root;
}

function FilesScreen({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const files = useFiles(pid);
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const list = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (files.data ?? []).filter((f) => !q || f.path.toLowerCase().includes(q));
  }, [files.data, filter]);
  const tree = useMemo(() => buildDirs(list), [list]);
  const open = (p: string) => navigate(`?f=${encodeURIComponent(p)}`);
  const rows: JSX.Element[] = [];
  const walk = (d: DirEntry, prefix: string, depth: number) => {
    for (const [name, sub] of [...d.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const p = prefix ? `${prefix}/${name}` : name;
      const isCollapsed = collapsed.has(p);
      rows.push(
        <ListRow
          key={`d:${p}`}
          depth={depth}
          leading={<Icon icon={isCollapsed ? ChevronRight : ChevronDown} size={16} />}
          icon={Folder}
          title={name}
          aria-expanded={!isCollapsed}
          onTap={() => setCollapsed((s) => {
            const n = new Set(s);
            if (n.has(p)) n.delete(p);
            else n.add(p);
            return n;
          })}
        />,
      );
      if (!isCollapsed) walk(sub, p, depth + 1);
    }
    for (const f of [...d.files].sort((a, b) => a.path.localeCompare(b.path))) {
      rows.push(
        <ListRow
          key={f.path}
          depth={depth}
          data-testid={`m-file-${f.path}`}
          icon={f.language === 'python' ? FileCode : File}
          title={<span className="bc-mono">{f.path.split('/').pop()}</span>}
          trailing={f.origin === 'ai' ? <span className="bc-m-ai-tag">AI</span> : undefined}
          onTap={() => open(f.path)}
        />,
      );
    }
  };
  walk(tree, '', 0);
  return (
    <div className="bc-m-screen" data-testid="m-files">
      <AppBar title={mt('files.title')} subtitle={pid} onBack={() => navigate(`/?p=${encodeURIComponent(pid)}`)} />
      <div className="bc-m-scroll" data-m-scroll>
        <div className="bc-m-pad">
          <Input search sans className="bc-m-input" placeholder={mt('files.find')} aria-label={mt('files.find')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        {files.isLoading && <div className="bc-m-pad"><SkeletonRows rows={8} height={32} /></div>}
        {files.error && <div className="bc-m-pad"><Banner kind="err" title={mt('files.loadFailed')}>{errText(files.error)}</Banner></div>}
        {!files.isLoading && list.length === 0 && !files.error && <EmptyState icon={Folder} title={mt('files.empty')} />}
        <div role="list">{rows}</div>
      </div>
      <BottomActions>
        <Button size="lg" icon={FilePlus} className="bc-m-grow" onClick={() => setCreating(true)} data-testid="m-new-file">
          {mt('files.new')}
        </Button>
      </BottomActions>
      <NewFileSheet pid={pid} open={creating} onClose={() => setCreating(false)} onCreated={open} />
    </div>
  );
}

function NewFileSheet({ pid, open, onClose, onCreated }: { pid: string; open: boolean; onClose: () => void; onCreated: (p: string) => void }) {
  const mt = useMt();
  const save = useSaveFile(pid);
  const [name, setName] = useState('');
  const submit = () => {
    const p = name.trim();
    if (!p) return;
    save.mutate(
      { path: p, content: '', source: 'mobile' },
      {
        onSuccess: (meta) => {
          onClose();
          setName('');
          onCreated(meta.path);
        },
      },
    );
  };
  return (
    <MSheet
      open={open}
      onClose={onClose}
      title={mt('files.new')}
      footer={
        <Button variant="primary" size="lg" className="bc-m-grow" loading={save.isPending} onClick={submit} disabledReason={name.trim() ? undefined : mt('files.nameRequired')}>
          {mt('files.create')}
        </Button>
      }
    >
      <Input className="bc-m-input" autoFocus placeholder="calculator/utils.py" aria-label={mt('files.path')} value={name} onChange={(e) => setName(e.target.value)} />
      {save.error && <Banner kind="err">{errText(save.error)}</Banner>}
    </MSheet>
  );
}

/* --------------------------------------------------------- просмотр кода */

const FALLBACK_COLS = 40;

/** Ширина области кода в символах моноширинного шрифта (ResizeObserver). */
function useColumns(ref: React.RefObject<HTMLElement | null>, gutter: number): number {
  const [cols, setCols] = useState(FALLBACK_COLS);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const probe = document.createElement('span');
    probe.className = 'bc-m-code__probe';
    probe.textContent = '0000000000';
    el.appendChild(probe);
    const measure = () => {
      const ch = probe.getBoundingClientRect().width / 10;
      const w = el.clientWidth;
      if (ch > 0 && w > 0) setCols(Math.max(12, Math.floor(w / ch) - gutter - 3));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      probe.remove();
    };
  }, [ref, gutter]);
  return cols;
}

export interface CodeViewProps {
  content: string;
  /** Ширина в символах; по умолчанию измеряется. */
  cols?: number;
  selectedLine?: number | null;
  matches?: Set<number>;
  diagnostics?: Diagnostic[];
  onLineTap?: (line: number, el: HTMLElement) => void;
  onLineLongPress?: (line: number, pos: { x: number; y: number }) => void;
}

/** Код с переносом строк: номер только у первой части строки. */
export function CodeView({ content, cols: forcedCols, selectedLine, matches, diagnostics, onLineTap, onLineLongPress }: CodeViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const lineCount = useMemo(() => splitLines(content).length, [content]);
  const gutter = gutterWidth(lineCount);
  const measured = useColumns(ref, gutter);
  const cols = forcedCols ?? measured;
  const lines = useMemo(() => splitLines(content), [content]);
  const rows = useMemo(() => wrapContent(content, cols), [content, cols]);
  const toks = useMemo(() => lines.map(tokenizeLine), [lines]);
  const diagLines = useMemo(() => {
    const m = new Map<number, Diagnostic['severity']>();
    for (const d of diagnostics ?? []) if (!m.has(d.line) || d.severity === 'error') m.set(d.line, d.severity);
    return m;
  }, [diagnostics]);
  const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean; x: number; y: number }>({ timer: null, fired: false, x: 0, y: 0 });
  const lineOf = (target: EventTarget | null): { line: number; el: HTMLElement } | null => {
    const el = (target as HTMLElement | null)?.closest?.('[data-line]') as HTMLElement | null;
    if (!el) return null;
    return { line: Number(el.dataset.line), el };
  };
  return (
    <div
      ref={ref}
      className="bc-m-code"
      style={{ ['--m-gutter' as string]: `${gutter + 1}ch` }}
      role="list"
      aria-label="code"
      data-testid="m-code"
      onClick={(e) => {
        if (press.current.fired) {
          press.current.fired = false;
          return;
        }
        const hit = lineOf(e.target);
        if (hit) onLineTap?.(hit.line, lineEl(ref.current, hit.line) ?? hit.el);
      }}
      onContextMenu={(e) => {
        const hit = lineOf(e.target);
        if (!hit || !onLineLongPress) return;
        e.preventDefault();
        press.current.fired = true;
        onLineLongPress(hit.line, { x: e.clientX, y: e.clientY });
      }}
      onPointerDown={(e) => {
        const hit = lineOf(e.target);
        if (!hit || !onLineLongPress) return;
        press.current.fired = false;
        press.current.x = e.clientX;
        press.current.y = e.clientY;
        press.current.timer = setTimeout(() => {
          press.current.fired = true;
          onLineLongPress(hit.line, { x: press.current.x, y: press.current.y });
        }, 500);
      }}
      onPointerMove={(e) => {
        if (press.current.timer && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) clearTimeout(press.current.timer);
      }}
      onPointerUp={() => press.current.timer && clearTimeout(press.current.timer)}
      onPointerCancel={() => press.current.timer && clearTimeout(press.current.timer)}
    >
      {rows.map((r, i) => (
        <CodeRow
          key={i}
          row={r}
          line={lines[r.srcLine - 1] ?? ''}
          toks={toks[r.srcLine - 1] ?? []}
          selected={selectedLine === r.srcLine}
          match={matches?.has(r.srcLine) ?? false}
          diag={r.lineNo !== null ? diagLines.get(r.srcLine) : undefined}
        />
      ))}
    </div>
  );
}

function lineEl(root: HTMLElement | null, line: number): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-line="${line}"][data-first="1"]`) ?? null;
}

function CodeRow({ row, line, toks, selected, match, diag }: { row: WrappedRow; line: string; toks: ReturnType<typeof tokenizeLine>; selected: boolean; match: boolean; diag?: Diagnostic['severity'] }) {
  const parts = sliceTokens(toks, row.start, row.start + row.text.length);
  return (
    <div
      role="listitem"
      className={`bc-m-code__row${selected ? ' bc-m-code__row--sel' : ''}${match ? ' bc-m-code__row--match' : ''}${row.lineNo === null ? ' bc-m-code__row--cont' : ''}`}
      data-line={row.srcLine}
      data-first={row.lineNo !== null ? '1' : '0'}
    >
      <span className="bc-m-code__ln" aria-hidden={row.lineNo === null || undefined}>
        {diag && <span className={`bc-m-code__diag bc-m-code__diag--${diag}`} aria-label={diag} />}
        {row.lineNo ?? ''}
      </span>
      <span className="bc-m-code__tx" style={row.indent ? { paddingLeft: `${row.indent}ch` } : undefined}>
        {parts.length === 0 ? ' ' : parts.map((p, i) => (p.kind === 'tx' ? <span key={i}>{line.slice(p.start, p.end)}</span> : <span key={i} className={`bc-m-tok-${p.kind}`}>{line.slice(p.start, p.end)}</span>))}
      </span>
    </div>
  );
}

function useDiagnostics(pid: string, file: FileContent | undefined) {
  return useQuery({
    queryKey: ['project', pid, 'diag', file?.path ?? '', file?.version ?? ''],
    enabled: !!file && file.language === 'python',
    queryFn: async () => (await api.analyze({ [file!.path]: file!.content }, pid)).diagnostics.filter((d) => d.file === file!.path),
    staleTime: 60_000,
    retry: false,
  });
}

function CodeViewScreen({ pid, path, focusLine }: { pid: string; path: string; focusLine: number | null }) {
  const mt = useMt();
  const navigate = useNavigate();
  const file = useFileContent(pid, path);
  const diags = useDiagnostics(pid, file.data);
  const openFile = useProjectStore((s) => s.openFile);
  const [selected, setSelected] = useState<number | null>(focusLine);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; line: number } | null>(null);
  const [find, setFind] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Общее состояние с десктопом: файл открыт в сторе проекта.
  useEffect(() => {
    if (file.data) openFile(path, { baseVersion: file.data.version, preview: false });
  }, [file.data, path, openFile]);

  // Переход к строке (из трассы, проблем, карты) — прокрутка к ней.
  useEffect(() => {
    if (!focusLine || !file.data) return;
    setSelected(focusLine);
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-line="${focusLine}"][data-first="1"]`);
    el?.scrollIntoView?.({ block: 'center' });
  }, [focusLine, file.data]);

  const matches = useMemo(() => {
    const q = (find ?? '').trim().toLowerCase();
    const set = new Set<number>();
    if (!q || !file.data) return set;
    splitLines(file.data.content).forEach((l, i) => l.toLowerCase().includes(q) && set.add(i + 1));
    return set;
  }, [find, file.data]);

  useEffect(() => {
    const first = [...matches][0];
    if (!first) return;
    scrollRef.current?.querySelector<HTMLElement>(`[data-line="${first}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [matches]);

  const errors = (diags.data ?? []).filter((d) => d.severity === 'error').length;
  const warnings = (diags.data ?? []).filter((d) => d.severity === 'warning').length;
  const name = path.split('/').pop() ?? path;
  const goEdit = (line: number) => navigate(`?f=${encodeURIComponent(path)}&edit=${line}`);
  const askAi = (line: number) => navigate(`?f=${encodeURIComponent(path)}&line=${line}&tab=ai&ctx=${encodeURIComponent(`${path}:${line}`)}`);
  const menuItems: MenuEntry[] = menu
    ? [
        { id: 'edit', label: mt('code.editLine'), icon: Pencil, onSelect: () => goEdit(menu.line) },
        { id: 'ai', label: mt('code.askAi'), icon: Sparkles, onSelect: () => askAi(menu.line) },
        { id: 'blocks', label: mt('code.showBlocks'), icon: Blocks, disabled: !path.endsWith('.py'), reason: path.endsWith('.py') ? undefined : mt('code.notPython'), onSelect: () => navigate(`/p/${encodeURIComponent(pid)}/blocks?f=${encodeURIComponent(path)}`) },
      ]
    : [];

  return (
    <div className="bc-m-screen" data-testid="m-codeview">
      <AppBar
        title={<span className="bc-mono">{name}</span>}
        subtitle={path !== name ? path : undefined}
        onBack={() => navigate(`/p/${encodeURIComponent(pid)}/code`)}
        actions={<IconButton icon={find === null ? Search : X} label={find === null ? mt('code.find') : mt('common.close')} className="bc-m-touch" tooltip={false} onClick={() => setFind(find === null ? '' : null)} />}
      />
      {find !== null && (
        <div className="bc-m-pad bc-m-findbar">
          <Input search sans autoFocus className="bc-m-input" placeholder={mt('code.find')} aria-label={mt('code.find')} value={find} onChange={(e) => setFind(e.target.value)} />
          <span className="bc-faint" aria-live="polite">{mt('code.matches', { count: matches.size })}</span>
        </div>
      )}
      <div className="bc-m-scroll" data-m-scroll ref={scrollRef}>
        {file.isLoading && <div className="bc-m-pad"><SkeletonRows rows={12} height={16} /></div>}
        {file.error && (
          <div className="bc-m-pad">
            <Banner kind="err" title={mt('code.loadFailed')} actions={<Button size="sm" onClick={() => void file.refetch()}>{mt('common.retry')}</Button>}>
              {errText(file.error)}
            </Banner>
          </div>
        )}
        {file.data && (
          <CodeView
            content={file.data.content}
            selectedLine={selected}
            matches={matches}
            diagnostics={diags.data}
            onLineTap={(line, el) => {
              setSelected(line);
              setAnchor(el);
              setSheet(true);
            }}
            onLineLongPress={(line, pos) => {
              setSelected(line);
              setMenu({ ...pos, line });
            }}
          />
        )}
        {file.data && (
          <div className="bc-m-problems" data-testid="m-problems">
            <span className="bc-label">{mt('code.problems')}</span>
            <StatusDot status="err">{String(errors)}</StatusDot>
            <StatusDot status="warn">{String(warnings)}</StatusDot>
            {diags.error && <span className="bc-faint">{mt('code.problemsUnavailable')}</span>}
          </div>
        )}
        {(diags.data ?? []).map((d, i) => (
          <ListRow
            key={i}
            title={<StatusDot status={d.severity === 'error' ? 'err' : d.severity === 'warning' ? 'warn' : 'acc'}>{d.message}</StatusDot>}
            subtitle={`${d.code} · ${mt('code.lineN', { line: d.line })}`}
            onTap={() => navigate(`?f=${encodeURIComponent(path)}&line=${d.line}`)}
          />
        ))}
      </div>
      <BottomActions>
        <Button size="lg" icon={Pencil} className="bc-m-grow" data-testid="m-edit-line" disabledReason={selected ? undefined : mt('code.selectLineFirst')} onClick={() => selected && goEdit(selected)}>
          {selected ? mt('code.editLineN', { line: selected }) : mt('code.editLine')}
        </Button>
        <Button size="lg" variant="ai" icon={Sparkles} onClick={() => askAi(selected ?? 1)}>
          {mt('code.askAiShort')}
        </Button>
      </BottomActions>
      <MSheet open={sheet && !!selected} onClose={() => setSheet(false)} title={mt('code.lineSheet', { line: selected ?? 0 })} anchor={anchor} data-testid="m-line-sheet">
        {file.data && selected && <pre className="bc-m-linepreview bc-mono">{getLine(file.data.content, selected) || ' '}</pre>}
        {(diags.data ?? []).filter((d) => d.line === selected).map((d, i) => (
          <StatusDot key={i} status={d.severity === 'error' ? 'err' : 'warn'}>{d.message}</StatusDot>
        ))}
        <div className="bc-m-sheetactions">
          <Button size="lg" icon={Pencil} onClick={() => selected && goEdit(selected)} data-testid="m-sheet-edit">{mt('code.editLine')}</Button>
          <Button size="lg" variant="ai" icon={Sparkles} onClick={() => selected && askAi(selected)}>{mt('code.askAi')}</Button>
          <Button size="lg" icon={MapIcon} onClick={() => navigate(`/p/${encodeURIComponent(pid)}/map`)}>{mt('code.showMap')}</Button>
        </div>
      </MSheet>
      <ContextMenu state={menu} items={menuItems} onClose={() => setMenu(null)} label={mt('code.lineMenu')} />
    </div>
  );
}

/* ---------------------------------------------------------- правка строки */

/** Состояние конфликта версий при сохранении. */
interface Conflict {
  currentVersion: string | null;
  serverLine: string | null;
}

export interface LineEditorProps {
  pid: string;
  path: string;
  line: number;
  onDone: () => void;
}

/** Экран «Правка строки N»: одно поле, панель символов Python над клавиатурой, Отмена / Сохранить. */
export function LineEditorScreen({ pid, path, line, onDone }: LineEditorProps) {
  const mt = useMt();
  const qc = useQueryClient();
  const file = useFileContent(pid, path);
  const save = useSaveFile(pid);
  const tabSize = useUiStore((s) => s.editor?.tab_size ?? 4);
  const markSaved = useProjectStore((s) => s.markSaved);
  const [value, setValue] = useState<string | null>(null);
  const [base, setBase] = useState<FileContent | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const kb = useKeyboardInset();

  // База правки фиксируется при открытии: сохранение идёт с её версией (base_version).
  useEffect(() => {
    if (file.data && !base) {
      setBase(file.data);
      setValue(getLine(file.data.content, line));
    }
  }, [file.data, base, line]);

  const lineCount = base ? splitLines(base.content).length : 0;
  const outOfRange = !!base && line > lineCount;
  const original = base ? getLine(base.content, line) : '';
  const changed = value !== null && value !== original;

  const selFrame = useRef<number | null>(null);
  const applyKey = (k: (typeof PY_SYMBOLS)[number]) => {
    const el = inputRef.current;
    if (value === null) return;
    if (k.action === 'undo') {
      const prev = history[history.length - 1];
      if (prev !== undefined) {
        setValue(prev);
        setHistory((h) => h.slice(0, -1));
      }
      return;
    }
    const st: EditState = { text: value, selStart: el?.selectionStart ?? value.length, selEnd: el?.selectionEnd ?? value.length };
    const next = applySymbol(st, k, tabSize);
    setHistory((h) => [...h, value]);
    setValue(next.text);
    // Курсор ставится в следующем кадре; если пользователь успел изменить текст раньше, кадр отменяется,
    // иначе устаревшее выделение перенесло бы следующий ввод в середину строки.
    if (selFrame.current !== null) cancelAnimationFrame(selFrame.current);
    selFrame.current = requestAnimationFrame(() => {
      selFrame.current = null;
      el?.focus();
      el?.setSelectionRange(next.selStart, next.selEnd);
    });
  };

  const doSave = (content: string, version: string | null) => {
    if (value === null) return;
    setConflict(null);
    let text: string;
    try {
      text = replaceLine(content, line, value);
    } catch {
      setConflict({ currentVersion: version, serverLine: null });
      return;
    }
    save.mutate(
      { path, content: text, base_version: version ?? undefined, source: 'mobile' },
      {
        onSuccess: (meta) => {
          markSaved(path, meta.version);
          qc.setQueryData(qk.file(pid, path), { path, content: text, version: meta.version, language: meta.language });
          toast.ok(mt('edit.saved'), { message: `${path}:${line}` });
          onDone();
        },
        onError: async (e) => {
          if (isApiError(e) && e.status === 409) {
            // Конфликт: файл изменился после начала правки. Показываем строку сервера, правку не теряем.
            const fresh = await api.readFile(pid, path).catch(() => null);
            setConflict({
              currentVersion: fresh?.version ?? ((e.details as { current_version?: string } | null)?.current_version ?? null),
              serverLine: fresh ? getLine(fresh.content, line) : null,
            });
            if (fresh) qc.setQueryData(qk.file(pid, path), fresh);
          }
        },
      },
    );
  };

  const overwriteOnFresh = async () => {
    const fresh = await api.readFile(pid, path).catch(() => null);
    if (!fresh) return;
    setBase(fresh);
    doSave(fresh.content, fresh.version);
  };

  return (
    <div className="bc-m-screen" data-testid="m-line-editor">
      <AppBar title={mt('edit.title', { line })} subtitle={`${path} · ${mt('code.lineN', { line })}`} onBack={onDone} />
      <div className="bc-m-scroll" data-m-scroll>
        {file.isLoading && <div className="bc-m-pad"><SkeletonRows rows={3} /></div>}
        {file.error && <div className="bc-m-pad"><Banner kind="err">{errText(file.error)}</Banner></div>}
        {outOfRange && <div className="bc-m-pad"><Banner kind="warn">{mt('edit.outOfRange', { count: lineCount })}</Banner></div>}
        {base && !outOfRange && value !== null && (
          <div className="bc-m-pad bc-m-stack">
            {line > 1 && <pre className="bc-m-context bc-mono" aria-hidden="true">{`${line - 1}  ${getLine(base.content, line - 1)}`}</pre>}
            <label className="bc-label" htmlFor="m-line-input">{mt('code.lineN', { line })}</label>
            <textarea
              id="m-line-input"
              ref={inputRef}
              data-testid="m-line-input"
              className="bc-m-lineinput bc-mono"
              value={value}
              rows={3}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              autoFocus
              onChange={(e) => {
                if (selFrame.current !== null) {
                  cancelAnimationFrame(selFrame.current);
                  selFrame.current = null;
                }
                const v = e.target.value.replace(/\r?\n/g, '');
                setHistory((h) => [...h, value]);
                setValue(v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (changed) doSave(base.content, base.version);
                }
              }}
            />
            {line < lineCount && <pre className="bc-m-context bc-mono" aria-hidden="true">{`${line + 1}  ${getLine(base.content, line + 1)}`}</pre>}
            <p className="bc-faint bc-m-para">{mt('edit.hint')}</p>
          </div>
        )}
        {conflict && (
          <div className="bc-m-pad" data-testid="m-conflict">
            <Banner
              kind="err"
              title={mt('edit.conflictTitle')}
              actions={
                <>
                  <Button size="sm" variant="danger" onClick={() => void overwriteOnFresh()} data-testid="m-conflict-apply">{mt('edit.conflictApply')}</Button>
                  <Button size="sm" onClick={onDone}>{mt('edit.conflictDiscard')}</Button>
                </>
              }
            >
              <p className="bc-m-para">{mt('edit.conflictDesc')}</p>
              {conflict.serverLine !== null && (
                <>
                  <div className="bc-label">{mt('edit.serverLine')}</div>
                  <pre className="bc-m-linepreview bc-mono">{conflict.serverLine || ' '}</pre>
                  <div className="bc-label">{mt('edit.yourLine')}</div>
                  <pre className="bc-m-linepreview bc-mono">{value || ' '}</pre>
                </>
              )}
            </Banner>
          </div>
        )}
        {save.error && !conflict && !(isApiError(save.error) && save.error.status === 409) && (
          <div className="bc-m-pad"><Banner kind="err" title={mt('edit.saveFailed')}>{errText(save.error)}</Banner></div>
        )}
      </div>
      <div className="bc-m-symbolbar" role="toolbar" aria-label={mt('edit.symbols')} data-testid="m-symbolbar" style={kb ? { marginBottom: kb } : undefined}>
        {PY_SYMBOLS.map((k) => (
          <button
            key={k.label}
            type="button"
            className="bc-m-symbol bc-mono"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => applyKey(k)}
            aria-label={k.action ? mt(`edit.key.${k.action}`) : k.insert.trim() || k.label}
          >
            {k.label}
          </button>
        ))}
      </div>
      <BottomActions>
        <Button size="lg" className="bc-m-grow" onClick={onDone}>{mt('common.cancel')}</Button>
        <Button
          size="lg"
          variant="primary"
          className="bc-m-grow"
          loading={save.isPending}
          data-testid="m-line-save"
          disabledReason={!changed ? mt('edit.noChanges') : undefined}
          onClick={() => base && doSave(base.content, base.version)}
        >
          {mt('common.save')}
        </Button>
      </BottomActions>
    </div>
  );
}

/** Высота экранной клавиатуры (visualViewport): панель символов поднимается над ней. */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return inset;
}
