/** Метаданные студий: порядок вкладок, маршруты, горячие клавиши, иконки. */
import { AppWindow, Blocks, Bot, Code, House, Map as MapIcon, Activity } from 'lucide-react';
import type { LucideIcon } from '../ds/Icon';
import type { Projection, StudioId } from '../state/types';

export interface StudioMeta {
  id: StudioId;
  /** Ключ i18n названия. */
  labelKey: string;
  icon: LucideIcon;
  /** Alt+N (для Hub — нет). */
  hotkey: number | null;
  /** Основной раздел (виден в шапке); остальные — в меню «Ещё». */
  primary: boolean;
}

export const STUDIOS: readonly StudioMeta[] = [
  { id: 'hub', primary: false, labelKey: 'studio.hub', icon: House, hotkey: null },
  { id: 'blocks', primary: true, labelKey: 'studio.blocks', icon: Blocks, hotkey: 1 },
  { id: 'code', primary: true, labelKey: 'studio.code', icon: Code, hotkey: 2 },
  { id: 'map', primary: true, labelKey: 'studio.map', icon: MapIcon, hotkey: 3 },
  { id: 'exec', primary: true, labelKey: 'studio.exec', icon: Activity, hotkey: 4 },
  { id: 'agents', primary: false, labelKey: 'studio.agents', icon: Bot, hotkey: 5 },
  { id: 'app', primary: false, labelKey: 'studio.app', icon: AppWindow, hotkey: 6 },
];

export function studioMeta(id: StudioId): StudioMeta {
  return STUDIOS.find((s) => s.id === id) ?? STUDIOS[0];
}

/** Маршрут студии проекта. */
export function studioPath(pid: string, studio: Projection): string {
  return `/p/${encodeURIComponent(pid)}/${studio}`;
}

/** Определить студию и проект по пути. */
export function parseLocation(pathname: string): { studio: StudioId | 'settings' | 'onboarding' | null; pid: string | null } {
  const m = /^\/p\/([^/]+)(?:\/([^/]+))?/.exec(pathname);
  if (m) {
    const pid = decodeURIComponent(m[1]);
    const sub = m[2] ?? null;
    if (sub === 'settings') return { studio: 'settings', pid };
    const s = STUDIOS.find((x) => x.id === sub);
    return { studio: s ? s.id : null, pid };
  }
  if (pathname.startsWith('/settings')) return { studio: 'settings', pid: null };
  if (pathname.startsWith('/onboarding')) return { studio: 'onboarding', pid: null };
  if (pathname === '/' || pathname === '') return { studio: 'hub', pid: null };
  return { studio: null, pid: null };
}
