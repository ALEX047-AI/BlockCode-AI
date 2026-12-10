/**
 * Ручная проверка Agent Studio и App Builder (не входит в vitest). Нужны backend и vite:
 *   BLOCKCODE_DATA_DIR=/tmp/bc-aa uvicorn blockcode.api.app:app --port 8774
 *   BLOCKCODE_BACKEND_URL=http://127.0.0.1:8774 npx vite --port 5184
 *   BC_URL=http://127.0.0.1:5184 node e2e/studios-agents-app.mjs
 * Сценарий: проект calc_engine → Agent Studio: Structured Text Analysis выполняется без AI,
 * calc_assistant блокируется на LLM (AI не подключён), ветка Human Approval →
 * App Builder: шаблон calc_web, добавить кнопку, Preview, Export check, скачать zip.
 * Скриншоты: e2e/screens/agents-*.png, app-*.png. Консоль должна быть без ошибок и предупреждений.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:5184';
const PID = 'calc_engine';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `${name}.png`);
fs.mkdirSync(path.join(here, 'screens'), { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const api = (p) => `${BASE}/api/v2${p}`;
const tid = (id) => page.getByTestId(id);

/** Запуск открытого workflow через диалог; возвращает итоговый статус баннера. */
async function runWorkflow(input, expected) {
  await tid('ag-run').click();
  await tid('ag-run-input').fill(input);
  await tid('ag-run-start').click();
  await page.locator(`[data-testid="ag-runbanner"][data-status="${expected}"]`).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(400);
}

async function openWorkflow(id) {
  await tid(`ag-wf-${id}`).click();
  await page.locator(`[data-testid="ag-wf-name"]`).waitFor();
  await page.waitForTimeout(700);
}

try {
  await step('онбординг пропущен, проект calc_engine есть', async () => {
    await page.goto(BASE + '/');
    await page.waitForTimeout(800);
    if (page.url().includes('onboarding')) {
      await tid('onb-skip').click();
      await page.waitForURL(BASE + '/');
    }
    const r = await page.request.get(api(`/projects/${PID}`));
    if (!r.ok()) {
      const c = await page.request.post(api('/projects'), { data: { name: PID, template_id: 'calc_engine' } });
      if (!c.ok()) throw new Error(`не удалось создать проект: ${c.status()}`);
    }
  });

  await step('Agent Studio: палитра 14 типов, демо-workflows', async () => {
    await page.goto(`${BASE}/p/${PID}/agents`);
    await tid('ag-left').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    const n = await page.locator('[data-testid^="ag-palette-"]').count();
    if (n !== 14) throw new Error(`в палитре ${n} типов, ожидалось 14`);
    if (!(await tid('ag-wf-wf_text_analysis').count())) {
      const btn = (await tid('ag-add-demos-center').count()) ? tid('ag-add-demos-center') : tid('ag-add-demos');
      await btn.click();
      await tid('ag-wf-wf_text_analysis').waitFor({ timeout: 15_000 });
    }
  });

  await step('Structured Text Analysis выполняется без AI', async () => {
    await openWorkflow('wf_text_analysis');
    await runWorkflow('BlockCode AI — веб-IDE. Она объединяет блоки, код и агентов. Это демо.', 'ok');
    const states = await page.locator('[data-testid^="ag-node-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-status')));
    if (states.some((s) => s === 'error' || s === 'blocked')) throw new Error(`узлы: ${states.join(',')}`);
    await tid('ag-runlog').waitFor();
    await page.screenshot({ path: shot('agents-text-analysis-ok') });
  });

  await step('calc_assistant: LLM заблокирован без AI', async () => {
    await openWorkflow('calc_assistant');
    await runWorkflow('привет, что ты умеешь?', 'blocked');
    await page.locator('[data-testid="ag-node-llm"][data-status="blocked"]').waitFor();
    await tid('ag-run-connect-ai').waitFor();
    await page.screenshot({ path: shot('agents-calc-assistant-blocked') });
  });

  await step('calc_assistant: Human Approval → отклонить', async () => {
    await runWorkflow('12/(3-3)', 'awaiting_approval');
    await tid('ag-approval').waitFor();
    await page.screenshot({ path: shot('agents-approval') });
    await tid('ag-reject').click();
    await page.locator('[data-testid="ag-runbanner"]:not([data-status="awaiting_approval"])').waitFor({ timeout: 15_000 });
  });

  await step('App Builder: создать calc_web из шаблона', async () => {
    // пустая модель — чтобы сценарий всегда шёл через кнопку «Создать из шаблона calc_web»
    const empty = { version: 1, name: 'app', ui: { pages: [] }, backend: { services: [] }, api: { routes: [] }, db: { entities: [] } };
    const r = await page.request.put(api(`/projects/${PID}/app`), { data: empty });
    if (!r.ok()) throw new Error(`сброс модели: ${r.status()}`);
    await page.goto(`${BASE}/p/${PID}/app`);
    await tid('app-studio').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    await tid('ab-create-template').click();
    await tid('ab-ui-canvas').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: shot('app-ui') });
  });

  await step('добавить кнопку в CalcCard и сохранить', async () => {
    const before = await page.locator('[data-testid^="ab-el-Button"]').count();
    await tid('ab-tree-CalcCard').click();
    await tid('ab-palette-Button').click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid^="ab-el-Button"]').length > n, before);
    await tid('ab-props').waitFor();
    await tid('ab-save').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="ab-save"]')?.hasAttribute('disabled'), null, { timeout: 15_000 });
    await page.screenshot({ path: shot('app-button-added') });
  });

  const section = (name) => page.locator('.ab-subnav [role="tab"]', { hasText: name }).click();

  await step('остальные разделы: Backend, API, БД', async () => {
    await section('Backend');
    await page.waitForTimeout(700);
    await page.screenshot({ path: shot('app-backend') });
    await section('API');
    await tid('ab-route-evaluate').click();
    await tid('ab-route-editor').waitFor();
    if (!(await tid('ab-try-send').isDisabled())) throw new Error('TryIt должен быть неактивен без запущенного приложения');
    await page.screenshot({ path: shot('app-api') });
    await section('База данных');
    await tid('ab-tablebox-history').waitFor();
    await page.waitForTimeout(500);
    await page.screenshot({ path: shot('app-db') });
  });

  await step('Preview: iframe sandbox без allow-same-origin', async () => {
    await section('Preview');
    const frame = tid('ab-preview-iframe-desktop');
    await frame.waitFor({ timeout: 15_000 });
    const sandbox = await frame.getAttribute('sandbox');
    if (sandbox !== 'allow-scripts') throw new Error(`sandbox="${sandbox}"`);
    const inner = page.frameLocator('[data-testid="ab-preview-iframe-desktop"]');
    await inner.locator('[data-bc-id="EvaluateButton"]').dispatchEvent('click');
    await page.waitForFunction(() => (document.querySelector('[data-testid="ab-preview-log"]')?.textContent ?? '').includes('/api/evaluate'), null, { timeout: 10_000 });
    await page.screenshot({ path: shot('app-preview') });
  });

  await step('Export: проверки и скачивание zip', async () => {
    await section('Export');
    await tid('ab-export-check').click();
    await page.locator('[data-testid="ab-export-checks"]').waitFor({ timeout: 60_000 });
    const ok = await tid('ab-export-checks').getAttribute('data-ok');
    if (ok !== 'true') throw new Error(`export check: ${await tid('ab-export-checks').innerText()}`);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), tid('ab-export-download').click()]);
    const file = path.join(here, 'screens', '.download.zip');
    await dl.saveAs(file);
    const size = fs.statSync(file).size;
    fs.unlinkSync(file);
    if (size < 200) throw new Error(`zip слишком мал: ${size}`);
    console.log(`(zip ${dl.suggestedFilename()}, ${size} байт)`);
    await page.screenshot({ path: shot('app-export') });
  });

  if (problems.length) {
    console.log('\nКонсоль:\n' + problems.join('\n'));
    process.exitCode = 1;
  } else console.log('\nКонсоль чистая.');
} catch (e) {
  console.log('FAIL');
  console.error(e);
  await page.screenshot({ path: shot('agents-app-fail') }).catch(() => {});
  if (problems.length) console.log(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
