import { afterEach, describe, expect, it } from 'vitest';
import { applyTouchMode, installTouchMode, touchModeFor } from './touchMode';

describe('touchMode', () => {
  afterEach(() => {
    delete document.documentElement.dataset.touch;
  });

  it('определяет режим по брейкпоинтам tokens.json', () => {
    expect(touchModeFor(360)).toBe('mobile');
    expect(touchModeFor(767)).toBe('mobile');
    expect(touchModeFor(768)).toBe('tablet');
    expect(touchModeFor(1023)).toBe('tablet');
    expect(touchModeFor(1024)).toBeNull();
    expect(touchModeFor(1920)).toBeNull();
  });

  it('телефон в альбомной ориентации — мобильный режим', () => {
    expect(touchModeFor(844, 390)).toBe('mobile');
    expect(touchModeFor(932, 430)).toBe('mobile');
    expect(touchModeFor(1024, 768)).toBeNull();
    expect(touchModeFor(1023, 768)).toBe('tablet');
  });

  it('ставит и снимает атрибут data-touch на <html>', () => {
    applyTouchMode(390);
    expect(document.documentElement.dataset.touch).toBe('mobile');
    applyTouchMode(844);
    expect(document.documentElement.dataset.touch).toBe('tablet');
    applyTouchMode(1440);
    expect(document.documentElement.dataset.touch).toBeUndefined();
  });

  it('следит за изменением размера окна', () => {
    const stop = installTouchMode();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    window.dispatchEvent(new Event('resize'));
    expect(document.documentElement.dataset.touch).toBe('mobile');
    stop();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    window.dispatchEvent(new Event('resize'));
    expect(document.documentElement.dataset.touch).toBe('mobile');
  });
});
