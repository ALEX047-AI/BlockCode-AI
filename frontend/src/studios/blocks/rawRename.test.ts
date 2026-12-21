/** Дефект U1: переименование переменной в блоках меняет и текст код-блоков, отменяется одним шагом. */
import * as Blockly from 'blockly/core';
import { createHeadlessWorkspace } from './blockly/setup';
import { renameInRawBlocks } from './blockly/rawRename';

const flush = () => new Promise((r) => setTimeout(r, 20));

describe('renameInRawBlocks', () => {
  it('переименовывает имя в код-блоке и отменяется вместе с переименованием', async () => {
    const ws = createHeadlessWorkspace();
    const v = ws.getVariableMap().createVariable('a', '', 'var_a');
    const raw = ws.newBlock('bc_raw_python');
    raw.setFieldValue("a = a + 1  # a\nprint('a', a)", 'CODE');
    await flush();
    ws.clearUndo();

    Blockly.Events.setGroup(true);
    const group = Blockly.Events.getGroup();
    ws.getVariableMap().renameVariable(v, 'total');
    Blockly.Events.setGroup(false);
    expect(renameInRawBlocks(ws, 'a', 'total', group)).toBe(1);
    expect(raw.getFieldValue('CODE')).toBe("total = total + 1  # a\nprint('a', total)");
    await flush();

    ws.undo(false);
    await flush();
    expect(ws.getVariableMap().getVariableById('var_a')?.getName()).toBe('a');
    expect(raw.getFieldValue('CODE')).toBe("a = a + 1  # a\nprint('a', a)");
    ws.dispose();
  });

  it('код-блоки без этого имени не меняются', () => {
    const ws = createHeadlessWorkspace();
    const raw = ws.newBlock('bc_raw_python');
    raw.setFieldValue('b = 1', 'CODE');
    expect(renameInRawBlocks(ws, 'a', 'z', '')).toBe(0);
    expect(raw.getFieldValue('CODE')).toBe('b = 1');
    ws.dispose();
  });
});
