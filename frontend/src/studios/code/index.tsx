/**
 * Code Studio (маршрут /p/:pid/code): Monaco с вкладками и разделением (Ctrl+\), сохранение Ctrl+S
 * (PUT с base_version, 409 → сравнение), автосохранение по настройкам проекта, «форматирование»
 * (только отступы и хвостовые пробелы для Python — без black), диагностика анализатора, F12 через UPG,
 * декорации ✎ / AI / ▶ / ✕, история файла, проекция reveal 'code'.
 * Подсветка Python — Monarch-грамматика Monaco, анализ — AST backend; LSP не используется (так и подписано).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Columns2, History, PanelLeftClose, Save, Search, WandSparkles } from 'lucide-react';
import { Button, IconButton } from '../../ds';
import type { StudioProps } from '../../shell/StudioWorkspace';
import { qk, useFiles, useProject } from '../../api/hooks';
import { useProjectStore } from '../../state/project';
import { useCommand } from '../../shell/commands';
import { useRevealTarget, findNode, useProjectGraph } from '../../upg';
import { ensureMonaco, languageOf } from '../../editor/monaco';
import { getModel, getSaved, disposeProjectModels } from '../../editor/models';
import { dirtyPaths, reconcileModels } from '../../editor/unsaved';
import { api } from '../../api/api';
import { toast } from '../../state/notifications';
import { normalizeWhitespace } from '../../editor/format';
import { toMarkers, useDiagnosticsStore } from '../../editor/diagnostics';
import { onExecLine } from '../../editor/execLine';
import { clearRevealHint, formatLineRanges, getRevealHint, useSyncStore } from '../../sync';
import { EditorPane, graphOf } from './EditorPane';
import { useCodeStudio, type GroupId } from './store';
import { analyzeNow, openPath, refreshSync, saveFile } from './fileOps';
import { registerCodePanels } from './panels';
import { CloseDirtyDialog, ConflictDialog, HistoryDialog, PeekCard } from './dialogs';
import { enclosingNode } from './definition';
import '../../editor/editor.css';
import './code.css';

registerCodePanels();

/** Языки без встроенного форматтера Monaco получают «нормализацию пробелов» (честно: не black). */
const WHITESPACE_FORMAT_LANGS = ['python', 'plaintext', 'ini', 'yaml', 'markdown', 'shell', 'dockerfile', 'sql', 'xml'];
let formatterRegistered = false;
function registerWhitespaceFormatter(): void {
  if (formatterRegistered) return;
  formatterRegistered = true;
  const monaco = ensureMonaco();
  for (const lang of WHITESPACE_FORMAT_LANGS) {
    monaco.languages.registerDocumentFormattingEditProvider(lang, {
      displayName: 'BlockCode: whitespace',
      provideDocumentFormattingEdits(model, options) {
        const r = normalizeWhitespace(model.getValue(), { tabSize: options.tabSize, python: lang === 'python' });
        if (!r.changedLines) return [];
        return [{ range: model.getFullModelRange(), text: r.text }];
      },
    });
  }
}

export default function CodeStudio({ pid }: StudioProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const project = useProject(pid);
  const files = useFiles(pid);
  const graph = useProjectGraph(pid).data?.graph ?? null;
  const openFiles = useProjectStore((s) => s.openFiles);
  const activeFile = useProjectStore((s) => s.activeFile);
  const split = useCodeStudio((s) => s.split);
  const focused = useCodeStudio((s) => s.focused);
  const groupB = useCodeStudio((s) => s.groupB);
  const cursorLine = useCodeStudio((s) => (activeFile ? s.cursorLine[activeFile] : undefined));
  const syncInfo = useSyncStore((s) => (activeFile ? s.files[activeFile] : undefined));
  const diags = useDiagnosticsStore((s) => s.byFile);
  const [closing, setClosing] = useState<{ path: string; group: GroupId } | null>(null);
  const autosaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    registerWhitespaceFormatter();
  }, []);

  // Смена проекта — сбросить модели прошлого проекта.
  const lastPid = useRef(pid);
  useEffect(() => {
    if (lastPid.current !== pid) {
      // Модели с несохранёнными правками не уничтожаются: правки остаются в памяти до возврата в проект.
      const kept = dirtyPaths(lastPid.current).map((d) => d.path);
      disposeProjectModels(lastPid.current, new Set(kept));
      if (kept.length) toast.warn(t('bcCode:external.kept', { pid: lastPid.current }), { message: t('bcCode:external.keptDesc', { paths: kept.join(', ') }) });
      useCodeStudio.getState().setSplit(false);
      lastPid.current = pid;
    }
  }, [pid]);

  // Первый вход: открыть точку входа проекта (или первый .py) и выполнить анализ.
  const bootstrapped = useRef(false);
  useEffect(() => {
    if (bootstrapped.current || !files.data || !project.data) return;
    bootstrapped.current = true;
    if (!useProjectStore.getState().activeFile && files.data.length) {
      const entry = project.data.settings?.execution?.entry ?? 'main.py';
      const target = files.data.find((f) => f.path === entry) ?? files.data.find((f) => f.path.endsWith('.py')) ?? files.data[0];
      openPath(target.path);
    }
    if (useDiagnosticsStore.getState().analyzedAt === null) void analyzeNow(pid, qc);
  }, [files.data, project.data, pid, qc]);

  // Файлы, изменённые другими подсистемами (блоки, AI changeset, App Builder, восстановление ревизии):
  // модели без правок обновляются, с правками — предупреждение, сохранение откроет сравнение.
  const notified = useRef(new Set<string>());
  // При входе в студию — свежий список версий (файл могли изменить вне этой вкладки: другая вкладка, API).
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: qk.files(pid) });
  }, [pid, qc]);
  useEffect(() => {
    if (!files.data) return;
    let cancelled = false;
    void reconcileModels(pid, files.data, (p) => api.readFile(pid, p)).then((r) => {
      if (cancelled) return;
      for (const path of r.refreshed) {
        const saved = getSaved(pid, path);
        if (saved) useProjectStore.getState().markSaved(path, saved.version);
      }
      for (const path of r.conflicted) {
        const version = files.data?.find((f) => f.path === path)?.version ?? '';
        const key = `${pid}:${path}:${version}`;
        if (notified.current.has(key)) continue;
        notified.current.add(key);
        toast.warn(t('bcCode:external.conflicted', { path }), { message: t('bcCode:external.conflictedDesc') });
      }
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [files.data, pid, t]);

  // ✎-строки для открытого .py с блоками.
  useEffect(() => {
    if (activeFile?.endsWith('.py')) void refreshSync(pid, activeFile);
  }, [activeFile, pid]);

  /* ------------------------------------------- dirty и автосохранение */
  const autosave = project.data?.settings?.autosave;
  const autosaveRef = useRef(autosave);
  autosaveRef.current = autosave;
  useEffect(() => {
    const monaco = ensureMonaco();
    const subs = new Map<string, { dispose: () => void }>();
    const attach = (model: ReturnType<typeof monaco.editor.createModel>) => {
      if (model.uri.scheme !== 'bc' || model.uri.authority !== pid) return;
      const path = model.uri.path.slice(1);
      const sub = model.onDidChangeContent(() => {
        const saved = getSaved(pid, path);
        const text = model.getValue();
        const store = useProjectStore.getState();
        if (!store.openFiles.some((f) => f.path === path)) return;
        if (saved && saved.content === text) store.markSaved(path, saved.version);
        else store.setBuffer(path, text);
        const as = autosaveRef.current;
        const timers = autosaveTimers.current;
        const prev = timers.get(path);
        if (prev) clearTimeout(prev);
        if (as?.enabled && !useCodeStudio.getState().conflict) {
          timers.set(path, setTimeout(() => {
            timers.delete(path);
            if (!model.isDisposed()) void saveFile(pid, path, qc, { quiet: true });
          }, Math.max(500, as.interval_ms)));
        }
      });
      subs.set(model.id, sub);
      model.onWillDispose(() => {
        sub.dispose();
        subs.delete(model.id);
      });
    };
    monaco.editor.getModels().forEach(attach);
    const created = monaco.editor.onDidCreateModel(attach);
    const timers = autosaveTimers.current;
    return () => {
      created.dispose();
      subs.forEach((s) => s.dispose());
      timers.forEach((tm) => clearTimeout(tm));
      timers.clear();
    };
  }, [pid, qc]);

  /* ---------------------------------------------------- маркеры анализатора */
  useEffect(() => {
    const monaco = ensureMonaco();
    for (const model of monaco.editor.getModels()) {
      if (model.uri.scheme !== 'bc' || model.uri.authority !== pid) continue;
      const path = model.uri.path.slice(1);
      const sev = monaco.MarkerSeverity;
      const markers = toMarkers(diags[path] ?? [], (l) => (l <= model.getLineCount() ? model.getLineLength(l) : 0)).map((m) => ({
        ...m,
        severity: m.severity === 'error' ? sev.Error : m.severity === 'warning' ? sev.Warning : sev.Info,
      }));
      monaco.editor.setModelMarkers(model, 'bc-analyzer', markers);
    }
  }, [diags, pid, openFiles]);

  /* ------------------------------------------- строка исполнения (▶) */
  useEffect(
    () =>
      onExecLine((d) => {
        if (!d || (d.projectId && d.projectId !== pid) || d.mode !== 'live') return;
        if (!files.data?.some((f) => f.path === d.file)) return;
        if (useProjectStore.getState().activeFile !== d.file) openPath(d.file);
      }),
    [pid, files.data],
  );

  /* --------------------------------------------------------- reveal 'code' */
  useRevealTarget('code', {
    canReveal: (_id, { node }) => (node ? (node.file ? true : 'reveal.reason.noCode') : true),
    reveal: async (entityId) => {
      // Точная строка (например, событие трассы Live Execution) важнее диапазона сущности.
      const exact = getRevealHint(entityId);
      if (exact?.exact) {
        clearRevealHint(entityId);
        openPath(exact.path);
        useCodeStudio.getState().revealLine({ path: exact.path, line: exact.line, endLine: exact.endLine ?? exact.line, flash: true });
        return null;
      }
      const g = graph ?? (await graphOf(pid, qc));
      const node = findNode(g, entityId);
      if (!node?.file) {
        // Узла ещё нет в графе (например, новый блок) — подсказка студии-источника.
        const hint = getRevealHint(entityId);
        if (hint) {
          openPath(hint.path);
          useCodeStudio.getState().revealLine({ path: hint.path, line: hint.line, endLine: hint.endLine, flash: true });
        }
        return null;
      }
      openPath(node.file);
      const r = node.range;
      useCodeStudio.getState().revealLine({ path: node.file, line: r?.line ?? 1, endLine: r?.end_line ?? r?.line ?? 1, column: (r?.col ?? 0) + 1, flash: true });
      return null;
    },
  });

  /* ------------------------------------------------------------- команды */
  const focusedPath = () => (useCodeStudio.getState().split && useCodeStudio.getState().focused === 'B' ? useCodeStudio.getState().groupB.active : useProjectStore.getState().activeFile);

  const runFormat = () => {
    const path = focusedPath();
    const model = path ? getModel(pid, path) : null;
    if (!model || !path) return;
    const monaco = ensureMonaco();
    const editor = monaco.editor.getEditors().find((e) => e.getModel() === model && e.hasTextFocus()) ?? monaco.editor.getEditors().find((e) => e.getModel() === model);
    void editor?.getAction('editor.action.formatDocument')?.run();
  };

  useCommand({ id: 'code.save', title: 'bcCode:cmd.save', titleKey: true, category: 'Code', keybinding: 'Ctrl+S', when: () => !!focusedPath(), run: () => { const p = focusedPath(); if (p) void saveFile(pid, p, qc); } });
  useCommand({
    id: 'code.saveAll', title: 'bcCode:cmd.saveAll', titleKey: true, category: 'Code', keybinding: 'Ctrl+Alt+S',
    run: async () => { for (const f of useProjectStore.getState().openFiles.filter((x) => x.dirty)) await saveFile(pid, f.path, qc, { quiet: true }); },
  });
  useCommand({
    id: 'code.split', title: 'bcCode:cmd.split', titleKey: true, category: 'Code', keybinding: 'Ctrl+\\',
    run: () => { const cs = useCodeStudio.getState(); cs.setSplit(!cs.split, useProjectStore.getState().activeFile); },
  });
  useCommand({ id: 'code.format', title: 'bcCode:cmd.format', titleKey: true, category: 'Code', keybinding: 'Shift+Alt+F', when: () => !!focusedPath(), run: runFormat });
  useCommand({ id: 'code.history', title: 'bcCode:cmd.history', titleKey: true, category: 'Code', when: () => !!focusedPath(), run: () => useCodeStudio.getState().setHistoryFor(focusedPath()) });
  useCommand({ id: 'code.analyze', title: 'bcCode:cmd.analyze', titleKey: true, category: 'Code', run: () => void analyzeNow(pid, qc) });
  useCommand({
    id: 'code.closeTab', title: 'bcCode:cmd.closeTab', titleKey: true, category: 'Code', keybinding: 'Alt+W', when: () => !!focusedPath(),
    run: () => { const p = focusedPath(); if (p) requestClose(p, useCodeStudio.getState().focused); },
  });

  /* ------------------------------------------------------ закрытие вкладок */
  function closeNow(path: string, group: GroupId) {
    if (group === 'B') useCodeStudio.getState().closeInB(path);
    else {
      useProjectStore.getState().closeFile(path);
      useCodeStudio.getState().dropPath(path);
    }
  }
  function requestClose(path: string, group: GroupId) {
    const dirty = useProjectStore.getState().openFiles.find((f) => f.path === path)?.dirty;
    const stillOpenElsewhere = group === 'B' && useProjectStore.getState().openFiles.some((f) => f.path === path);
    if (dirty && !stillOpenElsewhere) setClosing({ path, group });
    else closeNow(path, group);
  }

  /* --------------------------------------------------------- статус */
  const lang = activeFile ? languageOf(activeFile) : null;
  const symbol = useMemo(() => (activeFile && cursorLine ? enclosingNode(graph, activeFile, cursorLine) : null), [graph, activeFile, cursorLine]);
  const crumbs = activeFile ? activeFile.split('/') : [];

  return (
    <div className="bc-code-studio" data-testid="code-studio">
      <div className="bc-code-toolbar">
        <nav className="bc-code-crumbs" aria-label={t('bcCode:crumbs')}>
          {crumbs.map((c, i) => (
            <span key={i} className={i === crumbs.length - 1 ? 'is-file' : ''}>{c}</span>
          ))}
          {symbol && <span className="is-symbol">{symbol.qualname || symbol.name}</span>}
        </nav>
        <span style={{ flex: 1 }} />
        {syncInfo && syncInfo.manualEditLines.length > 0 && (
          <span className="bc-code-syncnote" title={t('bcCode:sync.manualTitle')}>
            ✎ {t('bcCode:sync.manual', { lines: formatLineRanges(syncInfo.manualEditLines) })}
          </span>
        )}
        <IconButton icon={Save} size="sm" label={`${t('bcCode:cmd.save')} (Ctrl S)`} disabledReason={activeFile ? undefined : t('bcCode:editor.noFile')} onClick={() => activeFile && void saveFile(pid, activeFile, qc)} data-testid="code-save" />
        <IconButton icon={WandSparkles} size="sm" label={`${t('bcCode:cmd.format')} (Shift Alt F)`} disabledReason={activeFile ? undefined : t('bcCode:editor.noFile')} onClick={runFormat} />
        <IconButton icon={History} size="sm" label={t('bcCode:cmd.history')} disabledReason={activeFile ? undefined : t('bcCode:editor.noFile')} onClick={() => useCodeStudio.getState().setHistoryFor(activeFile)} />
        <IconButton
          icon={split ? PanelLeftClose : Columns2}
          size="sm"
          pressed={split}
          label={`${t(split ? 'bcCode:cmd.unsplit' : 'bcCode:cmd.split')} (Ctrl \\)`}
          onClick={() => useCodeStudio.getState().setSplit(!split, activeFile)}
          data-testid="code-split"
        />
        <IconButton icon={Search} size="sm" label={t('bcCode:cmd.find')} onClick={() => {
          const p = focusedPath();
          const model = p ? getModel(pid, p) : null;
          const ed = ensureMonaco().editor.getEditors().find((e) => e.getModel() === model);
          ed?.focus();
          void ed?.getAction('actions.find')?.run();
        }} />
      </div>
      <div className={`bc-code-groups${split ? ' is-split' : ''}`}>
        <EditorPane pid={pid} group="A" onRequestClose={requestClose} />
        {split && <EditorPane pid={pid} group="B" onRequestClose={requestClose} />}
      </div>
      <div className="bc-code-status" role="status">
        <span title={t('bcCode:status.lspTitle')}>
          {lang === 'python' ? t('bcCode:status.python') : lang ? t('bcCode:status.lang', { lang }) : ''}
        </span>
        {lang === 'python' && <span className="bc-faint" title={t('bcCode:status.formatNote')}>{t('bcCode:status.formatNote')}</span>}
        {split && <span className="bc-faint">{t('bcCode:status.focus', { group: focused === 'A' ? 1 : 2, file: (focused === 'A' ? activeFile : groupB.active) ?? '—' })}</span>}
        <span style={{ flex: 1 }} />
        {activeFile && getSaved(pid, activeFile) && <span className="bc-faint bc-mono">{getSaved(pid, activeFile)?.version}</span>}
        <Button size="sm" variant="ghost" onClick={() => void analyzeNow(pid, qc)}>{t('bcCode:cmd.analyze')}</Button>
      </div>
      <ConflictDialog pid={pid} />
      <HistoryDialog pid={pid} />
      <PeekCard pid={pid} />
      {closing && (
        <CloseDirtyDialog
          path={closing.path}
          onCancel={() => setClosing(null)}
          onDiscard={() => {
            const model = getModel(pid, closing.path);
            const saved = getSaved(pid, closing.path);
            if (model && saved) model.setValue(saved.content);
            closeNow(closing.path, closing.group);
            setClosing(null);
          }}
          onSave={async () => {
            const r = await saveFile(pid, closing.path, qc);
            if (r === 'saved' || r === 'clean') closeNow(closing.path, closing.group);
            setClosing(null);
          }}
        />
      )}
    </div>
  );
}
