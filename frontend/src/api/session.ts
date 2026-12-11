/**
 * Сессия облачного режима на уровне HTTP: CSRF-заголовок и сигнал «нужен вход».
 *
 * Backend (BLOCKCODE_MODE=cloud) хранит сессию в HttpOnly-cookie `bc_session`, а CSRF-токен — в читаемой
 * cookie `bc_csrf`; изменяющие запросы должны нести его в заголовке `X-CSRF-Token` (double-submit).
 * В локальном режиме cookie нет и заголовок не добавляется. Ответ 401 `auth_required` сообщается
 * подписчикам (account/auth.ts переводит интерфейс на страницу входа).
 */
export const CSRF_COOKIE = 'bc_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Значение cookie по имени (document.cookie); null — нет. */
export function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  for (const part of document.cookie ? document.cookie.split(';') : []) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

/** Заголовки CSRF для метода (пустой объект для GET или без cookie). */
export function csrfHeaders(method: string): Record<string, string> {
  if (!UNSAFE.has(method.toUpperCase())) return {};
  const token = readCookie(CSRF_COOKIE);
  return token ? { [CSRF_HEADER]: token } : {};
}

type Listener = () => void;
const listeners = new Set<Listener>();

/** Подписка на «сессия отсутствует или истекла» (HTTP 401 auth_required). */
export function onUnauthorized(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitUnauthorized(): void {
  for (const fn of [...listeners]) fn();
}

/** Проверить ответ: 401 с кодом auth_required → сигнал подписчикам. */
export function noteAuthFailure(status: number, code: string | undefined): void {
  if (status === 401 && code === 'auth_required') emitUnauthorized();
}
