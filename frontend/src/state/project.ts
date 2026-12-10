/**
 * Стор проекта: активный проект, открытые вкладки, активный файл, курсор, dirty-буферы.
 * Буферы живут только в памяти (содержимое кода не пишется в localStorage).
 */
import { create } from 'zustand';

export interface OpenFile {
  path: string;
  /** Версия файла на сервере, с которой начато редактирование (base_version). */
  baseVersion: string | null;
  /** Несохранённое содержимое; null — буфер совпадает с сервером. */
  buffer: string | null;
  dirty: boolean;
  /** Вкладка «предпросмотра» (курсив, заменяется следующим открытием). */
  preview?: boolean;
}

export interface CursorPos {
  line: number;
  col: number;
}

export interface ProblemCounts {
  errors: number;
  warnings: number;
}

interface ProjectState {
  activeProjectId: string | null;
  projectName: string | null;
  openFiles: OpenFile[];
  activeFile: string | null;
  cursor: CursorPos | null;
  problems: ProblemCounts;

  setActiveProject: (pid: string | null, name?: string | null) => void;
  openFile: (path: string, opts?: { baseVersion?: string | null; preview?: boolean }) => void;
  closeFile: (path: string) => void;
  setActiveFile: (path: string | null) => void;
  setBuffer: (path: string, content: string) => void;
  markSaved: (path: string, version: string) => void;
  renameOpenFile: (from: string, to: string) => void;
  setCursor: (pos: CursorPos | null) => void;
  setProblems: (p: ProblemCounts) => void;
  dirtyFiles: () => OpenFile[];
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  activeProjectId: null,
  projectName: null,
  openFiles: [],
  activeFile: null,
  cursor: null,
  problems: { errors: 0, warnings: 0 },

  setActiveProject: (pid, name = null) => {
    if (pid === get().activeProjectId) {
      if (name && name !== get().projectName) set({ projectName: name });
      return;
    }
    set({
      activeProjectId: pid,
      projectName: name,
      openFiles: [],
      activeFile: null,
      cursor: null,
      problems: { errors: 0, warnings: 0 },
    });
  },
  openFile: (path, opts = {}) =>
    set((s) => {
      const existing = s.openFiles.find((f) => f.path === path);
      if (existing) {
        const openFiles = opts.preview === false && existing.preview
          ? s.openFiles.map((f) => (f.path === path ? { ...f, preview: false } : f))
          : s.openFiles;
        return { openFiles, activeFile: path };
      }
      const file: OpenFile = { path, baseVersion: opts.baseVersion ?? null, buffer: null, dirty: false, preview: opts.preview };
      // Предпросмотр заменяет прежнюю чистую вкладку предпросмотра.
      const base = opts.preview ? s.openFiles.filter((f) => !(f.preview && !f.dirty)) : s.openFiles;
      return { openFiles: [...base, file], activeFile: path };
    }),
  closeFile: (path) =>
    set((s) => {
      const idx = s.openFiles.findIndex((f) => f.path === path);
      if (idx === -1) return s;
      const openFiles = s.openFiles.filter((f) => f.path !== path);
      let activeFile = s.activeFile;
      if (activeFile === path) activeFile = openFiles[Math.min(idx, openFiles.length - 1)]?.path ?? null;
      return { openFiles, activeFile };
    }),
  setActiveFile: (activeFile) => set({ activeFile }),
  setBuffer: (path, content) =>
    set((s) => ({
      openFiles: s.openFiles.map((f) => (f.path === path ? { ...f, buffer: content, dirty: true, preview: false } : f)),
    })),
  markSaved: (path, version) =>
    set((s) => ({
      openFiles: s.openFiles.map((f) => (f.path === path ? { ...f, buffer: null, dirty: false, baseVersion: version } : f)),
    })),
  renameOpenFile: (from, to) =>
    set((s) => ({
      openFiles: s.openFiles.map((f) => (f.path === from ? { ...f, path: to } : f)),
      activeFile: s.activeFile === from ? to : s.activeFile,
    })),
  setCursor: (cursor) => set({ cursor }),
  setProblems: (problems) => set({ problems }),
  dirtyFiles: () => get().openFiles.filter((f) => f.dirty),
}));
