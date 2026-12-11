#!/usr/bin/env node
/**
 * E2E сайта: все страницы на русском и английском, в тёмной и светлой темах, на ширинах 360, 768 и 1440 px:
 *   - нет горизонтального переполнения документа;
 *   - нет ошибок консоли, исключений страницы и ответов ≥ 400;
 *   - тема и язык применены (<html data-theme>, <html lang>);
 *   - доступность: один <h1>, у всех <img> есть alt, ссылка «Перейти к содержанию» — первая по Tab и видима в фокусе,
 *     у кнопок есть доступное имя;
 * плюс сценарии: переключение темы и языка, меню на узком экране, пошаговый тур, prefers-reduced-motion.
 * Сайт обслуживается под префиксом /site/ (как в backend), чтобы проверить работу относительных адресов.
 *   npm run build && node e2e/site.mjs
 * SITE_SHOTS_DIR=<каталог> — сохранить снимки ключевых страниц (для отчёта).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome } from '../scripts/chrome.mjs';
import { startServer } from '../scripts/serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist');
const build = JSON.parse(readFileSync(path.join(dist, 'site-build.json'), 'utf8'));
const PREFIX = '/site/';
const server = await startServer({ dir: dist, port: Number(process.env.SITE_PORT ?? 0), prefix: PREFIX });
const BASE = `http://127.0.0.1:${server.address().port}${PREFIX}`;

// Список страниц — из собранного сайта (все index.html).
import { readdirSync, statSync } from 'node:fs';
function walk(dir, rel = '') {
  let out = [];
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) {
      if (n !== 'assets' && n !== 'screens' && n !== '.vite') out = out.concat(walk(p, `${rel}${n}/`));
    } else if (n === 'index.html') out.push(rel);
  }
  return out;
}
const PAGES = walk(dist).sort();
const WIDTHS = [360, 768, 1440];
const THEMES = ['dark', 'light'];
const shotsDir = process.env.SITE_SHOTS_DIR;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

const failures = [];
const fail = (msg) => failures.push(msg);
let loads = 0;

const browser = await launchChrome();
try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      await ctx.addInitScript((t) => localStorage.setItem('bc-site-theme', t), theme);
      const page = await ctx.newPage();
      let current = '';
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') fail(`${current} [${theme} ${width}] console.${m.type()}: ${m.text()}`); });
      page.on('pageerror', (e) => fail(`${current} [${theme} ${width}] pageerror: ${e.message}`));
      page.on('response', (r) => { if (r.status() >= 400) fail(`${current} [${theme} ${width}] HTTP ${r.status()} ${r.url()}`); });
      for (const p of PAGES) {
        current = p || '/';
        await page.goto(BASE + p, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        loads++;
        const r = await page.evaluate(() => {
          const doc = document.documentElement;
          const imgs = [...document.images];
          const unnamedButtons = [...document.querySelectorAll('button')].filter((b) => !(b.getAttribute('aria-label') || b.textContent?.trim()));
          const wide = [...document.querySelectorAll('body *')].filter((el) => {
            const rc = el.getBoundingClientRect();
            return rc.width > 0 && rc.right > window.innerWidth + 1 && !el.closest('pre, .table-wrap, .diagram-wrap, .sr-only, .skip');
          }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
          return {
            overflow: doc.scrollWidth - window.innerWidth,
            theme: doc.dataset.theme,
            lang: doc.lang,
            h1: document.querySelectorAll('h1').length,
            noAlt: imgs.filter((i) => !i.hasAttribute('alt')).length,
            unnamed: unnamedButtons.length,
            wide,
          };
        });
        const tag = `${current} [${theme} ${width}]`;
        if (r.overflow > 0) fail(`${tag}: горизонтальное переполнение ${r.overflow}px ${r.wide.join(', ')}`);
        if (r.theme !== theme) fail(`${tag}: тема ${r.theme}`);
        if (r.lang !== (p.startsWith('en/') ? 'en' : 'ru')) fail(`${tag}: lang=${r.lang}`);
        if (r.h1 !== 1) fail(`${tag}: h1 = ${r.h1}`);
        if (r.noAlt) fail(`${tag}: изображений без alt: ${r.noAlt}`);
        if (r.unnamed) fail(`${tag}: кнопок без имени: ${r.unnamed}`);
        if (shotsDir && ['', 'docs/', 'demo/', 'en/', 'download/', 'architecture/', 'studios/exec/'].includes(p) && (width !== 768 || p === '')) {
          await page.screenshot({ path: path.join(shotsDir, `${(p || 'home').replace(/\//g, '_').replace(/_$/, '') || 'home'}-${theme}-${width}.png`), fullPage: width !== 1440 || p === '' });
        }
      }
      await ctx.close();
    }
  }

  // ---------------------------------------------------------- сценарии
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, colorScheme: 'light', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => fail(`сценарий: pageerror ${e.message}`));
  await page.goto(BASE);
  if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'light') fail('системная светлая тема не применена без сохранённого выбора');
  // Skip link — первый элемент в порядке Tab и видим в фокусе.
  await page.keyboard.press('Tab');
  const skip = await page.evaluate(() => {
    const a = document.activeElement;
    const rc = a?.getBoundingClientRect();
    return { cls: a?.className, visible: !!rc && rc.top >= 0 && rc.height > 0, outline: a ? getComputedStyle(a).outlineStyle : '' };
  });
  if (skip.cls !== 'skip' || !skip.visible) fail(`skip link: ${JSON.stringify(skip)}`);
  // Тема.
  await page.click('[data-theme-toggle]');
  if ((await page.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem('bc-site-theme')].join())) !== 'dark,dark') fail('переключатель темы');
  await page.reload();
  if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') fail('тема не сохранилась после перезагрузки');
  // Меню на узком экране.
  const nav = page.locator('#mainnav');
  if (await nav.isVisible()) fail('меню видно до раскрытия на 360 px');
  await page.click('[data-menu-toggle]');
  if (!(await nav.isVisible())) fail('меню не раскрылось');
  if ((await page.getAttribute('[data-menu-toggle]', 'aria-expanded')) !== 'true') fail('aria-expanded меню');
  await page.keyboard.press('Escape');
  if (await nav.isVisible()) fail('Escape не закрыл меню');
  // Язык: ссылка ведёт на ту же страницу на другом языке.
  await page.goto(`${BASE}docs/api/`);
  await page.click('[data-lang-switch]');
  await page.waitForURL(`${BASE}en/docs/api/`);
  if ((await page.evaluate(() => document.documentElement.lang)) !== 'en') fail('переключение языка');
  // Тур.
  await page.goto(`${BASE}demo/`);
  const visibleSteps = await page.locator('.tour__step:visible').count();
  if (visibleSteps !== 1) fail(`тур: видимых шагов ${visibleSteps}`);
  await page.click('[data-tour-next]');
  const status = await page.locator('.tour__status').textContent();
  if (!/Шаг 2 из 8/.test(status ?? '')) fail(`тур: статус «${status}»`);
  if ((await page.evaluate(() => document.activeElement?.tagName)) !== 'H3') fail('тур: фокус не перешёл на заголовок шага');
  // prefers-reduced-motion: длительности токенов анимации — 0.
  const motion = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--motion-base').trim());
  if (!['0ms', '0s'].includes(motion)) fail(`reduced motion: --motion-base=${motion}`);
  // Без JavaScript тур показывает все шаги списком.
  const noJs = await browser.newContext({ javaScriptEnabled: false });
  const p2 = await noJs.newPage();
  await p2.goto(`${BASE}demo/`);
  const allSteps = await p2.locator('.tour__step:visible').count();
  if (allSteps !== 8) fail(`тур без JS: видимых шагов ${allSteps}`);
  await noJs.close();
  // Контраст текста (WCAG AA ≥ 4.5:1) для пар токенов, которые сайт использует для текста, в обеих темах.
  for (const theme of THEMES) {
    const pairs = await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
      const cs = getComputedStyle(document.documentElement);
      const hex = (n) => cs.getPropertyValue(n).trim();
      const lum = (h) => {
        const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
      };
      const ratio = (a, b) => { const [x, y] = [lum(hex(a)), lum(hex(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      const out = [];
      for (const fg of ['--fg', '--fg2', '--fg3']) for (const bg of ['--bg', '--panel', '--raised']) out.push([fg, bg, ratio(fg, bg)]);
      // Фактический цвет ссылки (может быть color-mix от токенов).
      const a = document.createElement('a');
      a.href = '#';
      document.body.append(a);
      const col = getComputedStyle(a).color;
      a.remove();
      const m = col.match(/[\d.]+/g).map(Number);
      const rgb = col.startsWith('color(') ? m.slice(0, 3).map((x) => Math.round(x * 255)) : m.slice(0, 3);
      const linkHex = '#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join('');
      const lumHex = (h) => lum(h);
      for (const bg of ['--bg', '--panel', '--raised']) {
        const [x, y] = [lumHex(linkHex), lum(hex(bg))].sort((q, w) => w - q);
        out.push([`ссылка ${linkHex}`, bg, (x + 0.05) / (y + 0.05)]);
      }
      out.push(['--accfg', '--acc', ratio('--accfg', '--acc')], ['--aifg', '--ai', ratio('--aifg', '--ai')], ['--fg', '--warnbg', ratio('--fg', '--warnbg')], ['--fg2', '--accbg', ratio('--fg2', '--accbg')]);
      return out;
    }, theme);
    for (const [fg, bg, r] of pairs) if (r < 4.5) fail(`контраст ${theme}: ${fg} на ${bg} = ${r.toFixed(2)}`);
  }
  // Кнопка «Открыть IDE» ведёт на адрес из конфигурации.
  const ide = await page.getAttribute('.header__ide', 'href');
  if (ide !== build.app_url) fail(`«Открыть IDE»: ${ide} ≠ ${build.app_url}`);
  await ctx.close();
} finally {
  await browser.close();
  server.close();
}

console.log(`Страниц: ${PAGES.length}; загрузок: ${loads} (${THEMES.length} темы × ${WIDTHS.join('/')} px); сценарии: тема, язык, меню, тур, skip link, reduced motion, без JS, контраст токенов`);
if (failures.length) {
  console.error(`Ошибки (${failures.length}):`);
  for (const f of failures.slice(0, 80)) console.error(`  ${f}`);
  process.exit(1);
}
console.log('E2E сайта: OK');
