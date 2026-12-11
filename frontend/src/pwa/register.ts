/**
 * Регистрация service worker IDE и управление обновлениями.
 * Регистрируется только в production-сборке, в безопасном контексте (HTTPS или localhost) и если
 * сборка не отключила PWA (VITE_PWA=0). Новая версия не активируется сама: пользователь получает
 * уведомление «доступна новая версия» и решает, когда обновить.
 */
import { BASE_URL } from '../basePath';

export interface PwaEnv {
  prod: boolean;
  secure: boolean;
  supported: boolean;
  disabled: boolean;
}

export function canRegister(env: PwaEnv): boolean {
  return env.prod && env.secure && env.supported && !env.disabled;
}

type UpdateListener = (apply: () => void) => void;
let listener: UpdateListener | null = null;
let pending: (() => void) | null = null;

/** Подписка на «доступна новая версия»; если обновление уже найдено — вызывается сразу. */
export function onUpdateAvailable(fn: UpdateListener): () => void {
  listener = fn;
  if (pending) fn(pending);
  return () => {
    if (listener === fn) listener = null;
  };
}

interface WorkerLike {
  state: string;
  postMessage(msg: unknown): void;
  addEventListener(type: 'statechange', fn: () => void): void;
}
interface RegistrationLike {
  waiting: WorkerLike | null;
  installing: WorkerLike | null;
  addEventListener(type: 'updatefound', fn: () => void): void;
}

/** Следит за регистрацией и сообщает о новой версии, ожидающей активации. */
export function watchRegistration(reg: RegistrationLike, hasController: () => boolean, reload: () => void, container: { addEventListener(t: 'controllerchange', fn: () => void): void }): void {
  let reloading = false;
  container.addEventListener('controllerchange', () => {
    if (reloading || !pending) return;
    reloading = true;
    reload();
  });
  const announce = (worker: WorkerLike) => {
    if (!hasController()) return; // первая установка: обновлять нечего
    pending = () => worker.postMessage({ type: 'SKIP_WAITING' });
    listener?.(pending);
  };
  if (reg.waiting) announce(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (!w) return;
    w.addEventListener('statechange', () => {
      if (w.state === 'installed') announce(w);
    });
  });
}

export function registerServiceWorker(): void {
  const env: PwaEnv = {
    prod: import.meta.env.PROD,
    secure: typeof window !== 'undefined' && window.isSecureContext,
    supported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    disabled: import.meta.env.VITE_PWA === '0',
  };
  if (!canRegister(env)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${BASE_URL}sw.js`, { scope: BASE_URL })
      .then((reg) => {
        watchRegistration(reg, () => !!navigator.serviceWorker.controller, () => window.location.reload(), navigator.serviceWorker);
        // Проверка обновлений раз в час, пока вкладка открыта.
        window.setInterval(() => void reg.update().catch(() => undefined), 60 * 60 * 1000);
      })
      .catch(() => undefined); // без SW IDE работает как обычное веб-приложение
  });
}

/** Для тестов. */
export function __resetPwaForTests(): void {
  listener = null;
  pending = null;
}
