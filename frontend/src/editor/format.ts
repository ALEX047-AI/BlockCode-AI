/**
 * «Форматирование» без внешних инструментов (black/ruff не вызываются — честно подписано в UI):
 * переводы строк → \n, ведущие табы → пробелы по tab_size, удаление хвостовых пробелов,
 * ровно один перевод строки в конце файла. Содержимое строк и отступы пробелами не меняются,
 * многострочные строковые литералы Python не трогаются (хвостовые пробелы внутри них сохраняются).
 */

export interface FormatResult {
  text: string;
  changedLines: number;
}

/**
 * Многострочные литералы Python ("""…""" / '''…''') — грубая, но безопасная оценка:
 * `inside` — строка начинается внутри литерала (не трогается вовсе), `openAtEnd` — литерал не закрыт
 * в конце строки (хвостовые пробелы принадлежат литералу и сохраняются).
 */
function tripleQuoted(lines: string[]): { inside: Set<number>; openAtEnd: Set<number> } {
  const inside = new Set<number>();
  const openAtEnd = new Set<number>();
  let open: string | null = null;
  lines.forEach((ln, i) => {
    if (open) inside.add(i);
    let j = 0;
    while (j < ln.length) {
      if (!open && ln[j] === '#') break;
      const tri = ln.slice(j, j + 3);
      if (tri === '"""' || tri === "'''") {
        if (open === null) open = tri;
        else if (open === tri) open = null;
        j += 3;
        continue;
      }
      if (!open && (ln[j] === '"' || ln[j] === "'")) {
        const q = ln[j];
        j++;
        while (j < ln.length && ln[j] !== q) j += ln[j] === '\\' ? 2 : 1;
      }
      j++;
    }
    if (open) openAtEnd.add(i);
  });
  return { inside, openAtEnd };
}

export function normalizeWhitespace(text: string, opts: { tabSize?: number; python?: boolean } = {}): FormatResult {
  const tab = ' '.repeat(Math.max(1, opts.tabSize ?? 4));
  const src = text.replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const tq = opts.python ? tripleQuoted(lines) : { inside: new Set<number>(), openAtEnd: new Set<number>() };
  let changed = 0;
  const out = lines.map((ln, i) => {
    if (tq.inside.has(i)) return ln;
    const m = /^[ \t]*/.exec(ln)?.[0] ?? '';
    let next = m.includes('\t') ? m.replace(/\t/g, tab) + ln.slice(m.length) : ln;
    if (!tq.openAtEnd.has(i)) next = next.replace(/[ \t]+$/, '');
    if (next !== ln) changed++;
    return next;
  });
  while (out.length && out[out.length - 1] === '') {
    out.pop();
    changed++;
  }
  const result = out.length ? `${out.join('\n')}\n` : '';
  return { text: result, changedLines: result === text ? 0 : Math.max(changed, 1) };
}
