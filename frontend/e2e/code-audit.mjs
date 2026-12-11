/**
 * Аудит Code Studio (OPE-005): большой файл, поиск/замена, undo/redo, горячие клавиши, сохранение,
 * переключение студий без потери правок, внешние изменения файла (чистая модель — обновление, с правками —
 * предупреждение и диалог конфликта 409), сравнение с ревизией (история файла).
 *   BC_URL=http://127.0.0.1:8820 node e2e/code-audit.mjs
 * Нужен backend, отдающий собранный frontend (BLOCKCODE_STATIC_DIR) или vite с прокси /api.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8820';
const LINES = Number(process.env.BC_LINES ?? 8000);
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
const enc = encodeURIComponent;
await api('PUT', '/settings', { ...(await api('GET', '/settings')), onboarding_done: true }).catch(() => {});
const project = await api('POST', '/projects', { name: `e2e code audit ${Date.now() % 100000}`, template_id: 'empty_python' });
const pid = project.id;
await api('PATCH', `/projects/${enc(pid)}`, { settings: { ...(project.settings ?? {}), autosave: { enabled: false, interval_ms: 1500 } } });
const big = ['first_line_marker = 0', ...Array.from({ length: LINES - 1 }, (_, i) => `value_${i + 1} = ${i + 1}`)].join('\n') + '\n';
await api('PUT', `/projects/${enc(pid)}/files/content`, { path: 'big.py', content: big, source: 'code' });
const readServer = async (p) => (await api('GET', `/projects/${enc(pid)}/files/content?path=${enc(p)}`));

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
let current = 'старт';
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`(${current}) [console.error] ${m.text().split('\n')[0]}`);
});
page.on('pageerror', (e) => problems.push(`(${current}) [pageerror] ${e.message}`));
const results = [];
const step = async (name, fn) => {
  current = name;
  process.stdout.write(`• ${name} … `);
  const t0 = Date.now();
  await fn();
  const ms = Date.now() - t0;
  results.push({ name, ms });
  console.log(`ok (${ms} мс)`);
};
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const editorA = () => page.getByTestId('code-editor-A');
const line = (text) => editorA().locator('.view-line', { hasText: text });
const gotoStudio = async (name) => page.locator('.bc-studio-tab', { hasText: name }).first().click();
const dirtyMark = () => page.locator('.bc-code-tab__dirty');

try {
  await step(`большой файл: ${LINES} строк открывается`, async () => {
    await page.goto(`${BASE}/p/${enc(pid)}/code`);
    await page.getByTestId('code-studio').waitFor({ timeout: 20_000 });
    const t0 = Date.now();
    await page.locator('[role="treeitem"][data-path="big.py"]').dblclick();
    await line('first_line_marker').waitFor({ timeout: 20_000 });
    const ms = Date.now() - t0;
    console.log(`(открытие ${ms} мс) `);
    expect(ms < 10_000, `файл открывался ${ms} мс`);
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+End');
    await line(`value_${LINES - 1} = ${LINES - 1}`).waitFor({ timeout: 10_000 });
  });

  await step('правка → ● → переход в Block Studio и обратно: правка не теряется', async () => {
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\nunsaved_edit_marker = 1');
    await dirtyMark().first().waitFor({ timeout: 5_000 });
    await gotoStudio(/^Блоки$/);
    await page.waitForTimeout(800);
    await gotoStudio(/^Код$/);
    await page.getByTestId('code-studio').waitFor({ timeout: 10_000 });
    await dirtyMark().first().waitFor({ timeout: 5_000 });
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+End');
    await line('unsaved_edit_marker').waitFor({ timeout: 5_000 });
  });

  await step('поиск и замена (Ctrl+H), undo (Ctrl+Z) и redo (Ctrl+Shift+Z)', async () => {
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Control+h');
    const find = page.locator('.find-widget textarea').nth(0);
    await find.waitFor({ timeout: 5_000 });
    await find.fill('first_line_marker');
    const repl = page.locator('.find-widget textarea').nth(1);
    await repl.fill('replaced_marker');
    await page.keyboard.press('Control+Alt+Enter'); // заменить все
    await line('replaced_marker').waitFor({ timeout: 5_000 });
    await page.keyboard.press('Escape');
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Control+z');
    await line('first_line_marker').waitFor({ timeout: 5_000 });
    await page.keyboard.press('Control+Shift+z');
    await line('replaced_marker').waitFor({ timeout: 5_000 });
    await page.screenshot({ path: shot('code-audit-replace') });
  });

  await step('Ctrl+S сохраняет (PUT с base_version), ● исчезает, сервер содержит обе правки', async () => {
    const put = page.waitForResponse((r) => /\/files\/content$/.test(new URL(r.url()).pathname) && r.request().method() === 'PUT');
    await page.keyboard.press('Control+s');
    const resp = await put;
    expect(resp.status() === 200, `PUT ${resp.status()}`);
    await page.waitForTimeout(300);
    expect((await dirtyMark().count()) === 0, 'вкладка осталась «грязной»');
    const srv = await readServer('big.py');
    expect(srv.content.startsWith('replaced_marker = 0\n'), 'замена не сохранена');
    expect(srv.content.includes('unsaved_edit_marker = 1'), 'правка не сохранена');
    expect(srv.content.split('\n').length >= LINES, 'строки потеряны');
  });

  await step('внешнее изменение (другая подсистема) при чистой модели → редактор обновляется', async () => {
    const srv = await readServer('big.py');
    await api('PUT', `/projects/${enc(pid)}/files/content`, {
      path: 'big.py', content: srv.content.replace('replaced_marker', 'external_marker'), base_version: srv.version, source: 'blocks',
    });
    await gotoStudio(/^Блоки$/);
    await page.waitForTimeout(500);
    await gotoStudio(/^Код$/);
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+Home');
    await line('external_marker').waitFor({ timeout: 10_000 });
    expect((await dirtyMark().count()) === 0, 'обновлённая модель не должна быть «грязной»');
  });

  await step('внешнее изменение при несохранённых правках → предупреждение, правки целы, Ctrl+S → диалог конфликта', async () => {
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+Home');
    await page.keyboard.type('# my_local_edit\n');
    await dirtyMark().first().waitFor({ timeout: 5_000 });
    const srv = await readServer('big.py');
    await api('PUT', `/projects/${enc(pid)}/files/content`, {
      path: 'big.py', content: `# changeset_edit\n${srv.content}`, base_version: srv.version, source: 'ai',
    });
    await gotoStudio(/^Блоки$/);
    await page.waitForTimeout(500);
    await gotoStudio(/^Код$/);
    await page.getByText(/изменён другой подсистемой|changed by another subsystem/).first().waitFor({ timeout: 10_000 });
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+Home');
    await line('my_local_edit').waitFor({ timeout: 5_000 });
    const put = page.waitForResponse((r) => /\/files\/content$/.test(new URL(r.url()).pathname) && r.request().method() === 'PUT');
    await page.keyboard.press('Control+s');
    expect((await put).status() === 409, 'ожидался 409');
    await page.getByRole('dialog').waitFor({ timeout: 5_000 });
    await page.screenshot({ path: shot('code-audit-conflict') });
    await page.getByRole('button', { name: /Принять входящую|Accept incoming/ }).click();
    await line('changeset_edit').waitFor({ timeout: 5_000 });
  });

  await step('сравнение с ревизией: история файла показывает diff', async () => {
    await page.getByRole('button', { name: /История файла|File history/ }).first().click();
    await page.getByRole('dialog').waitFor({ timeout: 5_000 });
    await page.locator('.monaco-diff-editor').first().waitFor({ timeout: 10_000 });
    await page.screenshot({ path: shot('code-audit-history') });
    await page.keyboard.press('Escape');
  });
} catch (e) {
  console.log('FAIL');
  await page.screenshot({ path: shot('code-audit-fail') }).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  if (problems.length) {
    console.log('Ошибки консоли:');
    for (const p of problems) console.log('  ' + p);
  }
  console.log(JSON.stringify({ lines: LINES, steps: results }));
  await browser.close();
}
