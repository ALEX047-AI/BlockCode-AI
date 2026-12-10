/**
 * Тема Blockly из токенов дизайн-системы (--b-*, --panel, --fg …). Blockly требует настоящие цвета
 * (он смешивает оттенки), поэтому значения CSS-переменных читаются во время выполнения; при смене темы
 * интерфейса тема пересобирается.
 */
import * as Blockly from 'blockly/core';
import { CATEGORY_TOKEN, VOCABULARY, styleOf } from '../vocabulary';

function token(name: string): string {
  if (typeof document === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

/** Стандартные стили блоков Blockly → токены категорий. */
const STANDARD_STYLES: Record<string, string> = {
  logic_blocks: 'b-logic',
  loop_blocks: 'b-loop',
  math_blocks: 'b-math',
  text_blocks: 'b-io',
  list_blocks: 'b-var',
  variable_blocks: 'b-var',
  variable_dynamic_blocks: 'b-var',
  procedure_blocks: 'b-fn',
  colour_blocks: 'b-math',
  hat_blocks: 'b-fn',
};

let seq = 0;

/** Тема из текущих токенов; null — токены не загружены (тесты без CSS). */
export function buildTheme(): Blockly.Theme | null {
  const probe = token('b-var');
  if (!probe) return null;
  const blockStyles: Record<string, Partial<Blockly.Theme.BlockStyle>> = {};
  const categoryStyles: Record<string, Blockly.Theme.CategoryStyle> = {};
  for (const [name, tk] of Object.entries(STANDARD_STYLES)) blockStyles[name] = { colourPrimary: token(tk) };
  for (const cat of VOCABULARY.categories) {
    const colour = token(CATEGORY_TOKEN[cat] ?? 'b-cls');
    blockStyles[styleOf(cat)] = { colourPrimary: colour };
    categoryStyles[styleOf(cat)] = { colour };
  }
  // Код-блок: нейтральная заливка, пунктирная рамка --warn задаётся CSS (.bc-raw-block).
  blockStyles.bc_raw = { colourPrimary: token('raised'), colourSecondary: token('sunken'), colourTertiary: token('warn') };
  const theme = Blockly.Theme.defineTheme(`bc-${++seq}`, {
    name: `bc-${seq}`,
    base: Blockly.Themes.Classic,
    blockStyles: blockStyles as Record<string, Blockly.Theme.BlockStyle>,
    categoryStyles,
    componentStyles: {
      workspaceBackgroundColour: token('panel'),
      toolboxBackgroundColour: token('sunken'),
      toolboxForegroundColour: token('fg'),
      flyoutBackgroundColour: token('raised'),
      flyoutForegroundColour: token('fg'),
      flyoutOpacity: 0.97,
      scrollbarColour: token('line2'),
      scrollbarOpacity: 0.7,
      insertionMarkerColour: token('acc'),
      insertionMarkerOpacity: 0.4,
      cursorColour: token('acc'),
      selectedGlowColour: token('acc'),
      markerColour: token('acc'),
    },
    fontStyle: { family: token('font-sans') || undefined, size: 11 },
    startHats: false,
  });
  return theme;
}
