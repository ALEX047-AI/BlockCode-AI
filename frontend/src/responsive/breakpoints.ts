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

function currentWidth(): number {
  return typeof window === 'undefined' ? BREAKPOINTS.wide : window.innerWidth;
}

/** Текущий брейкпоинт (обновляется при изменении размера окна). */
export function useBreakpoint(): Breakpoint {
  const [bp, setBp] = useState<Breakpoint>(() => getBreakpoint(currentWidth()));
  useEffect(() => {
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBp(getBreakpoint(currentWidth())));
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return bp;
}
