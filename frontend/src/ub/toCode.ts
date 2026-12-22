/**
 * Блоки → код. Нетронутый блок выводится дословно (с исходными пробелами и комментариями), при
 * переносе на другую глубину — с пересчитанным отступом. Изменённый блок собирается из частей:
 * заголовок, тела с отступом языка, связки (`else:`, `} else {`) и хвост (`}`).
 */
import { bodyUnchanged, isClean, type UBlock, type UBody, type UDocument } from './model';
import { langById } from './languages';

/** Сменить отступ строк (кроме первой) с `from` на `to`; строки с меньшим отступом не трогаются. */
export function reindent(text: string, from: string, to: string): string {
  if (from === to || !text.includes('\n')) return text;
  return text
    .split('\n')
    .map((line, i) => {
      if (i === 0) return line;
      if (line.startsWith(from)) return to + line.slice(from.length);
      return line;
    })
    .join('\n');
}

/** Текст части с отступом: первая строка уже после отступа, остальные — с отступом блока. */
function indentText(text: string, indent: string): string {
  if (!text.includes('\n')) return text;
  return text
    .split('\n')
    .map((line, i) => (i === 0 || line === '' ? line : indent + line))
    .join('\n');
}

interface EmitCtx {
  unit: string;
  emptyBody: string | null;
  /** Типы веток case, которые пишутся без дополнительного отступа (пусто — с отступом). */
  flatCases: Set<string>;
}

/** Отступ тела: на единицу глубже, кроме списка case в языках с «плоскими» метками. */
function bodyIndent(body: UBody, indent: string, ctx: EmitCtx): string {
  const first = body.blocks[0];
  return first && ctx.flatCases.has(first.nodeType) ? indent : indent + ctx.unit;
}

function emitBlock(block: UBlock, indent: string, ctx: EmitCtx): string {
  if (isClean(block) && block.origin) {
    return block.origin.indent === indent ? block.origin.raw : reindent(block.origin.raw, block.origin.indent, indent);
  }
  let out = '';
  block.parts.forEach((part, i) => {
    if (typeof part === 'string') {
      if (i === 0) out += indentText(part, indent);
      else if (part) out += `\n${indent}${indentText(part, indent)}`;
    } else {
      out += emitBody(part, bodyIndent(part, indent, ctx), false, ctx);
    }
  });
  return out;
}

function emitBody(body: UBody, indent: string, isRoot: boolean, ctx: EmitCtx): string {
  if (!body.blocks.length) {
    return !isRoot && ctx.emptyBody ? `\n${indent}${ctx.emptyBody}` : '';
  }
  let out = '';
  body.blocks.forEach((block, i) => {
    const prevId = i ? body.blocks[i - 1].id : null;
    const o = block.origin;
    let sep: string;
    if (o && o.prevId === prevId && o.indent === indent) sep = o.sepBefore;
    else if (isRoot && i === 0) sep = '';
    else sep = `${'\n'.repeat(1 + block.gapBefore)}${indent}`;
    out += sep + emitBlock(block, indent, ctx);
  });
  return out;
}

/**
 * Документ блоков → текст файла. Без изменений — исходный текст как есть (`fast: false` — всегда
 * собирать из блоков; нужно для проверок).
 */
export function toCode(doc: UDocument, opts: { fast?: boolean } = {}): string {
  const fast = opts.fast ?? true;
  const unchanged = fast && (!doc.dirty || (bodyUnchanged(doc.root) && doc.root.blocks.every(isClean)));
  let text: string;
  if (unchanged) text = doc.source;
  else {
    const spec = langById(doc.lang);
    const body = emitBody(doc.root, '', true, {
      unit: doc.indentUnit,
      emptyBody: spec?.emptyBody ?? null,
      flatCases: new Set(spec?.flatCases ? spec.caseTypes : []),
    });
    text = body + doc.trailing;
  }
  return doc.eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}
