/** Брейкпоинты из tokens.json: wide ≥1440, desktop 1280–1439, compact 1024–1279, tablet 768–1023, mobile <768. */
import { useEffect, useState } from 'react';
import tokens from '../ds/tokens.json';

export type Breakpoint = 'mobile' | 'tablet' | 'compact' | 'desktop' | 'wide';

export const BREAKPOINTS: Record<Breakpoint, number> = {
  mobile: tokens.breakpoints.mobile,
  tablet: tokens.breakpoints.tablet,
  compact: tokens.breakpoints.compact,
  desktop: tokens.breakpoints.desktop,
  wide: tokens.breakpoints.wide,
};

const ORDER: Breakpoint[] = ['wide', 'desktop', 'compact', 'tablet', 'mobile'];

export function getBreakpoint(width: number): Breakpoint {
  for (const bp of ORDER) if (width >= BREAKPOINTS[bp]) return bp;
  return 'mobile';
}

/**
 * Высота окна, ниже которой окно уже 1024 считается телефоном в альбомной ориентации (740×360, 844×390,
 * 932×430): трём панелям планшета там не хватает высоты, поэтому выбирается Mobile Workspace.
 * Планшеты в альбомной ориентации имеют высоту от 768.
 */
export const PHONE_LANDSCAPE_MAX_HEIGHT = 500;

/** Брейкпоинт окна с учётом альбомной ориентации телефона. */
export function getViewportBreakpoint(width: number, height: number): Breakpoint {
  const bp = getBreakpoint(width);
  if (bp === 'tablet' && height < PHONE_LANDSCAPE_MAX_HEIGHT) return 'mobile';
  return bp;
}

export type ShellKind = 'desktop' | 'tablet' | 'mobile';

export function shellFor(bp: Breakpoint): ShellKind {
  if (bp === 'mobile') return 'mobile';
  if (bp === 'tablet') return 'tablet';
  return 'desktop';
}

/** Режим дока на десктопе: compact — правая панель поверх, дерево свёрнуто. */
export function dockModeFor(bp: Breakpoint): 'full' | 'compact' {
  return bp === 'compact' ? 'compact' : 'full';
}

function current(): Breakpoint {
  if (typeof window === 'undefined') return 'wide';
  return getViewportBreakpoint(window.innerWidth, window.innerHeight);
}

/** В фокусе текстовое поле (значит, на сенсорном устройстве открыта виртуальная клавиатура). */
export function isEditingText(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|color|file|submit|reset|image)$/i.test((el as HTMLInputElement).type);
}

/**
 * Изменение только высоты окна при фокусе в текстовом поле — это виртуальная клавиатура (Android уменьшает
 * окно), а не поворот: раскладку в этом случае не перестраиваем, иначе поле теряет фокус и клавиатура закрывается.
 */
export function isKeyboardResize(prevWidth: number, width: number): boolean {
  return prevWidth === width && isEditingText();
}

/** Текущий брейкпоинт (обновляется при изменении размера окна). */
export function useBreakpoint(): Breakpoint {
  const [bp, setBp] = useState<Breakpoint>(() => current());
  useEffect(() => {
    let frame = 0;
    let lastWidth = window.innerWidth;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const keyboard = isKeyboardResize(lastWidth, window.innerWidth);
        lastWidth = window.innerWidth;
        if (!keyboard) setBp(current());
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return bp;
}
