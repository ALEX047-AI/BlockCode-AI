/**
 * Свои блоки пользователя (хранятся в браузере; переносятся между компьютерами пакетом `.bcblocks.json`).
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CustomBlockDef } from './custom';

interface CustomBlocksState {
  defs: CustomBlockDef[];
  add: (def: CustomBlockDef) => void;
  remove: (id: string) => void;
  /** Добавить блоки пакета; блоки с тем же id заменяются. Возвращает число добавленных. */
  importDefs: (defs: CustomBlockDef[]) => number;
}

export const useCustomBlocks = create<CustomBlocksState>()(
  persist(
    (set, get) => ({
      defs: [],
      add: (def) => set((s) => ({ defs: [...s.defs.filter((d) => d.id !== def.id), def] })),
      remove: (id) => set((s) => ({ defs: s.defs.filter((d) => d.id !== id) })),
      importDefs: (defs) => {
        const ids = new Set(defs.map((d) => d.id));
        set({ defs: [...get().defs.filter((d) => !ids.has(d.id)), ...defs] });
        return defs.length;
      },
    }),
    { name: 'bc.ublocks.custom' },
  ),
);
