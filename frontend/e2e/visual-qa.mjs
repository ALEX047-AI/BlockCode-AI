/**
 * Visual QA (раздел 42 задания; BC-TC-070, BC-TC-071, BC-TC-072). Не входит в vitest.
 *
 *   BC_URL=http://127.0.0.1:8780 node e2e/visual-qa.mjs
 *
 * Нужен backend (лучше — с production-сборкой, BLOCKCODE_STATIC_DIR) и проект PID (по умолчанию calc_engine,
 * удобно после e2e/full-scenario.mjs: анализ, запуск, демо-workflow и calc_web уже есть).
 * Если проекта нет — создаётся из шаблона calc_engine и анализируется.
 *
 * Проверки:
 *  1. Основные экраны (Hub, Code, Blocks, Map, Exec, Agents, App, Settings) в тёмной и светлой темах на
 *     1440×900, 1280×800 (desktop), 1100×800 (compact), 1023×768 (tablet land), 820×1180 (tablet port),
 *     390×844 (mobile). Скриншоты e2e/screens/vqa-<theme>-<w>x<h>-<screen>.png.
 *  2. Нет горизонтального переполнения страницы; вкладки студий в шапке не обрезаны.
 *  3. BC-TC-071: Tab-навигация — у каждого получившего фокус элемента есть видимый индикатор
 *     (outline или box-shadow; внутри Monaco/Blockly — собственный курсор редактора).
 *  4. BC-TC-072: контраст текста по computed styles: ключевые элементы (fg на фоне панели) ≥ 4.5:1;
 *     вторичный текст (fg2/fg3) — отчёт, порог 4.5:1 для обычного текста и 3:1 для крупного/неактивного.
 *  5. BC-TC-070: переключение языка на en, в видимом тексте нет ключей вида 'xxx.yyy' и кириллицы вне
 *     пользовательского содержимого (код, блоки, граф, имена проекта).
 *  6. Метрики оболочки против RESPONSIVE_SPEC/артбордов: TopBar 40, Rail 44, заголовок панели 32,
 *     вкладки редактора 30, StatusBar 22, строка дерева 24.
 *  7. Слои: при открытом AICM ручки изменения размера dockview не оказываются поверх окна (1440×900, 1023×768).
 * Итог — таблица в stdout и JSON e2e/screens/vqa-report.json. Код возврата 1 при нарушениях.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8780';
const PID = process.env.PID ?? 'calc_engine';
const here = path.dirname(fileURLToPath(import.meta.url));
const shotsDir = path.join(here, 'screens');
fs.mkdirSync(shotsDir, { recursive: true });

const api = async (method, p, body) => {
  const r = await fetch(`${BASE}/api/v2${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${await r.text()}`);
  return r.json();
};

// --- данные
const settings0 = await api('GET', '/settings');
await api('PUT', '/settings', { ...settings0, onboarding_done: true, theme: 'dark', language: 'ru' });
const projects = await api('GET', '/projects');
if (!projects.some((p) => p.id === PID)) {
  await api('POST', '/projects', { name: PID, id: PID, template_id: 'calc_engine' });
  await api('POST', `/projects/${PID}/analyze`, {});
  await api('POST', `/projects/${PID}/runs`, {}).catch(() => {});
}

const VIEWPORTS = [
  [1440, 900, 'desktop'],
  [1280, 800, 'desktop'],
  [1100, 800, 'compact'],
  [1023, 768, 'tablet'],
  [820, 1180, 'tablet'],
  [390, 844, 'mobile'],
];
const SCREENS = [
  ['hub', '/'],
  ['code', `/p/${PID}/code`],
  ['blocks', `/p/${PID}/blocks`],
  ['map', `/p/${PID}/map`],
  ['exec', `/p/${PID}/exec`],
  ['agents', `/p/${PID}/agents`],
  ['app', `/p/${PID}/app`],
  ['settings', '/settings'],
];

// VQA_ONLY=screens,metrics,layers,focus,contrast,i18n — выборочный прогон разделов.
const ONLY = (process.env.VQA_ONLY ?? '').split(',').filter(Boolean);
const want = (section) => !ONLY.length || ONLY.includes(section);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const report = { overflow: [], tabs: [], focus: [], contrast: [], i18n: [], metrics: [], layers: [], console: [] };
let current = '';

async function newPage(w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 1024, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') report.console.push(`(${current}) ${m.text().split('\n')[0]}`);
  });
  page.on('pageerror', (e) => report.console.push(`(${current}) [pageerror] ${e.message}`));
  return { ctx, page };
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(900);
}

/* ------------------------------------------------------- 1–2. экраны */
async function checkLayout(page, label) {
  const r = await page.evaluate(() => {
    const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const nav = document.querySelector('.bc-topbar .bc-studio-tabs, [data-testid="t-topbar"] .bc-studio-tabs');
    let clipped = [];
    if (nav) {
      const nr = nav.getBoundingClientRect();
      clipped = [...nav.querySelectorAll('.bc-studio-tab')]
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.left < nr.left - 0.5 || r.right > nr.right + 0.5 || r.right > window.innerWidth;
        })
        .map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());
    }
    return { sw, iw: window.innerWidth, clipped };
  });
  if (r.sw > r.iw) report.overflow.push(`${label}: scrollWidth ${r.sw} > ${r.iw}`);
  if (r.clipped.length) report.tabs.push(`${label}: обрезаны вкладки ${r.clipped.join(', ')}`);
}

for (const theme of want('screens') ? ['dark', 'light'] : []) {
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), theme, language: 'ru' });
  for (const [w, h, kind] of VIEWPORTS) {
    const { ctx, page } = await newPage(w, h);
    for (const [name, url] of SCREENS) {
      const label = `${theme} ${w}×${h} ${name}`;
      current = label;
      await page.goto(BASE + url);
      await settle(page);
      const dt = await page.evaluate(() => document.documentElement.dataset.theme);
      if (dt !== theme) report.overflow.push(`${label}: data-theme=${dt}, ожидалось ${theme}`);
      await checkLayout(page, label);
      await page.screenshot({ path: path.join(shotsDir, `vqa-${theme}-${w}x${h}-${name}.png`) });
    }
    process.stdout.write(`• ${theme} ${w}×${h} (${kind}) — ${SCREENS.length} экранов\n`);
    await ctx.close();
  }
}

/* ------------------------------------------------------- 6. метрики */
if (want('metrics')) {
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), theme: 'dark', language: 'ru', density: 'standard' });
  const { ctx, page } = await newPage(1440, 900);
  current = 'метрики';
  await page.goto(`${BASE}/p/${PID}/code`);
  await settle(page);
  const tree = page.locator('[role="treeitem"][data-path="main.py"]');
  if (await tree.count()) await tree.dblclick();
  await page.waitForTimeout(1200);
  const m = await page.evaluate(() => {
    const h = (s) => {
      const e = document.querySelector(s);
      return e ? Math.round(e.getBoundingClientRect().height) : null;
    };
    const w = (s) => {
      const e = document.querySelector(s);
      return e ? Math.round(e.getBoundingClientRect().width) : null;
    };
    return {
      'TopBar (высота)': [h('.bc-topbar'), 40],
      'Rail (ширина)': [w('.bc-rail'), 44],
      'Заголовок панели dock (высота)': [h('.dv-tabs-and-actions-container'), 32],
      'Вкладки редактора (высота)': [h('.bc-code-tab'), 30],
      'StatusBar (высота)': [h('.bc-statusbar'), 22],
      'Строка дерева (высота)': [h('[role="treeitem"]'), 24],
    };
  });
  for (const [k, [got, want]] of Object.entries(m)) report.metrics.push({ metric: k, got, want, ok: got === want });
  await ctx.close();
}

/* ------------------------------------------- 7. слои: док под модальными окнами */
// Ручки изменения размера dockview (.dv-sash, собственный z-index 99) не должны быть доступны
// поверх модальных окон: в центре каждой ручки верхний элемент — окно AICM или его подложка.
if (want('layers')) {
  for (const [w, h] of [[1440, 900], [1023, 768]]) {
    const { ctx, page } = await newPage(w, h);
    current = `слои ${w}×${h}`;
    await page.goto(`${BASE}/p/${PID}/code`);
    await settle(page);
    await page.locator('[data-testid="ai-chip"]').first().click();
    const aicm = page.locator('[data-testid="aicm"], [role="dialog"]').first();
    const opened = await aicm.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    const r = opened
      ? await page.evaluate(() => {
          const sashes = [...document.querySelectorAll('.dv-sash')].filter((s) => {
            const b = s.getBoundingClientRect();
            return b.width > 0 && b.height > 0 && b.right > 0 && b.bottom > 0 && b.left < innerWidth && b.top < innerHeight;
          });
          const leaks = [];
          for (const s of sashes) {
            const b = s.getBoundingClientRect();
            const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            if (top && top.closest('.bc-dock, .dv-dockview')) leaks.push(`${Math.round(b.left)},${Math.round(b.top)}`);
          }
          return { sashes: sashes.length, leaks };
        })
      : { sashes: 0, leaks: ['модальное окно не открылось'] };
    report.layers.push({ screen: `${w}×${h}`, ...r });
    await page.keyboard.press('Escape');
    await ctx.close();
  }
}

/* ------------------------------------------------------- 3. фокус */
async function focusWalk(page, label, presses = 45) {
  const missing = new Map();
  let seen = 0;
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const desc = `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}`;
      if (el.closest('.monaco-editor, .blocklySvg, .injectionDiv')) return { desc, ok: true, reason: 'editor' };
      // Индикатор = отличие стиля в фокусе от стиля без фокуса (у элемента или соседней «рамки»,
      // как у Checkbox/Switch со скрытым input): outline, box-shadow, рамка или фон.
      const snap = (e) => {
        if (!e) return '';
        const c = getComputedStyle(e);
        const ol = c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0 ? `${c.outlineStyle} ${c.outlineWidth} ${c.outlineColor}` : 'none';
        return [ol, c.boxShadow, c.borderColor, c.backgroundColor].join('|');
      };
      const next = el.nextElementSibling;
      const parent = el.parentElement;
      const focused = [snap(el), snap(next), snap(parent)];
      el.blur();
      const blurred = [snap(el), snap(next), snap(parent)];
      el.focus();
      const changed = focused.some((v, i) => v !== blurred[i]);
      const visible = el.getBoundingClientRect().width > 0;
      return { desc, ok: changed, visible };
    });
    if (!r) continue;
    seen += 1;
    if (!r.ok) missing.set(r.desc, (missing.get(r.desc) ?? 0) + 1);
  }
  report.focus.push({ screen: label, focused: seen, missing: [...missing.keys()] });
}
if (want('focus')) {
  const { ctx, page } = await newPage(1440, 900);
  for (const [name, url] of [['hub', '/'], ['code', `/p/${PID}/code`], ['agents', `/p/${PID}/agents`], ['settings', '/settings']]) {
    current = `фокус ${name}`;
    await page.goto(BASE + url);
    await settle(page);
    await page.mouse.click(1, 1).catch(() => {});
    await focusWalk(page, name);
    if (name === 'code') await page.screenshot({ path: path.join(shotsDir, 'vqa-focus-code.png') });
  }
  await ctx.close();
}

/* ------------------------------------------------------- 4. контраст */
const CONTRAST_TARGETS = [
  // [селектор, роль: main — основной текст (≥ 4.5), secondary — вторичный (≥ 4.5 желательно), inactive — неактивные вкладки/подсказки (≥ 3)]
  ['.bc-topbar__project .bc-ellipsis', 'main'],
  ['.bc-studio-tab[aria-current="page"]', 'main'],
  ['.bc-studio-tab:not([aria-current])', 'inactive'],
  ['.bc-tree__label', 'main'],
  ['.dv-tab.dv-active-tab', 'main'],
  ['.dv-tab:not(.dv-active-tab)', 'inactive'],
  ['.bc-statusbar', 'secondary'],
  ['.bc-cmdk__text', 'secondary'],
  ['.bc-empty__title, .bc-empty h3', 'main'],
  ['.bc-empty__desc, .bc-empty p', 'secondary'],
  ['.bc-btn--primary', 'main'],
  ['.bc-label', 'secondary'],
];
async function contrast(page, label) {
  const rows = await page.evaluate((targets) => {
    const parse = (c) => {
      if (!c) return null;
      let m = /rgba?\(([^)]+)\)/.exec(c);
      if (m) {
        const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
        return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
      }
      m = /color\(srgb ([^)]+)\)/.exec(c);
      if (m) {
        const p = m[1].split(/[ /]+/).filter(Boolean).map(Number);
        return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1];
      }
      return null;
    };
    const blend = (top, bottom) => {
      const a = top[3];
      return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
    };
    const bgOf = (el) => {
      const stack = [];
      for (let e = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && c[3] > 0) {
          stack.push(c);
          if (c[3] >= 1) break;
        }
      }
      let acc = [255, 255, 255, 1];
      for (let i = stack.length - 1; i >= 0; i--) acc = blend(stack[i], acc);
      return acc;
    };
    const lum = ([r, g, b]) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const out = [];
    for (const [sel, role] of targets) {
      // Неактивные (disabled) элементы WCAG 1.4.3 не нормирует — пропускаем.
      const el = [...document.querySelectorAll(sel)].find(
        (e) => e.getBoundingClientRect().width > 0 && (e.textContent ?? '').trim() && !e.closest('[aria-disabled="true"], :disabled'),
      );
      if (!el) continue;
      const bg = bgOf(el);
      let fg = parse(getComputedStyle(el).color);
      if (!fg) continue;
      if (fg[3] < 1) fg = blend(fg, bg);
      const op = parseFloat(getComputedStyle(el).opacity);
      if (op < 1) fg = blend([...fg.slice(0, 3), op], bg);
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      out.push({ sel, role, ratio: Math.round(ratio * 100) / 100, fg: fg.slice(0, 3).map(Math.round).join(','), bg: bg.slice(0, 3).map(Math.round).join(',') });
    }
    return out;
  }, CONTRAST_TARGETS);
  for (const r of rows) {
    const need = r.role === 'inactive' ? 3 : 4.5;
    report.contrast.push({ screen: label, ...r, need, ok: r.ratio >= need });
  }
}
for (const theme of want('contrast') ? ['dark', 'light'] : []) {
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), theme, language: 'ru' });
  const { ctx, page } = await newPage(1440, 900);
  for (const [name, url] of [['hub', '/'], ['code', `/p/${PID}/code`], ['exec', `/p/${PID}/exec`]]) {
    current = `контраст ${theme} ${name}`;
    await page.goto(BASE + url);
    await settle(page);
    await contrast(page, `${theme} ${name}`);
  }
  // Токены: основной и вторичный текст на всех поверхностях.
  const tok = await page.evaluate(() => {
    const probe = document.createElement('div');
    document.body.appendChild(probe);
    const get = (v) => {
      probe.style.color = `var(${v})`;
      return getComputedStyle(probe).color;
    };
    const res = {};
    for (const v of ['--fg', '--fg2', '--fg3', '--bg', '--panel', '--raised', '--sunken', '--acc', '--accfg']) res[v] = get(v);
    probe.remove();
    return res;
  });
  const parse = (c) => (/rgba?\(([^)]+)\)/.exec(c)?.[1].split(/[ ,/]+/).filter(Boolean).map(Number) ?? /color\(srgb ([^)]+)\)/.exec(c)?.[1].split(/[ /]+/).filter(Boolean).map((x) => Number(x) * 255));
  const lum = ([r, g, b]) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const l1 = lum(parse(tok[a]));
    const l2 = lum(parse(tok[b]));
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  };
  for (const fg of ['--fg', '--fg2', '--fg3']) for (const bg of ['--bg', '--panel', '--raised', '--sunken']) {
    const need = fg === '--fg3' ? 3 : 4.5;
    const r = ratio(fg, bg);
    report.contrast.push({ screen: `${theme} токены`, sel: `${fg} на ${bg}`, role: fg === '--fg' ? 'main' : fg === '--fg2' ? 'secondary' : 'inactive', ratio: r, need, ok: r >= need });
  }
  const r = ratio('--accfg', '--acc');
  report.contrast.push({ screen: `${theme} токены`, sel: '--accfg на --acc', role: 'main', ratio: r, need: 4.5, ok: r >= 4.5 });
  await ctx.close();
}

/* ------------------------------------------------------- 5. локализация en */
if (want('i18n')) {
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), theme: 'dark', language: 'en' });
  const ROOTS = 'common|ds|errors|backend|ai|shell|studio|workspace|rail|inbox|status|dock|panels|palette|commands|reveal|mobile|hub|onboarding|settings|exec|arch|appStudio|agentsStudio|bcCode|bcBlocks|bctablet|cmd|cta|aicm|panel|cs|test|ask|ctx|consent|chat';
  const { ctx, page } = await newPage(1440, 900);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [name, url] of [...SCREENS, ['onboarding', '/onboarding']]) {
      current = `en ${w} ${name}`;
      await page.goto(BASE + url);
      await settle(page);
      const lang = await page.evaluate(() => document.documentElement.lang);
      const found = await page.evaluate((roots) => {
        // Пользовательское содержимое (код, блоки, граф, имена файлов и проектов) не проверяем.
        // [lang] — текст, помеченный своим языком (например, название «Русский» в выборе языка); .ub-block — код в блоках.
        const SKIP = '[lang]:not(html), .ub-block, .monaco-editor, .blocklySvg, .blocklyToolboxDiv, .blocklyFlyout, .react-flow__node, .bc-tree, [data-testid="file-tree"], .bc-topbar__project, .bc-exec-src, .bc-exec-out, [data-testid="traceback"], pre, code, iframe, .bc-hub-cell-name, .ab-canvas, [data-testid="ab-ui-canvas"], .m-code, .bc-mono';
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const keyRe = new RegExp(`(^|[^\\w./-])((?:${roots})(?::[a-zA-Z]\\w*)?(?:\\.[a-zA-Z_]\\w*){1,})(?![\\w(])`, 'g');
        const nsRe = /\b(ai|bcCode|bcBlocks|bctablet):[a-zA-Z]+(\.[a-zA-Z_]+)+/g;
        const keys = new Set();
        const cyr = new Set();
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const el = n.parentElement;
          if (!el || el.closest(SKIP)) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          const t = n.textContent ?? '';
          for (const m of t.matchAll(keyRe)) keys.add(m[2]);
          for (const m of t.matchAll(nsRe)) keys.add(m[0]);
          if (/[А-Яа-яЁё]/.test(t)) cyr.add(t.trim().slice(0, 60));
        }
        return { keys: [...keys], cyr: [...cyr] };
      }, ROOTS);
      if (found.keys.length || found.cyr.length || lang !== 'en') report.i18n.push({ screen: `${w} ${name}`, lang, keys: found.keys, cyrillic: found.cyr.slice(0, 12) });
      if (w === 1440 && ['hub', 'code', 'exec', 'settings'].includes(name)) await page.screenshot({ path: path.join(shotsDir, `vqa-en-${name}.png`) });
      if (w === 390 && name === 'hub') await page.screenshot({ path: path.join(shotsDir, 'vqa-en-mobile-hub.png') });
    }
  }
  await ctx.close();
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), language: 'ru', theme: 'dark' });
}

await browser.close();

/* ------------------------------------------------------- отчёт */
fs.writeFileSync(path.join(shotsDir, 'vqa-report.json'), JSON.stringify(report, null, 2));
const fails = [];
console.log('\n== Переполнение по горизонтали ==');
console.log(report.overflow.length ? report.overflow.join('\n') : 'нет (6 размеров × 2 темы × 8 экранов)');
if (report.overflow.length) fails.push('overflow');
console.log('\n== Вкладки студий в шапке ==');
console.log(report.tabs.length ? report.tabs.join('\n') : 'все видны');
if (report.tabs.length) fails.push('tabs');
console.log('\n== Метрики оболочки (1440×900, плотность standard) ==');
for (const m of report.metrics) console.log(`${m.ok ? 'ok ' : 'DIFF'} ${m.metric}: ${m.got} (спецификация ${m.want})`);
console.log('\n== Слои: ручки дока под модальным окном ==');
for (const l of report.layers) console.log(`${l.leaks.length ? 'FAIL' : 'ok  '} ${l.screen}: ручек на экране ${l.sashes}${l.leaks.length ? `; поверх окна: ${l.leaks.join('; ')}` : ''}`);
if (report.layers.some((l) => l.leaks.length)) fails.push('layers');
console.log('\n== BC-TC-071 фокус (Tab) ==');
for (const f of report.focus) console.log(`${f.missing.length ? 'FAIL' : 'ok  '} ${f.screen}: элементов в фокусе ${f.focused}${f.missing.length ? `; без индикатора: ${f.missing.join(', ')}` : ''}`);
if (report.focus.some((f) => f.missing.length)) fails.push('focus');
console.log('\n== BC-TC-072 контраст ==');
for (const c of report.contrast) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.screen} · ${c.sel} (${c.role}): ${c.ratio}:1 (нужно ≥ ${c.need})`);
if (report.contrast.some((c) => !c.ok && c.role === 'main')) fails.push('contrast');
console.log('\n== BC-TC-070 локализация en ==');
if (!report.i18n.length) console.log('ключей i18n и кириллицы в интерфейсе нет');
for (const r of report.i18n) console.log(`${r.screen} [lang=${r.lang}]: ключи ${JSON.stringify(r.keys)}; кириллица ${JSON.stringify(r.cyrillic)}`);
if (report.i18n.some((r) => r.keys.length || r.lang !== 'en')) fails.push('i18n-keys');
console.log('\n== Консоль ==');
console.log(report.console.length ? report.console.join('\n') : 'ошибок нет');
if (report.console.length) fails.push('console');
console.log(`\nИтог: ${fails.length ? 'нарушения: ' + fails.join(', ') : 'нарушений нет'}`);
if (fails.length) process.exitCode = 1;
