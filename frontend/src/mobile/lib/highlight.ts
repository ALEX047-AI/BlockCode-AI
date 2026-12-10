/** Лёгкая подсветка Python для мобильного просмотра кода (цвета — токены --kw, --st, --cm, --nu, --fn). */

export type TokKind = 'kw' | 'st' | 'cm' | 'nu' | 'fn' | 'tx';

export interface Tok {
  kind: TokKind;
  start: number;
  end: number;
}

const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or',
  'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'self',
]);

const RE = /(#.*$)|("""|'''|[rbfu]{0,2}"(?:[^"\\]|\\.)*"?|[rbfu]{0,2}'(?:[^'\\]|\\.)*'?)|(\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()|([A-Za-z_][A-Za-z0-9_]*)/gi;

/** Разбить строку на токены (без состояния между строками — многострочные строки не отслеживаются). */
export function tokenizeLine(line: string): Tok[] {
  const out: Tok[] = [];
  let last = 0;
  for (const m of line.matchAll(RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (start > last) out.push({ kind: 'tx', start: last, end: start });
    let kind: TokKind = 'tx';
    if (m[1]) kind = 'cm';
    else if (m[2]) kind = 'st';
    else if (m[3]) kind = 'nu';
    else if (m[4]) kind = KEYWORDS.has(m[4]) ? 'kw' : 'fn';
    else if (m[5]) kind = KEYWORDS.has(m[5]) ? 'kw' : 'tx';
    out.push({ kind, start, end });
    last = end;
  }
  if (last < line.length) out.push({ kind: 'tx', start: last, end: line.length });
  return out;
}

/** Токены, попавшие в диапазон [from, to) строки, обрезанные по нему. */
export function sliceTokens(toks: Tok[], from: number, to: number): Tok[] {
  const out: Tok[] = [];
  for (const t of toks) {
    if (t.end <= from || t.start >= to) continue;
    out.push({ kind: t.kind, start: Math.max(t.start, from), end: Math.min(t.end, to) });
  }
  return out;
}
