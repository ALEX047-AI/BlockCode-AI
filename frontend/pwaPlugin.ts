/**
 * Плагин сборки PWA для IDE (только `vite build`):
 *  - manifest.webmanifest (имя, цвета из токенов дизайн-системы, иконки из знака продукта);
 *  - offline.html (ru/en) со встроенными токенами;
 *  - sw.js из src/pwa/sw.ts с версией сборки и списком предварительного кеша;
 *  - теги manifest/иконок/theme-color в index.html с учётом базового пути (VITE_BASE).
 * Политика кеширования — src/pwa/cachePolicy.ts (покрыта vitest).
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { HtmlTagDescriptor, Plugin, ResolvedConfig } from 'vite';

import { DEFAULT_EXCLUDED, MANIFEST_FILE, OFFLINE_PAGE, precacheList } from './src/pwa/cachePolicy';

interface Tokens {
  color: { dark: Record<string, string>; light: Record<string, string> };
}

export interface PwaOptions {
  root: string;
  /** Префиксы навигации, которые SW не обслуживает (по умолчанию /api/ и /site/). */
  excluded?: readonly string[];
}

const ICONS = [
  { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: 'icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
  { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];

export function buildManifest(base: string, tokens: Tokens): Record<string, unknown> {
  return {
    name: 'BlockCode AI',
    short_name: 'BlockCode',
    description: 'BlockCode AI 2.0 — среда разработки на Python: блоки, код, карта архитектуры, исполнение, AI.',
    lang: 'ru',
    dir: 'ltr',
    id: base,
    start_url: base,
    scope: base,
    display: 'standalone',
    background_color: tokens.color.dark.bg,
    theme_color: tokens.color.dark.bg,
    icons: ICONS.map((i) => ({ ...i, src: base + i.src })),
  };
}

function listPublic(dir: string, prefix = ''): string[] {
  let out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + e.name;
    if (e.isDirectory()) out = out.concat(listPublic(path.join(dir, e.name), `${rel}/`));
    else out.push(rel);
  }
  return out;
}

export function pwaPlugin({ root, excluded = DEFAULT_EXCLUDED }: PwaOptions): Plugin {
  let config: ResolvedConfig;
  const tokens = JSON.parse(readFileSync(path.join(root, 'src/ds/tokens.json'), 'utf8')) as Tokens;
  const swEntry = path.join(root, 'src/pwa/sw.ts');
  return {
    name: 'blockcode-pwa',
    apply: 'build',
    configResolved(c) {
      config = c;
    },
    buildStart() {
      this.emitFile({ type: 'chunk', id: swEntry, fileName: 'sw.js' });
    },
    transformIndexHtml(): HtmlTagDescriptor[] {
      const base = config.base;
      return [
        { tag: 'link', attrs: { rel: 'manifest', href: `${base}${MANIFEST_FILE}` }, injectTo: 'head' },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: `${base}icons/apple-touch-icon.png` }, injectTo: 'head' },
        { tag: 'meta', attrs: { name: 'theme-color', content: tokens.color.dark.bg, media: '(prefers-color-scheme: dark)' }, injectTo: 'head' },
        { tag: 'meta', attrs: { name: 'theme-color', content: tokens.color.light.bg, media: '(prefers-color-scheme: light)' }, injectTo: 'head' },
      ];
    },
    generateBundle(_options, bundle) {
      const base = config.base;
      this.emitFile({ type: 'asset', fileName: MANIFEST_FILE, source: `${JSON.stringify(buildManifest(base, tokens), null, 2)}\n` });
      const tokensCss = readFileSync(path.join(root, 'src/ds/tokens.css'), 'utf8');
      const offline = readFileSync(path.join(root, 'src/pwa/offline.html'), 'utf8').replace('/*BC_TOKENS*/', tokensCss);
      this.emitFile({ type: 'asset', fileName: OFFLINE_PAGE, source: offline });

      const files = [
        ...Object.keys(bundle),
        MANIFEST_FILE,
        OFFLINE_PAGE,
        ...listPublic(config.publicDir),
      ].filter((f) => f !== 'sw.js');
      const version = createHash('sha256').update([...files].sort().join('\n')).digest('hex').slice(0, 12);
      const sw = bundle['sw.js'];
      if (!sw || sw.type !== 'chunk') this.error('sw.js не собран');
      if (/^\s*(import|export)\b/m.test(sw.code)) {
        this.error('sw.js должен быть самостоятельным классическим скриптом (без import/export)');
      }
      // Метки заменяются вместе с кавычками на корректный строковый литерал JS (стиль кавычек — любой).
      const literal = (name: string, value: string) => (code: string) =>
        code.replace(new RegExp(`(['"\`])${name}\\1`), () => JSON.stringify(value));
      const replaced = [
        literal('__BC_SW_VERSION__', version),
        literal('__BC_PRECACHE__', JSON.stringify(precacheList(files))),
        literal('__BC_SW_EXCLUDED__', JSON.stringify(excluded)),
      ].reduce((code, fn) => fn(code), sw.code);
      if (replaced.includes('__BC_')) this.error('в sw.js остались незаменённые метки сборки');
      sw.code = replaced;
    },
  };
}
