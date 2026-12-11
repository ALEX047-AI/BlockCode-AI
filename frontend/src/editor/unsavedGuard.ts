/**
 * Предупреждение браузера при закрытии/перезагрузке страницы с несохранёнными правками.
 * Модуль не зависит от Monaco (подключается в оболочке): студии регистрируют свои проверки
 * через {@link registerDirtyCheck} (Code Studio — модели Monaco, см. editor/unsaved.ts).
 */
const checks = new Set<() => boolean>();

export function registerDirtyCheck(fn: () => boolean): () => void {
  checks.add(fn);
  return () => {
    checks.delete(fn);
  };
}

export function hasUnsavedChanges(): boolean {
  for (const check of checks) if (check()) return true;
  return false;
}

/** Обработчик beforeunload; вызывается из RootLayout. Возвращает отписку. */
export function installUnsavedGuard(): () => void {
  const handler = (e: BeforeUnloadEvent) => {
    if (!hasUnsavedChanges()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', handler);
  return () => window.removeEventListener('beforeunload', handler);
}
