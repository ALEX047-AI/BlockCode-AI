/**
 * Правки документа блоков. Документ неизменяемый: каждая правка возвращает новый документ, затронутые
 * блоки и тела копируются (структурное разделение), поэтому отмена/повтор — это просто стек документов.
 */
import { newId, type UBlock, type UBody, type UDocument, type UPart } from './model';

type Path = { body: UBody; index: number }[];

/** Путь до блока: цепочка (тело, индекс) от корня. */
function pathTo(body: UBody, id: string, acc: Path = []): Path | null {
  for (let i = 0; i < body.blocks.length; i++) {
    const b = body.blocks[i];
    const here = [...acc, { body, index: i }];
    if (b.id === id) return here;
    for (const p of b.parts) {
      if (typeof p !== 'string') {
        const found = pathTo(p, id, here);
        if (found) return found;
      }
    }
  }
  return null;
}

/** Заменить тело с данным id (копируя предков). */
function replaceBody(body: UBody, bodyId: string, fn: (b: UBody) => UBody): UBody | null {
  if (body.id === bodyId) return fn(body);
  for (let i = 0; i < body.blocks.length; i++) {
    const block = body.blocks[i];
    for (let j = 0; j < block.parts.length; j++) {
      const p = block.parts[j];
      if (typeof p === 'string') continue;
      const next = replaceBody(p, bodyId, fn);
      if (next) {
        const parts = block.parts.slice();
        parts[j] = next;
        const blocks = body.blocks.slice();
        blocks[i] = { ...block, parts };
        return { ...body, blocks };
      }
    }
  }
  return null;
}

/** Тело, содержащее блок, и индекс блока. */
export function locate(doc: UDocument, blockId: string): { bodyId: string; index: number } | null {
  const path = pathTo(doc.root, blockId);
  if (!path) return null;
  const last = path[path.length - 1];
  return { bodyId: last.body.id, index: last.index };
}

function withBody(doc: UDocument, bodyId: string, fn: (b: UBody) => UBody): UDocument {
  const root = replaceBody(doc.root, bodyId, fn);
  if (!root) throw new Error(`body ${bodyId} not found`);
  return { ...doc, root, dirty: true };
}

/** Изменить блок (по id): fn получает копию и возвращает новую версию. */
export function updateBlock(doc: UDocument, blockId: string, fn: (b: UBlock) => UBlock): UDocument {
  const at = locate(doc, blockId);
  if (!at) throw new Error(`block ${blockId} not found`);
  return withBody(doc, at.bodyId, (body) => {
    const blocks = body.blocks.slice();
    blocks[at.index] = fn(blocks[at.index]);
    return { ...body, blocks };
  });
}

/** Заменить текстовую часть блока (заголовок, связку или хвост). */
export function setText(doc: UDocument, blockId: string, partIndex: number, text: string): UDocument {
  return updateBlock(doc, blockId, (b) => {
    if (typeof b.parts[partIndex] !== 'string') throw new Error('not a text part');
    if (b.parts[partIndex] === text) return b;
    const parts: UPart[] = b.parts.slice();
    parts[partIndex] = text;
    return { ...b, parts, dirty: true };
  });
}

/** Удалить блок; возвращает документ и удалённый блок. */
export function removeBlock(doc: UDocument, blockId: string): { doc: UDocument; block: UBlock } {
  const at = locate(doc, blockId);
  if (!at) throw new Error(`block ${blockId} not found`);
  let removed: UBlock | null = null;
  const next = withBody(doc, at.bodyId, (body) => {
    const blocks = body.blocks.slice();
    [removed] = blocks.splice(at.index, 1);
    return { ...body, blocks };
  });
  return { doc: next, block: removed as unknown as UBlock };
}

/** Вставить блок в тело на позицию. */
export function insertBlock(doc: UDocument, bodyId: string, index: number, block: UBlock): UDocument {
  return withBody(doc, bodyId, (body) => {
    const blocks = body.blocks.slice();
    blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, block);
    return { ...body, blocks };
  });
}

/** Перенести блок в другое место (то же или другое тело). Блок остаётся «чистым»: выводится дословно. */
export function moveBlock(doc: UDocument, blockId: string, bodyId: string, index: number): UDocument {
  const from = locate(doc, blockId);
  if (!from) throw new Error(`block ${blockId} not found`);
  const { doc: without, block } = removeBlock(doc, blockId);
  const same = from.bodyId === bodyId;
  const adjusted = same && from.index < index ? index - 1 : index;
  // В новом месте пустые строки перед блоком из старого окружения не нужны.
  return insertBlock(without, bodyId, adjusted, same ? block : { ...block, gapBefore: 0 });
}

/** Новый простой блок из текста инструкции. */
export function newStatement(text: string, kind: UBlock['kind'] = 'statement'): UBlock {
  return { id: newId(), kind, nodeType: 'new', parts: [text], gapBefore: 0, dirty: true };
}

/* ------------------------------------------------------------ пути и составные правки */

/** Путь блока: индекс в корне, затем пары (номер тела в блоке, индекс в теле). Переживает повторный разбор. */
export type BlockPath = number[];

export function pathOf(doc: UDocument, blockId: string): BlockPath | null {
  const visit = (body: UBody, acc: number[]): number[] | null => {
    for (let i = 0; i < body.blocks.length; i++) {
      const b = body.blocks[i];
      if (b.id === blockId) return [...acc, i];
      let ord = 0;
      for (const p of b.parts) {
        if (typeof p === 'string') continue;
        const found = visit(p, [...acc, i, ord]);
        if (found) return found;
        ord += 1;
      }
    }
    return null;
  };
  return visit(doc.root, []);
}

/** Блок по пути (или ближайший существующий: при удалении — предыдущий сосед или родитель). */
export function blockAtPath(doc: UDocument, path: BlockPath): UBlock | null {
  let body: UBody = doc.root;
  let last: UBlock | null = null;
  for (let k = 0; k < path.length; k += 2) {
    const i = Math.min(path[k], body.blocks.length - 1);
    if (i < 0) return last;
    const block = body.blocks[i];
    if (k + 1 >= path.length) return block;
    const bodies = block.parts.filter((p): p is UBody => typeof p !== 'string');
    const next = bodies[path[k + 1]];
    if (!next) return block;
    last = block;
    body = next;
  }
  return last;
}

/** Тело находится внутри блока (нельзя переносить блок внутрь самого себя). */
export function bodyInside(block: UBlock, bodyId: string): boolean {
  for (const p of block.parts) {
    if (typeof p === 'string') continue;
    if (p.id === bodyId) return true;
    if (p.blocks.some((b) => bodyInside(b, bodyId))) return true;
  }
  return false;
}

/** Копия блока с новыми id (вставляется после исходного). */
export function duplicateBlock(doc: UDocument, blockId: string): UDocument {
  const at = locate(doc, blockId);
  if (!at) throw new Error(`block ${blockId} not found`);
  const src = blockAtPath(doc, pathOf(doc, blockId) ?? [])!;
  const clone = (b: UBlock): UBlock => ({
    ...b,
    id: newId(),
    gapBefore: 0,
    origin: b.origin ? { ...b.origin, prevId: null } : undefined,
    parts: b.parts.map((p) => (typeof p === 'string' ? p : { ...p, id: newId('y'), blocks: p.blocks.map(clone) })),
  });
  return insertBlock(doc, at.bodyId, at.index + 1, clone(src));
}

/** Родитель блока: составной блок и тело, в котором он лежит. */
function parentOf(doc: UDocument, blockId: string): { parent: UBlock; bodyId: string; index: number } | null {
  const path = pathOf(doc, blockId);
  if (!path || path.length < 3) return null;
  const parentPath = path.slice(0, -2);
  const parent = blockAtPath(doc, parentPath);
  const at = parent ? locate(doc, parent.id) : null;
  return parent && at ? { parent, bodyId: at.bodyId, index: at.index } : null;
}

/** Сдвинуть вправо: блок уходит в конец последнего тела предыдущего соседа. null — некуда. */
export function indentBlock(doc: UDocument, blockId: string): UDocument | null {
  const at = locate(doc, blockId);
  if (!at || at.index === 0) return null;
  const path = pathOf(doc, blockId)!;
  const prev = blockAtPath(doc, [...path.slice(0, -1), at.index - 1]);
  const bodies = prev ? prev.parts.filter((p): p is UBody => typeof p !== 'string') : [];
  const target = bodies[bodies.length - 1];
  if (!target) return null;
  return moveBlock(doc, blockId, target.id, target.blocks.length);
}

/** Сдвинуть влево: блок выходит из тела и становится следующим после родителя. null — уже верхний уровень. */
export function outdentBlock(doc: UDocument, blockId: string): UDocument | null {
  const p = parentOf(doc, blockId);
  if (!p) return null;
  return moveBlock(doc, blockId, p.bodyId, p.index + 1);
}

/** Сдвинуть среди соседей на delta (−1 вверх, +1 вниз). null — край тела. */
export function shiftBlock(doc: UDocument, blockId: string, delta: -1 | 1): UDocument | null {
  const at = locate(doc, blockId);
  if (!at) return null;
  const path = pathOf(doc, blockId)!;
  const body = path.length === 1 ? doc.root : null;
  const count = body ? body.blocks.length : (blockAtPath(doc, path.slice(0, -2))?.parts.filter((x): x is UBody => typeof x !== 'string')[path[path.length - 2]]?.blocks.length ?? 0);
  const to = at.index + delta;
  if (to < 0 || to >= count) return null;
  return moveBlock(doc, blockId, at.bodyId, delta > 0 ? to + 1 : to);
}
