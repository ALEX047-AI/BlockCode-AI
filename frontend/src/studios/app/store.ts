/**
 * Общее состояние App Builder: центр студии и панели дока (структура слева, свойства справа)
 * рендерятся в разных частях дерева. Модель (черновик) и выделение живут в zustand-сторе;
 * действия с API регистрирует центр студии (поле ctl).
 */
import { create } from 'zustand';
import type { AppIssue, AppModel, Device, PreviewLogEntry, Section } from './types';

export interface AppController {
  save: () => Promise<boolean>;
  /** Сохранить черновик, если есть изменения (перед preview/export/generate). */
  ensureSaved: () => Promise<boolean>;
  createFromTemplate: () => Promise<void>;
  createBlank: () => Promise<void>;
  validate: () => Promise<void>;
  revealUpg: (entityId: string, projection: 'map' | 'code') => void;
}

export interface AppBuilderState {
  pid: string | null;
  model: AppModel | null;
  saved: AppModel | null;
  section: Section;
  device: Device;
  page: string | null;
  selectedNode: string | null;
  propsTab: 'props' | 'style' | 'events' | 'responsive';
  service: string | null;
  fn: string | null;
  route: string | null;
  entity: string | null;
  field: string | null;
  serverIssues: AppIssue[];
  previewLog: PreviewLogEntry[];
  highlight: string | null;
  ctl: AppController | null;
  set: (patch: Partial<AppBuilderState>) => void;
  update: (fn: (m: AppModel) => AppModel) => void;
  reset: (pid: string) => void;
}

const initial = {
  pid: null,
  model: null,
  saved: null,
  section: 'ui' as Section,
  device: 'desktop' as Device,
  page: null,
  selectedNode: null,
  propsTab: 'props' as const,
  service: null,
  fn: null,
  route: null,
  entity: null,
  field: null,
  serverIssues: [],
  previewLog: [],
  highlight: null,
  ctl: null,
};

export const useAppBuilder = create<AppBuilderState>((set) => ({
  ...initial,
  set: (patch) => set(patch),
  update: (fn) => set((s) => (s.model ? { model: fn(s.model) } : {})),
  reset: (pid) => set({ ...initial, pid }),
}));
