/** Брейкпоинты из tokens.json и выбор оболочки (RESPONSIVE_SPEC). */
import { BREAKPOINTS, dockModeFor, getBreakpoint, getViewportBreakpoint, shellFor } from './breakpoints';

describe('брейкпоинты', () => {
  it('границы: mobile <768, tablet 768–1023, compact 1024–1279, desktop 1280–1439, wide ≥1440', () => {
    expect(BREAKPOINTS.tablet).toBe(768);
    expect(BREAKPOINTS.wide).toBe(1440);
    expect(getBreakpoint(375)).toBe('mobile');
    expect(getBreakpoint(767)).toBe('mobile');
    expect(getBreakpoint(768)).toBe('tablet');
    expect(getBreakpoint(1023)).toBe('tablet');
    expect(getBreakpoint(1024)).toBe('compact');
    expect(getBreakpoint(1279)).toBe('compact');
    expect(getBreakpoint(1280)).toBe('desktop');
    expect(getBreakpoint(1439)).toBe('desktop');
    expect(getBreakpoint(1440)).toBe('wide');
  });

  it('оболочка и режим дока по брейкпоинту', () => {
    expect(shellFor('mobile')).toBe('mobile');
    expect(shellFor('tablet')).toBe('tablet');
    expect(shellFor('compact')).toBe('desktop');
    expect(shellFor('wide')).toBe('desktop');
    expect(dockModeFor('compact')).toBe('compact');
    expect(dockModeFor('desktop')).toBe('full');
  });

  it('телефон в альбомной ориентации получает мобильную оболочку', () => {
    expect(getViewportBreakpoint(844, 390)).toBe('mobile');
    expect(getViewportBreakpoint(740, 360)).toBe('mobile');
    expect(getViewportBreakpoint(932, 430)).toBe('mobile');
    expect(getViewportBreakpoint(768, 1024)).toBe('tablet');
    expect(getViewportBreakpoint(1023, 768)).toBe('tablet');
    expect(getViewportBreakpoint(1280, 400)).toBe('desktop');
  });
});

describe('виртуальная клавиатура', () => {
  it('изменение только высоты при фокусе в поле ввода — клавиатура, а не поворот', async () => {
    const { isKeyboardResize } = await import('./breakpoints');
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    expect(isKeyboardResize(768, 768)).toBe(true);
    expect(isKeyboardResize(768, 1024)).toBe(false);
    input.type = 'checkbox';
    expect(isKeyboardResize(768, 768)).toBe(false);
    input.remove();
    expect(isKeyboardResize(768, 768)).toBe(false);
  });
});
