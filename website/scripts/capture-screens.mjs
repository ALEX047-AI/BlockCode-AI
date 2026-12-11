#!/usr/bin/env node
/**
 * Снимки экранов для сайта — только с реально работающей IDE (production-сборка + backend).
 *
 *   (cd frontend && npx vite build)
 *   node website/scripts/capture-screens.mjs
 *
 * Скрипт сам запускает backend (uvicorn из .venv) на свободном порту из диапазона BC_PORT (по умолчанию 8831)
 * с BLOCKCODE_STATIC_DIR=frontend/dist и временным BLOCKCODE_DATA_DIR, создаёт демо-проект calc_engine
 * (помечен в продукте как демо), выполняет настоящий запуск программы и снимает экраны в тёмной и светлой
 * темах: настольные 1440×900 и мобильные 390×844. Результат — website/public/screens/*.webp и index.json.
 * Можно указать уже работающий backend: BC_URL=http://127.0.0.1:8765 (данные в нём будут изменены!).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome } from './chrome.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const outDir = path.join(repo, 'website', 'public', 'screens');
const dist = path.join(repo, 'frontend', 'dist');
const python = process.env.BC_PYTHON ?? path.join(repo, '.venv', 'bin', 'python');
const port = Number(process.env.BC_PORT ?? 8831);

let server = null;
let dataDir = null;
let BASE = process.env.BC_URL ?? '';

async function waitHealth(url, ms = 30_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.ok) return;
    } catch {
      /* ещё не запущен */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`backend не ответил: ${url}`);
}

async function api(method, p, body) {
  const r = await fetch(`${BASE}/api/v2${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${await r.text()}`);
  return r.json();
}

if (!BASE) {
  if (!existsSync(path.join(dist, 'index.html'))) throw new Error('Нет frontend/dist: выполните (cd frontend && npx vite build)');
  dataDir = mkdtempSync(path.join(tmpdir(), 'bc-site-screens-'));
  BASE = `http://127.0.0.1:${port}`;
  server = spawn(python, ['-m', 'uvicorn', 'blockcode.api.app:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'], {
    cwd: path.join(repo, 'backend'),
    env: { ...process.env, BLOCKCODE_DATA_DIR: dataDir, BLOCKCODE_STATIC_DIR: dist },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

const shots = {};
const problems = [];
let browser;
try {
  await waitHealth(BASE);
  // Подготовка: онбординг пройден, демо-проект calc_engine, настоящий запуск программы.
  await api('PUT', '/settings', { theme: 'dark', language: 'ru', density: 'standard', onboarding_done: true });
  const projects = await api('GET', '/projects');
  let demo = projects.find((p) => p.template === 'calc_engine');
  if (!demo) demo = await api('POST', '/projects', { name: 'Python Calculator', template_id: 'calc_engine' });
  const pid = demo.id;
  await api('POST', `/projects/${pid}/analyze`);
  const run = await api('POST', `/projects/${pid}/runs`, { label: 'site-screens' });
  console.log(`проект ${pid}, запуск ${run.run_id}: ${run.status}, событий ${run.events.length}`);

  browser = await launchChrome();
  const converter = await browser.newPage();
  const toWebp = async (png, quality) => {
    const b64 = png.toString('base64');
    const dataUrl = await converter.evaluate(async ({ b64, quality }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return c.toDataURL('image/webp', quality);
    }, { b64, quality });
    return Buffer.from(dataUrl.split(',')[1], 'base64');
  };

  const tid = (page, id) => page.getByTestId(id);
  const DESKTOP = [
    { name: 'hub', path: '/' },
    { name: 'blocks', path: `/p/${pid}/blocks`, after: async (page) => {
      // Настоящий импорт main.py в блоки (если блоков ещё нет).
      const btn = tid(page, 'blocks-import');
      if (await btn.count()) {
        await btn.first().click();
        await page.waitForTimeout(2500);
      }
    } },
    { name: 'code', path: `/p/${pid}/code` },
    { name: 'map', path: `/p/${pid}/map` },
    { name: 'exec', path: `/p/${pid}/exec`, after: async (page) => {
      // Настоящий записанный запуск из интерфейса и переход к ошибке ZeroDivisionError демо-сюжета.
      await tid(page, 'run-start').click();
      await tid(page, 'replay-step').waitFor({ timeout: 30_000 });
      await tid(page, 'to-error').click();
    } },
    { name: 'agents', path: `/p/${pid}/agents`, after: async (page) => {
      await tid(page, 'ag-left').waitFor({ timeout: 15_000 });
      if (!(await tid(page, 'ag-wf-wf_text_analysis').count())) {
        const center = tid(page, 'ag-add-demos-center');
        await ((await center.count()) ? center : tid(page, 'ag-add-demos').first()).click();
        await tid(page, 'ag-wf-wf_text_analysis').waitFor({ timeout: 15_000 });
      }
      await tid(page, 'ag-wf-wf_text_analysis').click();
    } },
    { name: 'app', path: `/p/${pid}/app`, after: async (page) => {
      await tid(page, 'app-studio').waitFor({ timeout: 15_000 });
      const create = tid(page, 'ab-create-template');
      if (await create.count()) await create.click();
      await tid(page, 'ab-ui-canvas').waitFor({ timeout: 15_000 });
    } },
    { name: 'aicm', path: `/p/${pid}/code`, after: async (page) => {
      await page.keyboard.press('Control+Alt+A');
      await page.getByRole('dialog').first().waitFor({ timeout: 10_000 });
    } },
    { name: 'settings', path: '/settings' },
  ];
  const MOBILE = [
    { name: 'hub', path: '/' },
    { name: 'code', path: `/p/${pid}/code` },
    { name: 'map', path: `/p/${pid}/map` },
    { name: 'exec', path: `/p/${pid}/exec` },
  ];

  mkdirSync(outDir, { recursive: true });
  for (const theme of ['dark', 'light']) {
    await api('PUT', '/settings', { theme, language: 'ru', density: 'standard', onboarding_done: true });
    for (const [form, list, viewport, scale] of [
      ['desktop', DESKTOP, { width: 1440, height: 900 }, 1],
      ['mobile', MOBILE, { width: 390, height: 844 }, 2],
    ]) {
      for (const s of list) {
        const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, isMobile: form === 'mobile', hasTouch: form === 'mobile', locale: 'ru-RU', reducedMotion: 'reduce' });
        const page = await ctx.newPage();
        page.on('pageerror', (e) => problems.push(`${s.name}/${theme}/${form}: ${e.message}`));
        await page.goto(BASE + s.path, { waitUntil: 'networkidle' });
        await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme, { timeout: 10_000 });
        await page.waitForTimeout(1500);
        if (s.after) await s.after(page);
        await page.waitForTimeout(800);
        // Уведомления закрываются их собственной кнопкой «Закрыть», чтобы не перекрывать экран.
        for (let i = 0; i < 6 && (await page.getByTestId('toast').count()); i++) {
          await page.getByTestId('toast').first().locator('button[aria-label]').last().click();
          await page.waitForTimeout(200);
        }
        const png = await page.screenshot({ type: 'png' });
        const webp = await toWebp(png, form === 'mobile' ? 0.8 : 0.82);
        const key = `${s.name}-${theme}-${form}`;
        writeFileSync(path.join(outDir, `${key}.webp`), webp);
        shots[key] = { file: `${key}.webp`, width: viewport.width * scale, height: viewport.height * scale };
        console.log(`  ${key}.webp ${(webp.length / 1024).toFixed(0)} КБ`);
        await ctx.close();
      }
    }
  }
  writeFileSync(
    path.join(outDir, 'index.json'),
    `${JSON.stringify({
      captured_at: new Date().toISOString().slice(0, 10),
      source: 'Production-сборка IDE (frontend/dist) + backend, демо-проект calc_engine, scripts/capture-screens.mjs',
      screens: Object.fromEntries(Object.entries(shots).sort(([a], [b]) => a.localeCompare(b))),
    }, null, 2)}\n`,
  );
  if (problems.length) {
    console.log('Ошибки страниц IDE во время съёмки:');
    for (const p of problems) console.log('  ', p);
  }
  console.log(`Готово: ${Object.keys(shots).length} снимков → ${path.relative(repo, outDir)}/`);
} finally {
  await browser?.close();
  if (server) server.kill('SIGTERM');
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}
