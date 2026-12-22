/**
 * Ручная проверка фундамента (не входит в vitest): backend на :8765 и `vite --port 5173` должны работать
 * (BC_URL переопределяет адрес). Нужен чистый каталог данных (первый запуск, нет проекта calc_engine).
 *   node e2e/foundation-smoke.mjs
 * Сценарий: первый запуск → онбординг (пропустить) → Hub → создать проект из шаблона calc_engine →
 * открыть его → вернуться в Hub → переключить тему в настройках. Скриншоты: e2e/screens/foundation-*.png.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:5173';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `foundation-${name}.png`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
const failed = [];
page.on('response', (r) => {
  if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url()}`);
});

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};

try {
  await step('первый запуск → онбординг', async () => {
    await page.goto(BASE + '/');
    await page.waitForURL('**/onboarding', { timeout: 10_000 });
    await page.getByTestId('onboarding').waitFor();
    await page.getByTestId('onb-next').click();
    await page.getByTestId('onb-next').click(); // → тема
    await page.screenshot({ path: shot('onboarding') });
  });

  await step('пропустить онбординг → Hub (первый запуск)', async () => {
    await page.getByTestId('onb-skip').click();
    await page.waitForURL(BASE + '/');
    await page.getByTestId('hub-first-run').waitFor();
    await page.getByTestId('template-grid').waitFor();
    await page.screenshot({ path: shot('hub-first-run') });
  });

  await step('создать проект из шаблона calc_engine', async () => {
    await page.locator('[data-template="calc_engine"]').first().click();
    await page.getByTestId('create-name').waitFor();
    await page.getByTestId('create-submit').click();
    await page.waitForURL('**/p/calc_engine/blocks', { timeout: 15_000 });
    await page.getByTestId('ub-studio').waitFor();
    await page.waitForTimeout(600);
    await page.screenshot({ path: shot('workspace') });
  });

  await step('вернуться в Hub и открыть проект из инспектора', async () => {
    await page.getByRole('link', { name: /BlockCode/ }).first().click();
    await page.waitForURL(BASE + '/');
    // Инспектор открывается выбором проекта в таблице.
    await page.getByRole('table').getByRole('row').nth(1).click();
    await page.getByTestId('project-inspector').waitFor();
    await page.getByTestId('upg-summary').waitFor({ timeout: 10_000 });
    await page.screenshot({ path: shot('hub') });
    await page.getByTestId('open-blocks').click();
    await page.waitForURL('**/p/calc_engine/blocks');
  });

  await step('переключить тему на светлую в настройках', async () => {
    await page.goto(BASE + '/settings');
    await page.getByTestId('settings').waitFor();
    await page.getByRole('radio', { name: /Светлая/ }).first().click();
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (theme !== 'light') throw new Error(`data-theme=${theme}`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('settings-light') });
    await page.goto(BASE + '/p/calc_engine/code');
    await page.getByTestId('code-studio').waitFor();
    const persisted = await page.evaluate(() => document.documentElement.dataset.theme);
    if (persisted !== 'light') throw new Error(`после перезагрузки data-theme=${persisted}`);
    await page.waitForTimeout(600);
    await page.screenshot({ path: shot('workspace-light') });
  });
} catch (e) {
  console.log('FAIL');
  console.error(e);
  await page.screenshot({ path: shot('failure') }).catch(() => undefined);
  process.exitCode = 1;
}

if (failed.length) console.log(`HTTP-ответы ≥ 400 (${failed.length}):\n${failed.join('\n')}`);
console.log(problems.length ? `Сообщения консоли (${problems.length}):\n${problems.join('\n')}` : 'Ошибок и предупреждений в консоли нет');
if (problems.some((p) => p.includes('error'))) process.exitCode = 1;
await browser.close();
