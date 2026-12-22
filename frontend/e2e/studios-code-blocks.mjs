/**
 * Ручная проверка Code Studio и Block Studio (не входит в vitest).
 * Нужны backend и `vite`: BC_URL (по умолчанию http://127.0.0.1:5181) проксирует /api на backend.
 *   node e2e/studios-code-blocks.mjs
 * Сценарий: проект из шаблона calc_engine (через API) → Code Studio: правка main.py (●), Ctrl+S (PUT с
 * base_version), F12 на calculate → peek-карточка → Block Studio: calculator/evaluator.py сразу открыт блоками,
 * вставка блока из палитры, сохранение → ручная правка файла в Code Studio → правка сразу видна блоками
 * (код — источник истины, импорта и расхождений нет). Скриншоты: e2e/screens/code-*.png, blocks-*.png.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:5181';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `${name}.png`);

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
const project = await api('POST', '/projects', { name: `e2e code/blocks ${Date.now() % 100000}`, template_id: 'calc_engine' });
const pid = project.id;
// Автосохранение выключено: сценарий проверяет именно Ctrl+S (PUT с base_version).
await api('PATCH', `/projects/${encodeURIComponent(pid)}`, {
  settings: { ...(project.settings ?? {}), autosave: { enabled: false, interval_ms: 1500 } },
});
await api('POST', `/projects/${encodeURIComponent(pid)}/analyze`, {}).catch(() => {}); // граф для F12

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
let current = 'старт';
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
const waitApi = (re, method) =>
  page.waitForResponse((r) => re.test(new URL(r.url()).pathname) && r.request().method() === method, { timeout: 20_000 });
const editorA = () => page.getByTestId('code-editor-A');
// Переход между студиями внутри приложения (без перезагрузки: открытые файлы и активный файл сохраняются).
const gotoStudio = async (name) => page.locator('.bc-studio-tab', { hasText: name }).first().click();
const typeAtEnd = async (text) => {
  await editorA().locator('.view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
};

try {
  await step(`Code Studio: дерево и main.py (${pid})`, async () => {
    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/code`);
    await page.getByTestId('code-studio').waitFor({ timeout: 15_000 });
    await page.getByTestId('file-tree').waitFor();
    await page.locator('[role="treeitem"][data-path="main.py"]').dblclick();
    await editorA().locator('.view-line', { hasText: 'def main' }).waitFor({ timeout: 15_000 });
    await page.screenshot({ path: shot('code-open') });
  });

  await step('Code Studio: правка → ● → Ctrl+S (PUT с base_version)', async () => {
    await typeAtEnd('\n# e2e: правка в Code Studio\n');
    await page.locator('.bc-code-tab__dirty').first().waitFor({ timeout: 5_000 });
    await page.screenshot({ path: shot('code-dirty') });
    const put = waitApi(/\/files\/content$/, 'PUT');
    await page.keyboard.press('Control+s');
    const res = await put;
    expect(res.ok(), `PUT /files/content → ${res.status()}`);
    expect(JSON.parse(res.request().postData() ?? '{}').base_version, 'PUT без base_version');
    await page.locator('.bc-code-tab__dirty').first().waitFor({ state: 'detached', timeout: 5_000 });
    await page.screenshot({ path: shot('code-saved') });
  });

  await step('Code Studio: F12 на calculate → peek «На карте» / «В блоках»', async () => {
    // Курсор ставится поиском Monaco: выделение «, calculate» заканчивается сразу после имени.
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+f');
    await page.keyboard.type(', calculate');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.keyboard.press('F12');
    const peek = page.getByTestId('peek-card');
    await peek.waitFor({ timeout: 10_000 });
    const text = await peek.innerText();
    expect(/calculate/.test(text), `peek без calculate: ${text}`);
    await page.screenshot({ path: shot('code-peek') });
    await page.keyboard.press('Escape');
  });

  await step('Code Studio: открыть calculator/evaluator.py', async () => {
    const dir = page.locator('[role="treeitem"][data-path="calculator"]');
    if ((await dir.getAttribute('aria-expanded')) !== 'true') await dir.click();
    await page.locator('[role="treeitem"][data-path="calculator/evaluator.py"]').dblclick();
    await editorA().locator('.view-line', { hasText: 'class Evaluator' }).waitFor({ timeout: 15_000 });
  });

  await step('Block Studio: evaluator.py сразу открыт блоками (без импорта)', async () => {
    await gotoStudio(/^Блоки$/);
    await page.getByTestId('ub-studio').waitFor({ timeout: 20_000 });
    await page.locator('.ub-block[aria-label="class Evaluator:"]').waitFor({ timeout: 20_000 });
    const n = await page.locator('.ub-block').count();
    expect(n > 5, `блоков ${n}`);
    expect((await page.locator('.ub-block.is-error').count()) === 0, 'ошибки разбора');
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('blocks-imported') });
  });

  await step('Block Studio: блоки и код рядом', async () => {
    if ((await page.getByTestId('ub-code').count()) === 0) await page.getByRole('radio', { name: /Блоки и код/ }).click();
    await page.getByTestId('ub-code').locator('.view-line', { hasText: 'class Evaluator' }).waitFor({ timeout: 10_000 });
    await page.screenshot({ path: shot('blocks-split') });
  });

  await step('Block Studio: поиск в палитре → вставить print', async () => {
    await page.locator('.ub-block[aria-label="class Evaluator:"] > .ub-head').click();
    await page.getByRole('searchbox', { name: /Найти блок/ }).fill('Вывести');
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('blocks-search') });
    await page.locator('.ubs-pal-item', { hasText: 'Вывести' }).first().click();
    await page.getByTestId('ub-code').locator('.view-line', { hasText: 'print(' }).first().waitFor({ timeout: 5_000 });
    await page.keyboard.press('Escape');
  });

  await step('Block Studio: сохранение файла', async () => {
    const put = waitApi(/\/files\/content$/, 'PUT');
    await page.getByTestId('ub-save').click();
    const res = await put;
    expect(res.ok(), `PUT /files/content → ${res.status()}`);
    await page.getByTestId('ub-save').filter({ hasText: /Сохранено/ }).waitFor({ timeout: 10_000 });
    await page.screenshot({ path: shot('blocks-generated') });
  });

  await step('ручная правка evaluator.py в Code Studio', async () => {
    await gotoStudio(/^Код$/);
    await editorA().locator('.view-line', { hasText: 'class Evaluator' }).waitFor({ timeout: 15_000 });
    await typeAtEnd('\nRESULT_CACHE = {}\n');
    const put = waitApi(/\/files\/content$/, 'PUT');
    await page.keyboard.press('Control+s');
    expect((await put).ok(), 'сохранение правки');
    await page.screenshot({ path: shot('code-manual-marks') });
  });

  await step('Block Studio: ручная правка кода сразу видна блоками (расхождений нет)', async () => {
    await gotoStudio(/^Блоки$/);
    await page.locator('.ub-block[aria-label="RESULT_CACHE = {}"]').waitFor({ timeout: 20_000 });
    expect((await page.getByTestId('divergence-banner').count()) === 0, 'баннер расхождения не нужен');
    await page.screenshot({ path: shot('blocks-resolved') });
  });

  if (problems.length) throw new Error(`ошибки консоли:\n${problems.join('\n')}`);
  console.log('\nвсе шаги пройдены, ошибок консоли нет');
} catch (e) {
  await page.screenshot({ path: shot('blocks-code-failure') }).catch(() => {});
  console.error(`\n✗ ${current}: ${e.message}`);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
  // Удаление проекта требует ?confirm=<pid> (контракт API §1), иначе 422.
  await api('DELETE', `/projects/${encodeURIComponent(pid)}?confirm=${encodeURIComponent(pid)}`).catch(() => {});
}
