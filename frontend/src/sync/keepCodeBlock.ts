/**
 * Действие расхождения «Оставить код-блоком» (BLOCK_CODE_SYNC §4, `keep_code_block`): строки, изменённые
 * вручную, становятся read-only код-блоками `bc_raw_python`, остальные блоки строятся из текущего кода.
 *
 * Вход — результат `POST /blocks/from-python` для текущего текста файла (workspace + карта строк). Для каждой
 * ✎-строки берётся самая внутренняя инструкция, которая её содержит; выбранные инструкции (без вложенных
 * в уже выбранные) заменяются код-блоком с точным текстом строк (отступ инструкции снят, строки внутри
 * многострочных литералов — `verbatim_lines`). Пустые строки и строки вне инструкций пропускаются.
 */
import type { SourceMapEntry } from '../api/types';
import { iterBlocks, type BlockJson, type WorkspaceJson } from '../studios/blocks/python/generator';

export interface KeepResult {
  workspace: WorkspaceJson;
  replaced: string[];
}

function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function keepAsCodeBlocks(
  workspace: WorkspaceJson,
  sourceMap: SourceMapEntry[],
  code: string,
  manualLines: number[],
): KeepResult {
  const ws = cloneJson(workspace);
  const all = iterBlocks(ws);
  const ranges = new Map(sourceMap.map((e) => [e.block_id, e]));
  const parent = new Map<BlockJson, BlockJson | null>();
  // Родитель инструкции — ближайшая объемлющая инструкция (для отсева вложенных).
  for (const [b, p] of all) parent.set(b, p);
  const stmts = all.filter(([, , isStmt]) => isStmt).map(([b]) => b);
  const lines = code.split('\n');
  const chosen = new Set<BlockJson>();
  for (const ln of manualLines) {
    if (!(lines[ln - 1] ?? '').trim()) continue;
    let best: BlockJson | null = null;
    let bestSpan = Infinity;
    for (const b of stmts) {
      const r = ranges.get(b.id as string);
      if (!r || ln < r.line || ln > r.end_line) continue;
      const span = r.end_line - r.line;
      if (span < bestSpan) {
        best = b;
        bestSpan = span;
      }
    }
    if (best) chosen.add(best);
  }
  // Убрать инструкции, у которых выбран предок.
  const hasChosenAncestor = (b: BlockJson): boolean => {
    let p = parent.get(b) ?? null;
    while (p) {
      if (chosen.has(p)) return true;
      p = parent.get(p) ?? null;
    }
    return false;
  };
  const final = [...chosen].filter((b) => !hasChosenAncestor(b));
  for (const b of final) {
    const r = ranges.get(b.id as string) as SourceMapEntry;
    const text = lines.slice(r.line - 1, r.end_line);
    const indent = /^[ \t]*/.exec(text[0] ?? '')?.[0] ?? '';
    const verbatim: number[] = [];
    const out = text.map((t, i) => {
      if (i === 0) return t.slice(indent.length);
      if (!t.trim()) return '';
      if (t.startsWith(indent)) return t.slice(indent.length);
      verbatim.push(i);
      return t;
    });
    const keepNext = b.next;
    const keepXY = { x: b.x, y: b.y };
    for (const k of Object.keys(b)) delete (b as Record<string, unknown>)[k];
    Object.assign(b, {
      type: 'bc_raw_python',
      id: r.block_id,
      ...(keepXY.x !== undefined ? keepXY : {}),
      extraState: {
        construct: 'manual_edit',
        message: 'Ручная правка в Code Studio сохранена как код-блок',
        ...(verbatim.length ? { verbatim_lines: verbatim } : {}),
      },
      fields: { CODE: out.join('\n') },
      ...(keepNext ? { next: keepNext } : {}),
    });
  }
  return { workspace: ws, replaced: final.map((b) => b.id as string) };
}
