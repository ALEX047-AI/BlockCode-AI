/**
 * Состояние Code Studio вне общего стора проекта: группы редактора (разделение Ctrl+\), пустые папки,
 * отложенный переход к строке, диалоги конфликта/истории, peek-карточка F12.
 * Вкладки группы A — это `useProjectStore.openFiles` (общие с остальной IDE); группа B — подмножество путей.
 */
import { create } from 'zustand';
import type { FileContent, UPGNode } from '../../api/types';

export type GroupId = 'A' | 'B';

export interface PendingReveal {
  path: string;
  line: number;
  endLine?: number;
  column?: number;
  /** Подсветить строки на 2 с (переход из другой проекции). */
  flash?: boolean;
  seq: number;
}

export interface ConflictInfo {
  path: string;
  mine: string;
  theirs: FileContent;
}

export interface PeekInfo {
  node: UPGNode;
  x: number;
  y: number;
  preview: string;
}

interface CodeStudioState {
  split: boolean;
  focused: GroupId;
  groupB: { files: string[]; active: string | null };
  virtualDirs: string[];
  pending: PendingReveal | null;
  conflict: ConflictInfo | null;
  historyFor: string | null;
  peek: PeekInfo | null;
  /** Последняя позиция курсора по файлам (для «Показать в…» и outline). */
  cursorLine: Record<string, number>;

  setSplit: (on: boolean, path?: string | null) => void;
  focus: (g: GroupId) => void;
  openInB: (path: string) => void;
  closeInB: (path: string) => void;
  setActiveB: (path: string | null) => void;
  renameEverywhere: (from: string, to: string) => void;
  dropPath: (path: string) => void;
  setVirtualDirs: (dirs: string[]) => void;
  revealLine: (r: Omit<PendingReveal, 'seq'>) => void;
  consumePending: (seq: number) => void;
  setConflict: (c: ConflictInfo | null) => void;
  setHistoryFor: (p: string | null) => void;
  setPeek: (p: PeekInfo | null) => void;
  setCursorLine: (path: string, line: number) => void;
}

let seq = 0;

export const useCodeStudio = create<CodeStudioState>((set) => ({
  split: false,
  focused: 'A',
  groupB: { files: [], active: null },
  virtualDirs: [],
  pending: null,
  conflict: null,
  historyFor: null,
  peek: null,
  cursorLine: {},

  setSplit: (on, path) =>
    set((s) => {
      if (!on) return { split: false, focused: 'A', groupB: { files: [], active: null } };
      const files = path ? [...new Set([...s.groupB.files, path])] : s.groupB.files;
      return { split: true, focused: 'B', groupB: { files, active: path ?? s.groupB.active } };
    }),
  focus: (focused) => set({ focused }),
  openInB: (path) =>
    set((s) => ({ split: true, groupB: { files: s.groupB.files.includes(path) ? s.groupB.files : [...s.groupB.files, path], active: path } })),
  closeInB: (path) =>
    set((s) => {
      const idx = s.groupB.files.indexOf(path);
      const files = s.groupB.files.filter((f) => f !== path);
      const active = s.groupB.active === path ? files[Math.min(Math.max(idx, 0), files.length - 1)] ?? null : s.groupB.active;
      if (!files.length) return { split: false, focused: 'A', groupB: { files: [], active: null } };
      return { groupB: { files, active } };
    }),
  setActiveB: (active) => set((s) => ({ groupB: { ...s.groupB, active } })),
  renameEverywhere: (from, to) =>
    set((s) => ({
      groupB: { files: s.groupB.files.map((f) => (f === from ? to : f)), active: s.groupB.active === from ? to : s.groupB.active },
    })),
  dropPath: (path) =>
    set((s) => {
      const files = s.groupB.files.filter((f) => f !== path);
      return files.length || !s.split
        ? { groupB: { files, active: s.groupB.active === path ? files[0] ?? null : s.groupB.active } }
        : { split: false, focused: 'A', groupB: { files: [], active: null } };
    }),
  setVirtualDirs: (virtualDirs) => set({ virtualDirs }),
  revealLine: (r) => set({ pending: { ...r, seq: ++seq } }),
  consumePending: (s) => set((st) => (st.pending?.seq === s ? { pending: null } : st)),
  setConflict: (conflict) => set({ conflict }),
  setHistoryFor: (historyFor) => set({ historyFor }),
  setPeek: (peek) => set({ peek }),
  setCursorLine: (path, line) => set((s) => (s.cursorLine[path] === line ? s : { cursorLine: { ...s.cursorLine, [path]: line } })),
}));
