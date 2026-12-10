/**
 * UI-стор: тема, плотность, язык, редактор, компоновка панелей по студиям.
 * Сохраняется в localStorage (только UI-настройки), синхронизируется с /api/v2/settings.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Density, EditorSettings, GlobalSettings, ThemeSetting, UiLanguage } from '../api/types';
import { safeStorage, stripSecrets } from './storage';
import type { DockRegion, StudioId } from './types';

export type ResolvedTheme = 'dark' | 'light';

/** Сериализованная компоновка dockview (JSON) — храним как есть. */
export type LayoutJson = Record<string, unknown>;

export type CollapsedRegions = Partial<Record<Exclude<DockRegion, 'center'>, boolean>>;

export interface UiState {
  theme: ThemeSetting;
  density: Density;
  language: UiLanguage;
  uiFontSize: number;
  markAi: boolean;
  editor: EditorSettings;
  keymap: Record<string, string>;
  layouts: Partial<Record<StudioId, LayoutJson>>;
  collapsed: Partial<Record<StudioId, CollapsedRegions>>;
  onboardingDone: boolean;
  /**
   * Есть локальные изменения синхронизируемых полей, ещё не подтверждённые сервером.
   * Сохраняется: после перезагрузки локальные правки не затираются старыми серверными.
   */
  pendingSync: boolean;
  /** Настройки получены с сервера (не сохраняется). */
  serverHydrated: boolean;

  setTheme: (t: ThemeSetting) => void;
  setDensity: (d: Density) => void;
  setLanguage: (l: UiLanguage) => void;
  setUiFontSize: (n: number) => void;
  setMarkAi: (v: boolean) => void;
  setEditor: (e: Partial<EditorSettings>) => void;
  setKeymap: (k: Record<string, string>) => void;
  setLayout: (studio: StudioId, layout: LayoutJson | null) => void;
  resetLayouts: () => void;
  setCollapsed: (studio: StudioId, region: Exclude<DockRegion, 'center'>, value: boolean) => void;
  setOnboardingDone: (v: boolean) => void;
  /** Сервер подтвердил сохранение. */
  markSynced: () => void;
  hydrateFromServer: (s: GlobalSettings) => void;
}

export const DEFAULT_EDITOR: EditorSettings = { font_size: 13, tab_size: 4, word_wrap: false, minimap: true };

export const UI_STORAGE_KEY = 'bc.ui.v1';

function isLayoutRecord(x: unknown): x is Partial<Record<StudioId, LayoutJson>> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: 'dark',
      density: 'standard',
      language: 'ru',
      uiFontSize: 13,
      markAi: true,
      editor: DEFAULT_EDITOR,
      keymap: {},
      layouts: {},
      collapsed: {},
      onboardingDone: false,
      pendingSync: false,
      serverHydrated: false,

      setTheme: (theme) => set({ theme, pendingSync: true }),
      setDensity: (density) => set({ density, pendingSync: true }),
      setLanguage: (language) => set({ language, pendingSync: true }),
      setUiFontSize: (uiFontSize) => set({ uiFontSize: Math.min(15, Math.max(12, Math.round(uiFontSize))) }),
      setMarkAi: (markAi) => set({ markAi }),
      setEditor: (e) => set((s) => ({ editor: { ...s.editor, ...e }, pendingSync: true })),
      setKeymap: (keymap) => set({ keymap, pendingSync: true }),
      setLayout: (studio, layout) =>
        set((s) => {
          const layouts = { ...s.layouts };
          if (layout) layouts[studio] = layout;
          else delete layouts[studio];
          return { layouts, pendingSync: true };
        }),
      resetLayouts: () => set({ layouts: {}, collapsed: {}, pendingSync: true }),
      setCollapsed: (studio, region, value) =>
        set((s) => ({ collapsed: { ...s.collapsed, [studio]: { ...s.collapsed[studio], [region]: value } } })),
      setOnboardingDone: (onboardingDone) => set({ onboardingDone, pendingSync: true }),
      markSynced: () => set({ pendingSync: false }),
      hydrateFromServer: (g) =>
        set((s) => {
          // Локальные правки новее серверных: оставляем их, синхронизация отправит их на сервер.
          if (s.pendingSync) return { onboardingDone: g.onboarding_done || s.onboardingDone, serverHydrated: true };
          return {
            theme: g.theme ?? s.theme,
            density: g.density ?? s.density,
            language: g.language ?? s.language,
            editor: { ...s.editor, ...(g.editor ?? {}) },
            keymap: g.keymap ?? s.keymap,
            // Компоновку с сервера берём, только если локальной нет (локальная свежее).
            layouts:
              Object.keys(s.layouts).length === 0 && isLayoutRecord(g.layout)
                ? (g.layout as Partial<Record<StudioId, LayoutJson>>)
                : s.layouts,
            onboardingDone: g.onboarding_done || s.onboardingDone,
            serverHydrated: true,
          };
        }),
    }),
    {
      name: UI_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      // Сохраняем только UI-поля; секреты отфильтрованы дополнительно.
      partialize: (s) =>
        stripSecrets({
          theme: s.theme,
          density: s.density,
          language: s.language,
          uiFontSize: s.uiFontSize,
          markAi: s.markAi,
          editor: s.editor,
          keymap: s.keymap,
          layouts: s.layouts,
          collapsed: s.collapsed,
          onboardingDone: s.onboardingDone,
          pendingSync: s.pendingSync,
        }),
    },
  ),
);

/** Собрать GlobalSettings для PUT /settings из UI-стора. */
export function toGlobalSettings(s: UiState): GlobalSettings {
  return {
    theme: s.theme,
    language: s.language,
    density: s.density,
    editor: s.editor,
    keymap: s.keymap,
    layout: s.layouts as Record<string, unknown>,
    privacy: { telemetry: false },
    onboarding_done: s.onboardingDone,
  };
}

/* ---------------------------------------------------------- тема и плотность */

const LIGHT_QUERY = '(prefers-color-scheme: light)';

export function systemPrefersLight(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(LIGHT_QUERY).matches;
  } catch {
    return false;
  }
}

export function resolveTheme(t: ThemeSetting): ResolvedTheme {
  if (t === 'system') return systemPrefersLight() ? 'light' : 'dark';
  return t;
}

/** Применить тему/плотность/язык/размер шрифта к <html>. */
export function applyUiToDocument(s: Pick<UiState, 'theme' | 'density' | 'language' | 'uiFontSize'>): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(s.theme);
  root.dataset.density = s.density;
  root.lang = s.language;
  root.style.setProperty('--ui-font-size', `${s.uiFontSize}px`);
  root.style.colorScheme = resolveTheme(s.theme);
}

/**
 * Подписка на стор и prefers-color-scheme. Возвращает функцию отписки.
 * Вызывается один раз при старте приложения.
 */
export function startUiDocumentSync(): () => void {
  applyUiToDocument(useUiStore.getState());
  const unsub = useUiStore.subscribe((s, prev) => {
    if (s.theme !== prev.theme || s.density !== prev.density || s.language !== prev.language || s.uiFontSize !== prev.uiFontSize) {
      applyUiToDocument(s);
    }
  });
  let mql: MediaQueryList | null = null;
  const onChange = () => {
    if (useUiStore.getState().theme === 'system') applyUiToDocument(useUiStore.getState());
  };
  try {
    mql = window.matchMedia ? window.matchMedia(LIGHT_QUERY) : null;
    mql?.addEventListener?.('change', onChange);
  } catch {
    mql = null;
  }
  return () => {
    unsub();
    mql?.removeEventListener?.('change', onChange);
  };
}
