/**
 * Подсветка текста блока: ключевые слова, строки, числа, комментарии, вызовы. Лёгкий токенизатор для
 * отображения (не для разбора): блок — это строка кода, и выглядеть он должен как код.
 */

export type TokenKind = 'kw' | 'str' | 'num' | 'com' | 'fn' | 'ty' | 'punct' | 'text';

export interface Token {
  kind: TokenKind;
  text: string;
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

const C_FAMILY = 'if else for while do switch case default break continue return goto try catch finally throw new delete this true false null void static const sizeof typedef struct union enum class public private protected virtual override template typename namespace using operator friend inline extern';

const KEYWORDS: Record<string, Set<string>> = {
  python: words('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case print self'),
  javascript: words('async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield'),
  typescript: words('abstract any as async await boolean break case catch class const constructor continue declare default delete do else enum export extends false finally for from function if implements import in infer instanceof interface keyof let module namespace never new null number of private protected public readonly return static string super switch this throw true try type typeof undefined unknown var void while yield'),
  cpp: words(`${C_FAMILY} auto bool char double float int long short signed unsigned nullptr constexpr noexcept std include define pragma`),
  c: words(`${C_FAMILY} auto char double float int long short signed unsigned include define`),
  java: words(`${C_FAMILY} abstract boolean byte char double extends final float implements import instanceof int interface long native package short super synchronized throws transient var volatile record`),
  csharp: words(`${C_FAMILY} abstract as base bool byte char decimal double event explicit float foreach get implicit in int interface internal is lock long object out params readonly ref sbyte sealed set short string uint ulong ushort var async await`),
  go: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil'),
  rust: words('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while'),
};
KEYWORDS.tsx = KEYWORDS.typescript;

const LINE_COMMENT: Record<string, string> = { python: '#' };

/** Разбить строку кода на токены для подсветки. */
export function tokenize(text: string, lang: string): Token[] {
  const kw = KEYWORDS[lang] ?? KEYWORDS.javascript;
  const lc = LINE_COMMENT[lang] ?? '//';
  const out: Token[] = [];
  const push = (kind: TokenKind, t: string) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind && (kind === 'text' || kind === 'punct')) last.text += t;
    else out.push({ kind, text: t });
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const rest = text.slice(i);
    if (rest.startsWith(lc)) {
      const end = text.indexOf('\n', i);
      push('com', end < 0 ? rest : text.slice(i, end));
      i = end < 0 ? text.length : end;
      continue;
    }
    if (rest.startsWith('/*')) {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      push('com', text.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const triple = lang === 'python' && rest.startsWith(ch.repeat(3)) ? ch.repeat(3) : ch;
      let j = i + triple.length;
      while (j < text.length && !text.startsWith(triple, j)) j += text[j] === '\\' ? 2 : 1;
      const stop = Math.min(text.length, j + triple.length);
      push('str', text.slice(i, stop));
      i = stop;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const m = /^(0x[0-9a-fA-F_]+|[0-9][0-9_]*(\.[0-9_]+)?([eE][+-]?[0-9]+)?)[a-zA-Z]*/.exec(rest);
      const t = m ? m[0] : ch;
      push('num', t);
      i += t.length;
      continue;
    }
    if (/[A-Za-z_$@]/.test(ch) || ch.charCodeAt(0) > 127) {
      const m = /^[@]?[A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*/.exec(rest);
      const t = m ? m[0] : ch;
      const after = text.slice(i + t.length).trimStart();
      if (kw.has(t)) push('kw', t);
      else if (t.startsWith('@')) push('fn', t);
      else if (after.startsWith('(')) push('fn', t);
      else if (/^[A-Z][a-z]/.test(t)) push('ty', t);
      else push('text', t);
      i += t.length;
      continue;
    }
    if (/[{}()[\];:,.=<>+\-*/%!&|^~?]/.test(ch)) {
      push('punct', ch);
      i += 1;
      continue;
    }
    push('text', ch);
    i += 1;
  }
  return out;
}
