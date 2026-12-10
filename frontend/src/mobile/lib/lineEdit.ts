/** Правка одной строки файла на телефоне и панель символов Python над клавиатурой. */

/** Определить перевод строки файла (сохраняем исходный при правке). */
export function detectEol(content: string): string {
  const m = /\r\n|\n|\r/.exec(content);
  return m ? m[0] : '\n';
}

/** Заменить строку lineNo (1…N) на text. Перевод строки и остальные строки не меняются. */
export function replaceLine(content: string, lineNo: number, text: string): string {
  const eol = detectEol(content);
  const lines = content.split(/\r\n|\n|\r/);
  if (lineNo < 1 || lineNo > lines.length) throw new RangeError(`line ${lineNo} out of range`);
  if (/\r|\n/.test(text)) throw new Error('multiline');
  lines[lineNo - 1] = text;
  return lines.join(eol);
}

/** Строка lineNo файла (1…N) или пустая строка. */
export function getLine(content: string, lineNo: number): string {
  return content.split(/\r\n|\n|\r/)[lineNo - 1] ?? '';
}

export interface SymbolKey {
  /** Что показать на клавише. */
  label: string;
  /** Что вставить; для пар курсор встаёт между ними. */
  insert: string;
  /** Смещение курсора от начала вставки (по умолчанию — конец вставки). */
  caret?: number;
  /** Особое действие вместо вставки. */
  action?: 'indent' | 'dedent' | 'undo';
}

/** Панель символов Python (Mob-2 / Mob-5): Tab, ⇤, скобки, двоеточие, кавычки, сравнения, ↶. */
export const PY_SYMBOLS: SymbolKey[] = [
  { label: 'Tab', insert: '    ', action: 'indent' },
  { label: '⇤', insert: '', action: 'dedent' },
  { label: '( )', insert: '()', caret: 1 },
  { label: ':', insert: ':' },
  { label: '"', insert: '""', caret: 1 },
  { label: '=', insert: ' = ' },
  { label: '==', insert: ' == ' },
  { label: '[ ]', insert: '[]', caret: 1 },
  { label: '{ }', insert: '{}', caret: 1 },
  { label: '_', insert: '_' },
  { label: '.', insert: '.' },
  { label: ',', insert: ', ' },
  { label: '#', insert: '# ' },
  { label: '↶', insert: '', action: 'undo' },
];

export interface EditState {
  text: string;
  selStart: number;
  selEnd: number;
}

/** Применить клавишу панели символов к полю (без undo — его ведёт компонент). */
export function applySymbol(state: EditState, key: SymbolKey, tabSize = 4): EditState {
  const { text, selStart, selEnd } = state;
  if (key.action === 'indent') {
    const pad = ' '.repeat(tabSize);
    return { text: pad + text, selStart: selStart + tabSize, selEnd: selEnd + tabSize };
  }
  if (key.action === 'dedent') {
    const n = Math.min(tabSize, text.length - text.trimStart().length);
    if (n === 0) return state;
    return { text: text.slice(n), selStart: Math.max(0, selStart - n), selEnd: Math.max(0, selEnd - n) };
  }
  if (key.action === 'undo') return state;
  const before = text.slice(0, selStart);
  const after = text.slice(selEnd);
  // Для пары с выделением — обернуть выделение.
  if (key.caret !== undefined && selEnd > selStart && key.insert.length === 2) {
    const inner = text.slice(selStart, selEnd);
    const next = before + key.insert[0] + inner + key.insert[1] + after;
    return { text: next, selStart: selStart + 1, selEnd: selEnd + 1 };
  }
  const caret = selStart + (key.caret ?? key.insert.length);
  return { text: before + key.insert + after, selStart: caret, selEnd: caret };
}
