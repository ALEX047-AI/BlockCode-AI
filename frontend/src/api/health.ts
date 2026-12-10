/** Индикатор доступности backend (BC-TC-059): опрос /api/v2/health, IDE не падает. */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { useHealth, qk } from './hooks';
import type { HealthPayload } from './types';
import { isApiError } from './errors';

export type BackendState = 'unknown' | 'online' | 'offline';

interface BackendStore {
  state: BackendState;
  payload: HealthPayload | null;
  lastError: string | null;
  checkedAt: number | null;
  set: (s: Partial<Omit<BackendStore, 'set'>>) => void;
}

export const useBackendStore = create<BackendStore>((set) => ({
  state: 'unknown',
  payload: null,
  lastError: null,
  checkedAt: null,
  set: (s) => set(s),
}));

export const HEALTH_INTERVAL_ONLINE = 30_000;
export const HEALTH_INTERVAL_OFFLINE = 5_000;

/** Монтируется один раз в корне: синхронизирует опрос health со стором. */
export function useBackendMonitor(): void {
  const state = useBackendStore((s) => s.state);
  const interval = state === 'online' ? HEALTH_INTERVAL_ONLINE : HEALTH_INTERVAL_OFFLINE;
  const q = useHealth(interval);
  const qc = useQueryClient();
  const setStore = useBackendStore((s) => s.set);

  useEffect(() => {
    if (q.data) {
      const wasOffline = useBackendStore.getState().state === 'offline';
      setStore({ state: 'online', payload: q.data, lastError: null, checkedAt: Date.now() });
      // После восстановления связи — перезапросить упавшие данные.
      if (wasOffline) void qc.invalidateQueries({ predicate: (query) => query.state.status === 'error' });
    }
  }, [q.data, q.dataUpdatedAt, qc, setStore]);

  useEffect(() => {
    if (q.error) {
      const msg = isApiError(q.error) ? q.error.message : String(q.error);
      setStore({ state: 'offline', lastError: msg, checkedAt: Date.now() });
    }
  }, [q.error, q.errorUpdatedAt, setStore]);
}

/** Повторить проверку немедленно (кнопка «Повторить» в баннере). */
export function useRetryHealth(): () => void {
  const qc = useQueryClient();
  return () => {
    void qc.refetchQueries({ queryKey: qk.health });
  };
}
