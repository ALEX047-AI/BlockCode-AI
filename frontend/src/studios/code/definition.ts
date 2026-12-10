/**
 * Переход к определению (F12) через UPG, без LSP: слово под курсором → узел графа (функция, метод,
 * класс, переменная). Порядок: цель ребра CALLS из объемлющей функции с тем же именем; определение
 * в этом же файле, объемлющее или выше курсора; функция/класс в других файлах; переменная.
 */
import type { UPGGraph, UPGNode } from '../../api/types';

const DEF_KINDS = new Set(['Function', 'Method', 'Class', 'Variable', 'Module']);
const KIND_RANK: Record<string, number> = { Function: 0, Method: 0, Class: 1, Module: 2, Variable: 3 };

/** Самая внутренняя функция/метод/класс файла, содержащая строку. */
export function enclosingNode(graph: UPGGraph | null | undefined, file: string, line: number): UPGNode | null {
  if (!graph) return null;
  let best: UPGNode | null = null;
  let span = Infinity;
  for (const n of graph.nodes) {
    if (n.file !== file || !n.range || !['Function', 'Method', 'Class'].includes(n.kind)) continue;
    const end = n.range.end_line ?? n.range.line;
    if (line < n.range.line || line > end) continue;
    if (end - n.range.line < span) {
      best = n;
      span = end - n.range.line;
    }
  }
  return best;
}

export function resolveDefinition(graph: UPGGraph | null | undefined, file: string, line: number, word: string): UPGNode | null {
  if (!graph || !word) return null;
  const candidates = graph.nodes.filter((n) => n.name === word && DEF_KINDS.has(n.kind) && n.file && n.range);
  if (!candidates.length) return null;
  const enclosing = enclosingNode(graph, file, line);
  if (enclosing) {
    const targets = new Set(graph.edges.filter((e) => e.kind === 'CALLS' && e.source === enclosing.id).map((e) => e.target));
    const viaCall = candidates.find((c) => targets.has(c.id));
    if (viaCall) return viaCall;
  }
  const score = (n: UPGNode): number => {
    let s = (KIND_RANK[n.kind] ?? 5) * 10;
    if (n.file === file) s -= 100;
    if (n.file === file && n.range && n.range.line <= line) s -= 5;
    return s;
  };
  return [...candidates].sort((a, b) => score(a) - score(b))[0];
}

/** Идентификатор Python под позицией (колонка с 1). */
export function wordAt(lineText: string, column: number): string {
  const re = /[A-Za-z_][A-Za-z0-9_]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(lineText))) {
    const start = m.index + 1;
    const end = start + m[0].length;
    if (column >= start && column <= end) return m[0];
  }
  return '';
}
