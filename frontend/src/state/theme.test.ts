/** BC-TC-069: тема и плотность на <html> (data-theme / data-density), «как в системе», синхронизация. */
import { act } from '@testing-library/react';
import { applyUiToDocument, resolveTheme, startUiDocumentSync, toGlobalSettings, useUiStore } from './ui';
import { setMatchMedia } from '../test-utils';
import type { GlobalSettings } from '../api/types';

const LIGHT = '(prefers-color-scheme: light)';

const serverSettings: GlobalSettings = {
  theme: 'dark',
  language: 'ru',
  density: 'standard',
  editor: { font_size: 14, tab_size: 4, word_wrap: false, minimap: true },
  keymap: {},
  layout: {},
  privacy: { telemetry: false },
  onboarding_done: false,
};

describe('тема (BC-TC-069)', () => {
  afterEach(() => {
    setMatchMedia(LIGHT, false);
    useUiStore.setState({ theme: 'dark', density: 'standard', language: 'ru', pendingSync: false, serverHydrated: false });
  });

  it('applyUiToDocument выставляет data-theme, data-density и lang', () => {
    applyUiToDocument({ theme: 'light', density: 'compact', language: 'en', uiFontSize: 14 });
    const root = document.documentElement;
    expect(root.dataset.theme).toBe('light');
    expect(root.dataset.density).toBe('compact');
    expect(root.lang).toBe('en');
    expect(root.style.getPropertyValue('--ui-font-size')).toBe('14px');
  });

  it('«Как в системе» следует prefers-color-scheme', () => {
    setMatchMedia(LIGHT, false);
    expect(resolveTheme('system')).toBe('dark');
    setMatchMedia(LIGHT, true);
    expect(resolveTheme('system')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('смена темы в сторе сразу меняет data-theme на <html>', () => {
    const stop = startUiDocumentSync();
    act(() => useUiStore.getState().setTheme('light'));
    expect(document.documentElement.dataset.theme).toBe('light');
    act(() => useUiStore.getState().setDensity('comfortable'));
    expect(document.documentElement.dataset.density).toBe('comfortable');
    act(() => useUiStore.getState().setTheme('dark'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    stop();
  });

  it('неподтверждённые локальные правки не затираются настройками сервера', () => {
    useUiStore.getState().setTheme('light');
    expect(useUiStore.getState().pendingSync).toBe(true);
    useUiStore.getState().hydrateFromServer(serverSettings);
    expect(useUiStore.getState().theme).toBe('light');
    expect(useUiStore.getState().serverHydrated).toBe(true);
    useUiStore.getState().markSynced();
    useUiStore.getState().hydrateFromServer({ ...serverSettings, theme: 'system' });
    expect(useUiStore.getState().theme).toBe('system');
    expect(toGlobalSettings(useUiStore.getState()).privacy.telemetry).toBe(false);
  });
});
