/**
 * Карта строк генератора: блок ⇄ строки Python (синхронное выделение в split-режиме, предупреждения
 * анализатора на блоках, ✎-строки). Для строки выбирается самый внутренний блок-инструкция; если
 * инструкции нет — самый узкий блок-выражение.
 */
import type { GenSourceMapEntry } from './generator';

export interface SourceMapIndex {
  byBlock: Map<string, GenSourceMapEntry>;
  entries: GenSourceMapEntry[];
  statements: Set<string>;
}

export function indexSourceMap(entries: GenSourceMapEntry[], statementIds: Iterable<string>): SourceMapIndex {
  return { byBlock: new Map(entries.map((e) => [e.block_id, e])), entries, statements: new Set(statementIds) };
}

/** Самый внутренний блок, покрывающий строку (инструкции важнее выражений). */
export function blockAtLine(idx: SourceMapIndex, line: number): string | null {
  let best: GenSourceMapEntry | null = null;
  let bestScore = Infinity;
  for (const e of idx.entries) {
    if (line < e.line || line > e.end_line) continue;
    const span = e.end_line - e.line;
    // инструкции раньше выражений; среди инструкций — самая узкая
    const score = (idx.statements.has(e.block_id) ? 0 : 1_000_000) + span;
    if (score < bestScore || (score === bestScore && best && idx.statements.has(e.block_id) && e.line > best.line)) {
      best = e;
      bestScore = score;
    }
  }
  return best?.block_id ?? null;
}

/** Строки блока; для выражения — строка, где оно напечатано. */
export function linesOfBlock(idx: SourceMapIndex, blockId: string): [number, number] | null {
  const e = idx.byBlock.get(blockId);
  return e ? [e.line, e.end_line] : null;
}
