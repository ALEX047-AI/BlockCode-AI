/**
 * Панели дока Code Studio: дерево файлов (заменяет панель фундамента `project` во всех студиях —
 * создание, переименование, удаление файлов и папок), Outline файла, История файла и Problems
 * (заменяет `problems` фундамента: диагностика анализатора по файлам с переходом к строке).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Copy, FilePlus, FolderPlus, History, ListTree, Pencil, RefreshCw, Search, Trash2, TriangleAlert } from 'lucide-react';
import { Banner, Button, ContextMenu, Dialog, EmptyState, Field, Icon, IconButton, Input, SkeletonRows, StatusDot, useContextMenu, type MenuEntry } from '../../ds';
import { useFiles } from '../../api/hooks';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import type { FileMeta, OutlineSymbol } from '../../api/types';
import { useProjectStore } from '../../state/project';
import { toast } from '../../state/notifications';
import { registerBottomTab, registerDockPanel, type DockPanelProps } from '../../shell/dockRegistry';
import { useDiagnosticsStore } from '../../editor/diagnostics';
import { useCodeStudio } from './store';
import { analyzeNow, createFile, deletePath, openPath, renamePath } from './fileOps';
import { DIR_PREFIX, ancestorsOf, buildFileTree, fileIcon, folderIcon, joinPath, parentDir, pruneVirtualDirs, validateName, type FileTreeNode } from './fileTree';
import { registerCodeI18n } from './i18n';
import './code.css';

/* ---------------------------------------------------------- дерево файлов */

type NameDialogState =
  | { kind: 'newFile' | 'newFolder'; dir: string }
  | { kind: 'rename'; path: string; isDir: boolean }
  | null;

export function FileTreePanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const files = useFiles(pid);
  const list = useMemo(() => files.data ?? [], [files.data]);
  const activeFile = useProjectStore((s) => s.activeFile);
  const openFiles = useProjectStore((s) => s.openFiles);
  const virtualDirs = useCodeStudio((s) => s.virtualDirs);
  const setVirtualDirs = useCodeStudio((s) => s.setVirtualDirs);
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<NameDialogState>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ path: string; isDir: boolean } | null>(null);
  const menu = useContextMenu();
  const initialised = useRef(false);

  useEffect(() => {
    const pruned = pruneVirtualDirs(virtualDirs, list);
    if (pruned.length !== virtualDirs.length) setVirtualDirs(pruned);
  }, [list, virtualDirs, setVirtualDirs]);

  // Раскрыть папки активного файла; при первой загрузке — папки верхнего уровня.
  useEffect(() => {
    if (!list.length) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!initialised.current) {
        initialised.current = true;
        for (const f of list) if (f.path.split('/').length === 2) next.add(DIR_PREFIX + parentDir(f.path));
      }
      if (activeFile) for (const a of ancestorsOf(activeFile)) next.add(a);
      return next;
    });
  }, [list, activeFile]);

  const tree = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return buildFileTree(q ? list.filter((f) => f.path.toLowerCase().includes(q)) : list, q ? [] : virtualDirs);
  }, [list, filter, virtualDirs]);

  const rows = useMemo(() => {
    const out: { node: FileTreeNode; depth: number }[] = [];
    const walk = (nodes: FileTreeNode[], depth: number) => {
      for (const n of nodes) {
        out.push({ node: n, depth });
        if (n.dir && (filter || expanded.has(n.id))) walk(n.children ?? [], depth + 1);
      }
    };
    walk(tree, 0);
    return out;
  }, [tree, expanded, filter]);

  const existing = useMemo(() => new Set([...list.map((f) => f.path), ...virtualDirs]), [list, virtualDirs]);
  const dirOfSelection = (): string => {
    if (!selected) return '';
    if (selected.startsWith(DIR_PREFIX)) return selected.slice(DIR_PREFIX.length);
    return parentDir(selected);
  };

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const activateNode = (n: FileTreeNode, preview: boolean) => {
    setSelected(n.id);
    if (n.dir) toggle(n.id);
    else openPath(n.path, { preview });
  };

  const menuItems = (target: string): MenuEntry[] => {
    const isDir = target.startsWith(DIR_PREFIX);
    const path = isDir ? target.slice(DIR_PREFIX.length) : target;
    const dir = isDir ? path : parentDir(path);
    const items: MenuEntry[] = [
      { id: 'newFile', label: t('bcCode:tree.newFile'), icon: FilePlus, onSelect: () => setDialog({ kind: 'newFile', dir }) },
      { id: 'newFolder', label: t('bcCode:tree.newFolder'), icon: FolderPlus, onSelect: () => setDialog({ kind: 'newFolder', dir }) },
    ];
    if (path) {
      items.push({ separator: true, id: 's1' });
      items.push({ id: 'rename', label: t('bcCode:tree.rename'), icon: Pencil, kbd: 'F2', onSelect: () => setDialog({ kind: 'rename', path, isDir }) });
      items.push({ id: 'copyPath', label: t('bcCode:tree.copyPath'), icon: Copy, onSelect: () => void navigator.clipboard?.writeText(path) });
      if (!isDir) items.push({ id: 'history', label: t('bcCode:tree.history'), icon: History, onSelect: () => { openPath(path); useCodeStudio.getState().setHistoryFor(path); } });
      items.push({ separator: true, id: 's2' });
      items.push({ id: 'delete', label: t('bcCode:tree.delete'), icon: Trash2, danger: true, kbd: 'Del', onSelect: () => setConfirmDelete({ path, isDir }) });
    }
    return items;
  };

  const submitName = async (name: string) => {
    if (!dialog) return;
    if (dialog.kind === 'newFile') {
      if (await createFile(pid, joinPath(dialog.dir, name.trim()), qc)) setDialog(null);
    } else if (dialog.kind === 'newFolder') {
      const p = joinPath(dialog.dir, name.trim());
      setVirtualDirs([...virtualDirs, p]);
      setExpanded((prev) => new Set([...prev, DIR_PREFIX + p, ...ancestorsOf(`${p}/x`)]));
      setSelected(DIR_PREFIX + p);
      setDialog(null);
    } else if (dialog.kind === 'rename') {
      const { path, isDir } = dialog;
      const to = joinPath(parentDir(path), name.trim());
      if (isDir && virtualDirs.includes(path) && !list.some((f) => f.path.startsWith(`${path}/`))) {
        setVirtualDirs(virtualDirs.map((d) => (d === path ? to : d)));
        setDialog(null);
        return;
      }
      if (await renamePath(pid, list, path, to, isDir, qc)) setDialog(null);
    }
  };

  const dirtyPaths = new Set(openFiles.filter((f) => f.dirty).map((f) => f.path));

  if (files.isLoading) return <SkeletonRows rows={8} height={16} />;
  if (files.error) {
    return (
      <div style={{ padding: 8 }}>
        <Banner kind="err" title={t('panels.tree.error')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void files.refetch()}>{t('common.retry')}</Button>}>
          {isApiError(files.error) ? files.error.message : ''}
        </Banner>
      </div>
    );
  }

  return (
    <div className="bc-filetree" data-testid="file-tree">
      <div className="bc-filetree__bar">
        <Input size="sm" search sans placeholder={t('panels.tree.filter')} aria-label={t('panels.tree.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <IconButton icon={FilePlus} size="sm" label={t('bcCode:tree.newFile')} onClick={() => setDialog({ kind: 'newFile', dir: dirOfSelection() })} />
        <IconButton icon={FolderPlus} size="sm" label={t('bcCode:tree.newFolder')} onClick={() => setDialog({ kind: 'newFolder', dir: dirOfSelection() })} />
        <IconButton icon={RefreshCw} size="sm" label={t('bcCode:tree.refresh')} onClick={() => void files.refetch()} />
      </div>
      {list.length === 0 && !virtualDirs.length ? (
        <EmptyState icon={folderIcon()} title={t('panels.tree.empty')} actions={<Button size="sm" icon={FilePlus} onClick={() => setDialog({ kind: 'newFile', dir: '' })}>{t('bcCode:tree.newFile')}</Button>} />
      ) : (
        <ul className="bc-filetree__list" role="tree" aria-label={t('panels.tree.title')} onContextMenu={(e) => menu.openAt(e, DIR_PREFIX)}>
          {rows.map(({ node, depth }) => {
            const isOpen = filter !== '' || expanded.has(node.id);
            const isActive = node.path === activeFile && !node.dir;
            return (
              <li
                key={node.id}
                role="treeitem"
                aria-expanded={node.dir ? isOpen : undefined}
                aria-selected={selected === node.id || isActive}
                tabIndex={selected === node.id || (!selected && isActive) ? 0 : -1}
                className={`bc-filetree__row${isActive ? ' is-active' : ''}${selected === node.id ? ' is-selected' : ''}`}
                style={{ paddingLeft: 6 + depth * 12 }}
                data-path={node.path}
                onClick={() => activateNode(node, true)}
                onDoubleClick={() => !node.dir && openPath(node.path, { preview: false })}
                onContextMenu={(e) => {
                  e.stopPropagation();
                  setSelected(node.id);
                  menu.openAt(e, node.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') activateNode(node, false);
                  if (e.key === 'F2' && node.path) setDialog({ kind: 'rename', path: node.path, isDir: node.dir });
                  if (e.key === 'Delete' && node.path) setConfirmDelete({ path: node.path, isDir: node.dir });
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    const sib = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
                    (sib as HTMLElement | null)?.focus();
                  }
                  if (node.dir && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
                    if ((e.key === 'ArrowRight') !== isOpen) toggle(node.id);
                  }
                }}
                onFocus={() => setSelected(node.id)}
              >
                {node.dir ? <Icon icon={isOpen ? ChevronDown : ChevronRight} size={12} /> : <span style={{ width: 12 }} />}
                <Icon icon={node.dir ? folderIcon() : fileIcon(node.path)} size={14} />
                <span className="bc-filetree__name">{node.name}</span>
                {dirtyPaths.has(node.path) && <span className="bc-code-tab__dirty" title={t('bcCode:tabs.unsaved')}>●</span>}
                {virtualDirs.includes(node.path) && <span className="bc-faint" style={{ fontSize: 11 }}>{t('bcCode:tree.emptyFolder')}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <ContextMenu state={menu.state} items={menu.state ? menuItems(menu.state.target) : []} onClose={menu.close} label={t('bcCode:tree.menu')} />
      {dialog && (
        <NameDialog
          title={t(`bcCode:tree.dialog.${dialog.kind}`)}
          initial={dialog.kind === 'rename' ? dialog.path.split('/').pop() ?? '' : dialog.kind === 'newFile' ? 'new_file.py' : 'new_folder'}
          prefix={dialog.kind === 'rename' ? parentDir(dialog.path) : dialog.dir}
          existing={existing}
          onCancel={() => setDialog(null)}
          onSubmit={submitName}
        />
      )}
      {confirmDelete && (
        <Dialog
          open
          onClose={() => setConfirmDelete(null)}
          title={t('bcCode:tree.deleteTitle')}
          footer={
            <>
              <Button onClick={() => setConfirmDelete(null)}>{t('common.cancel')}</Button>
              <Button
                variant="danger"
                icon={Trash2}
                onClick={async () => {
                  if (virtualDirs.includes(confirmDelete.path) && !list.some((f) => f.path.startsWith(`${confirmDelete.path}/`))) {
                    setVirtualDirs(virtualDirs.filter((d) => d !== confirmDelete.path));
                  } else await deletePath(pid, list, confirmDelete.path, confirmDelete.isDir, qc);
                  setConfirmDelete(null);
                }}
              >
                {t('bcCode:tree.delete')}
              </Button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            {confirmDelete.isDir
              ? t('bcCode:tree.deleteFolderText', { path: confirmDelete.path, count: list.filter((f) => f.path.startsWith(`${confirmDelete.path}/`)).length })
              : t('bcCode:tree.deleteFileText', { path: confirmDelete.path })}
          </p>
          <p className="bc-faint" style={{ margin: '8px 0 0' }}>{t('bcCode:tree.deleteNote')}</p>
        </Dialog>
      )}
    </div>
  );
}

function NameDialog({ title, initial, prefix, existing, onCancel, onSubmit }: {
  title: string; initial: string; prefix: string; existing: Set<string>; onCancel: () => void; onSubmit: (name: string) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const full = joinPath(prefix, name.trim());
  const err = name === initial && title === t('bcCode:tree.dialog.rename') ? null : validateName(name, full, existing);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (err || busy) return;
    setBusy(true);
    try {
      await onSubmit(name);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onCancel}
      title={title}
      initialFocus={ref}
      footer={
        <>
          <Button onClick={onCancel}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} disabledReason={err ? t(`bcCode:tree.err.${err}`) : undefined} onClick={() => void submit()}>
            {t('bcCode:common.ok')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)}>
        <Field label={t('bcCode:tree.name')} hint={prefix ? `${prefix}/` : t('bcCode:tree.root')} error={err ? t(`bcCode:tree.err.${err}`) : undefined}>
          <Input ref={ref} value={name} onChange={(e) => setName(e.target.value)} aria-label={t('bcCode:tree.name')} data-testid="name-input" />
        </Field>
      </form>
    </Dialog>
  );
}

/* --------------------------------------------------------------- Outline */

function flattenOutline(symbols: OutlineSymbol[], depth = 0): { s: OutlineSymbol; depth: number }[] {
  return symbols.flatMap((s) => [{ s, depth }, ...flattenOutline(s.children ?? [], depth + 1)]);
}

export function OutlinePanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const activeFile = useProjectStore((s) => s.activeFile);
  const files = useFiles(pid);
  const version = files.data?.find((f) => f.path === activeFile)?.version ?? '';
  const cursor = useCodeStudio((s) => (activeFile ? s.cursorLine[activeFile] : undefined));
  const q = useQuery({
    queryKey: ['project', pid, 'outline', activeFile, version],
    queryFn: ({ signal }) => api.outline(pid, activeFile as string, signal),
    enabled: !!activeFile && activeFile.endsWith('.py'),
    retry: false,
  });
  if (!activeFile) return <EmptyState icon={ListTree} title={t('bcCode:outline.noFile')} />;
  if (!activeFile.endsWith('.py')) return <EmptyState icon={ListTree} title={t('bcCode:outline.notPython')} />;
  if (q.isLoading) return <SkeletonRows rows={6} height={14} />;
  if (q.error) {
    const notAnalyzed = isApiError(q.error) && q.error.status === 404;
    return (
      <div style={{ padding: 8 }}>
        <Banner kind={notAnalyzed ? 'info' : 'err'} title={notAnalyzed ? t('bcCode:outline.notAnalyzed') : t('bcCode:outline.failed')}>
          {isApiError(q.error) ? q.error.message : ''}
        </Banner>
      </div>
    );
  }
  const items = flattenOutline(q.data ?? []);
  if (!items.length) return <EmptyState icon={ListTree} title={t('bcCode:outline.empty')} />;
  // Текущий символ — самый глубокий, содержащий строку курсора.
  const current = cursor
    ? [...items].reverse().find(({ s }) => s.range && cursor >= s.range.line && cursor <= (s.range.end_line ?? s.range.line))?.s.id
    : undefined;
  return (
    <ul className="bc-outline" aria-label={t('bcCode:outline.title')} data-testid="outline">
      {items.map(({ s, depth }) => (
        <li key={s.id}>
          <button
            type="button"
            className={`bc-outline__item${current === s.id ? ' is-current' : ''}`}
            style={{ paddingLeft: 8 + depth * 12 }}
            onClick={() => s.range && openPath(activeFile, { line: s.range.line })}
            title={s.qualname ?? s.name}
          >
            <span className={`bc-outline__kind bc-outline__kind--${s.kind.toLowerCase()}`}>{s.kind === 'Class' ? 'C' : s.kind === 'Variable' ? 'v' : 'ƒ'}</span>
            <span className="bc-mono">{s.name}</span>
            {s.range && <span className="bc-faint">{s.range.line}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/* --------------------------------------------------------- История файла */

export function HistoryPanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const activeFile = useProjectStore((s) => s.activeFile);
  const files = useFiles(pid);
  const version = files.data?.find((f) => f.path === activeFile)?.version ?? '';
  const q = useQuery({
    queryKey: ['project', pid, 'file-history', activeFile, version],
    queryFn: ({ signal }) => api.fileHistory(pid, activeFile as string, signal),
    enabled: !!activeFile,
  });
  if (!activeFile) return <EmptyState icon={History} title={t('bcCode:history.noFile')} />;
  if (q.isLoading) return <SkeletonRows rows={5} height={14} />;
  if (q.error) return <div style={{ padding: 8 }}><Banner kind="err" title={t('bcCode:history.failed')}>{isApiError(q.error) ? q.error.message : ''}</Banner></div>;
  const list = [...(q.data ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  if (!list.length) return <EmptyState icon={History} title={t('bcCode:history.empty')} description={t('bcCode:history.emptyDesc')} />;
  return (
    <ul className="bc-outline" aria-label={t('bcCode:history.title')} data-testid="file-history">
      {list.map((s) => (
        <li key={s.id}>
          <button type="button" className="bc-outline__item" onClick={() => useCodeStudio.getState().setHistoryFor(`${activeFile}\u0000${s.id}`)}>
            <span className="bc-faint">{new Date(s.at).toLocaleString()}</span>
            <span>{t(`bcCode:history.source.${['code', 'blocks', 'ai', 'app_builder', 'mobile', 'restore'].includes(s.source) ? s.source : 'other'}`)}</span>
            <span className="bc-faint">{s.size} B</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* --------------------------------------------------------------- Problems */

export function ProblemsPanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const byFile = useDiagnosticsStore((s) => s.byFile);
  const scratch = useDiagnosticsStore((s) => s.scratch);
  const analyzedAt = useDiagnosticsStore((s) => s.analyzedAt);
  const [busy, setBusy] = useState(false);
  const all = [
    ...Object.values(byFile).flat().map((d) => ({ d, scratch: null as string | null })),
    ...Object.entries(scratch).flatMap(([k, ds]) => ds.map((d) => ({ d, scratch: k }))),
  ].sort((a, b) => (a.d.severity === b.d.severity ? a.d.file.localeCompare(b.d.file) || a.d.line - b.d.line : a.d.severity === 'error' ? -1 : 1));
  const run = async () => {
    setBusy(true);
    await analyzeNow(pid, qc);
    setBusy(false);
  };
  return (
    <div data-testid="problems-panel">
      <div className="bc-problems__bar">
        <Button size="sm" icon={Search} loading={busy} onClick={() => void run()}>{t('panels.problems.analyze')}</Button>
        {analyzedAt && <span className="bc-faint">{t('panels.problems.count', { count: all.length })}</span>}
        <span className="bc-faint" style={{ marginLeft: 'auto' }}>{t('bcCode:problems.source')}</span>
      </div>
      {!analyzedAt && !all.length ? (
        <EmptyState icon={TriangleAlert} title={t('panels.problems.notRun')} description={t('panels.problems.notRunDesc')} />
      ) : all.length === 0 ? (
        <EmptyState title={t('panels.problems.none')} />
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 4 }}>
          {all.map(({ d, scratch: sk }, i) => (
            <li key={`${sk ?? ''}${d.file}:${d.line}:${d.code}:${i}`}>
              <button
                type="button"
                className="bc-menu__item"
                style={{ alignItems: 'flex-start' }}
                onClick={() => {
                  if (sk) {
                    toast.info(t('bcCode:problems.generated'), { message: `${d.file}:${d.line}` });
                    return;
                  }
                  openPath(d.file, { line: d.line });
                }}
              >
                <StatusDot status={d.severity === 'error' ? 'err' : d.severity === 'warning' ? 'warn' : 'acc'}>
                  <span className="bc-mono">{d.file}:{d.line}</span>
                </StatusDot>
                <span style={{ whiteSpace: 'normal' }}>{d.message}</span>
                {sk && <span className="bc-faint">{t('bcCode:problems.fromBlocks')}</span>}
                <span className="bc-faint bc-mono">{d.code}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

let registered = false;

/** Регистрация панелей Code Studio (при загрузке модуля студии). */
export function registerCodePanels(): void {
  if (registered) return;
  registered = true;
  registerCodeI18n();
  registerDockPanel({ id: 'project', region: 'left', title: 'panels.tree.title', titleKey: true, icon: folderIcon(), studios: 'all', component: FileTreePanel, order: 0 });
  registerDockPanel({ id: 'code.outline', region: 'left', title: 'bcCode:outline.title', titleKey: true, icon: ListTree, studios: ['code'], component: OutlinePanel, order: 10 });
  registerDockPanel({ id: 'code.history', region: 'left', title: 'bcCode:history.title', titleKey: true, icon: History, studios: ['code'], component: HistoryPanel, order: 20 });
  registerBottomTab({ id: 'problems', title: 'panels.problems.tab', titleKey: true, icon: TriangleAlert, component: ProblemsPanel, order: 20 });
}

export type { FileMeta };
