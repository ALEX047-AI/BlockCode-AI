/**
 * Генератор HTML-страниц сайта (запускается после `vite build`):
 *   node scripts/generate.ts
 * Берёт ассеты из dist/.vite/manifest.json, снимки экранов из public/screens/index.json и
 * пишет dist/<путь>/index.html для каждой страницы на русском и dist/en/<путь>/index.html — на английском.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '../content/config.ts';
import { esc, renderPage } from '../content/layout.ts';
import { PAGES } from '../content/pages.ts';
import { pageDir, pageFile, relDir, relFile } from '../content/paths.ts';
import { LANGS, type Ctx, type ScreenInfo } from '../content/types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

interface ManifestChunk {
  file: string;
  css?: string[];
  isEntry?: boolean;
}

const manifestPath = path.join(dist, '.vite', 'manifest.json');
if (!existsSync(manifestPath)) {
  console.error('Нет dist/.vite/manifest.json: сначала выполните `vite build`.');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, ManifestChunk>;
const entry = manifest['src/main.ts'];
if (!entry) throw new Error('В манифесте Vite нет входа src/main.ts');

const screens = JSON.parse(readFileSync(path.join(root, 'public', 'screens', 'index.json'), 'utf8')) as {
  captured_at: string;
  source: string;
  screens: Record<string, ScreenInfo>;
};

const cfg = loadConfig(path.join(root, '.env'));

function screen(key: string): ScreenInfo {
  const s = screens.screens[key];
  if (!s) throw new Error(`Нет снимка экрана «${key}» в public/screens/index.json — запустите scripts/capture-screens.mjs`);
  if (!existsSync(path.join(root, 'public', 'screens', s.file))) throw new Error(`Нет файла public/screens/${s.file}`);
  return s;
}

const seen = new Set<string>();
let count = 0;
for (const page of PAGES) {
  if (seen.has(page.path)) throw new Error(`Повторяющийся путь страницы: «${page.path}»`);
  seen.add(page.path);
  for (const lang of LANGS) {
    const here = pageDir(lang, page.path);
    const ctx: Ctx = {
      lang,
      cfg,
      link: (p, hash) => relDir(here, pageDir(lang, p)) + (hash ? `#${hash}` : ''),
      asset: (p) => relFile(here, p),
      shot: (name, alt, opts = {}) => {
        const form = opts.mobile ? 'mobile' : 'desktop';
        const img = (theme: 'dark' | 'light') => {
          const s = screen(`${name}-${theme}-${form}`);
          return `<img class="shot__img shot__img--${theme}" src="${relFile(here, `screens/${s.file}`)}" width="${s.width}" height="${s.height}" alt="${esc(alt)}" ${opts.eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
        };
        const cap = opts.caption ? `<figcaption>${opts.caption}</figcaption>` : '';
        return `<figure class="shot shot--${form}"><div class="shot__frame">${img('dark')}${img('light')}</div>${cap}</figure>`;
      },
    };
    const body = page.body[lang](ctx);
    const html = renderPage({ page, lang, cfg, body, css: entry.css ?? [], js: entry.file });
    const out = path.join(dist, pageFile(lang, page.path));
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, html);
    count++;
  }
}
writeFileSync(
  path.join(dist, 'site-build.json'),
  JSON.stringify({ version: cfg.version, pages: count, app_url: cfg.appUrl, screens_captured_at: screens.captured_at }, null, 2),
);
console.log(`Страниц: ${count} (${PAGES.length} × ${LANGS.length} языка) → ${path.relative(root, dist)}/`);
