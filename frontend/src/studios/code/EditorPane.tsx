/**
 * Группа редактора Code Studio: вкладки (dirty ●, закрытие, средняя кнопка), Monaco с моделью активного
 * файла, декорации строк (✎ / AI / ▶ / ✕), маркеры анализатора, F12 → peek через UPG,
 * контекстное меню «Спросить AI» и «Показать в…».
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type * as Monaco from 'monaco-editor';
import { X } from 'lucide-react';
import { EmptyState, Icon, Spinner } from '../../ds';
import { useFiles } from '../../api/hooks';
import { qk } from '../../api/hooks';
import { api } from '../../api/api';
import type { ProjectGraphResponse, UPGGraph } from '../../api/types';
import { useProjectStore } from '../../state/project';
import { useUiStore } from '../../state/ui';
import { toast } from '../../state/notifications';
import { askAi, emitBcEvent, BC_EVENTS } from '../../shell/events';
import { getSelection, selectEntity } from '../../upg';
import { CODE_LINE_HEIGHT, ensureMonaco } from '../../editor/monaco';
import { getModel } from '../../editor/models';
import { computeLineMarks, glyphClass, lineClass } from '../../editor/lineMarks';
import { getExecLine, onExecLine, type ExecLine } from '../../editor/execLine';
import { useDiagnosticsStore } from '../../editor/diagnostics';
import { useSyncStore } from '../../sync';
import { useCodeStudio, type GroupId } from './store';
import { loadFile } from './fileOps';
import { fileIcon } from './fileTree';
import { enclosingNode, resolveDefinition, wordAt } from './definition';

export interface EditorPaneProps {
  pid: string;
  group: GroupId;
  onRequestClose: (path: string, group: GroupId) => void;
}

/** Граф проекта из кеша TanStack Query (или загрузка). */
export async function graphOf(pid: string, qc: ReturnType<typeof useQueryClient>): Promise<UPGGraph | null> {
  const cached = qc.getQueryData<ProjectGraphResponse | null>(qk.graph(pid));
  if (cached) return cached.graph;
  try {
    const r = await qc.fetchQuery({ queryKey: qk.graph(pid), queryFn: ({ signal }) => api.graph(pid, signal), staleTime: 30_000 });
    return r?.graph ?? null;
  } catch {
    return null;
  }
}

export function EditorPane({ pid, group, onRequestClose }: EditorPaneProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const flashDeco = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const viewStates = useRef(new Map<string, Monaco.editor.ICodeEditorViewState | null>());
  const currentPath = useRef<string | null>(null);
  const selTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exec, setExec] = useState<ExecLine | null>(getExecLine());
  const [modelTick, setModelTick] = useState(0);

  const openFiles = useProjectStore((s) => s.openFiles);
  const activeA = useProjectStore((s) => s.activeFile);
  const groupB = useCodeStudio((s) => s.groupB);
  const focused = useCodeStudio((s) => s.focused);
  const pending = useCodeStudio((s) => s.pending);
  const editorSettings = useUiStore((s) => s.editor);
  const theme = useUiStore((s) => s.theme);
  const files = useFiles(pid);
  const sync = useSyncStore((s) => s.files);
  const diags = useDiagnosticsStore((s) => s.byFile);

  const tabs = group === 'A' ? openFiles.map((f) => f.path) : groupB.files;
  const active = group === 'A' ? activeA : groupB.active;
  const dirtyOf = (p: string) => openFiles.find((f) => f.path === p)?.dirty ?? false;
  const previewOf = (p: string) => (group === 'A' ? openFiles.find((f) => f.path === p)?.preview ?? false : false);

  /* ------------------------------------------------------- создание редактора */
  useEffect(() => {
    const monaco = ensureMonaco();
    if (!host.current) return;
    const ed = monaco.editor.create(host.current, {
      model: null,
      theme: 'bc',
      automaticLayout: true,
      glyphMargin: true,
      folding: true,
      showFoldingControls: 'mouseover',
      minimap: { enabled: useUiStore.getState().editor.minimap },
      fontSize: useUiStore.getState().editor.font_size,
      lineHeight: CODE_LINE_HEIGHT,
      tabSize: useUiStore.getState().editor.tab_size,
      wordWrap: useUiStore.getState().editor.word_wrap ? 'on' : 'off',
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || undefined,
      scrollBeyondLastLine: false,
      renderWhitespace: 'selection',
      fixedOverflowWidgets: true,
      'semanticHighlighting.enabled': false,
    });
    editorRef.current = ed;
    decorations.current = ed.createDecorationsCollection();
    flashDeco.current = ed.createDecorationsCollection();
    const focusSub = ed.onDidFocusEditorText(() => useCodeStudio.getState().focus(group));
    const cursorSub = ed.onDidChangeCursorPosition((e) => {
      const path = currentPath.current;
      if (!path) return;
      useProjectStore.getState().setCursor({ line: e.position.lineNumber, col: e.position.column });
      useCodeStudio.getState().setCursorLine(path, e.position.lineNumber);
      // INTERACTION_SPEC §2: выделенная сущность UPG в Code Studio — та, в которой стоит курсор
      // (для Alt F7 / Alt B / Alt T). Только для действий пользователя, не для программных переходов.
      if (e.source !== 'mouse' && e.source !== 'keyboard') return;
      if (selTimer.current) clearTimeout(selTimer.current);
      const line = e.position.lineNumber;
      selTimer.current = setTimeout(() => {
        void graphOf(pid, qc).then((graph) => {
          const ent = enclosingNode(graph, path, line) ?? graph?.nodes.find((n) => n.kind === 'Module' && n.file === path) ?? null;
          if (ent && getSelection()?.entityId !== ent.id) selectEntity(ent.id, 'code');
        });
      }, 250);
    });

    // F12 — переход к определению через UPG (peek-карточка).
    ed.addAction({
      id: 'bc.peekDefinition',
      label: t('bcCode:editor.goToDefinition'),
      keybindings: [monaco.KeyCode.F12],
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1,
      run: (editor) => void peekDefinition(editor),
    });
    ed.addAction({
      id: 'bc.askAi',
      label: t('bcCode:editor.askAi'),
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 2,
      run: (editor) => {
        const model = editor.getModel();
        const path = currentPath.current;
        if (!model || !path) return;
        const sel = editor.getSelection();
        const text = sel && !sel.isEmpty() ? model.getValueInRange(sel) : model.getLineContent(editor.getPosition()?.lineNumber ?? 1);
        const from = sel?.startLineNumber ?? 1;
        const to = sel?.endLineNumber ?? from;
        void graphOf(pid, qc).then((graph) => {
          const ent = enclosingNode(graph, path, from);
          askAi(t('bcCode:editor.askAiQuestion', { path, from, to, code: text }), ent?.id);
        });
      },
    });
    ed.addAction({
      id: 'bc.showIn',
      label: t('bcCode:editor.showIn'),
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 3,
      run: (editor) => {
        const path = currentPath.current;
        const line = editor.getPosition()?.lineNumber ?? 1;
        if (!path) return;
        void graphOf(pid, qc).then((graph) => {
          const ent = enclosingNode(graph, path, line) ?? graph?.nodes.find((n) => n.kind === 'Module' && n.file === path) ?? null;
          if (!ent) {
            toast.info(t('bcCode:editor.noEntity'), { message: `${path}:${line}` });
            return;
          }
          selectEntity(ent.id, 'code');
          emitBcEvent(BC_EVENTS.openAllProjections, { entityId: ent.id });
        });
      },
    });
    return () => {
      focusSub.dispose();
      cursorSub.dispose();
      if (selTimer.current) clearTimeout(selTimer.current);
      if (currentPath.current) viewStates.current.set(currentPath.current, ed.saveViewState());
      ed.dispose();
      editorRef.current = null;
    };
    // Редактор создаётся один раз на группу.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group, pid]);

  async function peekDefinition(editor: Monaco.editor.ICodeEditor): Promise<void> {
    const model = editor.getModel();
    const pos = editor.getPosition();
    const path = currentPath.current;
    if (!model || !pos || !path) return;
    const word = wordAt(model.getLineContent(pos.lineNumber), pos.column);
    if (!word) return;
    const graph = await graphOf(pid, qc);
    const node = resolveDefinition(graph, path, pos.lineNumber, word);
    if (!node) {
      toast.info(t('bcCode:peek.notFound', { word }), {
        message: graph ? t('bcCode:peek.notFoundDesc') : t('bcCode:peek.noGraph'),
      });
      return;
    }
    const coords = editor.getScrolledVisiblePosition(pos);
    const rect = editor.getDomNode()?.getBoundingClientRect();
    let preview = '';
    const line = node.range?.line ?? 1;
    const target = node.file ? getModel(pid, node.file) : null;
    if (target) preview = target.getLineContent(Math.min(line, target.getLineCount()));
    else if (node.file) {
      try {
        preview = (await api.readFile(pid, node.file)).content.split('\n')[line - 1] ?? '';
      } catch {
        preview = '';
      }
    }
    selectEntity(node.id, 'code');
    useCodeStudio.getState().setPeek({
      node,
      x: (rect?.left ?? 0) + (coords?.left ?? 0),
      y: (rect?.top ?? 0) + (coords?.top ?? 0) + (coords?.height ?? 18) + 4,
      preview: preview.trim(),
    });
  }

  /* ---------------------------------------------------- настройки редактора */
  useEffect(() => {
    editorRef.current?.updateOptions({
      minimap: { enabled: editorSettings.minimap },
      fontSize: editorSettings.font_size,
      tabSize: editorSettings.tab_size,
      wordWrap: editorSettings.word_wrap ? 'on' : 'off',
    });
    getModel(pid, currentPath.current ?? '')?.updateOptions({ tabSize: editorSettings.tab_size });
  }, [editorSettings, pid]);

  useEffect(() => {
    ensureMonaco().editor.setTheme('bc');
  }, [theme]);

  /* ------------------------------------------------------- активный файл */
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    const prev = currentPath.current;
    if (prev && prev !== active) viewStates.current.set(prev, ed.saveViewState());
    if (!active) {
      currentPath.current = null;
      ed.setModel(null);
      return;
    }
    let cancelled = false;
    const attach = () => {
      const model = getModel(pid, active);
      if (!model || cancelled) return;
      currentPath.current = active;
      if (ed.getModel() !== model) {
        ed.setModel(model);
        model.updateOptions({ tabSize: useUiStore.getState().editor.tab_size, insertSpaces: true });
        const vs = viewStates.current.get(active);
        if (vs) ed.restoreViewState(vs);
      }
      setModelTick((n) => n + 1);
    };
    if (getModel(pid, active)) {
      setLoadError(null);
      attach();
    } else {
      setLoadingPath(active);
      setLoadError(null);
      loadFile(pid, active)
        .then(attach)
        .catch((e: unknown) => !cancelled && setLoadError(e instanceof Error ? e.message : String(e)))
        .finally(() => !cancelled && setLoadingPath(null));
    }
    return () => {
      cancelled = true;
    };
  }, [active, pid]);

  /* ------------------------------------------------ переход к строке (reveal) */
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !pending || pending.path !== active || currentPath.current !== active) return;
    const cs = useCodeStudio.getState();
    // Обе группы показывают файл — переход выполняет группа в фокусе.
    const other = group === 'A' ? cs.groupB.active : useProjectStore.getState().activeFile;
    if (cs.split && other === pending.path && cs.focused !== group) return;
    const monaco = ensureMonaco();
    const line = Math.max(1, Math.min(pending.line, ed.getModel()?.getLineCount() ?? 1));
    const end = Math.max(line, Math.min(pending.endLine ?? line, ed.getModel()?.getLineCount() ?? line));
    ed.revealLinesInCenter(line, end);
    ed.setPosition({ lineNumber: line, column: pending.column ?? 1 });
    ed.focus();
    if (pending.flash !== false) {
      flashDeco.current?.set([{ range: new monaco.Range(line, 1, end, 1), options: { isWholeLine: true, className: 'bc-line--flash' } }]);
      setTimeout(() => flashDeco.current?.clear(), 2000);
    }
    cs.consumePending(pending.seq);
  }, [pending, active, modelTick, group]);

  /* ----------------------------------------------------- строка исполнения */
  useEffect(() => onExecLine(setExec), []);

  /* ------------------------------------------------------------- декорации */
  const meta = useMemo(() => files.data?.find((f) => f.path === active), [files.data, active]);
  useEffect(() => {
    const ed = editorRef.current;
    const model = ed?.getModel();
    if (!ed || !model || !active || currentPath.current !== active) return;
    const monaco = ensureMonaco();
    const fileDiags = diags[active] ?? [];
    const marks = computeLineMarks({
      manual: sync[active]?.manualEditLines ?? [],
      ai: ((meta as { ai_lines?: [number, number][] } | undefined)?.ai_lines ?? []),
      exec: exec && exec.file === active && (!exec.projectId || exec.projectId === pid) ? exec.line : null,
      errors: fileDiags.filter((d) => d.severity === 'error').map((d) => d.line),
      lineCount: model.getLineCount(),
    });
    const titles: Record<string, string> = {
      manual: t('bcCode:marks.manual'), ai: t('bcCode:marks.ai'), exec: t('bcCode:marks.exec'), error: t('bcCode:marks.error'),
    };
    decorations.current?.set(
      marks.map((m) => ({
        range: new monaco.Range(m.line, 1, m.line, 1),
        options: {
          isWholeLine: true,
          glyphMarginClassName: glyphClass(m.glyph),
          glyphMarginHoverMessage: { value: m.kinds.map((k) => titles[k]).join(' · ') },
          className: lineClass(m.kinds),
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      })),
    );
    if (exec && exec.file === active && exec.mode === 'live') ed.revealLineInCenterIfOutsideViewport(exec.line);
  }, [sync, diags, exec, meta, active, modelTick, pid, t]);

  const tabsRef = useRef<HTMLDivElement>(null);
  const activate = (path: string) => {
    if (group === 'A') useProjectStore.getState().setActiveFile(path);
    else useCodeStudio.getState().setActiveB(path);
    useCodeStudio.getState().focus(group);
  };
  const onTabMouseDown = (e: ReactMouseEvent, path: string) => {
    if (e.button === 1) {
      e.preventDefault();
      onRequestClose(path, group);
    }
  };

  return (
    <div className={`bc-code-pane${focused === group ? ' is-focused' : ''}`} data-group={group}>
      <div className="bc-code-tabs" role="tablist" aria-label={t('bcCode:tabs.label')} ref={tabsRef}>
        {tabs.map((path) => {
          const dirty = dirtyOf(path);
          const name = path.split('/').pop();
          return (
            <div
              key={path}
              role="tab"
              aria-selected={path === active}
              tabIndex={path === active ? 0 : -1}
              className={`bc-code-tab${path === active ? ' is-active' : ''}${previewOf(path) ? ' is-preview' : ''}`}
              title={path}
              data-path={path}
              onClick={() => activate(path)}
              onMouseDown={(e) => onTabMouseDown(e, path)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') activate(path);
                if (e.key === 'Delete') onRequestClose(path, group);
              }}
            >
              <Icon icon={fileIcon(path)} size={14} />
              <span className="bc-code-tab__name">{name}</span>
              {dirty && <span className="bc-code-tab__dirty" aria-label={t('bcCode:tabs.unsaved')} title={t('bcCode:tabs.unsaved')}>●</span>}
              <button
                type="button"
                className="bc-code-tab__close"
                aria-label={t('bcCode:tabs.close', { name })}
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestClose(path, group);
                }}
              >
                <Icon icon={X} size={12} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="bc-code-editor">
        <div ref={host} className="bc-code-editor__host" data-testid={`code-editor-${group}`} />
        {!active && (
          <div className="bc-code-editor__overlay">
            <EmptyState title={t('bcCode:editor.noFile')} description={t('bcCode:editor.noFileDesc')} />
          </div>
        )}
        {active && loadingPath === active && (
          <div className="bc-code-editor__overlay">
            <Spinner label={t('bcCode:editor.loading')} />
          </div>
        )}
        {active && loadError && (
          <div className="bc-code-editor__overlay">
            <EmptyState title={t('bcCode:editor.loadFailed')} description={loadError} />
          </div>
        )}
      </div>
    </div>
  );
}
