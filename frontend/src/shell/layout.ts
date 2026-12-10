/**
 * Сохранение компоновки дока по студиям (BC-TC-073).
 * Компоновка хранится в UI-сторе (localStorage + /api/v2/settings.layout).
 */
import { useUiStore, type LayoutJson } from '../state/ui';
import type { StudioId } from '../state/types';

export function loadLayout(studio: StudioId): LayoutJson | null {
  return useUiStore.getState().layouts[studio] ?? null;
}

export function saveLayout(studio: StudioId, layout: LayoutJson): void {
  useUiStore.getState().setLayout(studio, layout);
}

export function clearLayout(studio: StudioId): void {
  useUiStore.getState().setLayout(studio, null);
}

export function resetAllLayouts(): void {
  useUiStore.getState().resetLayouts();
}

/** id панелей, упомянутых в сериализованной компоновке dockview. */
export function layoutPanelIds(layout: LayoutJson): string[] {
  const panels = layout.panels;
  if (!panels || typeof panels !== 'object') return [];
  return Object.keys(panels as Record<string, unknown>);
}

/**
 * Совместима ли сохранённая компоновка с известными панелями: все панели существуют
 * и есть центральная. Иначе строится компоновка по умолчанию.
 */
export function isLayoutCompatible(layout: LayoutJson | null, knownIds: Iterable<string>, centerId: string): boolean {
  if (!layout || typeof layout !== 'object' || !('grid' in layout)) return false;
  const ids = layoutPanelIds(layout);
  if (!ids.includes(centerId)) return false;
  const known = new Set(knownIds);
  return ids.every((id) => known.has(id));
}
