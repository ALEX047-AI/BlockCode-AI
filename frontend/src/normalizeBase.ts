/** Чистая функция без import.meta.env: используется и в vite.config.ts (Node), и в приложении. */
/** Нормализует базовый путь: всегда начинается и заканчивается «/». */
export function normalizeBase(raw: string | undefined): string {
  const v = (raw ?? '/').trim();
  if (!v || v === '/' || v === './') return '/';
  return `/${v.replace(/^\/+|\/+$/g, '')}/`;
}
