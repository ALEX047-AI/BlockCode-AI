/** Тема сайта: выбор пользователя хранится в localStorage, иначе — системная (по умолчанию тёмная). */
export type Theme = 'dark' | 'light';
export const THEME_KEY = 'bc-site-theme';

export function resolveTheme(stored: string | null, prefersLight: boolean): Theme {
  if (stored === 'dark' || stored === 'light') return stored;
  return prefersLight ? 'light' : 'dark';
}

export function nextTheme(current: string | undefined): Theme {
  return current === 'light' ? 'dark' : 'light';
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

function applyLabel(btn: HTMLElement, theme: Theme): void {
  const label = theme === 'dark' ? btn.dataset.labelLight : btn.dataset.labelDark;
  if (label) {
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }
}

export function initTheme(doc: Document = document): void {
  const root = doc.documentElement;
  const prefersLight = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches;
  const theme = resolveTheme(readStored(), prefersLight);
  root.dataset.theme = theme;
  for (const btn of doc.querySelectorAll<HTMLElement>('[data-theme-toggle]')) {
    applyLabel(btn, theme);
    btn.addEventListener('click', () => {
      const next = nextTheme(root.dataset.theme);
      root.dataset.theme = next;
      try {
        window.localStorage.setItem(THEME_KEY, next);
      } catch {
        /* хранилище недоступно — тема действует до перезагрузки */
      }
      for (const b of doc.querySelectorAll<HTMLElement>('[data-theme-toggle]')) applyLabel(b, next);
    });
  }
}
