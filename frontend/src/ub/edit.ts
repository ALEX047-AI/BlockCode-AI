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
