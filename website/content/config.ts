/**
 * Конфигурация сборки сайта: адреса IDE, API, репозитория и загрузок.
 * Источник — переменные окружения и необязательный файл website/.env (см. .env.example).
 * Никаких зашитых доменов: по умолчанию только относительные адреса и репозиторий проекта.
 */
import { existsSync, readFileSync } from 'node:fs';

export interface SiteConfig {
  /** Канонический адрес сайта (с завершающим «/») или пустая строка. */
  publicUrl: string;
  /** Адрес IDE для кнопки «Открыть IDE». */
  appUrl: string;
  /** Адрес API для примеров в документации. */
  apiUrl: string;
  /** Адрес репозитория или пустая строка: тогда сайт собирается без ссылок на репозиторий. */
  repoUrl: string;
  issuesUrl: string;
  releasesUrl: string;
  /** Адрес файла в репозитории (ветка разработки). */
  repoFile: (path: string) => string;
  downloads: { windowsInstaller: string; windowsPortable: string; linux: string };
  /** true, если ссылки на загрузки заданы явно (а не ведут на общую страницу Releases). */
  downloadsConfigured: boolean;
  version: string;
  branch: string;
}

/** Репозиторий по умолчанию не задан: ссылка появляется, только если указан SITE_REPO_URL. */
export const DEFAULT_REPO = '';
export const VERSION = '2.0.0-rc.3';
export const BRANCH = 'development/blockcode-2.0';

/** Разбор файла .env: KEY=value, комментарии #, кавычки снимаются. */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function withSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

/** Проверка адреса: относительный путь «/…» или http(s)-URL. Иначе — ошибка сборки. */
export function checkUrl(name: string, value: string): string {
  if (value.startsWith('/') || /^https?:\/\/[^\s/]+/.test(value)) return value;
  throw new Error(`${name}: ожидается путь «/…» или адрес http(s)://…, получено «${value}»`);
}

export function makeConfig(env: Record<string, string | undefined>): SiteConfig {
  const pick = (key: string, fallback: string): string => {
    const v = env[key];
    return v === undefined || v.trim() === '' ? fallback : v.trim();
  };
  const repoRaw = pick('SITE_REPO_URL', DEFAULT_REPO).replace(/\/+$/, '');
  const repoUrl = repoRaw ? checkUrl('SITE_REPO_URL', repoRaw) : '';
  const releasesUrl = repoUrl ? `${repoUrl}/releases` : '';
  const wi = pick('SITE_DOWNLOAD_WINDOWS_INSTALLER', '');
  const wp = pick('SITE_DOWNLOAD_WINDOWS_PORTABLE', '');
  const lx = pick('SITE_DOWNLOAD_LINUX', '');
  const publicUrl = pick('SITE_PUBLIC_URL', '');
  return {
    publicUrl: publicUrl ? withSlash(checkUrl('SITE_PUBLIC_URL', publicUrl)) : '',
    appUrl: checkUrl('SITE_APP_URL', pick('SITE_APP_URL', '/')),
    apiUrl: withSlash(checkUrl('SITE_API_URL', pick('SITE_API_URL', '/api/'))),
    repoUrl,
    issuesUrl: repoUrl ? `${repoUrl}/issues` : '',
    releasesUrl,
    repoFile: (path: string) => (repoUrl ? `${repoUrl}/blob/${BRANCH}/${path}` : ''),
    downloads: {
      windowsInstaller: wi ? checkUrl('SITE_DOWNLOAD_WINDOWS_INSTALLER', wi) : releasesUrl,
      windowsPortable: wp ? checkUrl('SITE_DOWNLOAD_WINDOWS_PORTABLE', wp) : releasesUrl,
      linux: lx ? checkUrl('SITE_DOWNLOAD_LINUX', lx) : releasesUrl,
    },
    downloadsConfigured: Boolean(wi || wp || lx),
    version: VERSION,
    // Без репозитория показывается основная ветка копии, которую получил читатель.
    branch: repoUrl ? BRANCH : 'main',
  };
}

/** Конфигурация из окружения процесса и website/.env (окружение имеет приоритет). */
export function loadConfig(envFile: string): SiteConfig {
  const fromFile = existsSync(envFile) ? parseDotenv(readFileSync(envFile, 'utf8')) : {};
  return makeConfig({ ...fromFile, ...process.env });
}
