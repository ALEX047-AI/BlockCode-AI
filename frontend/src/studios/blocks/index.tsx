/**
 * Block Studio (маршрут /p/:pid/blocks): настоящий Blockly 13 с темой из токенов --b-*, 60 типов словаря,
 * генерация Python на клиенте (побайтно как эталон backend), split-режим Blockly | Python с синхронным
 * выделением, сохранение/восстановление workspace (PUT/GET /projects/{pid}/blocks, workspace_version),
 * согласование с кодом (src/sync): расхождение → баннер и диалог, предпросмотр перезаписи, отмена.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Blockly from 'blockly/core';
import {
  ArrowLeftRight, Blocks as BlocksIcon, Columns2, Download, History, LayoutGrid, Map as MapIcon, Maximize, Redo2, Search, Square, Undo2, ZoomIn, ZoomOut,
} from 'lucide-react';
import { Banner, Button, Dialog, EmptyState, IconButton, Select, SkeletonRows, TextArea } from '../../ds';
import type { StudioProps } from '../../shell/StudioWorkspace';
import { useFileContent, useFiles, useProject, qk } from '../../api/hooks';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import type { BlockState, JsonValue, SourceMapEntry } from '../../api/types';
import { useProjectStore } from '../../state/project';
import { useUiStore } from '../../state/ui';
import { toast } from '../../state/notifications';
import { useCommand } from '../../shell/commands';
import { registerDockPanel } from '../../shell/dockRegistry';
import { askAi } from '../../shell/events';
import { findNode, reveal, selectEntity, useProjectGraph, useRevealTarget } from '../../upg';
import { useDiagnosticsStore } from '../../editor/diagnostics';
import { getModel, getSaved, replaceModelText, setSaved } from '../../editor/models';
import { DiffView } from '../../editor/DiffView';
import {
  fileVersion, fromCheck, isSuspended, keepAsCodeBlocks, marksAfterGeneration, nextBlockState, planWrite, setRevealHint, syncApi, useSyncStore,
  type CheckResult, type DivergenceAction,
} from '../../sync';
import { ensureBlockly, BC_CHECKER } from './blockly/setup';
import { buildTheme } from './blockly/theme';
import { BC_RENDERER } from './blockly/renderer';
import { separateTopBlocks } from './blockly/separate';
import { blockItem, buildToolbox, registerToolboxCallbacks } from './blockly/toolbox';
import { setMultilineEditor } from './blockly/fields';
import { DEFAULT_EXTRA } from './blockly/toolbox';
import { blocksToPython, iterBlocks, type GenResult, type WorkspaceJson } from './python/generator';
import { blockAtLine, indexSourceMap, linesOfBlock, type SourceMapIndex } from './python/sourceMap';
import { registerBlocksI18n } from './i18n';
import { blockNodeId, parseBlockNodeId, setBlockMenuHandlers, getBlockMenuHandlers, useBlocksStudio } from './store';
import { Minimap } from './Minimap';
import { BlockSearch } from './BlockSearch';
import { DivergenceBanner, DivergenceDialog } from './Divergence';
import { PythonPane } from './PythonPane';
import { BlockInspectorPanel } from './InspectorPanel';
import { registerCodePanels } from '../code/panels';
import { Blocks } from 'lucide-react';
import './blocks.css';
import { publicUrl } from '../../basePath';
import { renameInRawBlocks } from './blockly/rawRename';

registerBlocksI18n();
registerCodePanels();
registerDockPanel({ id: 'blocks.inspector', region: 'right', title: 'bcBlocks:inspector.panel', titleKey: true, icon: Blocks, studios: ['blocks'], component: BlockInspectorPanel, order: -1 });

/** Масштаб, ниже которого блоки рисуются упрощённо (INTERACTION_SPEC §3). */
const LOD_SCALE = 0.4;
const ALWAYS_IMPORT_KEY = 'bc.blocks.alwaysImport';

/* ----------------------------------------------- контекстное меню блоков */

let menuRegistered = false;
function registerBlockMenu(t: (k: string) => string): void {
  if (menuRegistered) return;
  menuRegistered = true;
  const reg = Blockly.ContextMenuRegistry.registry;
  const add = (id: string, label: string, weight: number, run: (blockId: string) => void) => {
    if (reg.getItem(id)) reg.unregister(id);
    reg.register({
      id,
      scopeType: Blockly.ContextMenuRegistry.ScopeType.BLOCK,
      displayText: () => t(label),
      preconditionFn: (scope) => (scope.block && !scope.block.isInFlyout && getBlockMenuHandlers() ? 'enabled' : 'hidden'),
      callback: (scope) => scope.block && run(scope.block.id),
      weight,
    });
  };
  add('bc_show_python', 'bcBlocks:menu.showPython', -10, (id) => getBlockMenuHandlers()?.showInPython(id));
  add('bc_show_code', 'bcBlocks:menu.showCode', -9, (id) => getBlockMenuHandlers()?.showIn(id, 'code'));
  add('bc_show_map', 'bcBlocks:menu.showMap', -8, (id) => getBlockMenuHandlers()?.showIn(id, 'map'));
  add('bc_show_trace', 'bcBlocks:menu.showTrace', -7, (id) => getBlockMenuHandlers()?.showIn(id, 'exec'));
  add('bc_explain', 'bcBlocks:menu.explain', 50, (id) => getBlockMenuHandlers()?.explain(id));
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

/* ------------------------------------------------------------ студия */

export default function BlocksStudio({ pid }: StudioProps) {
  const lang = useUiStore((s) => s.language);
  // Смена языка пересоздаёт рабочее пространство: подписи блоков Blockly задаются при создании.
  return <BlocksStudioInner key={`${pid}:${lang}`} pid={pid} />;
}

type View = 'blocks' | 'split';

interface PreviewState {
  current: string;
  next: string;
  reason: 'generate' | 'revert';
  run: () => Promise<void>;
}

function BlocksStudioInner({ pid }: StudioProps) {
  const { t } = useTranslation();
  ensureBlockly();
  const qc = useQueryClient();
  const files = useFiles(pid);
  const project = useProject(pid);
  const graph = useProjectGraph(pid).data?.graph ?? null;
  const activeFile = useProjectStore((s) => s.activeFile);
  const theme = useUiStore((s) => s.theme);
  const path = useBlocksStudio((s) => s.path);
  const setPath = useBlocksStudio((s) => s.setPath);
  const selected = useBlocksStudio((s) => s.selected);

  const host = useRef<HTMLDivElement>(null);
  const wsRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const [ws, setWs] = useState<Blockly.WorkspaceSvg | null>(null);
  const loadingRef = useRef(false);
  const loadedKey = useRef<string | null>(null);
  const bsRef = useRef<BlockState | null>(null);
  const pendingSelect = useRef<string | null>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const [view, setView] = useState<View>('split');
  const [rightTab, setRightTab] = useState<'python' | 'diff'>('python');
  const [gen, setGen] = useState<GenResult>({ code: '', source_map: [], warnings: [], requires: [] });
  const [smIndex, setSmIndex] = useState<SourceMapIndex>(() => indexSourceMap([], []));
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [divergeOpen, setDivergeOpen] = useState(false);
  const [busy, setBusy] = useState<DivergenceAction | 'generate' | 'import' | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [scale, setScale] = useState(1);
  const [autoSync, setAutoSync] = useState(false);
  const [alwaysImport, setAlwaysImport] = useState(() => localStorage.getItem(ALWAYS_IMPORT_KEY) === '1');
  const [multiline, setMultiline] = useState<{ value: string; title: string; onSave: (v: string) => void } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Миникарта по умолчанию скрыта (аудит 2026-12: крупный прямоугольник поверх холста мешал)
  const [minimap, setMinimap] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const pyFiles = useMemo(() => (files.data ?? []).filter((f) => f.path.endsWith('.py')), [files.data]);

  /* --------------------------------------------------- выбор файла */
  useEffect(() => {
    if (activeFile?.endsWith('.py') && activeFile !== path) {
      setPath(activeFile);
      return;
    }
    if (!path && pyFiles.length) {
      const entry = project.data?.settings?.execution?.entry ?? 'main.py';
      setPath((pyFiles.find((f) => f.path === entry) ?? pyFiles[0]).path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile, pyFiles, project.data]);

  const stateQ = useQuery({
    queryKey: ['project', pid, 'blocks', path],
    queryFn: ({ signal }) => syncApi.getState(pid, path as string, signal),
    enabled: !!path,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const fileQ = useFileContent(pid, path);

  /* --------------------------------------------------- рабочее пространство */
  useEffect(() => {
    if (!host.current) return;
    registerBlockMenu((k) => t(k));
    const theme0 = buildTheme();
    const workspace = Blockly.inject(host.current, {
      toolbox: buildToolbox(),
      theme: theme0 ?? undefined,
      media: publicUrl('blockly-media/'),
      sounds: false,
      trashcan: true,
      renderer: BC_RENDERER,
      grid: { spacing: 24, length: 2, colour: token('grid') || undefined, snap: false },
      zoom: { controls: false, wheel: true, startScale: 0.9, maxScale: 2, minScale: 0.15, scaleSpeed: 1.15, pinch: true },
      move: { scrollbars: true, drag: true, wheel: false },
      plugins: { connectionChecker: BC_CHECKER },
    } as Blockly.BlocklyOptions);
    registerToolboxCallbacks(workspace);
    wsRef.current = workspace;
    setWs(workspace);
    setScale(workspace.scale);
    const ro = new ResizeObserver(() => Blockly.svgResize(workspace));
    ro.observe(host.current);
    setMultilineEditor((opts) => setMultiline(opts));
    const tm = timers.current;
    return () => {
      ro.disconnect();
      setMultilineEditor(null);
      Object.values(tm).forEach(clearTimeout);
      workspace.dispose();
      wsRef.current = null;
      setWs(null);
      loadedKey.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Тема интерфейса сменилась — пересобрать тему Blockly из токенов.
  useEffect(() => {
    const th = buildTheme();
    if (th && wsRef.current) wsRef.current.setTheme(th);
  }, [theme]);

  /* ------------------------------------------------- генерация и анализ */
  const schedule = (key: string, ms: number, fn: () => void) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(fn, ms);
  };

  const workspaceJson = useCallback((): WorkspaceJson | null => {
    const w = wsRef.current;
    if (!w) return null;
    return Blockly.serialization.workspaces.save(w) as WorkspaceJson;
  }, []);

  const applyWarnings = useCallback((diagLines: Map<number, string[]>, idx: SourceMapIndex) => {
    const w = wsRef.current;
    if (!w) return;
    const byBlock = new Map<string, string[]>();
    for (const [line, msgs] of diagLines) {
      const id = blockAtLine(idx, line);
      if (id) byBlock.set(id, [...(byBlock.get(id) ?? []), ...msgs]);
    }
    Blockly.Events.disable();
    try {
      for (const b of w.getAllBlocks(false)) {
        const msgs = byBlock.get(b.id);
        b.setWarningText(msgs ? msgs.join('\n') : null);
      }
    } finally {
      Blockly.Events.enable();
    }
  }, []);

  const regenerate = useCallback(() => {
    const json = workspaceJson();
    if (!json || !path) return null;
    const r = blocksToPython(json);
    const stmts = iterBlocks(json).filter(([, , s]) => s).map(([b]) => b.id as string);
    const idx = indexSourceMap(r.source_map, stmts);
    setGen(r);
    setSmIndex(idx);
    // Диагностика сгенерированного кода (анализатор backend, без сохранения).
    schedule('analyze', 900, () => {
      if (!r.code.trim()) {
        useDiagnosticsStore.getState().setScratch(`blocks:${path}`, []);
        applyWarnings(new Map(), idx);
        return;
      }
      api
        .analyze({ [path]: r.code }, pid)
        .then((res) => {
          const diags = res.diagnostics.filter((d) => d.file === path);
          useDiagnosticsStore.getState().setScratch(`blocks:${path}`, diags);
          const lines = new Map<number, string[]>();
          for (const d of diags) if (d.severity !== 'info') lines.set(d.line, [...(lines.get(d.line) ?? []), d.message]);
          applyWarnings(lines, idx);
        })
        .catch(() => undefined);
    });
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, pid, workspaceJson, applyWarnings]);

  /* ----------------------------------------------------- проверка расхождения */
  const runCheck = useCallback(async (): Promise<CheckResult | null> => {
    if (!path) return null;
    try {
      const r = await syncApi.check(pid, path);
      setCheck(r);
      const v = fromCheck(r);
      useSyncStore.getState().set(path, { state: v.state, manualEditLines: v.manualEditLines, generationSuspended: v.generationSuspended, at: Date.now(), hasBlocks: !!bsRef.current?.workspace });
      return r;
    } catch {
      return null;
    }
  }, [pid, path]);

  /* ------------------------------------------------------ сохранение блоков */
  const saveWorkspace = useCallback(async (): Promise<boolean> => {
    const json = workspaceJson();
    const prev = bsRef.current;
    if (!json || !prev || !path) return false;
    clearTimeout(timers.current.save);
    setSaveState('saving');
    try {
      const saved = await syncApi.putState(pid, path, nextBlockState(prev, json as JsonValue));
      bsRef.current = saved;
      qc.setQueryData(['project', pid, 'blocks', path], saved);
      // Собственное сохранение не перезагружает холст: иначе стек отмены Blockly очищался бы после
      // каждого автосохранения и «Отменить» работало бы только первые 0,8 с после правки.
      loadedKey.current = `${path}@${qc.getQueryState(['project', pid, 'blocks', path])?.dataUpdatedAt ?? 0}`;
      setSaveState('saved');
      schedule('check', 400, () => void runCheck());
      return true;
    } catch (e) {
      setSaveState('error');
      if (isApiError(e) && e.status === 409) {
        toast.err(t('bcBlocks:toast.wsConflict'), {
          message: path,
          action: { label: t('bcBlocks:toast.reload'), run: () => { loadedKey.current = null; void stateQ.refetch(); } },
        });
      } else toast.err(t('bcBlocks:toast.saveFailed'), { message: isApiError(e) ? e.message : String(e) });
      return false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, path, workspaceJson, runCheck, qc, t]);

  /* --------------------------------------------- загрузка workspace файла */
  const loadState = useCallback((state: BlockState) => {
    const w = wsRef.current;
    if (!w) return;
    loadingRef.current = true;
    Blockly.Events.disable();
    try {
      w.clear();
      if (state.workspace) Blockly.serialization.workspaces.load(state.workspace as object, w);
      separateTopBlocks(w);
    } catch (e) {
      toast.err(t('bcBlocks:toast.loadFailed'), { message: e instanceof Error ? e.message : String(e) });
    } finally {
      Blockly.Events.enable();
      loadingRef.current = false;
    }
    w.clearUndo();
    bsRef.current = state;
    useBlocksStudio.getState().setSelected(null);
    regenerate();
    if (pendingSelect.current) {
      const id = pendingSelect.current;
      pendingSelect.current = null;
      setTimeout(() => selectBlock(id, true), 50);
    } else if (state.workspace) {
      // Начало программы — в левом верхнем углу видимой области (scrollCenter прятал левый край под панелью категорий).
      const first = w.getTopBlocks(true)[0];
      if (first) w.scrollBoundsIntoView(first.getBoundingRectangle());
      else w.scrollCenter();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regenerate, t]);

  useEffect(() => {
    if (!ws || !path || !stateQ.data) return;
    const key = `${path}@${stateQ.dataUpdatedAt}`;
    if (loadedKey.current === key) return;
    loadedKey.current = key;
    loadState(stateQ.data);
    void runCheck();
  }, [ws, path, stateQ.data, stateQ.dataUpdatedAt, loadState, runCheck]);

  /* ----------------------------------------------------- события Blockly */
  const selectBlock = useCallback((id: string, center: boolean) => {
    const w = wsRef.current;
    const block = w?.getBlockById(id);
    if (!w || !block) return null;
    Blockly.common.setSelected(block);
    if (center) w.centerOnBlock(id);
    return (block.getSvgRoot() as unknown as HTMLElement) ?? null;
  }, []);

  const describeSelection = useCallback((id: string | null) => {
    const w = wsRef.current;
    if (!id || !w || !path) {
      useBlocksStudio.getState().setSelected(null);
      return;
    }
    const block = w.getBlockById(id);
    if (!block) return;
    const lines = linesOfBlock(smIndexRef.current, id);
    const upg = bsRef.current?.source_map?.find((e: SourceMapEntry) => e.block_id === id)?.upg_id ?? null;
    const nodeId = blockNodeId(pid, path, id);
    useBlocksStudio.getState().setSelected({
      id, type: block.type, path, line: lines?.[0] ?? null, endLine: lines?.[1] ?? null, upgId: upg, blockNodeId: nodeId,
      comment: block.getCommentText(), disabled: !block.isEnabled(),
    });
    const target = upg ?? nodeId;
    if (lines) setRevealHint(target, { path, line: lines[0], endLine: lines[1], blockId: id });
    selectEntity(target, 'blocks');
  }, [pid, path]);

  const smIndexRef = useRef(smIndex);
  smIndexRef.current = smIndex;
  const autoSyncRef = useRef(autoSync);
  autoSyncRef.current = autoSync;

  useEffect(() => {
    if (!ws) return;
    const listener = (e: Blockly.Events.Abstract) => {
      if (loadingRef.current) return;
      if (e.type === Blockly.Events.SELECTED) {
        describeSelection((e as Blockly.Events.Selected).newElementId ?? null);
        return;
      }
      if (e.type === Blockly.Events.VIEWPORT_CHANGE) {
        setScale(ws.scale);
        return;
      }
      if (e.isUiEvent) return;
      if (e.type === Blockly.Events.VAR_RENAME && e.recordUndo) {
        // Blockly меняет только модель переменных: текст код-блоков переименовываем сами (дефект U1).
        // При отмене/повторе (recordUndo = false) поля код-блоков восстанавливаются своими событиями.
        const { oldName, newName } = e as Blockly.Events.VarRename;
        if (oldName && newName) renameInRawBlocks(ws, oldName, newName, e.group);
      }
      schedule('gen', 300, () => {
        regenerate();
        const sel = useBlocksStudio.getState().selected;
        if (sel) describeSelection(sel.id);
      });
      schedule('save', 800, () => void saveWorkspace());
      if (autoSyncRef.current) schedule('autosync', Math.max(1200, project.data?.settings?.autosave?.interval_ms ?? 1500), () => void generateToFile(true));
    };
    ws.addChangeListener(listener);
    return () => ws.removeChangeListener(listener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, regenerate, saveWorkspace, describeSelection]);

  /* --------------------------------------------------- запись кода в файл */
  const syncCodeModel = (content: string, version: string) => {
    if (!path) return;
    const model = getModel(pid, path);
    const saved = getSaved(pid, path);
    // Открытый в Code Studio файл без несохранённых правок обновляется; с правками — 409 при сохранении.
    if (model && saved && model.getValue() === saved.content) {
      setSaved(pid, path, content, version);
      replaceModelText(model, content); // через undo-стек: запись из блоков можно отменить в Code Studio
      useProjectStore.getState().markSaved(path, version);
    }
  };

  const invalidateFile = () => {
    if (!path) return;
    void qc.invalidateQueries({ queryKey: qk.file(pid, path) });
    void qc.invalidateQueries({ queryKey: qk.files(pid) });
    void qc.invalidateQueries({ queryKey: qk.graph(pid) });
  };

  const writeGenerated = async (code: string, sourceMap: SourceMapEntry[], baseVersion: string, previous: string) => {
    if (!path) return;
    const prevMarks = bsRef.current;
    const meta = await api.writeFile(pid, { path, content: code, base_version: baseVersion, source: 'blocks' });
    const json = workspaceJson();
    const marks = marksAfterGeneration(meta.version, await fileVersion(code));
    const saved = await syncApi.putState(pid, path, nextBlockState(bsRef.current as BlockState, json as JsonValue, { ...marks, source_map: sourceMap }));
    bsRef.current = saved;
    qc.setQueryData(['project', pid, 'blocks', path], saved);
    loadedKey.current = `${path}@${qc.getQueryState(['project', pid, 'blocks', path])?.dataUpdatedAt ?? 0}`; // холст не перезагружать
    syncCodeModel(code, meta.version);
    invalidateFile();
    void runCheck();
    toast.ok(t('bcBlocks:toast.written'), {
      message: t('bcBlocks:toast.writtenDesc', { path }),
      action: {
        label: t('bcBlocks:toast.undo'),
        run: async () => {
          try {
            const back = await api.writeFile(pid, { path, content: previous, base_version: meta.version, source: 'blocks' });
            if (prevMarks) {
              const restored = await syncApi.putState(pid, path, nextBlockState(bsRef.current as BlockState, workspaceJson() as JsonValue, {
                code_version: prevMarks.code_version, generated_hash: prevMarks.generated_hash, last_source: prevMarks.last_source, source_map: prevMarks.source_map,
              }));
              bsRef.current = restored;
            }
            syncCodeModel(previous, back.version);
            invalidateFile();
            void runCheck();
            toast.info(t('bcBlocks:toast.undone'), { message: path });
          } catch (e) {
            toast.err(t('bcBlocks:toast.undoFailed'), { message: isApiError(e) ? e.message : String(e) });
          }
        },
      },
    });
  };

  async function generateToFile(auto = false): Promise<void> {
    if (!path || !bsRef.current) return;
    if (!(await saveWorkspace())) return;
    const r = await runCheck();
    const json = workspaceJson();
    if (!json) return;
    const g = blocksToPython(json);
    let file;
    try {
      file = await api.readFile(pid, path);
    } catch (e) {
      toast.err(t('bcBlocks:toast.readFailed'), { message: isApiError(e) ? e.message : String(e) });
      return;
    }
    const state = r?.state ?? 'blocks_edited';
    const plan = planWrite(state, file.content, g.code, auto);
    if (plan.kind === 'suspended') {
      if (!auto) setDivergeOpen(true);
      return;
    }
    if (plan.kind === 'noop') {
      // Текст совпадает — обновить отметки согласования.
      const marks = marksAfterGeneration(file.version, await fileVersion(g.code));
      if (bsRef.current.code_version !== marks.code_version || bsRef.current.generated_hash !== marks.generated_hash) {
        bsRef.current = await syncApi.putState(pid, path, nextBlockState(bsRef.current, json as JsonValue, { ...marks, source_map: g.source_map }));
        void runCheck();
      }
      if (!auto) toast.info(t('bcBlocks:toast.upToDate'), { message: path });
      return;
    }
    const run = async () => {
      setBusy('generate');
      try {
        await writeGenerated(g.code, g.source_map, file.version, file.content);
      } catch (e) {
        if (isApiError(e) && e.status === 409) toast.err(t('bcBlocks:toast.fileChanged'), { message: path });
        else toast.err(t('bcBlocks:toast.writeFailed'), { message: isApiError(e) ? e.message : String(e) });
        void runCheck();
      } finally {
        setBusy(null);
      }
    };
    if (plan.preview) setPreview({ current: file.content, next: g.code, reason: 'generate', run });
    else await run();
  }

  /* --------------------------------------------- действия расхождения */
  const doImport = async () => {
    if (!path) return;
    setBusy('import_to_blocks');
    try {
      const r = await syncApi.importFromCode(pid, path, bsRef.current?.workspace_version);
      qc.setQueryData(['project', pid, 'blocks', path], r.block_state);
      loadedKey.current = null;
      void qc.invalidateQueries({ queryKey: qk.graph(pid) });
      setDivergeOpen(false);
      toast.ok(t('bcBlocks:toast.imported'), {
        message: t('bcBlocks:toast.importedDesc', { done: r.coverage.supported_statements, total: r.coverage.total_statements, raw: r.unsupported.length }),
      });
    } catch (e) {
      toast.err(t('bcBlocks:toast.importFailed'), { message: isApiError(e) ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const doKeepCodeBlock = async () => {
    if (!path || !check || !bsRef.current) return;
    setBusy('keep_code_block');
    try {
      const file = await api.readFile(pid, path);
      const imported = await syncApi.fromPython(file.content, path, pid);
      const kept = keepAsCodeBlocks(imported.workspace as WorkspaceJson, imported.source_map, file.content, check.manual_edit_lines);
      const g = blocksToPython(kept.workspace);
      const saved = await syncApi.putState(pid, path, nextBlockState(bsRef.current, kept.workspace as JsonValue, {
        code_version: file.version, generated_hash: await fileVersion(g.code), last_source: 'code',
        source_map: imported.source_map.map((e) => ({ ...e })),
      }));
      qc.setQueryData(['project', pid, 'blocks', path], saved);
      loadedKey.current = null;
      setDivergeOpen(false);
      toast.ok(t('bcBlocks:toast.kept'), { message: t('bcBlocks:toast.keptDesc', { count: kept.replaced.length }) });
    } catch (e) {
      toast.err(t('bcBlocks:toast.keepFailed'), { message: isApiError(e) ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const doRevert = async () => {
    if (!path || !bsRef.current) return;
    setBusy('revert_code');
    try {
      const file = await api.readFile(pid, path);
      let target: string | null = null;
      const want = bsRef.current.code_version;
      if (want) {
        const hist = await api.fileHistory(pid, path);
        const snap = hist.find((s) => s.version === want);
        if (snap) target = (await api.fileSnapshot(pid, snap.id)).content;
      }
      // Нет снимка нужной версии — откат к коду, сгенерированному из блоков.
      const g = blocksToPython(workspaceJson());
      if (target === null) target = g.code;
      const content = target;
      setDivergeOpen(false);
      setPreview({
        current: file.content,
        next: content,
        reason: 'revert',
        run: async () => {
          setBusy('revert_code');
          try {
            const meta = await api.writeFile(pid, { path, content, base_version: file.version, source: 'code' });
            syncCodeModel(content, meta.version);
            invalidateFile();
            await runCheck();
            toast.ok(t('bcBlocks:toast.reverted'), { message: t('bcBlocks:toast.revertedDesc', { path }) });
          } catch (e) {
            toast.err(t('bcBlocks:toast.writeFailed'), { message: isApiError(e) ? e.message : String(e) });
          } finally {
            setBusy(null);
          }
        },
      });
    } catch (e) {
      toast.err(t('bcBlocks:toast.readFailed'), { message: isApiError(e) ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const doAi = () => {
    if (!path) return;
    const lines = check?.manual_edit_lines ?? [];
    askAi(t('bcBlocks:diverge.aiQuestion', { path, lines: lines.join(', ') || '—' }));
    toast.info(t('bcBlocks:toast.aiAsked'), { message: t('bcBlocks:toast.aiAskedDesc') });
  };

  const onDivergeAction = (a: DivergenceAction) => {
    if (a === 'import_to_blocks') void doImport();
    else if (a === 'keep_code_block') void doKeepCodeBlock();
    else if (a === 'revert_code') void doRevert();
    else {
      doAi();
      setDivergeOpen(false);
    }
  };

  // «Всегда импортировать поддерживаемые конструкции».
  useEffect(() => {
    if (alwaysImport && check?.state === 'code_edited' && check.details.reason !== 'no_workspace' && !busy) void doImport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check, alwaysImport]);

  /* --------------------------------------------------- меню блоков и reveal */
  useEffect(() => {
    setBlockMenuHandlers({
      showInPython: (id) => {
        setView('split');
        setRightTab('python');
        selectBlock(id, false);
      },
      showIn: (id, projection) => {
        if (!path) return;
        const upg = bsRef.current?.source_map?.find((e) => e.block_id === id)?.upg_id ?? null;
        const target = upg ?? blockNodeId(pid, path, id);
        const lines = linesOfBlock(smIndexRef.current, id);
        if (lines) setRevealHint(target, { path, line: lines[0], endLine: lines[1], blockId: id });
        void reveal(target, projection, { pid });
      },
      explain: (id) => {
        const block = wsRef.current?.getBlockById(id);
        const lines = linesOfBlock(smIndexRef.current, id);
        const code = lines ? gen.code.split('\n').slice(lines[0] - 1, lines[1]).join('\n') : '';
        askAi(t('bcBlocks:menu.explainQuestionCode', { type: block?.type ?? '', path: path ?? '', code }), path ? blockNodeId(pid, path, id) : undefined);
      },
    });
    return () => setBlockMenuHandlers(null);
  }, [pid, path, gen.code, selectBlock, t]);

  useRevealTarget('blocks', {
    canReveal: (id, { node, graph: g }) => {
      if (parseBlockNodeId(id)) return true;
      if (!node) return true;
      if (node.kind === 'Block') return true;
      if (g?.edges.some((e) => e.kind === 'MAPS_TO' && e.target === id)) return true;
      return 'reveal.reason.noBlocks';
    },
    reveal: async (entityId) => {
      let targetPath: string | null = null;
      let blockId: string | null = null;
      const parsed = parseBlockNodeId(entityId);
      if (parsed) {
        targetPath = parsed.path;
        blockId = parsed.blockId;
      } else {
        const edge = graph?.edges.find((e) => e.kind === 'MAPS_TO' && e.target === entityId && parseBlockNodeId(e.source)?.path === (path ?? ''))
          ?? graph?.edges.find((e) => e.kind === 'MAPS_TO' && e.target === entityId);
        const p = edge ? parseBlockNodeId(edge.source) : null;
        if (p) {
          targetPath = p.path;
          blockId = p.blockId;
        } else {
          const node = findNode(graph, entityId);
          const entry = bsRef.current?.source_map?.find((e) => e.upg_id === entityId);
          if (entry) {
            targetPath = path;
            blockId = entry.block_id;
          } else if (node?.file?.endsWith('.py')) targetPath = node.file;
        }
      }
      if (targetPath && targetPath !== path) {
        if (blockId) pendingSelect.current = blockId;
        useProjectStore.getState().openFile(targetPath, { preview: true });
        setPath(targetPath);
        return null;
      }
      if (blockId) return selectBlock(blockId, true);
      return null;
    },
  });

  /* ----------------------------------------------------- вставка из поиска */
  const insertBlock = (type: string, wrap: boolean) => {
    const w = wsRef.current;
    if (!w) return;
    const sel = Blockly.common.getSelected();
    const selBlock = sel instanceof Blockly.BlockSvg ? sel : null;
    Blockly.Events.setGroup(true);
    try {
      const info = blockItem(type) as { type: string; extraState?: object };
      const block = Blockly.serialization.blocks.append({ type, ...(info.extraState ? { extraState: info.extraState } : DEFAULT_EXTRA[type] ? { extraState: DEFAULT_EXTRA[type] } : {}) }, w) as Blockly.BlockSvg;
      if (wrap && selBlock?.previousConnection) {
        const stmt = block.inputList.find((i) => i.type === Blockly.inputs.inputTypes.STATEMENT)?.connection;
        if (stmt && block.previousConnection) {
          const prevTarget = selBlock.previousConnection.targetConnection;
          const xy = selBlock.getRelativeToSurfaceXY();
          selBlock.unplug(true);
          if (prevTarget) prevTarget.connect(block.previousConnection);
          else block.moveTo(xy);
          stmt.connect(selBlock.previousConnection);
        } else toast.info(t('bcBlocks:search.cannotWrap'), { message: type });
      } else if (selBlock?.nextConnection && block.previousConnection) {
        selBlock.nextConnection.connect(block.previousConnection);
      } else if (selBlock && block.outputConnection) {
        const free = selBlock.inputList.find((i) => i.type === Blockly.inputs.inputTypes.VALUE && i.connection && !i.connection.targetBlock());
        if (free?.connection) free.connection.connect(block.outputConnection);
        else block.moveTo(new Blockly.utils.Coordinate(selBlock.getRelativeToSurfaceXY().x + 40, selBlock.getRelativeToSurfaceXY().y + 40));
      } else {
        const m = w.getMetricsManager().getViewMetrics(true);
        block.moveTo(new Blockly.utils.Coordinate(m.left + 40, m.top + 40));
      }
      Blockly.common.setSelected(block);
      w.scrollBoundsIntoView(block.getBoundingRectangle());
    } finally {
      Blockly.Events.setGroup(false);
    }
  };

  /* --------------------------------------------------------------- команды */
  const suspended = !!check && isSuspended(check.state) && check.details.reason !== 'no_workspace';
  useCommand({ id: 'blocks.generate', title: 'bcBlocks:cmd.generate', titleKey: true, category: 'Blocks', keybinding: 'Ctrl+S', run: () => void generateToFile(false) });
  useCommand({ id: 'blocks.search', title: 'bcBlocks:cmd.search', titleKey: true, category: 'Blocks', run: () => setSearchOpen(true) });
  useCommand({ id: 'blocks.import', title: 'bcBlocks:cmd.import', titleKey: true, category: 'Blocks', when: () => !!path, run: () => void doImport() });
  useCommand({ id: 'blocks.split', title: 'bcBlocks:cmd.split', titleKey: true, category: 'Blocks', run: () => setView((v) => (v === 'split' ? 'blocks' : 'split')) });
  useCommand({ id: 'blocks.fit', title: 'bcBlocks:cmd.fit', titleKey: true, category: 'Blocks', run: () => wsRef.current?.zoomToFit() });
  useCommand({
    id: 'blocks.showPython', title: 'bcBlocks:menu.showCode', titleKey: true, category: 'Blocks', keybinding: 'F4',
    when: () => !!useBlocksStudio.getState().selected,
    run: () => { const s = useBlocksStudio.getState().selected; if (s) getBlockMenuHandlers()?.showIn(s.id, 'code'); },
  });

  // «/» на холсте — поиск блока.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return;
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setSearchOpen(true);
      }
    };
    el.addEventListener('keydown', onKey, true);
    return () => el.removeEventListener('keydown', onKey, true);
  }, []);

  /* --------------------------------------------------------------- разметка */
  const highlight = selected && selected.path === path && selected.line ? ([selected.line, selected.endLine ?? selected.line] as [number, number]) : null;
  const errorLines = (useDiagnosticsStore((s) => (path ? s.scratch[`blocks:${path}`] : undefined)) ?? []).filter((d) => d.severity === 'error').map((d) => d.line);
  const noWorkspace = !!stateQ.data && !stateQ.data.workspace;
  const lineToBlock = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historyQ = useQuery({
    queryKey: ['project', pid, 'blocks-history', path, historyOpen],
    queryFn: ({ signal }) => syncApi.history(pid, path as string, signal),
    enabled: historyOpen && !!path,
  });

  if (files.data && !pyFiles.length) {
    return <EmptyState icon={BlocksIcon} title={t('bcBlocks:studio.noPython')} description={t('bcBlocks:studio.noPythonDesc')} />;
  }

  return (
    <div className={`bc-blocks-studio${scale < LOD_SCALE ? ' bc-lod' : ''}`} data-testid="blocks-studio">
      <div className="bc-blocks-toolbar">
        <span className="bc-blocks-file" data-testid="blocks-file">
        <Select
          searchable
          aria-label={t('bcBlocks:studio.file')}
          value={path ?? ''}
          options={pyFiles.map((f) => ({ value: f.path, label: f.path }))}
          onChange={(v: string) => { useProjectStore.getState().openFile(v, { preview: true }); setPath(v); }}
        />
        </span>
        <span className="bc-blocks-toolbar__sep" />
        <IconButton icon={Search} size="sm" label={`${t('bcBlocks:cmd.search')} (/)`} onClick={() => setSearchOpen(true)} />
        <IconButton icon={Undo2} size="sm" label={`${t('bcBlocks:studio.undo')} (Ctrl Z)`} onClick={() => wsRef.current?.undo(false)} />
        <IconButton icon={Redo2} size="sm" label={`${t('bcBlocks:studio.redo')} (Ctrl Shift Z)`} onClick={() => wsRef.current?.undo(true)} />
        <span className="bc-blocks-toolbar__sep" />
        <IconButton icon={ZoomOut} size="sm" label={t('bcBlocks:studio.zoomOut')} onClick={() => wsRef.current?.zoomCenter(-1)} />
        <span className="bc-blocks-zoom bc-mono" aria-live="polite" title={scale < LOD_SCALE ? t('bcBlocks:studio.lod') : undefined}>{Math.round(scale * 100)} %</span>
        <IconButton icon={ZoomIn} size="sm" label={t('bcBlocks:studio.zoomIn')} onClick={() => wsRef.current?.zoomCenter(1)} />
        <IconButton icon={Maximize} size="sm" label={t('bcBlocks:cmd.fit')} onClick={() => wsRef.current?.zoomToFit()} />
        <IconButton icon={LayoutGrid} size="sm" label={t('bcBlocks:studio.cleanup')} onClick={() => wsRef.current?.cleanUp()} />
        <IconButton icon={History} size="sm" label={t('bcBlocks:history.title')} onClick={() => setHistoryOpen(true)} />
        <IconButton icon={MapIcon} size="sm" pressed={minimap} label={t('bcBlocks:studio.minimap')} onClick={() => setMinimap((v) => !v)} />
        <span style={{ flex: 1 }} />
        <span className="bc-faint bc-blocks-save" aria-live="polite">{saveState === 'saving' ? t('bcBlocks:studio.saving') : saveState === 'saved' ? t('bcBlocks:studio.saved', { v: bsRef.current?.workspace_version ?? 0 }) : saveState === 'error' ? t('bcBlocks:studio.saveError') : ''}</span>
        <IconButton icon={view === 'split' ? Square : Columns2} size="sm" pressed={view === 'split'} label={t('bcBlocks:cmd.split')} onClick={() => setView(view === 'split' ? 'blocks' : 'split')} data-testid="blocks-split" />
        {!noWorkspace && <Button size="sm" icon={Download} loading={busy === 'import_to_blocks'} onClick={() => void doImport()} data-testid="blocks-import">{t('bcBlocks:cmd.import')}</Button>}
        <Button
          size="sm"
          variant="primary"
          loading={busy === 'generate'}
          disabledReason={suspended ? t('bcBlocks:diverge.suspended') : noWorkspace ? t('bcBlocks:studio.noBlocks') : undefined}
          onClick={() => void generateToFile(false)}
          data-testid="blocks-generate"
          title={t('bcBlocks:cmd.generate')}
        >
          {t('bcBlocks:studio.generate')}
        </Button>
      </div>
      {suspended && check && path && <DivergenceBanner check={check} path={path} onResolve={() => setDivergeOpen(true)} onAi={doAi} />}
      {gen.warnings.length > 0 && (
        <Banner kind="warn" title={t('bcBlocks:studio.genWarnings', { count: gen.warnings.length })}>
          {gen.warnings.slice(0, 3).map((w) => w.message).join('; ')}
        </Banner>
      )}
      <div className={`bc-blocks-body${view === 'split' ? ' is-split' : ''}`}>
        <div className="bc-blocks-canvas">
          <div ref={host} className="bc-blocks-host" data-testid="blockly-host" />
          {(stateQ.isLoading || !path) && <div className="bc-blocks-overlay"><SkeletonRows rows={6} /></div>}
          {stateQ.error && (
            <div className="bc-blocks-overlay">
              <Banner kind="err" title={t('bcBlocks:toast.loadFailed')}>{isApiError(stateQ.error) ? stateQ.error.message : ''}</Banner>
            </div>
          )}
          {noWorkspace && !stateQ.isFetching && (
            <div className="bc-blocks-overlay" data-testid="blocks-empty">
              <EmptyState
                icon={BlocksIcon}
                title={t('bcBlocks:studio.emptyTitle', { path })}
                description={t('bcBlocks:studio.emptyDesc')}
                actions={<Button variant="primary" icon={Download} loading={busy === 'import_to_blocks'} onClick={() => void doImport()} data-testid="blocks-import">{t('bcBlocks:cmd.import')}</Button>}
              />
            </div>
          )}
          {minimap && <Minimap workspace={ws} />}
          {scale < LOD_SCALE && <div className="bc-blocks-lodnote">{t('bcBlocks:studio.lod')}</div>}
          <BlockSearch open={searchOpen} onClose={() => setSearchOpen(false)} onPick={insertBlock} canWrap={!!selected} />
        </div>
        {view === 'split' && (
          <div className="bc-blocks-right">
            <div className="bc-blocks-right__tabs" role="tablist">
              <button type="button" role="tab" aria-selected={rightTab === 'python'} className={rightTab === 'python' ? 'is-active' : ''} onClick={() => setRightTab('python')}>Python</button>
              <button type="button" role="tab" aria-selected={rightTab === 'diff'} className={rightTab === 'diff' ? 'is-active' : ''} onClick={() => setRightTab('diff')}>{t('bcBlocks:studio.diff')}</button>
              <span style={{ flex: 1 }} />
              <Button size="sm" variant="ghost" icon={ArrowLeftRight} pressed={autoSync} onClick={() => setAutoSync(!autoSync)} title={t('bcBlocks:studio.autoSyncTitle')}>
                {t('bcBlocks:studio.autoSync')}
              </Button>
            </div>
            {rightTab === 'python' ? (
              <PythonPane
                code={gen.code}
                highlight={highlight}
                errorLines={errorLines}
                onLine={(line) => {
                  if (lineToBlock.current) clearTimeout(lineToBlock.current);
                  lineToBlock.current = setTimeout(() => {
                    const id = blockAtLine(smIndexRef.current, line);
                    if (id) selectBlock(id, true);
                  }, 300);
                }}
              />
            ) : (
              <DiffView original={fileQ.data?.content ?? ''} modified={gen.code} language="python" originalLabel={t('bcBlocks:diverge.currentCode')} modifiedLabel={t('bcBlocks:diverge.fromBlocks')} height="100%" inline />
            )}
            <div className="bc-blocks-right__foot">
              <span>{t('bcBlocks:studio.readOnly')}</span>
              {highlight && selected && <span className="bc-mono">{t('bcBlocks:studio.link', { line: highlight[0], id: selected.id })}</span>}
            </div>
          </div>
        )}
      </div>
      {check && path && (
        <DivergenceDialog
          open={divergeOpen}
          check={check}
          path={path}
          generated={gen.code}
          current={fileQ.data?.content ?? ''}
          busy={busy === 'import_to_blocks' || busy === 'keep_code_block' || busy === 'revert_code' || busy === 'ai_suggest_blocks' ? busy : null}
          alwaysImport={alwaysImport}
          onAlwaysImport={(v) => { setAlwaysImport(v); localStorage.setItem(ALWAYS_IMPORT_KEY, v ? '1' : '0'); }}
          onAction={onDivergeAction}
          onLater={() => setDivergeOpen(false)}
        />
      )}
      {preview && (
        <Dialog
          open
          width={1000}
          onClose={() => setPreview(null)}
          title={t(preview.reason === 'generate' ? 'bcBlocks:preview.title' : 'bcBlocks:preview.revertTitle', { path })}
          description={t('bcBlocks:preview.desc')}
          footer={
            <>
              <Button onClick={() => setPreview(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" loading={busy === 'generate' || busy === 'revert_code'} onClick={async () => { const p = preview; setPreview(null); await p.run(); }} data-testid="preview-confirm">
                {t(preview.reason === 'generate' ? 'bcBlocks:preview.write' : 'bcBlocks:preview.revert')}
              </Button>
            </>
          }
        >
          <DiffView original={preview.current} modified={preview.next} language="python" originalLabel={t('bcBlocks:preview.before')} modifiedLabel={t('bcBlocks:preview.after')} height={440} />
        </Dialog>
      )}
      {multiline && (
        <MultilineDialog value={multiline.value} title={multiline.title} onCancel={() => setMultiline(null)} onSave={(v) => { multiline.onSave(v); setMultiline(null); }} />
      )}
      {historyOpen && (
        <Dialog open width={560} onClose={() => setHistoryOpen(false)} title={t('bcBlocks:history.title')} description={t('bcBlocks:history.desc')}>
          {historyQ.isLoading && <SkeletonRows rows={4} />}
          {historyQ.data && !historyQ.data.length && <EmptyState title={t('bcBlocks:history.empty')} />}
          <ul className="bc-outline">
            {(historyQ.data ?? []).map((h) => (
              <li key={String(h.id)}>
                <button
                  type="button"
                  className="bc-outline__item"
                  onClick={() => {
                    const w = wsRef.current;
                    if (!w || !h.workspace) return;
                    // Восстановление — обычная правка (undo, сохранение, генерация по правилам расхождения).
                    Blockly.Events.setGroup(true);
                    w.clear();
                    Blockly.serialization.workspaces.load(h.workspace as object, w, { recordUndo: true });
                    Blockly.Events.setGroup(false);
                    setHistoryOpen(false);
                  }}
                >
                  <span className="bc-faint">{new Date(h.saved_at).toLocaleString()}</span>
                  <span>v{h.workspace_version} · {t(`bcBlocks:history.reason.${h.reason === 'import_from_code' ? 'import' : 'other'}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}

function MultilineDialog({ value, title, onCancel, onSave }: { value: string; title: string; onCancel: () => void; onSave: (v: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  return (
    <Dialog
      open
      onClose={onCancel}
      title={title || t('bcBlocks:b.multiline')}
      footer={
        <>
          <Button onClick={onCancel}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => onSave(text)}>{t('common.save')}</Button>
        </>
      }
    >
      <TextArea value={text} onChange={(e) => setText(e.target.value)} rows={8} aria-label={title} className="bc-mono" />
    </Dialog>
  );
}
