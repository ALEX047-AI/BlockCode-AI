/**
 * Состояние входа и API учётных записей (CONTRACT §9).
 *
 * status: loading — режим ещё не известен; local — локальный режим (вход не нужен);
 * anonymous — облачный режим без сессии; authenticated — облачный режим, пользователь вошёл.
 * Ответ 401 auth_required на любой запрос переводит в anonymous (api/session.ts) — маршруты
 * уводят на /login. Вход, выход и удаление аккаунта перезагружают страницу: кэш запросов,
 * сторы и раскладка следующего пользователя начинаются с чистого состояния.
 */
import { create } from 'zustand';
import { downloadFile, http } from '../api/http';
import { isApiError } from '../api/errors';
import { onUnauthorized } from '../api/session';
import type { AccountSession, AccountUser, SystemInfo } from '../api/types';

export type AuthStatus = 'loading' | 'local' | 'anonymous' | 'authenticated';

interface AuthState {
  status: AuthStatus;
  system: SystemInfo | null;
  user: AccountUser | null;
  /** Сессия завершилась во время работы (показать пояснение на странице входа). */
  expired: boolean;
  set: (p: Partial<Omit<AuthState, 'set'>>) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'loading',
  system: null,
  user: null,
  expired: false,
  set: (p) => set(p),
}));

let loading: Promise<void> | null = null;
let settled = false;

/** Загрузить режим и пользователя (GET /system). Ошибка → локальный режим (совместимость с rc.1). */
export function loadSystem(force = false): Promise<void> {
  // Повторный вызов возвращает идущую загрузку; после её завершения — только если режим снова неизвестен.
  if (loading && !force && (!settled || useAuthStore.getState().status !== 'loading')) return loading;
  settled = false;
  loading = (async () => {
    try {
      const system = await http<SystemInfo>('GET', '/system', { timeoutMs: 10_000 });
      if (system.mode !== 'cloud') {
        useAuthStore.getState().set({ status: 'local', system, user: null });
      } else {
        useAuthStore.getState().set({ status: system.user ? 'authenticated' : 'anonymous', system, user: system.user });
      }
    } catch (e) {
      // Backend без /system (старая версия) или недоступен: интерфейс работает как локальный;
      // в облаке первый же 401 переведёт на страницу входа.
      if (isApiError(e) && e.status === 401) useAuthStore.getState().set({ status: 'anonymous' });
      else useAuthStore.getState().set({ status: 'local', system: null, user: null });
    } finally {
      settled = true;
    }
  })();
  return loading;
}

onUnauthorized(() => {
  const s = useAuthStore.getState();
  if (s.status === 'authenticated' || s.status === 'loading') s.set({ status: 'anonymous', user: null, expired: s.status === 'authenticated' });
});

/** Полная навигация (новая загрузка приложения). Подменяется в тестах. */
export const hardNavigate = {
  go(path: string): void {
    const base = (import.meta.env.BASE_URL ?? '/').replace(/\/$/, '');
    window.location.assign(base + path);
  },
};

/** Безопасный адрес возврата после входа: только внутренний путь приложения. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return '/';
  // SEC-10: браузер удаляет TAB/CR/LF из URL («/\t/evil» → «//evil»), а «\» трактует как «/»
  if ([...next].some((ch) => ch === '\\' || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return '/';
  if (/^\/(login|register|reset)(\/|\?|$)/.test(next)) return '/';
  return next;
}

export const authApi = {
  login: (email: string, password: string) => http<{ user: AccountUser }>('POST', '/auth/login', { body: { email, password } }),
  register: (email: string, password: string, name: string) =>
    http<{ user: AccountUser }>('POST', '/auth/register', { body: { email, password, name } }),
  logout: () => http<{ logged_out: boolean }>('POST', '/auth/logout'),
  requestReset: (email: string) => http<{ requested: boolean }>('POST', '/auth/password-reset/request', { body: { email } }),
  confirmReset: (token: string, newPassword: string) =>
    http<{ reset: boolean }>('POST', '/auth/password-reset/confirm', { body: { token, new_password: newPassword } }),
  account: () => http<AccountUser>('GET', '/account'),
  updateName: (name: string) => http<AccountUser>('PATCH', '/account', { body: { name } }),
  changePassword: (current: string, next: string) =>
    http<{ changed: boolean; revoked_sessions: number }>('POST', '/account/password', {
      body: { current_password: current, new_password: next },
    }),
  sessions: () => http<AccountSession[]>('GET', '/account/sessions'),
  revokeSession: (id: string) => http<{ revoked: boolean; current: boolean }>('DELETE', `/account/sessions/${encodeURIComponent(id)}`),
  exportData: () => downloadFile('/account/export', 'blockcode-account-export.zip'),
  deleteAccount: (password: string) => http<{ deleted: boolean }>('POST', '/account/delete', { body: { password } }),
};

/** Выход: сессия отзывается на сервере, приложение загружается заново на странице входа. */
export async function logout(): Promise<void> {
  try {
    await authApi.logout();
  } finally {
    hardNavigate.go('/login');
  }
}
