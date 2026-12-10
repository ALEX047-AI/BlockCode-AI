/**
 * Декорации строк редактора (INTERACTION_SPEC §4): ✎ ручная правка после генерации блоками, AI — строка
 * из принятого changeset (`ai_lines` файла, цвет --ai), ▶ активная строка исполнения, ✕ ошибка анализатора.
 * Чистая функция: на строку — один значок по приоритету (✕ > ▶ > AI > ✎), фон строки — по всем отметкам.
 */

export type LineMarkKind = 'error' | 'exec' | 'ai' | 'manual';

export interface LineMarkInput {
  manual?: number[];
  /** Диапазоны [начало, конец] (как ai_lines в FileMeta) или номера строк. */
  ai?: (number | [number, number])[];
  exec?: number | null;
  errors?: number[];
  lineCount: number;
}

export interface LineMark {
  line: number;
  glyph: LineMarkKind;
  kinds: LineMarkKind[];
}

const PRIORITY: LineMarkKind[] = ['error', 'exec', 'ai', 'manual'];

export function expandRanges(items: (number | [number, number] | number[])[] | undefined): number[] {
  const out: number[] = [];
  for (const it of items ?? []) {
    if (typeof it === 'number') out.push(it);
    else if (Array.isArray(it) && it.length >= 2) for (let l = Number(it[0]); l <= Number(it[1]); l++) out.push(l);
  }
  return out;
}

export function computeLineMarks(input: LineMarkInput): LineMark[] {
  const byLine = new Map<number, Set<LineMarkKind>>();
  const add = (line: number, kind: LineMarkKind) => {
    if (!Number.isFinite(line) || line < 1 || line > input.lineCount) return;
    let s = byLine.get(line);
    if (!s) byLine.set(line, (s = new Set()));
    s.add(kind);
  };
  for (const l of input.manual ?? []) add(l, 'manual');
  for (const l of expandRanges(input.ai)) add(l, 'ai');
  if (input.exec) add(input.exec, 'exec');
  for (const l of input.errors ?? []) add(l, 'error');
  return [...byLine.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([line, set]) => {
      const kinds = PRIORITY.filter((k) => set.has(k));
      return { line, glyph: kinds[0], kinds };
    });
}

/** CSS-классы Monaco для отметки (стили — src/editor/editor.css). */
export function glyphClass(kind: LineMarkKind): string {
  return `bc-glyph bc-glyph--${kind}`;
}

export function lineClass(kinds: LineMarkKind[]): string {
  return kinds.map((k) => `bc-line--${k}`).join(' ');
}
