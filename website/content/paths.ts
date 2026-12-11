/** Относительные адреса между страницами статического сайта (сайт работает под любым префиксом). */
import type { Lang } from './types.ts';

/** Каталог страницы в сборке: ru — без префикса, en — под en/. */
export function pageDir(lang: Lang, path: string): string {
  return (lang === 'en' ? 'en/' : '') + path;
}

/** Файл страницы в сборке (относительно dist/). */
export function pageFile(lang: Lang, path: string): string {
  return `${pageDir(lang, path)}index.html`;
}

function segments(dir: string): string[] {
  return dir.split('/').filter(Boolean);
}

/** Относительный адрес из каталога from в каталог to (оба — пути каталогов вида 'a/b/'). */
export function relDir(from: string, to: string): string {
  const a = segments(from);
  const b = segments(to);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const up = '../'.repeat(a.length - i);
  const down = b.slice(i).map((s) => `${s}/`).join('');
  return up + down || './';
}

/** Относительный адрес файла (относительно корня сборки) из каталога from. */
export function relFile(from: string, file: string): string {
  return '../'.repeat(segments(from).length) + file.replace(/^\/+/, '');
}
