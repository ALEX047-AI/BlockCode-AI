/**
 * Демонстрационная цепочка защиты в реальном продукте (production-сборка, backend раздаёт frontend/dist):
 * Block Studio (программа из блоков) → генерация в Code Studio → правка кода → обновление блоков →
 * Architecture Map → запуск → анализ результата в Live Execution.
 *   BC_URL=http://127.0.0.1:8781 node e2e/defense-demo.mjs
 * Скриншоты (deviceScaleFactor 2): e2e/screens/demo-*.png. Ошибки консоли и pageerror — дефект.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:5181';
const here = path.dirname(fileURLToPath(import.meta.url));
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
const project = await api('POST', '/projects', { name: 'Демонстрация: оценки' });
const pid = encodeURIComponent(project.id);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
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
const shot = async (name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(here, 'screens', `demo-${name}.png`) });
};
const tid = (id) => page.getByTestId(id);
const gotoStudio = async (name) => page.locator('.bc-studio-tab', { hasText: name }).first().click();
const waitApi = (re, method, timeout = 20_000) =>
  page.waitForResponse((r) => re.test(new URL(r.url()).pathname) && r.request().method() === method, { timeout });
const editor = () => tid('code-editor-A');
const insertBlock = async (query) => {
  await page.keyboard.press('/');
  await tid('block-search').waitFor({ timeout: 5_000 });
  await page.keyboard.type(query);
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
  await tid('block-search').waitFor({ state: 'detached', timeout: 5_000 });
};

try {
  await step('1. Block Studio: программа из блоков (вставка через «/»)', async () => {
    await page.goto(`${BASE}/p/${pid}/code`);
    await tid('file-tree').waitFor({ timeout: 15_000 });
    await page.locator('[role="treeitem"][data-path="main.py"]').dblclick();
    await gotoStudio(/^Блоки$/);
    await tid('blockly-host').locator('.blocklySvg').waitFor({ timeout: 20_000 });
    if ((await tid('python-pane').count()) === 0) await tid('blocks-split').click();
    // Пустой файл: «Импортировать в блоки» создаёт пустой холст, дальше блоки добавляются вручную.
    if (await tid('blocks-empty').isVisible()) {
      const imp = waitApi(/\/blocks\/import$/, 'POST');
      await tid('blocks-empty').getByRole('button').first().click();
      expect((await imp).ok(), 'пустой импорт');
      await tid('blocks-empty').waitFor({ state: 'detached', timeout: 10_000 });
    }
    await tid('blockly-host').click({ position: { x: 300, y: 300 } });
    await insertBlock('print');
    await tid('python-pane').locator('.view-line', { hasText: 'print(' }).first().waitFor({ timeout: 5_000 });
    await shot('1-blocks');
  });

  await step('2. Генерация кода с предпросмотром → файл main.py', async () => {
    await tid('blocks-generate').click();
    const confirm = tid('preview-confirm');
    await confirm.waitFor({ timeout: 10_000 });
    await shot('2-preview');
    const put = waitApi(/\/files\/content$/, 'PUT');
    await confirm.click();
    const res = await put;
    expect(res.ok() && JSON.parse(res.request().postData() ?? '{}').source === 'blocks', 'запись из блоков');
  });

  await step('3. Code Studio: правка кода (функция и вызов) → Ctrl+S', async () => {
    await gotoStudio(/^Код$/);
    await editor().locator('.view-line', { hasText: 'print(' }).first().waitFor({ timeout: 15_000 });
    await editor().locator('.view-lines').click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    // Автоотступы Monaco: тело функции набирается построчно, отступ снимается Shift+Tab.
    const lines = [
      'def average(scores):',
      'total = 0',
      'for s in scores:',
      'total = total + s',
    ];
    for (const l of lines) {
      await page.keyboard.type(l);
      await page.keyboard.press('Enter');
    }
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type('return total / len(scores)');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await page.keyboard.type('marks = [5, 4, 5, 3]');
    await page.keyboard.press('Enter');
    await page.keyboard.type("print('Средний балл:', average(marks))");
    const put = waitApi(/\/files\/content$/, 'PUT');
    await page.keyboard.press('Control+s');
    expect((await put).ok(), 'сохранение');
    const file = await api('GET', `/projects/${pid}/files/content?path=main.py`);
    expect(file.content.includes('def average(scores):') && file.content.includes('    return total / len(scores)'),
      `неожиданный текст:\n${file.content}`);
    await shot('3-code');
  });

  await step('4. Block Studio: расхождение → «Импортировать в блоки» → блоки обновлены', async () => {
    await gotoStudio(/^Блоки$/);
    const banner = tid('divergence-banner');
    await banner.waitFor({ timeout: 20_000 });
    await shot('4a-divergence');
    await banner.getByRole('button').first().click();
    const apply = tid('diverge-apply');
    await apply.waitFor({ timeout: 5_000 });
    const imp = waitApi(/\/blocks\/import$/, 'POST');
    await apply.click();
    const res = await imp;
    expect(res.ok(), 'импорт');
    const body = await res.json();
    expect((body.unsupported ?? []).length === 0, `неподдерживаемые конструкции: ${JSON.stringify(body.unsupported)}`);
    await banner.waitFor({ state: 'detached', timeout: 10_000 });
    await tid('python-pane').locator('.view-line', { hasText: 'def average' }).waitFor({ timeout: 10_000 });
    await page.locator('.blocklyBlockCanvas .blocklyText', { hasText: 'average' }).first().waitFor({ timeout: 10_000 });
    await shot('4b-blocks-updated');
  });

  await step('5. Architecture Map: анализ, функция average и вызов', async () => {
    await gotoStudio(/^Карта$/);
    const empty = page.locator('.bc-arch button', { hasText: /Проанализировать проект/ });
    const refresh = page.locator('.bc-arch__bar button', { hasText: /Обновить анализ/ });
    const nodes = page.locator('.react-flow__node');
    await Promise.race([empty.waitFor({ timeout: 20_000 }), nodes.first().waitFor({ timeout: 20_000 })]);
    const done = waitApi(/\/projects\/[^/]+\/analyze$/, 'POST');
    await ((await empty.isVisible()) ? empty : refresh).click();
    expect((await done).ok(), 'анализ');
    await nodes.first().waitFor({ timeout: 20_000 });
    const graph = await api('GET', `/projects/${pid}/graph`);
    const names = ((graph.graph ?? graph).nodes ?? []).map((n) => n.name ?? n.label ?? '');
    expect(names.includes('average'), `в UPG нет функции average: ${names.slice(0, 20).join(', ')}`);
    await page.locator('.bc-arch__modes [role="tab"]', { hasText: /Вызовы функций/ }).first().click();
    await page.locator('.react-flow__node', { hasText: 'average' }).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    await shot('5-map');
  });

  await step('6. Запуск main.py → Live Execution', async () => {
    const runs = waitApi(/\/projects\/[^/]+\/runs(\/stream)?$/, 'POST', 30_000);
    await page.locator('.bc-topbar .bc-btn', { hasText: /Запустить main\.py/ }).click();
    await page.waitForURL(/\/exec$/, { timeout: 10_000 });
    expect((await runs).ok(), 'запуск');
    await tid('replay-step').waitFor({ timeout: 30_000 });
  });

  await step('7. Анализ результата: вывод 4.25, переменные и шаги', async () => {
    const list = await api('GET', `/projects/${pid}/runs`);
    const run = Array.isArray(list) ? list[0] : (list.items ?? list.runs)[0];
    expect(run && run.status === 'ok', `статус запуска: ${run?.status}`);
    const full = await api('GET', `/projects/${pid}/runs/${encodeURIComponent(run.run_id)}`);
    const out = JSON.stringify(full);
    expect(out.includes('Средний балл: 4.25'), 'в выводе нет «Средний балл: 4.25»');
    for (let i = 0; i < 14; i++) await tid('step-next').click();
    await tid('vars').waitFor();
    await shot('6-exec');
  });

  expect(problems.length === 0, `ошибки консоли:\n${problems.join('\n')}`);
  console.log('\ndefense-demo: все шаги пройдены, ошибок консоли нет');
} catch (e) {
  await page.screenshot({ path: path.join(here, 'screens', 'demo-fail.png') }).catch(() => {});
  console.error(`\n✗ ${current}: ${e.message}`);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
