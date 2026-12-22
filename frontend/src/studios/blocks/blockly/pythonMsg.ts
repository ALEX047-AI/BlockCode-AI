/**
 * Подписи блоков в синтаксисе Python (переработка интерфейса 2026-12, этап 1).
 *
 * Блоки читаются как строки кода: `def`, `for … in …:`, `while`, `print(…)`, `True`, `None`, операторы
 * `==`, `!=`, `<=`, `*`, `/`, `**`. Это одинаково для ru и en: синтаксис Python не переводится, а пояснения
 * на языке интерфейса остаются в подсказках. Вызывается после Blockly.setLocale.
 */
import * as Blockly from 'blockly/core';

/** Подписи стандартных блоков Blockly (Blockly.Msg). */
export const PYTHON_MSG: Record<string, string> = {
  VARIABLES_SET: '%1 = %2',
  MATH_CHANGE_TITLE: '%1 += %2',
  LOGIC_BOOLEAN_TRUE: 'True',
  LOGIC_BOOLEAN_FALSE: 'False',
  LOGIC_NULL: 'None',
  LOGIC_NEGATE_TITLE: 'not %1',
  LOGIC_OPERATION_AND: 'and',
  LOGIC_OPERATION_OR: 'or',
  LOGIC_TERNARY_CONDITION: 'if',
  LOGIC_TERNARY_IF_TRUE: 'then',
  LOGIC_TERNARY_IF_FALSE: 'else',
  MATH_ADDITION_SYMBOL: '+',
  MATH_SUBTRACTION_SYMBOL: '-',
  MATH_MULTIPLICATION_SYMBOL: '*',
  MATH_DIVISION_SYMBOL: '/',
  MATH_POWER_SYMBOL: '**',
  MATH_MODULO_TITLE: '%1 %% %2',
  MATH_SINGLE_OP_ROOT: 'math.sqrt',
  MATH_SINGLE_OP_ABSOLUTE: 'abs',
  TEXT_PRINT_TITLE: 'print( %1 )',
  TEXT_JOIN_TITLE_CREATEWITH: 'str +',
  LISTS_CREATE_WITH_INPUT_WITH: 'list',
  CONTROLS_WHILEUNTIL_OPERATOR_WHILE: 'while',
  CONTROLS_WHILEUNTIL_OPERATOR_UNTIL: 'while not',
  CONTROLS_REPEAT_INPUT_DO: '',
  CONTROLS_WHILEUNTIL_INPUT_DO: '',
  CONTROLS_FOR_INPUT_DO: '',
  CONTROLS_FOR_TITLE: 'for %1 in range( %2 , %3 , %4 )',
  CONTROLS_FOREACH_TITLE: 'for %1 in %2',
  CONTROLS_FLOW_STATEMENTS_OPERATOR_BREAK: 'break',
  CONTROLS_FLOW_STATEMENTS_OPERATOR_CONTINUE: 'continue',
  CONTROLS_IF_MSG_IF: 'if',
  CONTROLS_IF_MSG_ELSEIF: 'elif',
  CONTROLS_IF_MSG_ELSE: 'else',
  CONTROLS_IF_MSG_THEN: '',
  PROCEDURES_DEFNORETURN_TITLE: 'def',
  PROCEDURES_DEFRETURN_TITLE: 'def',
  PROCEDURES_DEFRETURN_RETURN: 'return',
  PROCEDURES_BEFORE_PARAMS: 'args:',
  PROCEDURES_CALL_BEFORE_PARAMS: 'args:',
  // Комментарий по умолчанию у новой функции попадал в код при импорте («# Опишите эту функцию…»).
  PROCEDURES_DEFNORETURN_COMMENT: '',
  PROCEDURES_DEFRETURN_COMMENT: '',
};

/** Операторы сравнения logic_compare: в Blockly они заданы символами =, ≠, ≤, ≥ прямо в определении блока. */
const COMPARE_OPTIONS: [string, string][] = [
  ['==', 'EQ'], ['!=', 'NEQ'], ['<', 'LT'], ['<=', 'LTE'], ['>', 'GT'], ['>=', 'GTE'],
];

/** Ключевые слова и встроенные имена Python: такие подписи окрашиваются как в редакторе кода. */
export const PY_KEYWORDS = new Set([
  'def', 'class', 'for', 'in', 'while', 'not', 'if', 'elif', 'else', 'then', 'try', 'except', 'finally', 'return',
  'import', 'from', 'as', 'raise', 'assert', 'pass', 'break', 'continue', 'and', 'or', 'is', 'lambda', 'with',
  'yield', 'global', 'nonlocal', 'del', 'True', 'False', 'None',
]);

/** Класс подписи: ключевое слово, знак препинания или null (обычный текст). */
export function labelClass(text: string): string | null {
  const t = text.trim().replace(/:$/, '');
  if (!t) return null;
  const words = t.split(/\s+/);
  if (words.every((w) => PY_KEYWORDS.has(w))) return 'bc-kw';
  if (/^[()[\]{},.:=+\-*/%<>!@"#|&^~→ ]+$/.test(t)) return 'bc-punct';
  return null;
}

let patched = false;

/** Подписи стандартных блоков и окраска подписей; идемпотентно для определений, Msg — при каждом вызове. */
export function applyPythonLabels(): void {
  Object.assign(Blockly.Msg, PYTHON_MSG);
  if (patched) return;
  patched = true;

  // Окраска подписей: класс добавляется к тексту поля при создании его отображения.
  const proto = Blockly.FieldLabel.prototype as unknown as { initView: () => void; getText: () => string; textElement_: SVGTextElement | null };
  const initView = proto.initView;
  proto.initView = function (this: typeof proto) {
    initView.call(this);
    const cls = labelClass(this.getText());
    if (cls && this.textElement_) this.textElement_.classList.add(cls);
  };

  // logic_compare: заменить символы операторов на Python, сохранив выбранное значение.
  const def = Blockly.Blocks['logic_compare'] as { init: (this: Blockly.Block) => void } | undefined;
  if (def) {
    const init = def.init;
    def.init = function (this: Blockly.Block) {
      init.call(this);
      const old = this.getField('OP');
      const input = old?.getParentInput();
      if (!old || !input) return;
      const value = old.getValue() as string;
      const index = input.fieldRow.indexOf(old);
      input.removeField('OP');
      const field = new Blockly.FieldDropdown(COMPARE_OPTIONS);
      input.insertFieldAt(Math.max(0, index), field, 'OP');
      field.setValue(value);
    };
  }

  // Текстовый литерал: кавычки как в коде вместо картинок-«ёлочек».
  try {
    Blockly.Extensions.unregister('text_quotes');
  } catch {
    /* расширение могло быть не зарегистрировано */
  }
  Blockly.Extensions.register('text_quotes', function (this: Blockly.Block) {
    for (const input of this.inputList) {
      for (const field of input.fieldRow) {
        if (field.name === 'TEXT') {
          const index = input.fieldRow.indexOf(field);
          input.insertFieldAt(index, new Blockly.FieldLabel('"', 'bc-str'));
          input.insertFieldAt(index + 2, new Blockly.FieldLabel('"', 'bc-str'));
          return;
        }
      }
    }
  });
}
