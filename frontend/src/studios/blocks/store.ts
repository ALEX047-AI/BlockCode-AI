/**
 * Состояние Block Studio для панелей дока (инспектор блока) и для обработчиков контекстного меню Blockly.
 */
import { create } from 'zustand';

export interface SelectedBlock {
  id: string;
  type: string;
  path: string;
  /** Строки сгенерированного Python. */
  line: number | null;
  endLine: number | null;
  /** Узел анализатора (Function/Method/Class/Variable) из карты строк импорта. */
  upgId: string | null;
  /** Узел Block в UPG: block:<pid>:<path>::<block_id>. */
  blockNodeId: string;
  comment: string | null;
  disabled: boolean;
}

interface BlocksStudioState {
  path: string | null;
  selected: SelectedBlock | null;
  setPath: (p: string | null) => void;
  setSelected: (s: SelectedBlock | null) => void;
}

export const useBlocksStudio = create<BlocksStudioState>((set) => ({
  path: null,
  selected: null,
  setPath: (path) => set({ path, selected: null }),
  setSelected: (selected) => set({ selected }),
}));

export function blockNodeId(pid: string, path: string, blockId: string): string {
  return `block:${pid}:${path}::${blockId}`;
}

/** Разобрать id узла Block UPG. */
export function parseBlockNodeId(id: string): { pid: string; path: string; blockId: string } | null {
  if (!id.startsWith('block:')) return null;
  const rest = id.slice(6);
  const c = rest.indexOf(':');
  const sep = rest.lastIndexOf('::');
  if (c === -1 || sep === -1 || sep <= c) return null;
  return { pid: rest.slice(0, c), path: rest.slice(c + 1, sep), blockId: rest.slice(sep + 2) };
}

/** Обработчики пунктов контекстного меню блока (их задаёт смонтированная студия). */
export interface BlockMenuHandlers {
  showInPython: (blockId: string) => void;
  showIn: (blockId: string, projection: 'code' | 'map' | 'exec') => void;
  explain: (blockId: string) => void;
}

let handlers: BlockMenuHandlers | null = null;
export function setBlockMenuHandlers(h: BlockMenuHandlers | null): void {
  handlers = h;
}
export function getBlockMenuHandlers(): BlockMenuHandlers | null {
  return handlers;
}
