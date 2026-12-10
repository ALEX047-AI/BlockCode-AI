/**
 * Панель блоков по категориям словаря (15 категорий). Переменные и функции дополняются динамическими
 * списками Blockly (создание переменной, процедуры файла).
 */
import * as Blockly from 'blockly/core';
import { i18n } from '../../../i18n';
import { VOCABULARY, styleOf } from '../vocabulary';

/** Начальные extraState для блоков с изменяемой формой. */
export const DEFAULT_EXTRA: Record<string, object> = {
  controls_if: { elseIfCount: 0, hasElse: false },
  lists_create_with: { itemCount: 3 },
  text_join: { itemCount: 2 },
  bc_compare_chain: { ops: ['LT', 'LT'] },
  bc_fstring: { parts: [{ text: 'x = ' }, { expr: true, conversion: null, format_spec: null }] },
  bc_dict: { itemCount: 1 },
  bc_tuple: { itemCount: 2 },
  bc_call: { mode: 'name', args: 1, keywords: [] },
  bc_try_except: { handlers: 1, hasElse: false, hasFinally: false },
  bc_class: { bases: 0 },
};

/** Блоки, которые не кладём в палитру: процедуры и переменные даёт динамическая категория, код-блок — только импорт. */
const DYNAMIC_ONLY = new Set([
  'variables_get', 'variables_set', 'math_change',
  'procedures_defnoreturn', 'procedures_defreturn', 'procedures_callnoreturn', 'procedures_callreturn',
  'bc_raw_python',
]);

export function blockItem(type: string): Blockly.utils.toolbox.BlockInfo {
  const extra = DEFAULT_EXTRA[type];
  return extra ? { kind: 'block', type, extraState: extra } : { kind: 'block', type };
}

export function categoryName(cat: string): string {
  return i18n.t(`bcBlocks:cat.${cat.replace(/[^A-Za-z]/g, '')}`);
}

export function buildToolbox(): Blockly.utils.toolbox.ToolboxDefinition {
  const contents: Blockly.utils.toolbox.ToolboxItemInfo[] = VOCABULARY.categories.map((cat) => {
    if (cat === 'Variables') return { kind: 'category', name: categoryName(cat), categorystyle: styleOf(cat), custom: 'BC_VARIABLES' };
    if (cat === 'Functions') return { kind: 'category', name: categoryName(cat), categorystyle: styleOf(cat), custom: 'BC_FUNCTIONS' };
    return {
      kind: 'category',
      name: categoryName(cat),
      categorystyle: styleOf(cat),
      contents: VOCABULARY.blocks.filter((b) => b.category === cat && !DYNAMIC_ONLY.has(b.type)).map((b) => blockItem(b.type)),
    };
  });
  return { kind: 'categoryToolbox', contents };
}

/** Динамические категории: стандартный список + собственные блоки категории. */
export function registerToolboxCallbacks(ws: Blockly.WorkspaceSvg): void {
  const extra = (cat: string) =>
    VOCABULARY.blocks.filter((b) => b.category === cat && !DYNAMIC_ONLY.has(b.type)).map((b) => blockItem(b.type));
  ws.registerToolboxCategoryCallback('BC_VARIABLES', (w) => [...Blockly.Variables.flyoutCategory(w), ...extra('Variables')]);
  ws.registerToolboxCategoryCallback('BC_FUNCTIONS', (w) => [...Blockly.Procedures.flyoutCategory(w), ...extra('Functions')]);
}
