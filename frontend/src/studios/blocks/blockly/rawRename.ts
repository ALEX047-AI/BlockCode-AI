import * as Blockly from 'blockly/core';
import { renameInPython } from '../../../sync/renameInRaw';

/**
 * Переименовать переменную в тексте всех код-блоков (`bc_raw_python`) рабочей области.
 * Изменения записываются в ту же группу событий, что и переименование, поэтому отменяются вместе с ним.
 * Возвращает число изменённых блоков.
 */
export function renameInRawBlocks(ws: Blockly.Workspace, oldName: string, newName: string, group: string): number {
  const prevGroup = Blockly.Events.getGroup();
  Blockly.Events.setGroup(group || true);
  let changed = 0;
  try {
    for (const block of ws.getBlocksByType('bc_raw_python', false)) {
      const field = block.getField('CODE');
      if (!field) continue;
      const { code, count } = renameInPython(String(field.getValue() ?? ''), oldName, newName);
      if (count > 0) {
        field.setValue(code);
        changed++;
      }
    }
  } finally {
    Blockly.Events.setGroup(prevGroup || false);
  }
  return changed;
}
