/**
 * Определения собственных блоков `bc_*` словаря (34 типа; 26 стандартных берутся из `blockly/blocks`).
 *
 * Форма блоков с переменным числом входов задаётся `extraState` (как в py2blocks backend): при загрузке
 * Blockly сначала вызывает loadExtraState, затем грузит поля и входы — поэтому форма строится в
 * loadExtraState, а saveExtraState возвращает то же состояние. Так `save(load(json))` совпадает с исходным
 * JSON и генератор даёт тот же текст. Изменение формы (добавить аргумент, ветку except и т. п.) —
 * пункты контекстного меню блока; связанные блоки и значения полей при перестройке сохраняются.
 */
import * as Blockly from 'blockly/core';
import { i18n } from '../../../i18n';
import { FieldMultiline } from './fields';
import { specOf, styleOf } from '../vocabulary';

type State = Record<string, unknown>;

export interface BcBlock extends Blockly.Block {
  bcState: State;
  updateShape_: () => void;
}

/** Подпись блока. Пустая строка в словаре — подписи нет (i18next вернул бы вместо неё ключ). */
const L = (key: string): string => {
  const value = i18n.t(`bcBlocks:b.${key}`);
  return value === `b.${key}` || value === `bcBlocks:b.${key}` ? '' : value;
};

const CMP_LABELS: Record<string, string> = {
  EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=', IN: 'in', NOT_IN: 'not in', IS: 'is', IS_NOT: 'is not',
};

function dropdown(type: string, field: string): Blockly.FieldDropdown {
  const f = specOf(type)?.fields.find((x) => x.name === field);
  const options = (f?.options ?? [['?', '?']]).map(([label, value]) => [label, value] as [string, string]);
  return new Blockly.FieldDropdown(options);
}

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/** Базовая настройка: стиль категории, подсказка, форма соединений. */
function base(block: Blockly.Block, type: string): void {
  const spec = specOf(type);
  block.setStyle(type === 'bc_raw_python' ? 'bc_raw' : styleOf(spec?.category ?? 'Modules'));
  block.setTooltip(() => {
    const s = specOf(type);
    if (!s) return type;
    const exec = s.executable ? '' : `\n${i18n.t('bcBlocks:inspector.notExecutable')}: ${s.executable_reason}`;
    return `${s.title || type}\nPython: ${s.python}${exec}`;
  });
  if (spec?.shape === 'value') block.setOutput(true, null);
  else {
    block.setPreviousStatement(true, null);
    block.setNextStatement(true, null);
  }
  block.setInputsInline(true);
}

/**
 * Перестроить входы блока, сохранив значения полей и подключённые блоки (по имени входа).
 * `build` добавляет входы заново; все входы, включая заголовки, должны иметь уникальные имена.
 */
function rebuild(block: Blockly.Block, build: () => void): void {
  const targets = new Map<string, Blockly.Connection>();
  const values = new Map<string, unknown>();
  for (const inp of block.inputList) {
    for (const f of inp.fieldRow) if (f.name && f.isSerializable()) values.set(f.name, f.getValue());
    const target = inp.connection?.targetConnection;
    if (target && inp.name) {
      targets.set(inp.name, target);
      inp.connection?.disconnect();
    }
  }
  for (const inp of [...block.inputList]) block.removeInput(inp.name);
  build();
  for (const [name, value] of values) {
    const f = block.getField(name);
    if (f) f.setValue(value);
  }
  for (const [name, target] of targets) {
    const conn = block.getInput(name)?.connection;
    if (conn && !target.isConnected()) {
      try {
        conn.connect(target);
      } catch {
        /* несовместимое соединение — блок остаётся отсоединённым рядом */
      }
    }
  }
}

/** Блок с формой из extraState: состояние хранится как есть и возвращается при сохранении. */
function dynamic(
  type: string,
  initial: State,
  shape: (block: BcBlock, s: State) => void,
  menu?: (block: BcBlock) => { text: string; enabled: boolean; callback: () => void }[],
): object {
  return {
    init(this: BcBlock) {
      base(this, type);
      this.bcState = { ...initial };
      this.updateShape_();
    },
    updateShape_(this: BcBlock) {
      rebuild(this, () => shape(this, this.bcState));
    },
    saveExtraState(this: BcBlock) {
      // Пустое состояние не сохраняется (как у py2blocks: bc_slice без «::» — без extraState).
      return Object.keys(this.bcState).length ? { ...this.bcState } : null;
    },
    loadExtraState(this: BcBlock, state: State) {
      this.bcState = { ...(state ?? {}) };
      this.updateShape_();
    },
    customContextMenu: menu
      ? function (this: BcBlock, options: Blockly.ContextMenuRegistry.LegacyContextMenuOption[]) {
          if (this.isInFlyout || !this.isEditable()) return;
          for (const item of menu(this)) options.push(item as Blockly.ContextMenuRegistry.LegacyContextMenuOption);
        }
      : undefined,
  };
}

/** Изменить состояние и перестроить форму (с событием для undo/redo). */
function mutate(block: BcBlock, patch: State): void {
  const before = JSON.stringify(block.bcState);
  block.bcState = { ...block.bcState, ...patch };
  block.updateShape_();
  if (block.rendered) (block as unknown as Blockly.BlockSvg).render();
  Blockly.Events.fire(
    new (Blockly.Events.get(Blockly.Events.BLOCK_CHANGE))(block, 'mutation', null, before, JSON.stringify(block.bcState)),
  );
}

const countMenu = (key: string, field: string, min: number) => (block: BcBlock) => [
  { text: L(`menu.add_${key}`), enabled: true, callback: () => mutate(block, { [field]: num(block.bcState[field]) + 1 }) },
  { text: L(`menu.remove_${key}`), enabled: num(block.bcState[field]) > min, callback: () => mutate(block, { [field]: Math.max(min, num(block.bcState[field]) - 1) }) },
];

/* ------------------------------------------------------------ простые блоки */

type Init = (this: Blockly.Block) => void;

const SIMPLE: Record<string, Init> = {
  bc_name() {
    base(this, 'bc_name');
    this.appendDummyInput('H').appendField(new Blockly.FieldTextInput('name'), 'NAME');
  },
  bc_assign() {
    base(this, 'bc_assign');
    this.appendValueInput('TARGET').appendField(L('assign'));
    this.appendValueInput('VALUE').appendField('=');
  },
  bc_augassign() {
    base(this, 'bc_augassign');
    this.appendValueInput('TARGET').appendField(L('change'));
    this.appendValueInput('VALUE').appendField(dropdown('bc_augassign', 'OP'), 'OP');
  },
  bc_annassign() {
    base(this, 'bc_annassign');
    this.appendValueInput('TARGET').appendField(L('declare'));
    this.appendDummyInput('ANN').appendField(':').appendField(new Blockly.FieldTextInput('int'), 'ANNOTATION');
    this.appendValueInput('VALUE').appendField('=');
  },
  bc_compare() {
    base(this, 'bc_compare');
    this.appendValueInput('A');
    this.appendValueInput('B').appendField(dropdown('bc_compare', 'OP'), 'OP');
  },
  bc_literal() {
    base(this, 'bc_literal');
    this.appendDummyInput('H').appendField(new Blockly.FieldTextInput('0'), 'CODE');
  },
  bc_binop() {
    base(this, 'bc_binop');
    this.appendValueInput('A');
    this.appendValueInput('B').appendField(dropdown('bc_binop', 'OP'), 'OP');
  },
  bc_text_multiline() {
    base(this, 'bc_text_multiline');
    this.appendDummyInput('H').appendField('"""').appendField(new FieldMultiline('', true, L('multiline')), 'TEXT').appendField('"""');
  },
  bc_docstring() {
    base(this, 'bc_docstring');
    this.appendDummyInput('H').appendField(L('docstring')).appendField(new FieldMultiline('', true, L('multiline')), 'TEXT').appendField(L('docstring'));
  },
  bc_comment() {
    base(this, 'bc_comment');
    this.appendDummyInput('H').appendField('#').appendField(new Blockly.FieldTextInput(''), 'TEXT');
  },
  bc_subscript() {
    base(this, 'bc_subscript');
    this.appendValueInput('OBJ');
    this.appendValueInput('INDEX').appendField('[');
    this.appendDummyInput('END').appendField(']');
  },
  bc_for() {
    base(this, 'bc_for');
    this.appendValueInput('TARGET').appendField(L('forEach'));
    this.appendValueInput('ITER').appendField(L('in'));
    this.appendStatementInput('DO').appendField(L('do'));
    this.setInputsInline(true);
  },
  bc_return() {
    base(this, 'bc_return');
    this.appendValueInput('VALUE').appendField(L('return'));
  },
  bc_expr_statement() {
    base(this, 'bc_expr_statement');
    this.appendValueInput('VALUE').appendField(L('exprStatement'));
  },
  bc_pass() {
    base(this, 'bc_pass');
    this.appendDummyInput('H').appendField('pass');
  },
  bc_input() {
    base(this, 'bc_input');
    this.appendValueInput('PROMPT').appendField(L('input'));
    this.appendDummyInput('END').appendField(')');
  },
  bc_raise() {
    base(this, 'bc_raise');
    this.appendValueInput('EXC').appendField(L('raise'));
    this.appendValueInput('CAUSE').appendField(L('from'));
  },
  bc_assert() {
    base(this, 'bc_assert');
    this.appendValueInput('TEST').appendField(L('assert'));
    this.appendValueInput('MSG').appendField(',');
  },
  bc_attribute() {
    base(this, 'bc_attribute');
    this.appendValueInput('OBJ');
    this.appendDummyInput('H').appendField('.').appendField(new Blockly.FieldTextInput('attr'), 'ATTR');
  },
  bc_import() {
    base(this, 'bc_import');
    this.appendDummyInput('H').appendField('import').appendField(new Blockly.FieldTextInput('math'), 'NAMES');
  },
  bc_from_import() {
    base(this, 'bc_from_import');
    this.appendDummyInput('H')
      .appendField('from')
      .appendField(new Blockly.FieldTextInput('module'), 'MODULE')
      .appendField('import')
      .appendField(new Blockly.FieldTextInput('name'), 'NAMES');
  },
  bc_ai_prompt() {
    base(this, 'bc_ai_prompt');
    this.appendValueInput('PROMPT').appendField(L('aiPrompt'));
    this.appendDummyInput('CFG')
      .appendField(L('model'))
      .appendField(new Blockly.FieldTextInput(''), 'MODEL')
      .appendField('base_url=')
      .appendField(new Blockly.FieldTextInput('http://127.0.0.1:11434/v1'), 'BASE_URL')
      .appendField(')');
  },
  bc_api_request() {
    base(this, 'bc_api_request');
    this.appendValueInput('URL').appendField(L('apiRequest')).appendField(dropdown('bc_api_request', 'METHOD'), 'METHOD');
    this.appendValueInput('BODY').appendField(L('body'));
  },
};

/** Функция и метод: заголовок с сигнатурой, декораторы — многострочным полем. */
function functionInit(type: 'bc_function' | 'bc_method'): Init {
  return function (this: Blockly.Block) {
    base(this, type);
    this.appendDummyInput('DEC').appendField('@').appendField(new FieldMultiline('', true, L('decorators')), 'DECORATORS');
    this.appendDummyInput('H')
      .appendField(L(type === 'bc_method' ? 'method' : 'function'))
      .appendField(new Blockly.FieldTextInput('f'), 'NAME')
      .appendField('(')
      .appendField(new Blockly.FieldTextInput(''), 'PARAMS')
      .appendField(') ->')
      .appendField(new Blockly.FieldTextInput(''), 'RETURNS');
    this.appendStatementInput('STACK');
    this.setInputsInline(false);
  };
}

/* ------------------------------------------------------- динамические блоки */

const DYNAMIC: Record<string, object> = {
  bc_compare_chain: dynamic(
    'bc_compare_chain',
    { ops: ['LT', 'LT'] },
    (b, s) => {
      const ops = Array.isArray(s.ops) ? (s.ops as string[]) : [];
      b.appendValueInput('A0');
      ops.forEach((op, i) => b.appendValueInput(`A${i + 1}`).appendField(CMP_LABELS[op] ?? '=='));
    },
    (b) => [
      { text: L('menu.add_cmp'), enabled: true, callback: () => mutate(b, { ops: [...((b.bcState.ops as string[]) ?? []), 'LT'] }) },
      {
        text: L('menu.remove_cmp'),
        enabled: ((b.bcState.ops as string[]) ?? []).length > 1,
        callback: () => mutate(b, { ops: ((b.bcState.ops as string[]) ?? []).slice(0, -1) }),
      },
    ],
  ),
  bc_fstring: dynamic(
    'bc_fstring',
    { parts: [{ text: 'x = ' }, { expr: true, conversion: null, format_spec: null }] },
    (b, s) => {
      const parts = Array.isArray(s.parts) ? (s.parts as State[]) : [];
      b.appendDummyInput('H').appendField('f"');
      parts.forEach((p, i) => {
        if (p && typeof p === 'object' && p.expr) {
          const suffix = (p.conversion ? `!${String(p.conversion)}` : '') + (p.format_spec != null ? `:${String(p.format_spec)}` : '');
          const inp = b.appendValueInput(`EXPR${i}`).appendField('{');
          b.appendDummyInput(`C${i}`).appendField(`${suffix}}`);
          void inp;
        } else {
          const text = p && typeof p === 'object' ? String(p.text ?? '') : String(p);
          b.appendDummyInput(`T${i}`).appendField(text.replace(/\n/g, '\\n'));
        }
      });
      b.appendDummyInput('END').appendField('"');
    },
  ),
  bc_dict: dynamic(
    'bc_dict',
    { itemCount: 1 },
    (b, s) => {
      b.appendDummyInput('H').appendField('{');
      for (let i = 0; i < num(s.itemCount); i++) {
        b.appendValueInput(`KEY${i}`).appendField(i ? ',' : '');
        b.appendValueInput(`VALUE${i}`).appendField(':');
      }
      b.appendDummyInput('END').appendField('}');
    },
    countMenu('item', 'itemCount', 0),
  ),
  bc_tuple: dynamic(
    'bc_tuple',
    { itemCount: 2 },
    (b, s) => {
      const bare = !!s.bare;
      b.appendDummyInput('H').appendField(bare ? '' : '(');
      for (let i = 0; i < num(s.itemCount); i++) b.appendValueInput(`ADD${i}`).appendField(i ? ',' : '');
      b.appendDummyInput('END').appendField(bare ? '' : ')');
    },
    countMenu('item', 'itemCount', 0),
  ),
  bc_slice: dynamic('bc_slice', {}, (b, s) => {
    b.appendValueInput('LOWER');
    b.appendValueInput('UPPER').appendField(':');
    b.appendValueInput('STEP').appendField(s.step ? '::' : ':');
  }),
  bc_call: dynamic(
    'bc_call',
    { mode: 'name', args: 1, keywords: [] },
    (b, s) => {
      const mode = s.mode ?? 'name';
      if (mode === 'method') {
        b.appendValueInput('OBJ').appendField(L('call'));
        b.appendDummyInput('H').appendField('.').appendField(new Blockly.FieldTextInput('m'), 'NAME').appendField('(');
      } else if (mode === 'expr') {
        b.appendValueInput('FUNC').appendField(L('call'));
        b.appendDummyInput('H').appendField('(');
      } else {
        b.appendDummyInput('H').appendField(L('call')).appendField(new Blockly.FieldTextInput('f'), 'NAME').appendField('(');
      }
      for (let i = 0; i < num(s.args); i++) b.appendValueInput(`ARG${i}`).appendField(i ? ',' : '');
      const kws = Array.isArray(s.keywords) ? (s.keywords as string[]) : [];
      kws.forEach((k, j) => b.appendValueInput(`KW${j}`).appendField(`${num(s.args) + j ? ', ' : ''}${k}=`));
      b.appendDummyInput('END').appendField(')');
    },
    countMenu('arg', 'args', 0),
  ),
  bc_try_except: dynamic(
    'bc_try_except',
    { handlers: 1, hasElse: false, hasFinally: false },
    (b, s) => {
      b.appendDummyInput('H').appendField(L('try'));
      b.appendStatementInput('BODY');
      for (let i = 0; i < num(s.handlers); i++) {
        b.appendValueInput(`TYPE${i}`).appendField(L('except'));
        b.appendDummyInput(`AS${i}`).appendField(L('as')).appendField(new Blockly.FieldTextInput(''), `NAME${i}`);
        b.appendStatementInput(`HANDLER${i}`);
      }
      if (s.hasElse) b.appendStatementInput('ELSE').appendField(L('else'));
      if (s.hasFinally || !num(s.handlers)) b.appendStatementInput('FINALLY').appendField(L('finally'));
      b.setInputsInline(false);
    },
    (b) => [
      ...countMenu('handler', 'handlers', 0)(b),
      { text: L(b.bcState.hasElse ? 'menu.remove_else' : 'menu.add_else'), enabled: true, callback: () => mutate(b, { hasElse: !b.bcState.hasElse }) },
      { text: L(b.bcState.hasFinally ? 'menu.remove_finally' : 'menu.add_finally'), enabled: true, callback: () => mutate(b, { hasFinally: !b.bcState.hasFinally }) },
    ],
  ),
  bc_class: dynamic(
    'bc_class',
    { bases: 0 },
    (b, s) => {
      b.appendDummyInput('DEC').appendField('@').appendField(new FieldMultiline('', true, L('decorators')), 'DECORATORS');
      b.appendDummyInput('H').appendField(L('class')).appendField(new Blockly.FieldTextInput('C'), 'NAME');
      for (let i = 0; i < num(s.bases); i++) b.appendValueInput(`BASE${i}`).appendField(i ? ',' : '(');
      if (num(s.bases)) b.appendDummyInput('HEND').appendField(')');
      b.appendStatementInput('BODY');
      b.setInputsInline(false);
    },
    countMenu('base', 'bases', 0),
  ),
  bc_raw_python: {
    init(this: BcBlock) {
      base(this, 'bc_raw_python');
      this.bcState = { construct: 'raw', message: '' };
      this.updateShape_();
      this.setInputsInline(false);
      if (this.rendered) (this as unknown as Blockly.BlockSvg).addClass('bc-raw-block');
    },
    updateShape_(this: BcBlock) {
      rebuild(this, () => {
        this.appendDummyInput('H').appendField(`⧉ ${L('raw')} · ${String(this.bcState.construct ?? '')}`);
        this.appendDummyInput('CODEROW').appendField(new FieldMultiline('pass', false), 'CODE');
      });
    },
    saveExtraState(this: BcBlock) {
      return { ...this.bcState };
    },
    loadExtraState(this: BcBlock, state: State) {
      this.bcState = { ...(state ?? {}) };
      this.updateShape_();
    },
  },
};

let defined = false;

/** Зарегистрировать все собственные блоки словаря (один раз). */
export function defineBcBlocks(): void {
  if (defined) return;
  defined = true;
  const defs: Record<string, object> = { ...DYNAMIC };
  for (const [type, init] of Object.entries(SIMPLE)) defs[type] = { init };
  defs.bc_function = { init: functionInit('bc_function') };
  defs.bc_method = { init: functionInit('bc_method') };
  Blockly.common.defineBlocks(defs);
}

export const CUSTOM_TYPES = (): string[] => [...Object.keys(SIMPLE), ...Object.keys(DYNAMIC), 'bc_function', 'bc_method'];
