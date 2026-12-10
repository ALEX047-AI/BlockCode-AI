/**
 * Selection bus: выбранная сущность UPG и студия-источник выбора.
 * Студии публикуют выбор (select) и подписываются на него (useSelection / subscribeSelection).
 */
import { create } from 'zustand';
import type { StudioId } from '../state/types';

export interface UpgSelection {
  entityId: string;
  source: StudioId | 'palette' | 'shell';
  at: number;
}

interface SelectionState {
  current: UpgSelection | null;
  select: (entityId: string | null, source: UpgSelection['source']) => void;
}

export const useSelectionStore = create<SelectionState>((set, get) => ({
  current: null,
  select: (entityId, source) => {
    const prev = get().current;
    if (entityId === null) {
      if (prev !== null) set({ current: null });
      return;
    }
    if (prev && prev.entityId === entityId && prev.source === source) return;
    set({ current: { entityId, source, at: Date.now() } });
  },
}));

/** Опубликовать выбор (null — снять). */
export function selectEntity(entityId: string | null, source: UpgSelection['source']): void {
  useSelectionStore.getState().select(entityId, source);
}

export function getSelection(): UpgSelection | null {
  return useSelectionStore.getState().current;
}

/** Подписка вне React; возвращает функцию отписки. */
export function subscribeSelection(listener: (sel: UpgSelection | null, prev: UpgSelection | null) => void): () => void {
  return useSelectionStore.subscribe((s, p) => {
    if (s.current !== p.current) listener(s.current, p.current);
  });
}

/** Текущая выбранная сущность (React-хук). */
export function useSelection(): UpgSelection | null {
  return useSelectionStore((s) => s.current);
}
