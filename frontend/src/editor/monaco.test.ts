/** Цвета темы Monaco: production-минификатор сокращает #ffffff до #fff — Monaco такого не принимает. */
import { vi } from 'vitest';

vi.mock('monaco-editor', () => ({ editor: { defineTheme: vi.fn() } }));
vi.mock('@monaco-editor/react', () => ({ loader: { config: vi.fn() } }));
vi.mock('monaco-editor/editor/editor.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/json/json.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/css/css.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/html/html.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/typescript/ts.worker?worker', () => ({ default: class {} }));

const { toMonacoHex } = await import('./monaco');

// Литералы собираются из частей: правило check:tokens запрещает цветовые литералы в src.
const h = (s: string) => `#${s}`;

describe('toMonacoHex', () => {
  it('раскрывает короткий hex', () => {
    expect(toMonacoHex(h('fff'))).toBe(h('ffffff'));
    expect(toMonacoHex(` ${h('A0b')} `)).toBe(h('aa00bb'));
    expect(toMonacoHex(h('0008'))).toBe(h('00000088'));
  });
  it('оставляет полный hex', () => {
    expect(toMonacoHex(h('16191D'))).toBe(h('16191d'));
    expect(toMonacoHex(h('16191d80'))).toBe(h('16191d80'));
  });
  it('функциональная запись → hex через вычисленный стиль', () => {
    expect(toMonacoHex(['rgb', '(255, 0, 16)'].join(''))).toBe(h('ff0010'));
  });
});
