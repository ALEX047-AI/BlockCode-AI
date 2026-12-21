/**
 * Переименование переменной внутри текста код-блока (`bc_raw_python`).
 *
 * Blockly при переименовании переменной меняет только свою модель переменных, а произвольный
 * Python-текст код-блоков остаётся прежним — после переименования такой код ссылается на старое
 * имя (дефект U1 исследования UPG-Sync). Функция заменяет только токены-имена:
 *
 * - строки (включая тройные кавычки, префиксы r/b/u/f) и комментарии не меняются;
 * - атрибуты (`obj.name`) не меняются;
 * - имена ключевых аргументов внутри скобок (`f(name=1)`) не меняются;
 * - f-строки не разбираются: имена внутри `{...}` остаются прежними (консервативно).
 *
 * Возвращает новый текст и число замен.
 */
export function renameInPython(code: string, oldName: string, newName: string): { code: string; count: number } {
  if (!oldName || oldName === newName || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) return { code, count: 0 };
  const isStart = (c: string) => /[A-Za-z_]/.test(c);
  const isPart = (c: string) => /[A-Za-z0-9_]/.test(c);
  let out = '';
  let count = 0;
  let depth = 0;
  let prevSignificant = ''; // последний непробельный символ вне строк и комментариев
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (c === '#') {
      const end = code.indexOf('\n', i);
      const stop = end < 0 ? n : end;
      out += code.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      const stop = stringEnd(code, i);
      out += code.slice(i, stop);
      i = stop;
      prevSignificant = c;
      continue;
    }
    if (isStart(c)) {
      let j = i + 1;
      while (j < n && isPart(code[j])) j++;
      const word = code.slice(i, j);
      // Строковый префикс: r"…", b'…', f"…", rb"…" и т. п.
      if (j < n && (code[j] === '"' || code[j] === "'") && /^(?:[rRbBuUfF]|[rR][bBfF]|[bBfF][rR])$/.test(word)) {
        const stop = stringEnd(code, j);
        out += code.slice(i, stop);
        i = stop;
        prevSignificant = '"';
        continue;
      }
      let replace = word === oldName && prevSignificant !== '.';
      if (replace && depth > 0) {
        let k = j;
        while (k < n && (code[k] === ' ' || code[k] === '\t')) k++;
        const isKeyword = code[k] === '=' && code[k + 1] !== '=';
        if (isKeyword && (prevSignificant === '(' || prevSignificant === ',')) replace = false;
      }
      if (replace) count++;
      out += replace ? newName : word;
      prevSignificant = 'a';
      i = j;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if ((c === ')' || c === ']' || c === '}') && depth > 0) depth--;
    if (!/\s/.test(c)) prevSignificant = c;
    out += c;
    i++;
  }
  return { code: out, count };
}

/** Индекс сразу после строкового литерала, начинающегося с кавычки в позиции `start`. */
function stringEnd(code: string, start: number): number {
  const q = code[start];
  const triple = code.startsWith(q.repeat(3), start);
  const delim = triple ? q.repeat(3) : q;
  let i = start + delim.length;
  while (i < code.length) {
    if (code[i] === '\\') {
      i += 2;
      continue;
    }
    if (!triple && code[i] === '\n') return i; // незакрытая строка: не уходим дальше строки
    if (code.startsWith(delim, i)) return i + delim.length;
    i++;
  }
  return code.length;
}
