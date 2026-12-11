/**
 * Размещение на одном домене: сайт `/`, IDE `/app/`, API `/api/` — одним backend.
 *   VITE_BASE=/app/ VITE_DOCS_URL=/docs/ npx vite build --outDir /tmp/bc-dist-app
 *   (cd ../website && npm run build)
 *   APP_DIST=/tmp/bc-dist-app node e2e/base-path.mjs
 * Backend запускается с BLOCKCODE_APP_BASE=/app/, BLOCKCODE_SITE_BASE=/ (порт BC_PORT, по умолчанию 8834).
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const appDist = process.env.APP_DIST ?? '/tmp/bc-dist-app';
const siteDist = path.join(repo, 'website', 'dist');
for (const d of [appDist, siteDist]) if (!existsSync(path.join(d, 'index.html'))) throw new Error(`нет сборки: ${d}`);
const chrome = process.env.CHROME ?? (() => {
  const base = '/opt/pw-browsers';
  const d = existsSync(base) ? readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()[0] : null;
  return d ? path.join(base, d, 'chrome-linux64', 'chrome') : '/usr/bin/google-chrome';
})();
const port = Number(process.env.BC_PORT ?? 8834);
const BASE = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(path.join(tmpdir(), 'bc-base-'));
const server = spawn(path.join(repo, '.venv', 'bin', 'python'), ['-m', 'uvicorn', 'blockcode.api.app:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'], {
  cwd: path.join(repo, 'backend'),
  env: { ...process.env, BLOCKCODE_DATA_DIR: dataDir, BLOCKCODE_STATIC_DIR: appDist, BLOCKCODE_APP_BASE: '/app/', BLOCKCODE_SITE_DIR: siteDist, BLOCKCODE_SITE_BASE: '/' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* ждём */ }
  await new Promise((r) => setTimeout(r, 300));
}

const problems = [];
const check = (c, m) => { if (!c) problems.push(m); };
const browser = await chromium.launch({ executablePath: chrome, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url()}`); });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  check((await page.title()).startsWith('BlockCode AI 2.0'), 'сайт не открылся по /');
  await page.request.put(`${BASE}/api/v2/settings`, { data: { onboarding_done: true } });
  const pid = (await (await page.request.post(`${BASE}/api/v2/projects`, { data: { name: 'calc', template_id: 'calc_engine' } })).json()).id;
  await page.goto(`${BASE}/app/p/${pid}/blocks`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  check(page.url() === `${BASE}/app/p/${pid}/blocks`, `URL студии: ${page.url()}`);
  await page.keyboard.press('Alt+2');
  await page.waitForURL(`${BASE}/app/p/${pid}/code`, { timeout: 10_000 });
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  check(scope === `${BASE}/app/`, `scope SW: ${scope}`);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('topbar-docs').click()]);
  await popup.waitForLoadState();
  check(popup.url() === `${BASE}/docs/`, `документация: ${popup.url()}`);
  check((await popup.title()).startsWith('Developer Center'), `заголовок документации: ${await popup.title()}`);
  console.log(`сайт /, IDE /app/p/${pid}/code, SW scope ${scope}, документация ${popup.url()}`);
} finally {
  await browser.close();
  server.kill('SIGTERM');
  rmSync(dataDir, { recursive: true, force: true });
}
if (problems.length) {
  console.log(`Проблемы (${problems.length}):`);
  for (const p of problems) console.log('  ' + p);
  process.exit(1);
}
console.log('Базовый путь /app/: OK');
