/**
 * Код → блоки. Дерево разбора tree-sitter превращается в универсальные блоки: каждая инструкция —
 * блок, тела (`block`, `{ … }`, ветки case) — вложенные списки блоков. Весь исходный текст покрыт
 * блоками: всё, что не инструкция (скобки, метки, `;`), входит в текст соседнего блока, поэтому
 * обратная перегонка ничего не теряет.
 */
import type { Node, Tree } from 'web-tree-sitter';
import { newId, type BlockKind, type UBlock, type UBody, type UDocument, type UPart } from './model';
import { kindOfType, type LangSpec } from './languages';
import { parserFor } from './parser';

/** Диапазон тела в исходнике: инструкции и границы содержимого (для пустого тела — точка вставки). */
interface BodySpan {
  units: Unit[];
  contentStart: number;
  contentEnd: number;
}

/** Инструкция: главный узел и диапазон текста (с «прилипшими» токенами и комментарием строки). */
interface Unit {
  node: Node;
  start: number;
  end: number;
}

interface Ctx {
  src: string;
  spec: LangSpec;
  bodyTypes: Set<string>;
  caseTypes: Set<string>;
  braceBodies: Set<string>;
}

/** Дочерние узлы (без пустых значений). */
function kids(n: Node): Node[] {
  return n.children.filter((c): c is Node => c !== null);
}

/** Убрать у строк, кроме первой, отступ блока (только пробельный префикс). */
export function dedent(text: string, indent: string): string {
  if (!indent || !text.includes('\n')) return text;
  return text
    .split('\n')
    .map((line, i) => {
      if (i === 0) return line;
      if (line.startsWith(indent)) return line.slice(indent.length);
      const ws = /^[ \t]*/.exec(line)?.[0] ?? '';
      return line.slice(Math.min(ws.length, indent.length));
    })
    .join('\n');
}

/** Отступ строки, на которой начинается позиция. */
function lineIndent(src: string, pos: number): string {
  const lineStart = src.lastIndexOf('\n', pos - 1) + 1;
  return /^[ \t]*/.exec(src.slice(lineStart, pos))?.[0] ?? '';
}

/** Пробельный «хвост» перед позицией: разделитель с предыдущим текстом. */
function wsBefore(src: string, pos: number, floor: number): string {
  let i = pos;
  while (i > floor && /\s/.test(src[i - 1])) i -= 1;
  return src.slice(i, pos);
}

function row(src: string, pos: number): number {
  let n = 0;
  for (let i = 0; i < pos; i++) if (src.charCodeAt(i) === 10) n++;
  return n;
}

/** Конец узла без хвостовых пробелов и переводов строк (узлы Go включают завершающий «\n»). */
function trimmedEnd(n: Node, src: string): number {
  let end = n.endIndex;
  while (end > n.startIndex && /\s/.test(src[end - 1])) end -= 1;
  return end;
}

/** Сгруппировать дочерние узлы в инструкции: именованный узел начинает инструкцию, токены прилипают. */
function group(children: Node[], ctx: Ctx): Unit[] {
  const units: Unit[] = [];
  let pending: Node[] = [];
  for (const child of children) {
    // Токены-переводы строк (Go, ошибки разбора) — не текст инструкции.
    if (!child.isNamed && child.text.trim() === '') continue;
    if (child.isNamed || child.type === 'ERROR') {
      const start = pending.length ? pending[0].startIndex : child.startIndex;
      units.push({ node: child, start, end: trimmedEnd(child, ctx.src) });
      pending = [];
    } else if (units.length) {
      units[units.length - 1].end = child.endIndex;
    } else {
      pending.push(child);
    }
  }
  if (pending.length) {
    // Только токены без инструкций (например, «;»): отдельная инструкция-текст.
    units.push({ node: pending[0], start: pending[0].startIndex, end: pending[pending.length - 1].endIndex });
  }
  // Комментарий в конце строки простой инструкции — часть этой инструкции.
  const merged: Unit[] = [];
  for (const u of units) {
    const prev = merged[merged.length - 1];
    if (
      prev && /comment/.test(u.node.type) && !/comment/.test(prev.node.type) &&
      row(ctx.src, u.start) === row(ctx.src, prev.end) && findBodies(prev.node, ctx).length === 0
    ) {
      prev.end = u.end;
      continue;
    }
    merged.push(u);
  }
  return merged;
}

/** Тело-контейнер: скобки по краям (если есть) и инструкции между ними. */
function containerSpan(node: Node, ctx: Ctx): BodySpan {
  const children = kids(node);
  let inner = children;
  let open: Node | null = null;
  if (children.length >= 2 && !children[0].isNamed && !children[children.length - 1].isNamed) {
    open = children[0];
    inner = children.slice(1, -1);
  }
  const units = group(inner, ctx);
  if (!units.length) {
    const at = open ? open.endIndex : node.startIndex;
    return { units, contentStart: at, contentEnd: at };
  }
  return { units, contentStart: units[0].start, contentEnd: units[units.length - 1].end };
}

/** Тело прямо в инструкции: всё между первой `{` и последней `}`. */
function braceSpan(node: Node, ctx: Ctx): BodySpan | null {
  const children = kids(node);
  const open = children.findIndex((c) => c.type === '{');
  let close = -1;
  children.forEach((c, i) => {
    if (c.type === '}') close = i;
  });
  if (open < 0 || close <= open) return null;
  const units = group(children.slice(open + 1, close), ctx);
  if (!units.length) {
    const at = children[open].endIndex;
    return { units, contentStart: at, contentEnd: at };
  }
  return { units, contentStart: units[0].start, contentEnd: units[units.length - 1].end };
}

/** Ветка case: инструкции после метки (последнего «:» или узла-метки). */
function caseSpan(node: Node, ctx: Ctx): BodySpan {
  const children = kids(node);
  let cut = -1;
  children.forEach((c, i) => {
    if (c.type === ':' || /label/.test(c.type)) cut = i;
  });
  if (cut < 0) cut = 0;
  const units = group(children.slice(cut + 1), ctx);
  if (!units.length) {
    const at = children[cut]?.endIndex ?? node.endIndex;
    return { units, contentStart: at, contentEnd: at };
  }
  return { units, contentStart: units[0].start, contentEnd: units[units.length - 1].end };
}

/** Тела внутри инструкции (верхнего уровня: внутрь найденных тел не спускаемся). */
function findBodies(node: Node, ctx: Ctx): BodySpan[] {
  if (ctx.caseTypes.has(node.type)) return [caseSpan(node, ctx)];
  if (ctx.braceBodies.has(node.type)) {
    const span = braceSpan(node, ctx);
    if (span) return [span];
  }
  const out: BodySpan[] = [];
  const visit = (n: Node) => {
    for (const c of kids(n)) {
      if (ctx.bodyTypes.has(c.type)) out.push(containerSpan(c, ctx));
      else if (ctx.braceBodies.has(c.type)) {
        const span = braceSpan(c, ctx);
        if (span) out.push(span);
        else if (c.childCount) visit(c);
      } else if (c.childCount) visit(c);
    }
  };
  visit(node);
  return out;
}

/** Вид блока: обёртки (expression_statement, export, декораторы) — по вложенному узлу. */
function kindOf(node: Node, ctx: Ctx): BlockKind {
  let n: Node | null = node;
  for (let guard = 0; n && ctx.spec.wrappers.includes(n.type) && guard < 4; guard++) {
    const inner: Node | null = n.namedChildren.find((c) => !!c && !/decorator|comment/.test(c.type)) ?? null;
    if (!inner) break;
    if (n.type === 'expression_statement' && /assign/.test(inner.type)) return 'assign';
    // Строка-инструкция (docstring Python, 'use strict') — пояснение, а не действие.
    if (n.type === 'expression_statement' && /^(string|template_string)$/.test(inner.type)) return 'comment';
    n = inner;
  }
  return kindOfType(n?.type ?? node.type);
}

function makeBody(span: BodySpan, ctx: Ctx): UBody {
  const blocks: UBlock[] = [];
  let prevEnd = span.contentStart;
  let prevId: string | null = null;
  for (const u of span.units) {
    const sepBefore = blocks.length ? ctx.src.slice(prevEnd, u.start) : wsBefore(ctx.src, u.start, 0);
    const block = makeBlock(u, ctx, sepBefore, prevId);
    blocks.push(block);
    prevId = block.id;
    prevEnd = u.end;
  }
  return { id: newId('y'), blocks, origIds: blocks.map((b) => b.id) };
}

function makeBlock(u: Unit, ctx: Ctx, sepBefore: string, prevId: string | null): UBlock {
  const { src } = ctx;
  const indent = lineIndent(src, u.start);
  const raw = src.slice(u.start, u.end);
  const newlines = (sepBefore.match(/\n/g) ?? []).length;
  const bodies = u.node.type === 'ERROR' ? [] : findBodies(u.node, ctx);
  const parts: UPart[] = [];
  if (!bodies.length) {
    parts.push(dedent(raw, indent));
  } else {
    parts.push(dedent(src.slice(u.start, bodies[0].contentStart).trimEnd(), indent));
    bodies.forEach((b, i) => {
      const body = makeBody(b, ctx);
      // Тело в одну строку с текстом вокруг — так и выводится после правок.
      const before = src.slice(0, b.contentStart).trimEnd().length;
      const nextText = src.slice(b.contentEnd, u.end).search(/\S/);
      const after = nextText < 0 ? u.end : b.contentEnd + nextText;
      if (!src.slice(before, after).includes('\n')) body.inline = true;
      parts.push(body);
      const next = bodies[i + 1];
      const text = next ? src.slice(b.contentEnd, next.contentStart).trim() : src.slice(b.contentEnd, u.end).trimStart();
      parts.push(dedent(text, indent));
    });
  }
  return {
    id: newId(),
    kind: kindOf(u.node, ctx),
    nodeType: u.node.type,
    parts,
    gapBefore: Math.max(0, Math.min(2, newlines - 1)),
    origin: { raw, indent, sepBefore, prevId, start: u.start, end: u.end },
    error: u.node.type === 'ERROR' || u.node.hasError,
  };
}

/** Единица отступа файла: самый маленький ненулевой отступ (табуляция, если отступы табуляциями). */
export function detectIndentUnit(src: string, fallback: string): string {
  let min = Infinity;
  let tabs = 0;
  let spaces = 0;
  for (const line of src.split('\n')) {
    const ws = /^[ \t]*/.exec(line)?.[0] ?? '';
    if (!ws || ws.length === line.length) continue;
    if (ws[0] === '\t') tabs++;
    else {
      spaces++;
      min = Math.min(min, ws.length);
    }
  }
  if (tabs > spaces) return '\t';
  if (spaces && Number.isFinite(min)) return ' '.repeat(min);
  return fallback;
}

/** Построить документ блоков из готового дерева разбора. */
export function documentFromTree(tree: Tree, source: string, spec: LangSpec): UDocument {
  const ctx: Ctx = { src: source, spec, bodyTypes: new Set(spec.bodyTypes), caseTypes: new Set(spec.caseTypes), braceBodies: new Set(spec.braceBodies ?? []) };
  const rootNode = tree.rootNode;
  const units = group(kids(rootNode), ctx);
  const span: BodySpan = units.length
    ? { units, contentStart: units[0].start, contentEnd: units[units.length - 1].end }
    : { units, contentStart: 0, contentEnd: 0 };
  const root = makeBody(span, ctx);
  return {
    lang: spec.id,
    indentUnit: detectIndentUnit(source, spec.indentUnit),
    eol: '\n',
    root,
    trailing: source.slice(span.contentEnd),
    source,
  };
}

/** Код → документ блоков. Переводы строк CRLF запоминаются и восстанавливаются при выводе. */
export async function fromCode(code: string, spec: LangSpec): Promise<UDocument> {
  const eol: '\n' | '\r\n' = code.includes('\r\n') ? '\r\n' : '\n';
  const source = eol === '\r\n' ? code.replace(/\r\n/g, '\n') : code;
  const parser = await parserFor(spec);
  try {
    const tree = parser.parse(source);
    if (!tree) throw new Error('parse failed');
    try {
      const doc = documentFromTree(tree, source, spec);
      doc.eol = eol;
      return doc;
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
}
