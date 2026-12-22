/**
 * Свои блоки: шаблон кода с местами подстановки `{{имя}}`. Блок создаётся из выделенного кода, а при разборе
 * любого файла того же языка совпадающие инструкции (одна или несколько подряд) автоматически
 * сворачиваются в один свой блок. Текст при этом не меняется: свой блок — это те же строки кода,
 * показанные одним блоком с полями; правка поля пересобирает код по шаблону.
 */
import { fromCode } from './fromCode';
import { newId, type UBlock, type UBody, type UDocument } from './model';
export type { CustomUse } from './model';
import { langById } from './languages';
import { tokenize } from './highlight';

export interface CustomBlockDef {
  id: string;
  name: string;
  /** Язык шаблона (id из languages.ts). */
  lang: string;
  /** Код с местами подстановки `{{имя}}`. */
  template: string;
  description?: string;
  /** Значения полей при вставке из палитры (по умолчанию — имена полей). */
  defaults?: Record<string, string>;
}

export interface BlockPack {
  format: 'blockcode.blocks';
  version: 1;
  name: string;
  blocks: CustomBlockDef[];
}

const PLACEHOLDER = /\{\{\s*([\p{L}\p{N}_]+)\s*\}\}/gu;

/** Имена мест подстановки в порядке появления (без повторов). */
export function placeholders(template: string): string[] {
  const out: string[] = [];
  for (const m of template.matchAll(PLACEHOLDER)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** Код для вставки из палитры: поля заполнены значениями по умолчанию или своими именами. */
export function insertCode(def: CustomBlockDef): string {
  return fillTemplate(def.template, Object.fromEntries(placeholders(def.template).map((n) => [n, def.defaults?.[n] ?? n])));
}

/** Код по шаблону и значениям. */
export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_, name: string) => values[name] ?? '');
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Регулярное выражение шаблона: пробелы — любые (в том числе переводы строк и отступы), место
 * подстановки — непустой текст; повтор имени требует того же текста.
 */
export function templateRegex(template: string): RegExp {
  const names: string[] = [];
  let re = '';
  let last = 0;
  // Пробел между двумя словами обязателен (`import x`), остальные пробелы — любые, в том числе отсутствующие.
  const lit = (s: string) =>
    s
      .split(/(\s+)/)
      .map((p, i, all) => (/^\s+$/.test(p) ? (/\w$/u.test(all[i - 1] ?? '') && /^\w/u.test(all[i + 1] ?? '') ? '\\s+' : '\\s*') : escape(p)))
      .join('');
  for (const m of template.trim().matchAll(PLACEHOLDER)) {
    re += lit(template.trim().slice(last, m.index));
    const i = names.indexOf(m[1]);
    if (i >= 0) re += `\\k<p${i}>`;
    else {
      re += `(?<p${names.length}>[\\s\\S]+?)`;
      names.push(m[1]);
    }
    last = (m.index ?? 0) + m[0].length;
  }
  re += lit(template.trim().slice(last));
  return new RegExp(`^\\s*${re}\\s*$`, 'u');
}

/** Шаблон, готовый к распознаванию: число инструкций верхнего уровня и выражение. */
export interface CompiledDef {
  def: CustomBlockDef;
  /** Сколько инструкций подряд занимает шаблон. */
  size: number;
  re: RegExp;
  names: string[];
}

type Compiled = Omit<CompiledDef, 'def'>;
const compiledCache = new Map<string, Promise<Compiled | null>>();

async function compileOne(template: string, spec: NonNullable<ReturnType<typeof langById>>): Promise<Compiled | null> {
  const names = placeholders(template);
  // Места подстановки заменяются простыми именами, чтобы шаблон разобрался как код.
  const probe = fillTemplate(template, Object.fromEntries(names.map((n, i) => [n, `bc_p${i}`])));
  try {
    const doc = await fromCode(probe, spec);
    const size = doc.root.blocks.length;
    return size > 0 ? { size, re: templateRegex(template), names } : null;
  } catch {
    return null; // шаблон не разбирается — пропускается
  }
}

/** Подготовить шаблоны языка: число инструкций определяется разбором самого шаблона (результат кэшируется). */
export async function compileDefs(defs: CustomBlockDef[], lang: string): Promise<CompiledDef[]> {
  const spec = langById(lang);
  if (!spec) return [];
  const out: CompiledDef[] = [];
  for (const def of defs) {
    if (def.lang !== lang || !def.template.trim()) continue;
    const key = `${lang}\u0000${def.template}`;
    let p = compiledCache.get(key);
    if (!p) {
      p = compileOne(def.template, spec);
      compiledCache.set(key, p);
    }
    const c = await p;
    if (c) out.push({ ...c, def });
  }
  // Сначала длинные шаблоны: они точнее.
  return out.sort((a, b) => b.size - a.size);
}

/** Сопоставить текст с шаблоном; значения — по именам мест подстановки. */
export function matchTemplate(c: CompiledDef, text: string): Record<string, string> | null {
  const m = c.re.exec(text);
  if (!m) return null;
  const values: Record<string, string> = {};
  c.names.forEach((n, i) => {
    values[n] = m.groups?.[`p${i}`] ?? '';
  });
  return Object.values(values).some((v) => !v.trim() || /\n\s*\n/.test(v)) ? null : values;
}

function textOf(doc: UDocument, blocks: UBlock[]): string | null {
  const first = blocks[0].origin;
  const last = blocks[blocks.length - 1].origin;
  if (!first || !last) return null;
  return doc.source.slice(first.start, last.end);
}

/**
 * Распознать свои блоки во всём документе (после разбора). Совпавшие инструкции заменяются одним блоком
 * вида `custom`; его исходный текст — дословно те же строки, поэтому код не меняется.
 */
export function applyCustomBlocks(doc: UDocument, compiled: CompiledDef[]): UDocument {
  if (!compiled.length) return doc;
  const visit = (body: UBody): UBody => {
    const blocks: UBlock[] = [];
    const origIds = body.origIds ? [...body.origIds] : undefined;
    let i = 0;
    const src = body.blocks;
    while (i < src.length) {
      let merged: UBlock | null = null;
      for (const c of compiled) {
        if (i + c.size > src.length) continue;
        const group = src.slice(i, i + c.size);
        if (group.some((b) => !b.origin || b.kind === 'comment' || b.error)) continue;
        const text = textOf(doc, group);
        if (text === null) continue;
        const values = matchTemplate(c, text);
        if (!values) continue;
        const first = group[0].origin!;
        const last = group[group.length - 1].origin!;
        merged = {
          id: newId(),
          kind: 'custom',
          nodeType: `custom:${c.def.id}`,
          parts: [dedentRaw(text, first.indent)],
          gapBefore: group[0].gapBefore,
          origin: { raw: text, indent: first.indent, sepBefore: first.sepBefore, prevId: first.prevId, start: first.start, end: last.end },
          custom: { defId: c.def.id, name: c.def.name, template: c.def.template, values },
        };
        // Состав тела: k исходных блоков стали одним.
        if (origIds) {
          const at = origIds.indexOf(group[0].id);
          if (at >= 0) origIds.splice(at, c.size, merged.id);
        }
        // Следующий сосед ссылался на последний из слитых блоков.
        const next = src[i + c.size];
        if (next?.origin && next.origin.prevId === group[group.length - 1].id) {
          src[i + c.size] = { ...next, origin: { ...next.origin, prevId: merged.id } };
        }
        i += c.size;
        break;
      }
      if (merged) {
        blocks.push(merged);
        continue;
      }
      const b = src[i];
      blocks.push({ ...b, parts: b.parts.map((p) => (typeof p === 'string' ? p : visit(p))) });
      i += 1;
    }
    return { ...body, blocks, origIds };
  };
  return { ...doc, root: visit({ ...doc.root, blocks: [...doc.root.blocks] }) };
}

function dedentRaw(text: string, indent: string): string {
  return text
    .split('\n')
    .map((l, i) => (i > 0 && l.startsWith(indent) ? l.slice(indent.length) : l))
    .join('\n');
}

/**
 * Предложить шаблон из кода: строки и числа становятся местами подстановки (`{{текст1}}`, `{{число1}}`).
 * Пользователь может поправить шаблон перед сохранением.
 */
export function suggestTemplate(code: string, lang: string): string {
  const n = { str: 0, num: 0 };
  return tokenize(code, lang)
    .map((t) => {
      if (t.kind === 'str') return `{{текст${++n.str}}}`;
      if (t.kind === 'num') return `{{число${++n.num}}}`;
      return t.text;
    })
    .join('');
}

/** Пакет своих блоков для экспорта. */
export function makePack(name: string, blocks: CustomBlockDef[]): BlockPack {
  return { format: 'blockcode.blocks', version: 1, name, blocks };
}

/** Прочитать пакет (проверка формата); ошибки — исключение с понятным текстом. */
export function parsePack(json: string): BlockPack {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('not json');
  }
  const p = data as Partial<BlockPack>;
  if (p?.format !== 'blockcode.blocks' || p.version !== 1 || !Array.isArray(p.blocks)) throw new Error('bad format');
  const blocks = p.blocks.filter(
    (b): b is CustomBlockDef =>
      !!b && typeof b.id === 'string' && typeof b.name === 'string' && typeof b.lang === 'string' && typeof b.template === 'string',
  );
  return { format: 'blockcode.blocks', version: 1, name: typeof p.name === 'string' ? p.name : '', blocks };
}
