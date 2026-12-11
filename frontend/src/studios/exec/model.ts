/**
 * Модель Live Execution (чистые функции): состояние запуска из SSE-событий и RunResult,
 * навигация по трассе (шаг, переход к ошибке), фильтры событий, стек вызовов,
 * сопоставление строк старой версии файла с текущей через UPG (BC-TC-076).
 */
import type { ExecEvent, ExecEventKind, FileMeta, RunControlPhase, RunError, RunResult, RunStatus, RunStreamEvent, UPGGraph, UPGNode } from '../../api/types';

export type RunMode = 'live' | 'recorded';
export type RunPhase = 'idle' | 'starting' | 'running' | 'done' | 'failed';

export const EVENT_KINDS: ExecEventKind[] = ['start', 'line', 'call', 'return', 'assign', 'branch', 'loop', 'stdout', 'exception', 'except', 'end'];

export interface RunState {
  runId: string | null;
  projectId: string | null;
  mode: RunMode;
  phase: RunPhase;
  status: RunStatus | null;
  entry: string;
  events: ExecEvent[];
  stdout: string;
  error: RunError | null;
  fileVersions: Record<string, string>;
  revision: number | null;
  startedAt: string | null;
  eventsTruncated: boolean;
  steps: number;
  durationMs: number | null;
  unsupported: RunResult['unsupported'];
  finalVars: Record<string, string>;
  /** Сбой потока/исполнителя (не ошибка программы). */
  failure: string | null;
  /** Запуск сохранён на сервере (есть в истории). */
  saved: boolean;
  /** Пауза живого исполнения: состояние по подтверждениям исполнителя (event: control). */
  control: RunControlPhase;
  /** Суммарная длительность пауз, мс. */
  pausedMs: number;
  /** Где исполнение остановлено паузой. */
  pausedAt: { file: string; line: number; steps: number } | null;
}

export function emptyRun(mode: RunMode = 'recorded', entry = '', projectId: string | null = null): RunState {
  return {
    runId: null,
    projectId,
    mode,
    phase: 'idle',
    status: null,
    entry,
    events: [],
    stdout: '',
    error: null,
    fileVersions: {},
    revision: null,
    startedAt: null,
    eventsTruncated: false,
    steps: 0,
    durationMs: null,
    unsupported: [],
    finalVars: {},
    failure: null,
    saved: false,
    control: 'running',
    pausedMs: 0,
    pausedAt: null,
  };
}

/** Состояние из завершённого RunResult (запись или GET /runs/{id}). */
export function runFromResult(r: RunResult): RunState {
  return {
    runId: r.run_id,
    projectId: r.project_id ?? null,
    mode: r.mode,
    phase: 'done',
    status: r.status,
    entry: r.entry,
    events: r.events,
    stdout: r.stdout,
    error: r.error ?? null,
    fileVersions: r.file_versions ?? {},
    revision: r.revision ?? null,
    startedAt: r.started_at,
    eventsTruncated: r.events_truncated,
    steps: r.steps,
    durationMs: r.duration_ms,
    unsupported: r.unsupported ?? [],
    finalVars: r.final_vars ?? {},
    failure: null,
    saved: !!r.project_id,
    control: 'finished',
    pausedMs: r.paused_ms ?? 0,
    pausedAt: null,
  };
}

function insertEvent(events: ExecEvent[], ev: ExecEvent): ExecEvent[] {
  const last = events[events.length - 1];
  if (!last || last.seq < ev.seq) return [...events, ev];
  if (events.some((e) => e.seq === ev.seq)) return events; // повтор — игнор
  return [...events, ev].sort((a, b) => a.seq - b.seq);
}

/** Применить событие SSE /runs/stream к состоянию (живое исполнение). */
export function reduceStream(s: RunState, ev: RunStreamEvent): RunState {
  switch (ev.event) {
    case 'start': {
      const d = ev.data;
      return {
        ...s,
        runId: d.run_id,
        projectId: typeof d.project_id === 'string' ? d.project_id : s.projectId,
        mode: 'live',
        phase: 'running',
        entry: d.entry ?? s.entry,
        fileVersions: (d.file_versions as Record<string, string> | undefined) ?? {},
        revision: typeof d.revision === 'number' ? d.revision : null,
        startedAt: new Date().toISOString(),
      };
    }
    case 'event':
      return { ...s, phase: s.phase === 'starting' ? 'running' : s.phase, events: insertEvent(s.events, ev.data) };
    case 'stdout': {
      const data = ev.data as Partial<ExecEvent> & { text: string };
      const isEvent = typeof data.seq === 'number' && typeof data.kind === 'string';
      return {
        ...s,
        stdout: s.stdout + (data.text ?? ''),
        events: isEvent ? insertEvent(s.events, data as ExecEvent) : s.events,
      };
    }
    case 'control': {
      const d = ev.data;
      if (d.state === 'paused') {
        // resume уже отправлен, а исполнитель ещё не обработал его — не откатываем состояние
        const control = s.control === 'resuming' ? 'resuming' : 'paused';
        return { ...s, control, pausedMs: d.paused_ms, pausedAt: { file: d.file, line: d.line, steps: d.steps } };
      }
      return { ...s, control: s.control === 'pausing' ? 'pausing' : 'running', pausedMs: d.paused_ms, pausedAt: null };
    }
    case 'end': {
      const r = runFromResult(ev.data);
      return { ...r, mode: 'live', saved: r.saved || s.saved };
    }
    case 'error':
      return { ...s, phase: 'failed', failure: ev.data.message || 'error' };
    default:
      return s;
  }
}

/* --------------------------------------------------------- навигация */

/** Индексы событий под фильтр (виды + поиск). */
export function filterEvents(events: ExecEvent[], hiddenKinds: Iterable<ExecEventKind>, query = ''): number[] {
  const hidden = new Set(hiddenKinds);
  const q = query.trim().toLowerCase();
  const out: number[] = [];
  events.forEach((e, i) => {
    if (hidden.has(e.kind)) return;
    if (q && !`${e.func} ${e.file}:${e.line} ${e.text ?? ''}`.toLowerCase().includes(q)) return;
    out.push(i);
  });
  return out;
}

/** Следующий/предыдущий индекс в пределах видимых событий. */
export function stepIndex(visible: number[], cur: number | null, dir: 1 | -1): number | null {
  if (visible.length === 0) return null;
  if (cur === null) return dir === 1 ? visible[0] : visible[visible.length - 1];
  if (dir === 1) return visible.find((i) => i > cur) ?? visible[visible.length - 1];
  for (let k = visible.length - 1; k >= 0; k--) if (visible[k] < cur) return visible[k];
  return visible[0];
}

/** Индекс события исключения (первое необработанное: последнее 'exception'), -1 — нет. */
export function errorIndex(events: ExecEvent[]): number {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].kind === 'exception') return i;
  return -1;
}

export interface StackFrame {
  func: string;
  file?: string;
  line?: number;
}

/** Стек вызовов на шаге (верх — первый). Для кадров ниже верхнего строка берётся из traceback, если есть. */
export function callStackAt(run: Pick<RunState, 'events' | 'error'>, idx: number): StackFrame[] {
  const ev = run.events[idx];
  if (!ev) return [];
  const depth = ev.stack.length;
  const frames: StackFrame[] = ev.stack.map((f) => ({ func: f }));
  if (depth > 0) frames[depth - 1] = { func: ev.stack[depth - 1], file: ev.file, line: ev.line };
  // Для нижних кадров — последняя строка, исполнявшаяся в этом кадре до шага idx (место вызова).
  for (let d = depth - 1; d >= 1; d--) {
    for (let i = idx - 1; i >= 0; i--) {
      const e = run.events[i];
      if (e.stack.length === d && e.stack[d - 1] === ev.stack[d - 1] && e.kind !== 'call' && e.line > 0) {
        frames[d - 1] = { func: ev.stack[d - 1], file: e.file, line: e.line };
        break;
      }
    }
  }
  return frames.reverse();
}

/** Сводка вида события для списка: «main()», «→ Node(…)», текст. */
export function eventSummary(e: ExecEvent): string {
  if (e.text) return e.text;
  if (e.kind === 'line') return `${e.func}`;
  return `${e.kind} ${e.func}`;
}

/* ------------------------------------------------------- версии */

/** Файлы трассы, у которых версия запуска ≠ текущей (только реально участвовавшие в трассе). */
export function changedFiles(run: Pick<RunState, 'fileVersions' | 'events'>, current: FileMeta[]): string[] {
  const touched = new Set(run.events.map((e) => e.file));
  const cur = new Map(current.map((f) => [f.path, f.version]));
  return Object.entries(run.fileVersions)
    .filter(([path, v]) => touched.has(path) && cur.has(path) && cur.get(path) !== v)
    .map(([path]) => path)
    .sort();
}

/** Файлы трассы, удалённые с момента запуска. */
export function deletedFiles(run: Pick<RunState, 'fileVersions' | 'events'>, current: FileMeta[]): string[] {
  const touched = new Set(run.events.map((e) => e.file));
  const cur = new Set(current.map((f) => f.path));
  return Object.keys(run.fileVersions).filter((p) => touched.has(p) && !cur.has(p));
}

export type LineMapping = { line: number; mapped: true; entityId: string } | { line: number; mapped: false; reason: 'noFunction' | 'module' | 'noSnapshot' };

function moduleQualOf(graph: UPGGraph, file: string): string | null {
  const m = graph.nodes.find((n) => n.kind === 'Module' && n.file === file);
  return m ? m.qualname : null;
}

function findFunction(graph: UPGGraph, file: string, func: string): UPGNode | null {
  const mq = moduleQualOf(graph, file);
  if (mq === null) return null;
  const qual = mq ? `${mq}.${func}` : func;
  return graph.nodes.find((n) => (n.kind === 'Function' || n.kind === 'Method') && n.qualname === qual && n.file === file) ?? null;
}

/**
 * Сопоставить строку старой версии с текущей через UPG id функции:
 * строка → смещение от начала функции (qualname) в старой версии → та же функция в текущей.
 */
export function mapLine(oldGraph: UPGGraph | null, curGraph: UPGGraph | null, file: string, func: string, line: number): LineMapping {
  if (!oldGraph) return { line, mapped: false, reason: 'noSnapshot' };
  if (!curGraph || func === '<module>') return { line, mapped: false, reason: 'module' };
  const oldFn = findFunction(oldGraph, file, func);
  const curFn = findFunction(curGraph, file, func) ?? (oldFn ? curGraph.nodes.find((n) => n.id === oldFn.id) ?? null : null);
  if (!oldFn?.range || !curFn?.range) return { line, mapped: false, reason: 'noFunction' };
  const offset = line - oldFn.range.line;
  const end = curFn.range.end_line ?? curFn.range.line + offset;
  const target = Math.max(curFn.range.line, Math.min(end, curFn.range.line + offset));
  return { line: target, mapped: true, entityId: curFn.id };
}

/** Сущность UPG для события: функция/метод по (file, func) или модуль. */
export function entityForEvent(graph: UPGGraph | null, e: Pick<ExecEvent, 'file' | 'func'>): UPGNode | null {
  if (!graph) return null;
  if (e.func === '<module>') return graph.nodes.find((n) => n.kind === 'Module' && n.file === e.file) ?? null;
  return findFunction(graph, e.file, e.func);
}

/** JSON трассы для экспорта из памяти (если запуск не сохранён на сервере). */
export function traceJson(run: RunState): string {
  return JSON.stringify(
    {
      run_id: run.runId,
      project_id: run.projectId,
      mode: run.mode,
      status: run.status,
      entry: run.entry,
      started_at: run.startedAt,
      file_versions: run.fileVersions,
      revision: run.revision,
      steps: run.steps,
      duration_ms: run.durationMs,
      stdout: run.stdout,
      error: run.error,
      events_truncated: run.eventsTruncated,
      events: run.events,
      final_vars: run.finalVars,
    },
    null,
    2,
  );
}
