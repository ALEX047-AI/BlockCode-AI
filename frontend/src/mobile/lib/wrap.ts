/**
 * Перенос строк кода для узкого экрана с сохранением исходной нумерации (RESPONSIVE_SPEC: «номера
 * строк остаются исходными, у перенесённых частей номера нет»). Перенос считается явно по ширине
 * в символах (моноширинный шрифт), чтобы номер стоял только у первой части строки.
 */

export interface WrappedRow {
  /** Исходный номер строки (1…N) у первой части; null — у продолжения. */
  lineNo: number | null;
  /** Номер исходной строки, к которой относится часть (для выделения и правки). */
  srcLine: number;
  /** Текст части (без висячего отступа). */
  text: string;
  /** Висячий отступ продолжения, в символах. */
  indent: number;
  /** Смещение части в исходной строке (для подсветки синтаксиса). */
  start: number;
}

/** Разбить исходник на строки (\r\n, \n, \r). Пустой файл — одна пустая строка. */
export function splitLines(content: string): string[] {
  return content.split(/\r\n|\n|\r/);
}

function leadingSpaces(s: string): number {
  let n = 0;
  while (n < s.length && (s[n] === ' ' || s[n] === '\t')) n++;
  return n;
}

/** Позиция переноса: последний пробел/разделитель в пределах width, иначе жёсткий перенос. */
function breakAt(text: string, width: number): number {
  if (text.length <= width) return text.length;
  const min = Math.floor(width / 3);
  for (let i = width; i > min; i--) {
    const ch = text[i - 1];
    if (ch === ' ' || ch === ',' || ch === '(' || ch === '[' || ch === '{' || ch === '.') return i;
  }
  return width;
}

/**
 * Перенести одну строку. Продолжения получают висячий отступ (исходный отступ + 2, не больше
 * половины ширины), номер строки — только у первой части.
 */
export function wrapLine(line: string, lineNo: number, cols: number): WrappedRow[] {
  const width = Math.max(8, Math.floor(cols));
  if (line.length <= width) return [{ lineNo, srcLine: lineNo, text: line, indent: 0, start: 0 }];
  const rows: WrappedRow[] = [];
  const hang = Math.min(leadingSpaces(line) + 2, Math.floor(width / 2));
  let rest = line;
  let offset = 0;
  let first = true;
  while (rest.length > 0) {
    const avail = first ? width : width - hang;
    const cut = breakAt(rest, avail);
    rows.push({ lineNo: first ? lineNo : null, srcLine: lineNo, text: rest.slice(0, cut), indent: first ? 0 : hang, start: offset });
    offset += cut;
    rest = rest.slice(cut);
    const trimmed = rest.replace(/^ +/, '');
    offset += rest.length - trimmed.length;
    rest = trimmed;
    first = false;
  }
  return rows;
}

/** Перенести весь файл. */
export function wrapContent(content: string, cols: number): WrappedRow[] {
  const out: WrappedRow[] = [];
  splitLines(content).forEach((line, i) => out.push(...wrapLine(line, i + 1, cols)));
  return out;
}

/** Ширина колонки номеров в символах (по числу строк, минимум 2). */
export function gutterWidth(lineCount: number): number {
  return Math.max(2, String(lineCount).length);
}
