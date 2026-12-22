/**
 * Подготовка Blockly 13: стандартные блоки, собственные bc_*, поле многострочного текста, проверка
 * соединений без типов, локаль (ru/en) и семантика range у controls_for.
 */
import * as Blockly from 'blockly/core';
import * as libraryBlocks from 'blockly/blocks';
import * as Ru from 'blockly/msg/ru';
import * as En from 'blockly/msg/en';
import { i18n } from '../../../i18n';
import { registerBlocksI18n } from '../i18n';
import { registerFields } from './fields';
import { registerChecker, BC_CHECKER } from './checker';
import { defineBcBlocks } from './defs';
import { applyPythonLabels } from './pythonMsg';
import { registerFlatRenderer } from './renderer';

let lastLocale: string | null = null;

/** Блоки, внутри которых break/continue допустимы (дополняем стандартный список Blockly). */
function extendLoopTypes(): void {
  const loops = (libraryBlocks as unknown as { loops?: { loopTypes?: Set<string> } }).loops;
  loops?.loopTypes?.add('bc_for');
}

function applyLocale(lang: string): void {
  if (lastLocale === lang) return;
  lastLocale = lang;
  Blockly.setLocale((lang === 'en' ? En : Ru) as unknown as Record<string, string>);
  // controls_for генерирует range(FROM, TO[, BY]) — верхняя граница не включается (семантика Python).
  // Подписи блоков — синтаксис Python (pythonMsg.ts); пояснения на языке интерфейса — в подсказках.
  applyPythonLabels();
  Blockly.Msg.CONTROLS_FOR_TITLE = i18n.t('bcBlocks:b.forRange');
  Blockly.Msg.CONTROLS_FOR_TOOLTIP = i18n.t('bcBlocks:b.forRangeTooltip');
}

export function ensureBlockly(): typeof Blockly {
  registerBlocksI18n();
  registerFields();
  registerChecker();
  registerFlatRenderer();
  extendLoopTypes();
  defineBcBlocks();
  applyLocale(i18n.language === 'en' ? 'en' : 'ru');
  return Blockly;
}

/** Headless-пространство (тесты, импорт без отрисовки) с той же проверкой соединений. */
export function createHeadlessWorkspace(): Blockly.Workspace {
  ensureBlockly();
  return new Blockly.Workspace(new Blockly.Options({ plugins: { connectionChecker: BC_CHECKER } } as Blockly.BlocklyOptions));
}

export { BC_CHECKER };
