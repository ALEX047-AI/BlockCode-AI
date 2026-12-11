/**
 * Операции с файлами Code Studio: загрузка в модель, сохранение (PUT с base_version, 409 → диалог
 * сравнения), создание/переименование/удаление файлов и папок, анализ проекта и проверка согласования
 * с блоками (✎-строки).
 */
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../api/api';
import { qk } from '../../api/hooks';
import { isApiError } from '../../api/errors';
import type { FileMeta } from '../../api/types';
import { useProjectStore } from '../../state/project';
import { toast } from '../../state/notifications';
import { i18n } from '../../i18n';
import { ensureModel, getModel, getSaved, setSaved, renameModel, disposeModel } from '../../editor/models';
import { useDiagnosticsStore, countProblems } from '../../editor/diagnostics';
import { syncApi, useSyncStore, fromCheck } from '../../sync';
import { useCodeStudio } from './store';
import { renamePlan, filesUnder, remapVirtualDirs } from './fileTree';

const tr = (k: string, o: Record<string, unknown> = {}): string => String(i18n.t(`bcCode:${k}` as string, o));

const loading = new Map<string, Promise<void>>();

/** Загрузить файл в модель Monaco (один раз). */
export function loadFile(pid: string, path: string): Promise<void> {
  const existing = getModel(pid, path);
  if (existing) {
    // Модель могла остаться с несохранёнными правками (переход в другой проект и обратно) — вкладка «грязная».
    const saved = getSaved(pid, path);
    if (saved && saved.content !== existing.getValue()) useProjectStore.getState().setBuffer(path, existing.getValue());
    return Promise.resolve();
  }
  const k = `${pid}/${path}`;
  const inflight = loading.get(k);
  if (inflight) return inflight;
  const p = api
    .readFile(pid, path)
    .then((fc) => {
      ensureModel(pid, path, fc.content, fc.version);
    })
    .finally(() => loading.delete(k));
  loading.set(k, p);
  return p;
}

/** Открыть файл во вкладке активной группы. */
export function openPath(path: string, opts: { line?: number; preview?: boolean } = {}): void {
  const cs = useCodeStudio.getState();
  const store = useProjectStore.getState();
  if (cs.split && cs.focused === 'B') {
    // Файл открывается во второй группе; вкладки группы A не переключаются.
    const prevActive = store.activeFile;
    store.openFile(path, { preview: false });
    if (prevActive) useProjectStore.getState().setActiveFile(prevActive);
    cs.openInB(path);
  } else store.openFile(path, { preview: opts.preview ?? false });
  if (opts.line) cs.revealLine({ path, line: opts.line });
}

function invalidate(qc: QueryClient, pid: string, path?: string): void {
  void qc.invalidateQueries({ queryKey: qk.files(pid) });
  void qc.invalidateQueries({ queryKey: qk.project(pid) });
  if (path) void qc.invalidateQueries({ queryKey: qk.file(pid, path) });
}

export type SaveOutcome = 'saved' | 'clean' | 'conflict' | 'error';

/** Сохранить файл: PUT с base_version; 409 — открывает диалог сравнения «моя / их / обе». */
export async function saveFile(pid: string, path: string, qc: QueryClient, opts: { force?: boolean; quiet?: boolean } = {}): Promise<SaveOutcome> {
  const model = getModel(pid, path);
  const saved = getSaved(pid, path);
  if (!model || !saved) return 'clean';
  const content = model.getValue();
  if (!opts.force && content === saved.content) {
    useProjectStore.getState().markSaved(path, saved.version);
    return 'clean';
  }
  try {
    const meta = await api.writeFile(pid, { path, content, base_version: saved.version, source: 'code' });
    setSaved(pid, path, content, meta.version);
    // Если за время запроса текст изменился — вкладка остаётся «грязной».
    if (model.getValue() === content) useProjectStore.getState().markSaved(path, meta.version);
    invalidate(qc, pid, path);
    if (!opts.quiet) toast.ok(tr('toast.saved'), { message: path });
    scheduleAnalyze(pid, qc);
    if (path.endsWith('.py')) void refreshSync(pid, path);
    return 'saved';
  } catch (e) {
    if (isApiError(e) && e.status === 409) {
      try {
        const theirs = await api.readFile(pid, path);
        useCodeStudio.getState().setConflict({ path, mine: content, theirs });
      } catch (e2) {
        toast.err(tr('toast.saveFailed'), { message: isApiError(e2) ? e2.message : String(e2) });
      }
      return 'conflict';
    }
    toast.err(tr('toast.saveFailed'), { message: isApiError(e) ? e.message : String(e) });
    return 'error';
  }
}

/** Разрешение конфликта: записать мою версию поверх их (base_version = их версия). */
export async function resolveConflictWith(pid: string, qc: QueryClient, content: string, theirsVersion: string, path: string): Promise<boolean> {
  try {
    const meta = await api.writeFile(pid, { path, content, base_version: theirsVersion, source: 'code' });
    const model = getModel(pid, path);
    if (model && model.getValue() !== content) model.setValue(content);
    setSaved(pid, path, content, meta.version);
    useProjectStore.getState().markSaved(path, meta.version);
    invalidate(qc, pid, path);
    toast.ok(tr('toast.saved'), { message: path });
    return true;
  } catch (e) {
    toast.err(tr('toast.saveFailed'), { message: isApiError(e) ? e.message : String(e) });
    return false;
  }
}

/** Принять входящую версию: заменить буфер их текстом. */
export function acceptTheirs(pid: string, path: string, theirs: { content: string; version: string }): void {
  const model = getModel(pid, path);
  setSaved(pid, path, theirs.content, theirs.version);
  if (model) model.setValue(theirs.content);
  useProjectStore.getState().markSaved(path, theirs.version);
}

/* ---------------------------------------------------------------- анализ */

let analyzeTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleAnalyze(pid: string, qc: QueryClient, delay = 600): void {
  if (analyzeTimer) clearTimeout(analyzeTimer);
  analyzeTimer = setTimeout(() => void analyzeNow(pid, qc), delay);
}

export async function analyzeNow(pid: string, qc: QueryClient): Promise<boolean> {
  try {
    const r = await api.analyzeProject(pid);
    useDiagnosticsStore.getState().setProject(r.diagnostics);
    useProjectStore.getState().setProblems(countProblems(useDiagnosticsStore.getState().byFile));
    void qc.invalidateQueries({ queryKey: qk.graph(pid) });
    return true;
  } catch (e) {
    if (!(isApiError(e) && e.isUnavailable)) toast.warn(tr('toast.analyzeFailed'), { message: isApiError(e) ? e.message : String(e) });
    return false;
  }
}

/** Состояние согласования с блоками (✎-строки) для .py с сохранённым workspace. */
export async function refreshSync(pid: string, path: string): Promise<void> {
  if (!path.endsWith('.py')) return;
  try {
    const st = await syncApi.getState(pid, path);
    if (!st.workspace) {
      useSyncStore.getState().clear(path);
      return;
    }
    const r = await syncApi.check(pid, path);
    const v = fromCheck(r);
    useSyncStore.getState().set(path, { state: v.state, manualEditLines: v.manualEditLines, generationSuspended: v.generationSuspended, at: Date.now(), hasBlocks: true });
  } catch {
    /* нет блоков или backend недоступен — без ✎ */
  }
}

/* ----------------------------------------------------- файлы и папки */

export async function createFile(pid: string, path: string, qc: QueryClient): Promise<boolean> {
  try {
    const meta = await api.writeFile(pid, { path, content: '', source: 'code' });
    ensureModel(pid, path, '', meta.version);
    invalidate(qc, pid, path);
    const cs = useCodeStudio.getState();
    cs.setVirtualDirs(cs.virtualDirs.filter((d) => !path.startsWith(`${d}/`)));
    openPath(path);
    return true;
  } catch (e) {
    toast.err(tr('toast.createFailed'), { message: isApiError(e) ? e.message : String(e) });
    return false;
  }
}

export async function renamePath(pid: string, files: FileMeta[], from: string, to: string, isDir: boolean, qc: QueryClient): Promise<boolean> {
  const plan = renamePlan(files, from, to, isDir);
  const cs = useCodeStudio.getState();
  try {
    for (const [a, b] of plan) {
      await api.renameFile(pid, a, b);
      renameModel(pid, a, b);
      useProjectStore.getState().renameOpenFile(a, b);
      cs.renameEverywhere(a, b);
    }
    if (isDir) cs.setVirtualDirs(remapVirtualDirs(cs.virtualDirs, from, to));
    invalidate(qc, pid);
    void qc.invalidateQueries({ queryKey: qk.graph(pid) });
    toast.ok(tr('toast.renamed'), { message: `${from} → ${to}` });
    return true;
  } catch (e) {
    invalidate(qc, pid);
    toast.err(tr('toast.renameFailed'), { message: isApiError(e) ? e.message : String(e) });
    return false;
  }
}

export async function deletePath(pid: string, files: FileMeta[], path: string, isDir: boolean, qc: QueryClient): Promise<boolean> {
  const targets = isDir ? filesUnder(files, path).map((f) => f.path) : [path];
  const cs = useCodeStudio.getState();
  try {
    for (const p of targets) {
      await api.deleteFile(pid, p);
      useProjectStore.getState().closeFile(p);
      cs.dropPath(p);
      disposeModel(pid, p);
    }
    if (isDir) cs.setVirtualDirs(remapVirtualDirs(cs.virtualDirs, path, null));
    invalidate(qc, pid);
    void qc.invalidateQueries({ queryKey: qk.graph(pid) });
    toast.ok(tr('toast.deleted'), { message: path });
    return true;
  } catch (e) {
    invalidate(qc, pid);
    toast.err(tr('toast.deleteFailed'), { message: isApiError(e) ? e.message : String(e) });
    return false;
  }
}
