/** Брейкпоинты из tokens.json и выбор оболочки (RESPONSIVE_SPEC). */
import { BREAKPOINTS, dockModeFor, getBreakpoint, shellFor } from './breakpoints';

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
});
