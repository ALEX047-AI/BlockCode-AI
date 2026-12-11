import { describe, expect, it } from 'vitest';
import { nextTheme, resolveTheme } from './theme';
import { clampStep } from './tour';

describe('тема сайта', () => {
  it('сохранённый выбор важнее системной темы', () => {
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('dark', true)).toBe('dark');
  });
  it('без выбора — системная тема, по умолчанию тёмная', () => {
    expect(resolveTheme(null, true)).toBe('light');
    expect(resolveTheme(null, false)).toBe('dark');
    expect(resolveTheme('мусор', false)).toBe('dark');
  });
  it('переключение', () => {
    expect(nextTheme('dark')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme(undefined)).toBe('light');
  });
});

describe('тур', () => {
  it('номер шага ограничен диапазоном', () => {
    expect(clampStep(-1, 5)).toBe(0);
    expect(clampStep(9, 5)).toBe(4);
    expect(clampStep(2, 5)).toBe(2);
    expect(clampStep(3, 0)).toBe(0);
  });
});
