/**
 * Состояние согласования по файлам (общее для Code Studio и Block Studio): последний ответ check,
 * ✎-строки для декораций редактора и признак приостановленной генерации.
 */
import { create } from 'zustand';
import type { SyncState } from './api';

export interface FileSyncInfo {
  state: SyncState;
  manualEditLines: number[];
  generationSuspended: boolean;
  /** Когда получено состояние (для «изменено вручную в …»). */
  at: number;
  /** Есть ли у файла сохранённые блоки. */
  hasBlocks: boolean;
}

interface SyncStoreState {
  files: Record<string, FileSyncInfo>;
  set: (path: string, info: FileSyncInfo) => void;
  clear: (path: string) => void;
}

export const useSyncStore = create<SyncStoreState>((set) => ({
  files: {},
  set: (path, info) => set((s) => ({ files: { ...s.files, [path]: info } })),
  clear: (path) =>
    set((s) => {
      const files = { ...s.files };
      delete files[path];
      return { files };
    }),
}));
