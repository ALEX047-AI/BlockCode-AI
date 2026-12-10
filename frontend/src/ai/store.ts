/**
 * UI-состояние AI-модуля (только память, без persist): открыто ли окно AICM и на каком профиле/поле,
 * быстрый переключатель, отметка «на резерве», открытое ревью changeset.
 * Ключи API здесь не хранятся НИКОГДА — только идентификаторы.
 */
import { create } from 'zustand';
import type { AiProviderX } from './aiApi';

export interface AicmTarget {
  profileId?: string;
  field?: string;
  /** Открыть сразу черновик нового профиля этого провайдера. */
  newProvider?: AiProviderX;
  /** Запустить проверку сразу после открытия. */
  runTest?: boolean;
}

interface AiUiState {
  aicmOpen: boolean;
  aicmTarget: AicmTarget;
  /** Счётчик открытий: окно перечитывает цель, даже если оно уже открыто. */
  aicmSeq: number;
  quickSwitchOpen: boolean;
  /** «На резерве · X (причина)» — после перехода на резервный профиль в чате. */
  fallback: { profileName: string; reason: string } | null;
  review: { pid: string; changesetId: string } | null;
  openAicm: (t?: AicmTarget) => void;
  closeAicm: () => void;
  setQuickSwitch: (open: boolean) => void;
  setFallback: (f: AiUiState['fallback']) => void;
  openReview: (pid: string, changesetId: string) => void;
  closeReview: () => void;
}

export const useAiUi = create<AiUiState>((set) => ({
  aicmOpen: false,
  aicmTarget: {},
  aicmSeq: 0,
  quickSwitchOpen: false,
  fallback: null,
  review: null,
  openAicm: (t = {}) => set((s) => ({ aicmOpen: true, aicmTarget: t, aicmSeq: s.aicmSeq + 1, quickSwitchOpen: false })),
  closeAicm: () => set({ aicmOpen: false, aicmTarget: {} }),
  setQuickSwitch: (quickSwitchOpen) => set({ quickSwitchOpen }),
  setFallback: (fallback) => set({ fallback }),
  openReview: (pid, changesetId) => set({ review: { pid, changesetId } }),
  closeReview: () => set({ review: null }),
}));
