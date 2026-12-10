/**
 * Канал «активная строка исполнения» (▶ в Code Studio, подсветка блока в Block Studio).
 *
 * Live Execution публикует текущую строку: `emitExecLine({ projectId, file, line, runId, mode })`,
 * по окончании — `emitExecLine(null)`. Редакторы подписываются через `onExecLine` или читают последнее
 * значение `getExecLine()` при монтировании. Транспорт — DOM CustomEvent `bc:exec-line` на window
 * (как события оболочки), чтобы студии не зависели друг от друга. Описание — README_FOUNDATION, «События студий».
 */

export const EXEC_LINE_EVENT = 'bc:exec-line';

export interface ExecLine {
  projectId?: string | null;
  /** Путь файла проекта (POSIX, как в FileMeta.path). */
  file: string;
  /** Номер строки с 1. */
  line: number;
  runId?: string;
  /** live — идёт исполнение, replay — просмотр записанной трассы. */
  mode?: 'live' | 'replay';
}

let last: ExecLine | null = null;

export function emitExecLine(detail: ExecLine | null): void {
  last = detail;
  window.dispatchEvent(new CustomEvent<ExecLine | null>(EXEC_LINE_EVENT, { detail }));
}

export function getExecLine(): ExecLine | null {
  return last;
}

export function onExecLine(handler: (detail: ExecLine | null) => void): () => void {
  const wrapped = (e: Event) => handler((e as CustomEvent<ExecLine | null>).detail ?? null);
  window.addEventListener(EXEC_LINE_EVENT, wrapped);
  return () => window.removeEventListener(EXEC_LINE_EVENT, wrapped);
}
