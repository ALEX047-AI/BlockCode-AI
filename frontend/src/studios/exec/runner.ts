/**
 * Запуск и отмена: «Живое исполнение» (SSE /runs/stream) и «Записанная трасса» (POST /runs).
 * События SSE копятся в буфере и применяются пачками (≈16 раз в секунду), чтобы длинная трасса
 * не перерисовывала интерфейс на каждое событие.
 * Здесь же — публикация активной строки для Code Studio / Block Studio ('exec:line' и bc:exec-line).
 */
import { useUiStore } from '../../state/ui';
import './i18n';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import type { ProjectRunInput, RunStreamEvent } from '../../api/types';
import { emitExecLine as emitEditorExecLine } from '../../editor/execLine';
import { i18n } from '../../i18n';
import { toast } from '../../state/notifications';
import { emptyRun, runFromResult, type RunMode } from './model';
import { useExecStore } from './store';

/* ------------------------------------------------------- событие строки */

/** Имя события «активная строка исполнения» (договорённость студий, см. README_FOUNDATION). */
export const EXEC_LINE_EVENT = 'exec:line';

export interface ExecLineDetail {
  pid: string;
  file: string;
  line: number;
  run_id: string | null;
  /** Строка в текущей версии файла, если трасса записана на старой версии и сопоставлена через UPG. */
  current_line?: number;
  mode: 'live' | 'replay';
}

/** Сопоставитель строк старой версии с текущей (ставит студия, когда версии загружены). */
type LineMapper = (file: string, func: string, line: number) => number | null;
let lineMapper: LineMapper | null = null;
export function setExecLineMapper(fn: LineMapper | null): void {
  lineMapper = fn;
}

export function emitExecLine(detail: ExecLineDetail | null): void {
  window.dispatchEvent(new CustomEvent<ExecLineDetail | null>(EXEC_LINE_EVENT, { detail }));
  // Совместимость с каналом Code Studio (src/editor/execLine.ts, событие bc:exec-line).
  emitEditorExecLine(
    detail
      ? { projectId: detail.pid, file: detail.file, line: detail.current_line ?? detail.line, runId: detail.run_id ?? undefined, mode: detail.mode }
      : null,
  );
}

/** Подписка на 'exec:line' (возвращает отписку). */
export function onExecLine(handler: (d: ExecLineDetail | null) => void): () => void {
  const wrapped = (e: Event) => handler((e as CustomEvent<ExecLineDetail | null>).detail ?? null);
  window.addEventListener(EXEC_LINE_EVENT, wrapped);
  return () => window.removeEventListener(EXEC_LINE_EVENT, wrapped);
}

/** Перевод строк студии (словарь exec подключается в ./i18n). */
function tx(key: string, opts?: Record<string, unknown>): string {
  return String(i18n.t(key, opts as Record<string, string>));
}

let lastKey = '';
/** Публиковать строку при смене выбранного события. */
export function installExecLineEmitter(): () => void {
  return useExecStore.subscribe((s, p) => {
    if (s.cursor === p.cursor && s.run === p.run) return;
    const ev = s.cursor !== null ? s.run.events[s.cursor] : undefined;
    const pid = s.run.projectId;
    if (!ev || !pid || ev.line <= 0) return;
    const key = `${s.run.runId}:${ev.file}:${ev.line}`;
    if (key === lastKey) return;
    lastKey = key;
    const mapped = lineMapper?.(ev.file, ev.func, ev.line) ?? null;
    emitExecLine({
      pid,
      file: ev.file,
      line: ev.line,
      run_id: s.run.runId,
      current_line: mapped ?? undefined,
      mode: s.run.phase === 'running' ? 'live' : 'replay',
    });
  });
}

/* --------------------------------------------------------- запуск */

let controller: AbortController | null = null;
let queryClient: QueryClient | null = null;

export function setExecQueryClient(qc: QueryClient | null): void {
  queryClient = qc;
}

function invalidateAfterRun(pid: string): void {
  if (!queryClient) return;
  void queryClient.invalidateQueries({ queryKey: ['project', pid, 'runs'] });
  // Динамические рёбра запуска попадают в UPG — обновить карту.
  void queryClient.invalidateQueries({ queryKey: ['project', pid, 'graph'] });
}

export interface StartOptions {
  mode: RunMode;
  entry?: string;
  stdin?: string[];
  /** Интервал применения пачки SSE-событий, мс. */
  flushMs?: number;
}

function notifyDone(pid: string): void {
  const run = useExecStore.getState().run;
  if (run.phase === 'failed') {
    toast.err(tx('exec.failed.title'), { message: run.failure ?? '' });
  } else if (run.status === 'error' && run.error) {
    // Исключение в программе пользователя — обычный итог отладки: трасса и ошибка остаются в студии и во
    // «Входящих», поэтому тост исчезает сам и не перекрывает кнопки окон в других студиях.
    toast.err(tx('exec.toast.error', { type: run.error.type }), { message: `${run.error.message} · ${run.error.file}:${run.error.line}`, timeoutMs: 8000 });
  } else if (run.status && run.status !== 'ok') {
    toast.warn(tx('exec.toast.done', { status: tx(`exec.status.${run.status}`) }));
  } else if (run.status === 'ok') {
    toast.ok(tx('exec.toast.done', { status: tx('exec.status.ok') }));
  }
  invalidateAfterRun(pid);
}

export function isRunning(): boolean {
  const ph = useExecStore.getState().run.phase;
  return ph === 'running' || ph === 'starting';
}

export async function startRun(pid: string, opts: StartOptions): Promise<void> {
  // Консоль (нижняя панель «Запуска») открывается при запуске, если пользователь её явно не закрывал.
  const ui = useUiStore.getState();
  if (ui.collapsed.exec?.bottom === undefined) ui.setCollapsed('exec', 'bottom', false);
  const store = useExecStore.getState();
  if (isRunning()) {
    toast.info(tx('exec.controls.busy'));
    return;
  }
  const input: ProjectRunInput = { entry: opts.entry || undefined, stdin: opts.stdin?.length ? opts.stdin : undefined };
  const starting = { ...emptyRun(opts.mode, opts.entry ?? '', pid), phase: 'starting' as const };
  store.setRun(starting, null);
  controller?.abort();
  const ctrl = new AbortController();
  controller = ctrl;

  if (opts.mode === 'recorded') {
    try {
      const result = await api.runProject(pid, input);
      if (ctrl.signal.aborted) return;
      useExecStore.getState().setRun(runFromResult(result));
    } catch (e) {
      useExecStore.getState().setRun({ ...starting, phase: 'failed', failure: isApiError(e) ? e.message : String(e) }, null);
      toast.err(tx('exec.toast.startFailed'), { message: isApiError(e) ? e.message : String(e) });
      return;
    } finally {
      if (controller === ctrl) controller = null;
    }
    notifyDone(pid);
    return;
  }

  // Живое исполнение: события применяются пачками.
  let buffer: RunStreamEvent[] = [];
  const flush = () => {
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    useExecStore.getState().applyStream(batch);
  };
  const timer = setInterval(flush, opts.flushMs ?? 60);
  try {
    await api.streamRun(pid, input, (ev) => buffer.push(ev), ctrl.signal);
    flush();
    const run = useExecStore.getState().run;
    if (run.phase === 'running' || run.phase === 'starting') {
      // Поток закрылся без end — честно отмечаем сбой.
      useExecStore.getState().applyStream([{ event: 'error', data: { message: tx('exec.failed.title') } }]);
    }
  } catch (e) {
    flush();
    const aborted = isApiError(e) && e.code === 'aborted';
    useExecStore.getState().applyStream([{ event: 'error', data: { message: aborted ? tx('exec.controls.cancelled') : isApiError(e) ? e.message : String(e) } }]);
    if (!aborted) toast.err(tx('exec.toast.startFailed'), { message: isApiError(e) ? e.message : String(e) });
    if (aborted) return;
  } finally {
    clearInterval(timer);
    if (controller === ctrl) controller = null;
  }
  notifyDone(pid);
}

/** Пауза живого исполнения: POST /projects/{pid}/runs/{id}/pause. Фактическая пауза подтверждается
 * событием SSE `control` (исполнитель останавливается между шагами программы). */
export async function pauseRun(): Promise<void> {
  const { run } = useExecStore.getState();
  if (run.mode !== 'live' || run.phase !== 'running' || !run.runId || !run.projectId) return;
  if (run.control !== 'running') return;
  useExecStore.getState().setControl('pausing');
  try {
    const r = await api.pauseRun(run.projectId, run.runId);
    if (r.state === 'finished') useExecStore.getState().setControl('finished');
  } catch (e) {
    useExecStore.getState().setControl('running');
    toast.err(tx('exec.controls.pauseFailed'), { message: isApiError(e) ? e.message : String(e) });
  }
}

/** Продолжение после паузы: POST /projects/{pid}/runs/{id}/resume. */
export async function resumeRun(): Promise<void> {
  const { run } = useExecStore.getState();
  if (run.phase !== 'running' || !run.runId || !run.projectId) return;
  if (run.control !== 'paused' && run.control !== 'pausing') return;
  const prev = run.control;
  useExecStore.getState().setControl('resuming');
  try {
    await api.resumeRun(run.projectId, run.runId);
  } catch (e) {
    useExecStore.getState().setControl(prev);
    toast.err(tx('exec.controls.resumeFailed'), { message: isApiError(e) ? e.message : String(e) });
  }
}

/** Остановить текущий запуск: POST /runs/{id}/cancel (поток завершится событием end со статусом cancelled). */
export async function cancelRun(): Promise<void> {
  const { run } = useExecStore.getState();
  if (!isRunning()) return;
  if (!run.runId) {
    controller?.abort();
    return;
  }
  try {
    const r = await api.cancelRun(run.runId);
    if (!r.cancelled) controller?.abort();
    toast.info(tx('exec.controls.cancelled'));
  } catch (e) {
    toast.err(tx('exec.controls.cancelFailed'), { message: isApiError(e) ? e.message : String(e) });
    controller?.abort();
  }
}
