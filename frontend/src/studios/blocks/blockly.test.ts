/**
 * Blockly 13 headless: загрузка эталонных рабочих пространств, повторное сохранение и генерация
 * (BC-TC-006 сохранение/восстановление, BC-TC-008 вложенность), словарь и проверка соединений.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Blockly from 'blockly/core';
import { createHeadlessWorkspace } from './blockly/setup';
import { CUSTOM_TYPES } from './blockly/defs';
import { blocksToPython, type WorkspaceJson } from './python/generator';
import { VOCABULARY } from './vocabulary';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const FIX = path.join(ROOT, 'backend/tests/fixtures/blocks');
const PAIRS = readdirSync(FIX).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
const load = (stem: string) => JSON.parse(readFileSync(path.join(FIX, `${stem}.json`), 'utf8')) as WorkspaceJson;

function roundTrip(json: WorkspaceJson): WorkspaceJson {
  const ws = createHeadlessWorkspace();
  Blockly.serialization.workspaces.load(json as object, ws);
  const saved = Blockly.serialization.workspaces.save(ws) as WorkspaceJson;
  ws.dispose();
  return saved;
}

describe('словарь блоков', () => {
  it('снимок совпадает со словарём backend (60 типов, 15 категорий)', () => {
    const backend = JSON.parse(readFileSync(path.join(ROOT, 'backend/blockcode/blocks/vocabulary.json'), 'utf8'));
    expect(VOCABULARY).toEqual(backend);
    expect(VOCABULARY.blocks).toHaveLength(60);
    expect(VOCABULARY.categories).toHaveLength(15);
  });

  it('все 60 типов зарегистрированы в Blockly', () => {
    createHeadlessWorkspace();
    const missing = VOCABULARY.blocks.map((b) => b.type).filter((t) => !Blockly.Blocks[t]);
    expect(missing).toEqual([]);
    expect(CUSTOM_TYPES()).toHaveLength(VOCABULARY.blocks.filter((b) => !b.standard).length);
  });
});

describe('BC-TC-006: сохранение и восстановление workspace в Blockly', () => {
  it.each(PAIRS)('%s: load → save → генерация совпадает с эталоном', (stem) => {
    const json = load(stem);
    const saved = roundTrip(json);
    expect(blocksToPython(saved).code).toBe(readFileSync(path.join(FIX, `${stem}.py`), 'utf8'));
    expect(JSON.parse(JSON.stringify(saved))).toEqual(json); // JSON совпадает с сохранённым backend
    // повторный цикл стабилен (сохранённое состояние восстанавливается без потерь)
    expect(roundTrip(saved)).toEqual(saved);
  });
});

describe('BC-TC-008: вложенность', () => {
  it('класс → метод → цикл → условие → try → цикл (6 уровней) переживает round-trip', () => {
    const code = [
      'class A:',
      '    def m(self, items):',
      '        for x in items:',
      '            if x:',
      '                try:',
      '                    while x > 0:',
      '                        x -= 1',
      '                except ValueError as e:',
      '                    pass',
      '',
    ].join('\n');
    // Рабочее пространство, как его строит py2blocks для такого кода.
    const v = (id: string) => ({ type: 'variables_get', id: `g-${id}`, fields: { VAR: { id } } });
    const json: WorkspaceJson = {
      blocks: {
        languageVersion: 0,
        blocks: [{
          type: 'bc_class', id: 'c', x: 0, y: 0, extraState: { bases: 0 }, fields: { NAME: 'A', DECORATORS: '' },
          inputs: { BODY: { block: {
            type: 'bc_method', id: 'm', fields: { NAME: 'm', PARAMS: 'self, items', RETURNS: '', DECORATORS: '' },
            inputs: { STACK: { block: {
              type: 'controls_forEach', id: 'f', fields: { VAR: { id: 'x' } }, inputs: { LIST: { block: v('items') }, DO: { block: {
                type: 'controls_if', id: 'i', extraState: { elseIfCount: 0, hasElse: false }, inputs: { IF0: { block: v('x') }, DO0: { block: {
                  type: 'bc_try_except', id: 't', extraState: { handlers: 1, hasElse: false, hasFinally: false }, fields: { NAME0: 'e' },
                  inputs: {
                    BODY: { block: {
                      type: 'controls_whileUntil', id: 'w', fields: { MODE: 'WHILE' },
                      inputs: {
                        BOOL: { block: { type: 'logic_compare', id: 'cmp', fields: { OP: 'GT' }, inputs: { A: { block: v('x') }, B: { block: { type: 'math_number', id: 'z', fields: { NUM: 0 } } } } } },
                        DO: { block: { type: 'math_change', id: 'dec', fields: { VAR: { id: 'x' } }, inputs: { DELTA: { block: { type: 'math_number', id: 'one', fields: { NUM: -1 } } } } } },
                      },
                    } },
                    TYPE0: { block: { type: 'bc_name', id: 'VE', fields: { NAME: 'ValueError' } } },
                    HANDLER0: { block: { type: 'bc_pass', id: 'p' } },
                  },
                } } },
              } } },
            } } },
          } } },
        }],
      },
      variables: [{ name: 'items', id: 'items' }, { name: 'x', id: 'x' }],
    };
    const saved = roundTrip(json);
    expect(blocksToPython(saved).code).toBe(code.replace('x -= 1', 'x += -1'));
    const r = blocksToPython(saved);
    const deepest = r.source_map.find((e) => e.block_id === 'dec');
    expect(deepest).toEqual({ block_id: 'dec', line: 7, end_line: 7 });
    expect(r.source_map.find((e) => e.block_id === 'c')).toEqual({ block_id: 'c', line: 1, end_line: 9 });
  });
});

describe('проверка соединений без типов', () => {
  it('строку можно подключить к математическому блоку, инструкцию к значению — нельзя', () => {
    const ws = createHeadlessWorkspace();
    const add = ws.newBlock('math_arithmetic');
    const txt = ws.newBlock('text');
    const pass = ws.newBlock('bc_pass');
    const checker = ws.connectionChecker;
    const a = add.getInput('A')!.connection!;
    expect(checker.canConnect(a, txt.outputConnection!, false)).toBe(true);
    expect(checker.canConnect(a, pass.previousConnection!, false)).toBe(false);
    ws.dispose();
  });

  it('форма из extraState: bc_call (метод, 2 аргумента, keyword) сохраняется без изменений', () => {
    const json: WorkspaceJson = {
      blocks: { languageVersion: 0, blocks: [{
        type: 'bc_expr_statement', id: 's', x: 0, y: 0, inputs: { VALUE: { block: {
          type: 'bc_call', id: 'c', extraState: { mode: 'method', args: 1, keywords: ['sep'] }, fields: { NAME: 'join' },
          inputs: { OBJ: { block: { type: 'bc_name', id: 'o', fields: { NAME: 'os' } } }, ARG0: { block: { type: 'text', id: 'a', fields: { TEXT: 'x' } } }, KW0: { block: { type: 'text', id: 'k', fields: { TEXT: ',' } } } },
        } } },
      }] },
    };
    const saved = roundTrip(json);
    expect(blocksToPython(saved).code).toBe('os.join("x", sep=",")\n');
    const call = (saved.blocks as { blocks: { inputs: { VALUE: { block: Record<string, unknown> } } }[] }).blocks[0].inputs.VALUE.block;
    expect(call.extraState).toEqual({ mode: 'method', args: 1, keywords: ['sep'] });
  });
});
