/**
 * Переименование имени во всём файле: заменяются только целые имена в коде, но не в строках и комментариях.
 * (Подстановки внутри f-строк Python и шаблонных строк JS не трогаются — их видно в коде и легко поправить.)
 */
const IDENT = '[\\p{L}_$][\\p{L}\\p{N}_$]*';
const STR = '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'';

function scanner(lang: string): RegExp {
  const hashComment = lang === 'python' || lang === 'ruby' || lang === 'bash';
  const parts = hashComment
    ? ['#[^\\n]*', '"""[\\s\\S]*?"""', "'''[\\s\\S]*?'''", STR]
    : ['//[^\\n]*', '/\\*[\\s\\S]*?\\*/', '`(?:\\\\.|[^`\\\\])*`', STR];
  return new RegExp(`${parts.join('|')}|(${IDENT})`, 'gu');
}

export const isIdentifier = (s: string) => new RegExp(`^${IDENT}$`, 'u').test(s);

/** Заменить имя from на to; возвращает новый текст и число замен. */
export function renameInCode(code: string, lang: string, from: string, to: string): { code: string; count: number } {
  if (!from || from === to) return { code, count: 0 };
  let count = 0;
  const out = code.replace(scanner(lang), (m, ident: string | undefined) => {
    if (ident !== undefined && ident === from) {
      count++;
      return to;
    }
    return m;
  });
  return { code: out, count };
}

/** Имена в тексте (без строк и комментариев), по порядку первого появления. */
export function identifiersIn(text: string, lang: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(scanner(lang))) if (m[1] && !out.includes(m[1])) out.push(m[1]);
  return out;
}
