/**
 * Состояние Block Studio (универсальные блоки): открытый файл, вид, палитра, «как код», свёрнутые блоки.
 * Вид и палитра запоминаются между сеансами; содержимое кода не хранится.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type UbView = 'blocks' | 'split' | 'canvas';

export type CardPos = { x: number; y: number };

interface UbStudioState {
  path: string | null;
  view: UbView;
  palette: boolean;
  asCode: boolean;
  /** Свёрнутые блоки по файлу: путь блока `a.b.c`. */
  collapsed: Record<string, string[]>;
  /** Места карточек на холсте по файлу (проект и файл — в ключе). */
  positions: Record<string, Record<string, CardPos>>;
  setCardPos: (file: string, key: string, pos: CardPos) => void;
  resetCards: (file: string) => void;
  setPath: (path: string | null) => void;
  setView: (view: UbView) => void;
  setPalette: (on: boolean) => void;
  setAsCode: (on: boolean) => void;
  setCollapsed: (file: string, keys: string[]) => void;
}

export const useUbStudio = create<UbStudioState>()(
  persist(
    (set) => ({
      path: null,
      view: 'split',
      palette: true,
      asCode: false,
      collapsed: {},
      positions: {},
      setCardPos: (file, key, pos) => set((s) => ({ positions: { ...s.positions, [file]: { ...s.positions[file], [key]: pos } } })),
      resetCards: (file) => set((s) => {
        const next = { ...s.positions };
        delete next[file];
        return { positions: next };
      }),
      setPath: (path) => set({ path }),
      setView: (view) => set({ view }),
      setPalette: (palette) => set({ palette }),
      setAsCode: (asCode) => set({ asCode }),
      setCollapsed: (file, keys) => set((s) => ({ collapsed: { ...s.collapsed, [file]: keys } })),
    }),
    { name: 'bc.ublocks', partialize: (s) => ({ view: s.view, palette: s.palette, positions: s.positions }) },
  ),
);
