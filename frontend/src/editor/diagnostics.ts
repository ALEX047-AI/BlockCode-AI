/**
 * Диагностика анализатора (POST /projects/{pid}/analyze, POST /analyze) по файлам: общий стор для
 * Code Studio (маркеры Monaco, ✕), Block Studio (предупреждения блоков) и вкладки Problems.
 */
import { create } from 'zustand';
import type { Diagnostic } from '../api/types';

interface DiagnosticsState {
  /** Диагностика проекта (сохранённые файлы), по пути файла. */
  byFile: Record<string, Diagnostic[]>;
  /** Когда выполнен анализ проекта. */
  analyzedAt: number | null;
  /** Диагностика несохранённого/сгенерированного текста (например, код из блоков), по ключу источника. */
  scratch: Record<string, Diagnostic[]>;
  setProject: (diags: Diagnostic[]) => void;
  setScratch: (key: string, diags: Diagnostic[]) => void;
}

export const useDiagnosticsStore = create<DiagnosticsState>((set) => ({
  byFile: {},
  analyzedAt: null,
  scratch: {},
  setProject: (diags) => {
    const byFile: Record<string, Diagnostic[]> = {};
    for (const d of diags) (byFile[d.file] ??= []).push(d);
    set({ byFile, analyzedAt: Date.now() });
  },
  setScratch: (key, diags) => set((s) => ({ scratch: { ...s.scratch, [key]: diags } })),
}));

export interface MarkerLike {
  severity: 'error' | 'warning' | 'info';
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  message: string;
  code: string;
  source: string;
}

/** Диагностика → маркеры редактора (колонки backend с 0, Monaco — с 1; без конца — до конца строки). */
export function toMarkers(diags: Diagnostic[], lineLength: (line: number) => number): MarkerLike[] {
  return diags.map((d) => {
    const line = Math.max(1, d.line);
    const endLine = Math.max(line, d.end_line ?? line);
    const startColumn = Math.max(1, (d.col ?? 0) + 1);
    const endColumn = d.end_col != null && endLine >= line ? Math.max(d.end_col + 1, endLine === line ? startColumn + 1 : 1) : lineLength(endLine) + 1;
    return {
      severity: d.severity,
      startLineNumber: line,
      startColumn,
      endLineNumber: endLine,
      endColumn,
      message: d.message,
      code: d.code,
      source: 'BlockCode AST',
    };
  });
}

export function countProblems(byFile: Record<string, Diagnostic[]>): { errors: number; warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const list of Object.values(byFile)) {
    for (const d of list) {
      if (d.severity === 'error') errors++;
      else if (d.severity === 'warning') warnings++;
    }
  }
  return { errors, warnings };
}
