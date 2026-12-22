/**
 * Рендерер блоков «bc-flat» (переработка интерфейса 2026-12, этап 1): блоки без пазлов и выступов.
 *
 * Основа — thrasos. Соединения инструкций — ровная линия (нет «зубца»), выражения — прямоугольники без
 * пазла слева, малое скругление углов. Логика соединений, перетаскивание и проверка типов не меняются:
 * меняется только форма. Вложенность читается как отступ в коде — левой «рукой» блока.
 */
import * as Blockly from 'blockly/core';

export const BC_RENDERER = 'bc-flat';

class FlatConstants extends Blockly.blockRendering.ConstantProvider {
  constructor() {
    super();
    this.NOTCH_HEIGHT = 0;
    this.NOTCH_WIDTH = 12;
    this.TAB_WIDTH = 0;
    this.TAB_HEIGHT = 16;
    this.CORNER_RADIUS = 3;
    this.FIELD_BORDER_RECT_RADIUS = 3;
    this.FIELD_BORDER_RECT_X_PADDING = 4;
    this.STATEMENT_INPUT_PADDING_LEFT = 16;
    this.MIN_BLOCK_HEIGHT = 22;
    this.DUMMY_INPUT_MIN_HEIGHT = 20;
    this.EMPTY_INLINE_INPUT_PADDING = 12;
    this.STATEMENT_BOTTOM_SPACER = 2;
  }

  protected override makeNotch() {
    const width = this.NOTCH_WIDTH;
    return { type: this.SHAPES.NOTCH, width, height: 0, pathLeft: `h ${width}`, pathRight: `h ${-width}` };
  }

  protected override makePuzzleTab() {
    const height = this.TAB_HEIGHT;
    return { type: this.SHAPES.PUZZLE, width: 0, height, pathDown: `v ${height}`, pathUp: `v ${-height}` };
  }
}

class FlatRenderer extends Blockly.thrasos.Renderer {
  protected override makeConstants_(): Blockly.blockRendering.ConstantProvider {
    return new FlatConstants();
  }
}

let registered = false;

export function registerFlatRenderer(): void {
  if (registered) return;
  registered = true;
  Blockly.blockRendering.register(BC_RENDERER, FlatRenderer);
}
