/**
 * Синхронизация UI-стора с GET/PUT /api/v2/settings (дебаунс, без петель).
 * Локальные правки, не подтверждённые сервером (pendingSync), не затираются при загрузке —
 * наоборот, отправляются на сервер. При закрытии вкладки незавершённая отправка уходит keepalive-запросом.
 */
import { useEffect, useRef } from 'react';
import { useSettings, useSaveSettings } from '../api/hooks';
import { useBackendStore } from '../api/health';
import { API_BASE, buildUrl } from '../api/http';
import { csrfHeaders } from '../api/session';
import { toGlobalSettings, useUiStore, type UiState } from './ui';

export const SETTINGS_PUSH_DEBOUNCE_MS = 800;

/** Поля, изменение которых нужно отправлять на сервер. */
export function syncSignature(s: UiState): string {
  return JSON.stringify(toGlobalSettings(s));
}

export function useSettingsSync(): void {
  const q = useSettings();
  const save = useSaveSettings();
  const hydrate = useUiStore((s) => s.hydrateFromServer);
  const lastSent = useRef<string | null>(null);
  const mutate = save.mutate;

  const push = useRef<(sig: string) => void>(() => undefined);
  push.current = (sig: string) => {
    lastSent.current = sig;
    mutate(toGlobalSettings(useUiStore.getState()), {
      onSuccess: () => {
        // Подтверждаем, только если за время запроса ничего не изменилось.
        if (syncSignature(useUiStore.getState()) === sig) useUiStore.getState().markSynced();
      },
    });
  };

  // 1. Получили настройки с сервера → применяем (или отправляем свои, если они новее).
  useEffect(() => {
    if (!q.data) return;
    const pending = useUiStore.getState().pendingSync;
    hydrate(q.data);
    const sig = syncSignature(useUiStore.getState());
    if (pending) {
      if (sig !== JSON.stringify(q.data)) push.current(sig);
      else useUiStore.getState().markSynced();
    } else {
      lastSent.current = sig;
    }
  }, [q.data, hydrate]);

  // 2. Локальные изменения → PUT с дебаунсом (только после гидратации и при живом backend).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = useUiStore.subscribe((s) => {
      if (!s.serverHydrated) return;
      const sig = syncSignature(s);
      if (sig === lastSent.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (useBackendStore.getState().state !== 'online') return;
        push.current(syncSignature(useUiStore.getState()));
      }, SETTINGS_PUSH_DEBOUNCE_MS);
    });
    // Закрытие вкладки во время дебаунса: отправить сразу.
    const flush = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      try {
        void fetch(buildUrl(API_BASE + '/settings'), {
          method: 'PUT',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', ...csrfHeaders('PUT') },
          body: JSON.stringify(toGlobalSettings(useUiStore.getState())),
        });
      } catch {
        /* pendingSync остаётся true — отправим при следующем запуске */
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      unsub();
    };
  }, []);
}
