/**
 * Ручная проверка Code Studio и Block Studio (не входит в vitest).
 * Нужны backend и `vite`: BC_URL (по умолчанию http://127.0.0.1:5181) проксирует /api на backend.
 *   node e2e/studios-code-blocks.mjs
 * Сценарий: проект из шаблона calc_engine (через API) → Code Studio: правка main.py (●), Ctrl+S (PUT с
 * base_version), F12 на calculate → peek-карточка → Block Studio: импорт calculator/evaluator.py в блоки,
 * вставка блока через «/», генерация с предпросмотром → ручная правка файла в Code Studio → баннер и диалог
 * расхождения → «Импортировать в блоки». Скриншоты: e2e/screens/code-*.png, blocks-*.png.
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

  await step('Block Studio: импорт evaluator.py в блоки', async () => {
    await gotoStudio(/^Блоки$/);
    await page.getByTestId('blocks-studio').waitFor({ timeout: 20_000 });
    await page.getByTestId('blockly-host').locator('.blocklySvg').waitFor({ timeout: 20_000 });
    const imp = waitApi(/\/blocks\/import$/, 'POST');
    await page.getByTestId('blocks-import').click();
    const res = await imp;
    expect(res.ok(), `POST /blocks/import → ${res.status()}`);
    await page.locator('.blocklyBlockCanvas .blocklyDraggable').first().waitFor({ timeout: 10_000 });
    const n = await page.locator('.blocklyBlockCanvas .blocklyDraggable').count();
    expect(n > 5, `на холсте ${n} блоков`);
    await page.waitForTimeout(500);
    await page.screenshot({ path: shot('blocks-imported') });
  });

  await step('Block Studio: разделённый режим Blockly | Python', async () => {
    const split = page.getByTestId('blocks-split');
    if ((await page.getByTestId('python-pane').count()) === 0) await split.click();
    await page.getByTestId('python-pane').locator('.view-line', { hasText: 'class Evaluator' }).waitFor({ timeout: 10_000 });
    await page.screenshot({ path: shot('blocks-split') });
  });

  await step('Block Studio: «/» → вставить print', async () => {
    await page.getByTestId('blockly-host').click({ position: { x: 40, y: 400 } });
    await page.keyboard.press('/');
    const search = page.getByTestId('block-search');
    await search.waitFor({ timeout: 5_000 });
    await page.keyboard.type('print');
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('blocks-search') });
    await page.keyboard.press('Enter');
    await search.waitFor({ state: 'detached', timeout: 5_000 });
    await page.getByTestId('python-pane').locator('.view-line', { hasText: 'print(' }).first().waitFor({ timeout: 5_000 });
  });

  await step('Block Studio: генерация в файл с предпросмотром', async () => {
    await page.getByTestId('blocks-generate').click();
    const confirm = page.getByTestId('preview-confirm');
    await confirm.waitFor({ timeout: 10_000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: shot('blocks-preview') });
    const put = waitApi(/\/files\/content$/, 'PUT');
    await confirm.click();
    const res = await put;
    expect(res.ok(), `PUT /files/content → ${res.status()}`);
    const body = JSON.parse(res.request().postData() ?? '{}');
    expect(body.source === 'blocks', `source=${body.source}`);
    await page.waitForTimeout(800);
    await page.screenshot({ path: shot('blocks-generated') });
  });

  await step('ручная правка evaluator.py в Code Studio (✎)', async () => {
    await gotoStudio(/^Код$/);
    await editorA().locator('.view-line', { hasText: 'class Evaluator' }).waitFor({ timeout: 15_000 });
    await typeAtEnd('\nRESULT_CACHE = {}\n');
    const put = waitApi(/\/files\/content$/, 'PUT');
    await page.keyboard.press('Control+s');
    expect((await put).ok(), 'сохранение правки');
    await page.locator('.bc-glyph--manual').first().waitFor({ timeout: 10_000 });
    await page.screenshot({ path: shot('code-manual-marks') });
  });

  await step('Block Studio: баннер и диалог расхождения', async () => {
    await gotoStudio(/^Блоки$/);
    const banner = page.getByTestId('divergence-banner');
    await banner.waitFor({ timeout: 20_000 });
    await page.screenshot({ path: shot('blocks-divergence-banner') });
    await banner.getByRole('button').first().click();
    const apply = page.getByTestId('diverge-apply');
    await apply.waitFor({ timeout: 5_000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: shot('blocks-divergence-dialog') });
    const imp = waitApi(/\/blocks\/import$/, 'POST');
    await apply.click();
    expect((await imp).ok(), 'импорт из диалога');
    await banner.waitFor({ state: 'detached', timeout: 10_000 });
    await page.waitForTimeout(500);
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
