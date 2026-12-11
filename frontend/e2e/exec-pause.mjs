/**
 * Live Execution: настоящая пауза и продолжение (RQ-022-02) в браузере.
 *   BC_URL=http://127.0.0.1:8820 node e2e/exec-pause.mjs
 * Сценарий: проект с длинным циклом → «Живое исполнение» → «Пауза» → исполнитель подтверждает паузу
 * (статус «пауза · файл:строка»), за 1,5 с счётчик событий не растёт → «Продолжить» → запуск завершается ok,
 * в истории запуска paused_ms > 0 и ревизия проекта.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8820';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `${name}.png`);
const enc = encodeURIComponent;
const api = async (method, p, body) => {
  const r = await fetch(`${BASE}/api/v2${p}`, {
    method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${await r.text()}`);
  return r.json();
};
await api('PUT', '/settings', { ...(await api('GET', '/settings')), onboarding_done: true }).catch(() => {});
const project = await api('POST', '/projects', { name: `e2e pause ${Date.now() % 100000}`, template_id: 'empty_python' });
const pid = project.id;
await api('PATCH', `/projects/${enc(pid)}`, {
  settings: { ...(project.settings ?? {}), execution: { ...(project.settings?.execution ?? {}), timeout_s: 30, max_steps: 5000000, max_events: 50000 } },
});
await api('PUT', `/projects/${enc(pid)}/files/content`, {
  path: 'main.py', content: 'total = 0\nfor i in range(300000):\n    total += i\nprint(total)\n', source: 'code',
});

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const step = async (name, fn) => { process.stdout.write(`• ${name} … `); await fn(); console.log('ok'); };
const status = () => page.getByTestId('exec-studio').locator('.bc-exec-controls, [role="status"]').first();
try {
  await step('живой запуск и пауза', async () => {
    await page.goto(`${BASE}/p/${enc(pid)}/exec`);
    await page.getByTestId('exec-studio').waitFor({ timeout: 20_000 });
    await page.getByTestId('mode-live').click();
    await page.getByTestId('run-start').click();
    const pause = page.getByTestId('live-pause');
    await pause.waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => !document.querySelector('[data-testid="live-pause"]')?.getAttribute('aria-disabled'), null, { timeout: 20_000 });
    await pause.click();
    await page.getByTestId('live-resume').waitFor({ timeout: 10_000 });
    await page.getByText(/пауза · main\.py:\d+/).first().waitFor({ timeout: 10_000 });
  });
  await step('на паузе счётчик событий не растёт', async () => {
    const read = async () => Number((await page.getByText(/пауза · main\.py:\d+ · \d+ событий/).first().innerText()).match(/(\d+) событий/)[1]);
    const a = await read();
    await page.waitForTimeout(1500);
    const b = await read();
    expect(a === b && a > 0, `события выросли на паузе: ${a} → ${b}`);
    await page.screenshot({ path: shot('exec-paused') });
  });
  await step('продолжение и завершение', async () => {
    await page.getByTestId('live-resume').click();
    await page.getByTestId('run-start').waitFor({ timeout: 60_000 });
    const runs = await api('GET', `/projects/${enc(pid)}/runs`);
    const run = await api('GET', `/projects/${enc(pid)}/runs/${enc(runs[0].run_id)}`);
    expect(run.status === 'ok', `статус ${run.status}`);
    expect(run.pauses === 1 && run.paused_ms >= 1400, `pauses=${run.pauses} paused_ms=${run.paused_ms}`);
    expect(run.revision === (await api('GET', `/projects/${enc(pid)}`)).revision, 'ревизия запуска');
    await page.getByText(/пауза \d+ мс/).first().waitFor({ timeout: 5_000 });
    await page.screenshot({ path: shot('exec-resumed') });
  });
} catch (e) {
  console.log('FAIL');
  await page.screenshot({ path: shot('exec-pause-fail') }).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
