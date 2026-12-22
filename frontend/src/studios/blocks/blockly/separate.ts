/**
 * Раздвинуть перекрывающиеся верхние блоки (аудит 2026-12: после импорта вызов `main()` оказывался под
 * определением функции). Блоки сдвигаются только вниз и только при перекрытии; порядок сверху вниз
 * сохраняется, поэтому генерируемый код не меняется.
 */
import type * as Blockly from 'blockly/core';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Возвращает число сдвинутых блоков. */
export function separateTopBlocks(ws: Blockly.WorkspaceSvg, gap = 16): number {
  const placed: Rect[] = [];
  let moved = 0;
  for (const block of ws.getTopBlocks(true) as Blockly.BlockSvg[]) {
    const xy = block.getRelativeToSurfaceXY();
    const size = block.getHeightWidth();
    const rect: Rect = { x: xy.x, y: xy.y, w: size.width, h: size.height };
    const hits = placed.filter((p) => overlaps(rect, p, gap));
    if (hits.length) {
      const target = Math.max(...hits.map((p) => p.y + p.h)) + gap;
      block.moveBy(0, target - rect.y);
      rect.y = target;
      moved++;
    }
    placed.push(rect);
  }
  return moved;
}
