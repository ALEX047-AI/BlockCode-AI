/**
 * Сенсорный режим на <html data-touch="mobile|tablet"> по ширине окна (брейкпоинты tokens.json).
 * Атрибут ставится для всего приложения, а не только внутри оболочек: страницы онбординга, входа и
 * регистрации рисуются вне оболочки, но на телефоне и планшете им тоже нужны цели касания ≥ 40 px.
 */
import { getViewportBreakpoint, isKeyboardResize, shellFor } from './breakpoints';

export type TouchMode = 'mobile' | 'tablet';

export function touchModeFor(width: number, height: number = 768): TouchMode | null {
  const shell = shellFor(getViewportBreakpoint(width, height));
  return shell === 'desktop' ? null : shell;
}

/** Применить режим для текущей ширины окна. */
export function applyTouchMode(width: number = window.innerWidth, height: number = window.innerHeight): void {
  const root = document.documentElement;
  const mode = touchModeFor(width, height);
  if (mode) root.dataset.touch = mode;
  else delete root.dataset.touch;
}

/** Установить атрибут и следить за изменением размера окна. Возвращает функцию отписки. */
export function installTouchMode(): () => void {
  applyTouchMode();
  let lastWidth = window.innerWidth;
  const onResize = () => {
    const keyboard = isKeyboardResize(lastWidth, window.innerWidth);
    lastWidth = window.innerWidth;
    if (!keyboard) applyTouchMode();
  };
  window.addEventListener('resize', onResize);
  return () => window.removeEventListener('resize', onResize);
}
