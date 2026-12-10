/**
 * Реестр панелей дока. Студии регистрируют панели для левой/правой/нижней областей;
 * центр — это содержимое маршрута студии.
 *
 *   registerDockPanel({ id: 'code.outline', region: 'left', title: 'Структура', studios: ['code'], component: Outline })
 *   registerBottomTab({ id: 'exec.trace', title: 'Execution Trace', component: TracePanel })
 */
import { useMemo, type ComponentType } from 'react';
import { create } from 'zustand';
import type { LucideIcon } from '../ds/Icon';
import type { DockRegion, Projection } from '../state/types';

export type SideRegion = Exclude<DockRegion, 'center'>;

export interface DockPanelProps {
  pid: string;
  studio: Projection;
}

export interface DockPanelDef {
  /** Уникальный id (он же id панели в dockview и ключ сохранённой компоновки). */
  id: string;
  region: SideRegion;
  /** Готовый текст или ключ i18n при titleKey=true. */
  title: string;
  titleKey?: boolean;
  icon?: LucideIcon;
  /** Студии, в которых панель есть по умолчанию; 'all' — во всех. */
  studios: Projection[] | 'all';
  component: ComponentType<DockPanelProps>;
  /** Порядок внутри области (меньше — левее). */
  order?: number;
}

interface DockRegistryState {
  panels: Record<string, DockPanelDef>;
  version: number;
}

export const useDockRegistry = create<DockRegistryState>(() => ({ panels: {}, version: 0 }));

/** Зарегистрировать панель (повторная регистрация с тем же id заменяет прежнюю). */
export function registerDockPanel(def: DockPanelDef): () => void {
  useDockRegistry.setState((s) => ({ panels: { ...s.panels, [def.id]: def }, version: s.version + 1 }));
  return () => {
    if (useDockRegistry.getState().panels[def.id] !== def) return;
    useDockRegistry.setState((s) => {
      const panels = { ...s.panels };
      delete panels[def.id];
      return { panels, version: s.version + 1 };
    });
  };
}

/** Вкладка нижней панели (Консоль приложения, Output, Problems, Trace, Variables, Logs и т. п.). */
export function registerBottomTab(def: Omit<DockPanelDef, 'region' | 'studios'> & { studios?: DockPanelDef['studios'] }): () => void {
  return registerDockPanel({ ...def, region: 'bottom', studios: def.studios ?? 'all' });
}

export function getDockPanel(id: string): DockPanelDef | undefined {
  return useDockRegistry.getState().panels[id];
}

export function panelsFor(studio: Projection, region: SideRegion, all: Record<string, DockPanelDef> = useDockRegistry.getState().panels): DockPanelDef[] {
  return Object.values(all)
    .filter((p) => p.region === region && (p.studios === 'all' || p.studios.includes(studio)))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
}

export function useDockPanels(studio: Projection, region: SideRegion): DockPanelDef[] {
  const panels = useDockRegistry((s) => s.panels);
  return useMemo(() => panelsFor(studio, region, panels), [panels, studio, region]);
}

/** id центральной панели в компоновке. */
export const CENTER_PANEL_ID = 'center';
