/**
 * Переименование имени в Block Studio (бывший дефект U1: при переименовании должны меняться все места, включая
 * сложные инструкции вроде цепочки присваиваний, и всё возвращается одним шагом отмены).
 * Нужен backend с раздачей сборки (как в scripts/test.sh e2e): BC_URL (по умолчанию http://127.0.0.1:5181).
 *   node e2e/raw-rename.mjs
 * Сценарий: main.py с цепочкой присваиваний → Block Studio → меню блока «Переименовать…» a → total →
 * в коде `b = c = total`, строки и комментарии не тронуты → Ctrl+Z возвращает исходный текст.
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
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

await api('PUT', '/settings', { ...(await api('GET', '/settings')), onboarding_done: true }).catch(() => {});
const project = await api('POST', '/projects', { name: `e2e raw rename ${Date.now() % 100000}` });
const pid = encodeURIComponent(project.id);
const cur = await api('GET', `/projects/${pid}/files/content?path=main.py`).catch(() => null);
await api('PUT', `/projects/${pid}/files/content`, {
  path: 'main.py', content: 'a = 0\nb = c = a  # a — исходное\nprint(b, "a")\n', base_version: cur?.version, source: 'code',
});

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
page.on('dialog', (d) => void (d.type() === 'prompt' ? d.accept('total') : d.dismiss()));
const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const pane = () => page.getByTestId('ub-code');
const paneText = async () => (await pane().locator('.view-lines').innerText()).replace(/\u00a0/g, ' ');

try {
  await step('Code Studio → main.py → Block Studio', async () => {
    await page.goto(`${BASE}/p/${pid}/code`);
    await page.getByTestId('file-tree').waitFor({ timeout: 15_000 });
    await page.locator('[role="treeitem"][data-path="main.py"]').dblclick();
    await page.getByTestId('code-editor-A').locator('.view-line', { hasText: 'b = c = a' }).waitFor({ timeout: 15_000 });
    await page.locator('.bc-studio-tab', { hasText: /^Блоки$/ }).first().click();
    await page.getByTestId('ub-studio').waitFor({ timeout: 20_000 });
    await page.locator('.ub-block[aria-label="a = 0"]').waitFor({ timeout: 20_000 });
    if ((await pane().count()) === 0) await page.getByRole('radio', { name: /Блоки и код/ }).click();
    await pane().locator('.view-line', { hasText: 'b = c = a' }).waitFor({ timeout: 10_000 });
  });

  await step('Меню блока → «Переименовать…» a → total', async () => {
    await page.locator('.ub-block[aria-label="a = 0"] > .ub-head').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Переименовать|Rename/ }).click();
    await page.getByTestId('ub-rename-to').fill('total');
    await page.getByTestId('ub-rename-ok').click();
    await pane().locator('.view-line', { hasText: 'b = c = total' }).waitFor({ timeout: 10_000 });
    const text = await paneText();
    expect(text.includes('total = 0') && text.includes('# a — исходное') && text.includes('print(b, "a")'), `после переименования:\n${text}`);
    await page.locator('.ub-block[aria-label="total = 0"]').waitFor();
    await page.screenshot({ path: shot('blocks-raw-rename') });
  });

  await step('Ctrl+Z возвращает исходный текст одним шагом', async () => {
    await page.locator('.ub-block[aria-label="total = 0"] > .ub-head').click();
    await page.keyboard.press('Control+z');
    await pane().locator('.view-line', { hasText: 'b = c = a' }).waitFor({ timeout: 10_000 });
    const text = await paneText();
    expect(text.includes('a = 0') && !text.includes('total'), `после отмены:\n${text}`);
  });
  expect(problems.length === 0, problems.join('\n'));
  console.log('\nraw-rename: все шаги пройдены');
} catch (e) {
  await page.screenshot({ path: shot('blocks-raw-rename-fail') }).catch(() => {});
  console.error('\nОШИБКА:', e.message, problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
