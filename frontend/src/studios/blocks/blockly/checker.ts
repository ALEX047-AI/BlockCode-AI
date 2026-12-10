/**
 * Проверка соединений без проверки типов. Python динамически типизирован, а импорт из кода (py2blocks)
 * подставляет в стандартные блоки значения любых типов (например, строку в `math_arithmetic`), поэтому
 * типовые проверки Blockly (`check: 'Number'`) отклонили бы корректные программы (отчёт backend, BLOCK_CODE_SYNC §7).
 * Проверки безопасности (значение ↔ инструкция, циклы, тот же блок) остаются.
 */
import * as Blockly from 'blockly/core';

export class BcConnectionChecker extends Blockly.ConnectionChecker {
  override doTypeChecks(_a: Blockly.Connection, _b: Blockly.Connection): boolean {
    return true;
  }
}

export const BC_CHECKER = 'bc_no_type_checks';

let registered = false;
export function registerChecker(): void {
  if (registered) return;
  registered = true;
  Blockly.registry.register(Blockly.registry.Type.CONNECTION_CHECKER, BC_CHECKER, BcConnectionChecker, true);
}
