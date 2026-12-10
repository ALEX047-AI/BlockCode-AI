/**
 * Безопасная обёртка над localStorage: приватный режим, квоты, отсутствие окна.
 * Здесь хранятся ТОЛЬКО UI-настройки. Секреты (ключи AI) сюда не попадают никогда.
 */
import type { StateStorage } from 'zustand/middleware';

const memory = new Map<string, string>();

function ls(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Ключи, похожие на секреты, отбрасываются при записи (защита от ошибок интеграции). */
const SECRET_KEY_RE = /(api[_-]?key|secret|token|password)/i;

export const safeStorage: StateStorage = {
  getItem: (name) => {
    const s = ls();
    try {
      return s ? s.getItem(name) : memory.get(name) ?? null;
    } catch {
      return memory.get(name) ?? null;
    }
  },
  setItem: (name, value) => {
    const s = ls();
    try {
      if (s) s.setItem(name, value);
      else memory.set(name, value);
    } catch {
      memory.set(name, value);
    }
  },
  removeItem: (name) => {
    const s = ls();
    try {
      s?.removeItem(name);
    } catch {
      /* ignore */
    }
    memory.delete(name);
  },
};

/** Удаляет из объекта поля, имена которых похожи на секреты (рекурсивно). */
export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_RE.test(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out as T;
  }
  return value;
}
