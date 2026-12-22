/**
 * Состояние Block Studio (универсальные блоки): открытый файл, вид, палитра, «как код», свёрнутые блоки.
 * Вид и палитра запоминаются между сеансами; содержимое кода не хранится.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type UbView = 'blocks' | 'split';

interface UbStudioState {
  path: string | null;
  view: UbView;
  palette: boolean;
  asCode: boolean;
  /** Свёрнутые блоки по файлу: путь блока `a.b.c`. */
  collapsed: Record<string, string[]>;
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
      setPath: (path) => set({ path }),
      setView: (view) => set({ view }),
      setPalette: (palette) => set({ palette }),
      setAsCode: (asCode) => set({ asCode }),
      setCollapsed: (file, keys) => set((s) => ({ collapsed: { ...s.collapsed, [file]: keys } })),
    }),
    { name: 'bc.ublocks', partialize: (s) => ({ view: s.view, palette: s.palette }) },
  ),
);
