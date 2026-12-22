/**
 * Ручная проверка студий «Карта архитектуры» и «Исполнение» (не входит в vitest).
 * Нужны backend и `vite`: BC_URL (по умолчанию http://127.0.0.1:5182) проксирует /api на backend.
 *   node e2e/studios-map-exec.mjs
 * Сценарий: проект из шаблона calc_engine (создаётся через API) → анализ (пустая карта или «Обновить анализ») →
 * граф в режимах «Модули», «Классы», «Вызовы» → запуск main.py в режиме записи (ZeroDivisionError
 * в calculator/ops.py:9, переход к ошибке, шаги повтора) → событие → код → live-запуск →
 * режим «Исполнение» на карте. Скриншоты: e2e/screens/map-*.png, exec-*.png.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:5182';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `${name}.png`);

// Проект создаём заранее через API — сценарий не зависит от состояния Hub.
const api = async (method, p, body) => {
  const r = await fetch(`${BASE}/api/v2${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${await r.text()}`);
  return r.json();
};
await api('PUT', '/settings', { ...(await api('GET', '/settings')), onboarding_done: true }).catch(() => {});
const project = await api('POST', '/projects', { name: `e2e map/exec ${Date.now() % 100000}`, template_id: 'calc_engine' });
const pid = project.id;

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
let current = 'старт'; // шаг, на котором возникла ошибка консоли
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`(${current}) [console.error] ${m.text().split('\n')[0]}`);
});
page.on('pageerror', (e) => problems.push(`(${current}) [pageerror] ${e.message}`));

const step = async (name, fn) => {
  current = name;
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
// Режимы карты идут в фиксированном порядке: overview, modules, classes, calls, exec, canvas.
const MODES = ['overview', 'modules', 'classes', 'calls', 'exec', 'canvas'];
const pickMode = async (m) => {
  await page.getByTestId('arch-mode').locator('.bc-select__trigger').click();
  await page.locator(`.bc-option[data-value="${m}"]`).click();
  await page.locator(`.bc-arch[data-mode="${m}"]`).waitFor({ timeout: 5_000 });
};
const nodes = () => page.locator('.react-flow__node');

try {
  await step(`карта: анализ проекта (${pid})`, async () => {
    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/map`);
    // Шаблонный проект может быть проанализирован при создании: тогда — «Обновить анализ» в панели.
    const empty = page.locator('.bc-arch button', { hasText: /Проанализировать проект|Analyze project/ });
    const refresh = page.locator('.bc-arch__bar button', { hasText: /Обновить анализ|Refresh analysis/ });
    await Promise.race([empty.waitFor({ timeout: 15_000 }), nodes().first().waitFor({ timeout: 15_000 })]);
    const btn = (await empty.isVisible()) ? empty : refresh;
    if (btn === empty) await page.screenshot({ path: shot('map-empty') });
    const done = page
      .waitForResponse((r) => /\/analyze$/.test(r.url()) && r.request().method() === 'POST', { timeout: 30_000 })
      .catch((e) => e);
    await btn.click();
    const res = await done;
    expect(!(res instanceof Error), `нет ответа POST /analyze (${btn === empty ? 'пустая карта' : 'панель'})`);
    expect(res.ok(), `POST /analyze → ${res.status()}`);
    await nodes().first().waitFor({ timeout: 30_000 });
  });

  for (const m of ['modules', 'classes', 'calls']) {
    await step(`карта: режим ${m}`, async () => {
      await pickMode(m);
      await nodes().first().waitFor({ timeout: 15_000 });
      await page.waitForTimeout(900); // ELK + fitView
      const n = await nodes().count();
      expect(n >= 3, `в режиме ${m} всего ${n} узлов`);
      if (m === 'modules') {
        // выделение узла → инспектор
        await page.locator('.react-flow__node[data-id$="calculator.evaluator"]').first().click();
        await page.getByTestId('map-inspector').waitFor();
      }
      await page.screenshot({ path: shot(`map-${m}`) });
    });
  }

  await step('исполнение: запись main.py → ZeroDivisionError в ops.py:9', async () => {
    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/exec`);
    await page.getByTestId('exec-studio').waitFor();
    await page.getByTestId('mode-recorded').click();
    await page.getByTestId('run-start').or(page.getByTestId('run-first')).first().click();
    await page.getByTestId('badge-recorded').waitFor({ timeout: 20_000 });
    await page.getByTestId('replay-step').waitFor({ timeout: 20_000 });
    await page.getByTestId('to-error').click();
    const tb = page.getByTestId('exec-studio').getByTestId('traceback');
    await tb.waitFor({ timeout: 10_000 });
    const text = await tb.innerText();
    expect(/ZeroDivisionError/.test(text), 'в traceback нет ZeroDivisionError');
    expect(/ops\.py/.test(text) && /\b9\b/.test(text), `в traceback нет ops.py:9: ${text.slice(0, 300)}`);
    await page.getByTestId('call-stack').waitFor();
    await page.screenshot({ path: shot('exec-recorded-error') });
  });

  await step('исполнение: шаги повтора назад/вперёд', async () => {
    const before = await page.getByTestId('replay-step').innerText();
    await page.getByTestId('step-prev').click();
    await page.getByTestId('step-prev').click();
    const after = await page.getByTestId('replay-step').innerText();
    expect(before !== after, `шаг не изменился: ${before}`);
    await page.getByTestId('step-next').click();
    await page.getByTestId('vars').waitFor();
    await page.screenshot({ path: shot('exec-replay') });
  });

  await step('исполнение: событие → код', async () => {
    await page.getByTestId('to-error').click();
    await page.getByTestId('event-to-code').click();
    await page.waitForURL(/\/code/, { timeout: 10_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: shot('exec-to-code') });
  });

  await step('исполнение: live-запуск (SSE)', async () => {
    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/exec`);
    await page.getByTestId('exec-studio').waitFor();
    await page.getByTestId('mode-live').click();
    await page.getByTestId('run-start').or(page.getByTestId('run-first')).first().click();
    await page.getByTestId('badge-live').waitFor({ timeout: 10_000 });
    await page.screenshot({ path: shot('exec-live') });
    await page.getByTestId('replay-step').waitFor({ timeout: 20_000 });
    const tb = await page.getByTestId('exec-studio').getByTestId('traceback').innerText();
    expect(/ZeroDivisionError/.test(tb), 'live: нет ZeroDivisionError');
    await page.getByTestId('run-history').waitFor();
    await page.screenshot({ path: shot('exec-live-done') });
  });

  await step('карта: режим «Исполнение» после запусков', async () => {
    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/map`);
    await pickMode('exec');
    await nodes().first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: shot('map-exec') });
  });
} catch (e) {
  console.log('FAIL');
  console.error(e);
  await page.screenshot({ path: shot('map-exec-failure') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  await api('DELETE', `/projects/${encodeURIComponent(pid)}?confirm=${encodeURIComponent(pid)}`).catch(() => {});
}

if (problems.length) {
  console.log(`\nОшибки консоли (${problems.length}):`);
  for (const p of problems) console.log('  ' + p);
  process.exitCode = 1;
} else {
  console.log('\nОшибок консоли нет.');
}
