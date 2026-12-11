/**
 * PWA IDE: manifest, service worker, offline-страница, отсутствие /api в кеше.
 * Требуется production-сборка: (cd frontend && npx vite build). Скрипт сам запускает backend
 * (.venv, порт BC_PORT, по умолчанию 8833) с BLOCKCODE_STATIC_DIR=frontend/dist и временным каталогом данных.
 * Либо BC_URL=<адрес уже работающего backend с той же сборкой>.
 *   node e2e/pwa.mjs
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const repo = path.resolve(root, '..');
const dist = path.join(root, 'dist');
const tokens = JSON.parse(readFileSync(path.join(root, 'src/ds/tokens.json'), 'utf8'));

function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const base of ['/opt/pw-browsers']) {
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
      const p = path.join(base, d, 'chrome-linux64', 'chrome');
      if (existsSync(p)) return p;
    }
  }
  return '/usr/bin/google-chrome';
}

let server = null;
let dataDir = null;
let BASE = process.env.BC_URL ?? '';
if (!BASE) {
  if (!existsSync(path.join(dist, 'sw.js'))) throw new Error('нет frontend/dist/sw.js: выполните npx vite build');
  const port = Number(process.env.BC_PORT ?? 8833);
  dataDir = mkdtempSync(path.join(tmpdir(), 'bc-pwa-'));
  BASE = `http://127.0.0.1:${port}`;
  server = spawn(path.join(repo, '.venv', 'bin', 'python'), ['-m', 'uvicorn', 'blockcode.api.app:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'], {
    cwd: path.join(repo, 'backend'),
    env: { ...process.env, BLOCKCODE_DATA_DIR: dataDir, BLOCKCODE_STATIC_DIR: dist },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* ждём */ }
    await new Promise((r) => setTimeout(r, 300));
  }
}

const problems = [];
const check = (cond, msg) => { if (!cond) problems.push(msg); };
const step = async (name, fn) => { process.stdout.write(`• ${name} … `); await fn(); console.log('ok'); };
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  await step('manifest валиден, иконки на месте', async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    check(/<link rel="manifest" href="\/manifest\.webmanifest">/.test(html), 'нет <link rel="manifest">');
    const res = await fetch(`${BASE}/manifest.webmanifest`);
    check(res.ok, `manifest: HTTP ${res.status}`);
    const m = await res.json();
    check(m.name === 'BlockCode AI' && m.short_name === 'BlockCode', 'name/short_name');
    check(m.start_url === '/' && m.scope === '/' && m.display === 'standalone', 'start_url/scope/display');
    check(m.theme_color === tokens.color.dark.bg && m.background_color === tokens.color.dark.bg, 'цвета не из токенов');
    for (const size of [192, 512]) {
      for (const purpose of ['any', 'maskable']) {
        const icon = m.icons.find((i) => i.sizes === `${size}x${size}` && i.purpose === purpose);
        check(!!icon, `нет иконки ${size} ${purpose}`);
        if (!icon) continue;
        const r = await fetch(BASE + icon.src);
        const buf = Buffer.from(await r.arrayBuffer());
        check(r.ok && buf.subarray(1, 4).toString() === 'PNG', `иконка ${icon.src} не PNG`);
        check(pngSize(buf).join('x') === `${size}x${size}`, `иконка ${icon.src}: размер ${pngSize(buf).join('x')}`);
      }
    }
  });

  await step('service worker регистрируется и управляет страницей', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    check(scope === `${BASE}/`, `scope ${scope}`);
    await page.reload({ waitUntil: 'networkidle' });
    check(await page.evaluate(() => !!navigator.serviceWorker.controller), 'после перезагрузки страница не под управлением SW');
  });

  await step('/api не кешируется, статические ассеты кешируются', async () => {
    // Запросы к API со страницы (через SW): список проектов, настройки, health.
    await page.evaluate(async () => {
      await fetch('/api/v2/projects');
      await fetch('/api/v2/settings');
      await fetch('/api/health');
      await fetch('/api/v2/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'pwa-check', template_id: 'empty_python' }) });
    });
    await page.goto(`${BASE}/p/pwa-check/code`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const cached = await page.evaluate(async () => {
      const out = [];
      for (const name of await caches.keys()) {
        const c = await caches.open(name);
        for (const req of await c.keys()) out.push(new URL(req.url).pathname);
      }
      return out;
    });
    check(cached.length > 0, 'кеш пуст');
    check(!cached.some((p) => p.startsWith('/api')), `в кеше есть API: ${cached.filter((p) => p.startsWith('/api')).join(', ')}`);
    check(!cached.includes('/') && !cached.includes('/index.html') && !cached.includes('/sw.js'), 'в кеше HTML приложения или sw.js');
    check(cached.some((p) => /^\/assets\/index-[\w-]+\.js$/.test(p)), 'главный скрипт сборки не закеширован');
    check(cached.includes('/offline.html'), 'offline.html не в кеше');
    const sample = cached.filter((p) => p.startsWith('/assets/')).length;
    console.log(`(в кеше ${cached.length} файлов, из них assets: ${sample}, /api: 0) `);
  });

  await step('без сети — offline-страница (ru/en)', async () => {
    await ctx.setOffline(true);
    await page.goto(`${BASE}/p/pwa-check/map`).catch(() => undefined);
    await page.getByText('Нет соединения с сервером BlockCode AI').waitFor({ timeout: 10_000 });
    check(await page.getByText('No connection to the BlockCode AI server').isVisible(), 'нет английского текста');
    check(await page.getByText('Облачные функции и AI-провайдеры без сети недоступны.').isVisible(), 'нет честного пояснения');
    await page.screenshot({ path: path.join(here, 'screens', 'pwa-offline.png') }).catch(() => undefined);
    // API без сети не отдаётся из кеша.
    const apiOffline = await page.evaluate(async () => {
      try { await fetch('/api/v2/projects'); return 'ответ'; } catch { return 'ошибка сети'; }
    });
    check(apiOffline === 'ошибка сети', `API без сети: ${apiOffline}`);
    await ctx.setOffline(false);
  });

  await ctx.close();
} finally {
  await browser.close();
  if (server) server.kill('SIGTERM');
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}

if (problems.length) {
  console.log(`\nПроблемы (${problems.length}):`);
  for (const p of problems) console.log('  ' + p);
  process.exit(1);
}
console.log('\nPWA: OK');
