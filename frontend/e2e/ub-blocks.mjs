/**
 * Универсальные блоки в Block Studio (ADR-018): перегонка код ⇄ блоки в реальном браузере.
 * Нужен backend с раздачей сборки (как в scripts/test.sh e2e): BC_URL (по умолчанию http://127.0.0.1:5181).
 *   node e2e/ub-blocks.mjs
 * Сценарий: проект с main.py и app.js → блоки Python → вставка из палитры и правка на месте → код справа
 * обновился → перетаскивание блока внутрь цикла → клавиатура (Alt+↑, Delete) → курсор в коде выделяет блок →
 * «Показать как код» → сохранение (файл на сервере совпадает) → JavaScript-файл тоже в блоках.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readFileSync } from 'node:fs';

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

const PY = 'total = 0\nfor i in range(3):\n    total += i\nprint(total)\n';
const JS = 'function sum(a, b) {\n  return a + b;\n}\n\nconsole.log(sum(1, 2));\n';

await api('PUT', '/settings', { ...(await api('GET', '/settings')), onboarding_done: true }).catch(() => {});
const project = await api('POST', '/projects', { name: `e2e ub ${Date.now() % 100000}` });
const pid = encodeURIComponent(project.id);
const put = async (file, content) => {
  const cur = await api('GET', `/projects/${pid}/files/content?path=${encodeURIComponent(file)}`).catch(() => null);
  await api('PUT', `/projects/${pid}/files/content`, { path: file, content, base_version: cur?.version, source: 'code' });
};
await put('main.py', PY);
await put('app.js', JS);
await put('train_iris.py', readFileSync(path.join(here, '..', 'src', 'ub', 'fixtures', 'train_iris.py'), 'utf8'));
await put('agent.py', 'agent = Agent("Справка")\nagent.prompt("Ответь кратко: {{input}}")\nagent.transform("trim")\nagent.output("answer")\n');
await put('geo/shapes.py', 'class Circle:\n    def __init__(self, r):\n        self.r = r\n\n    def area(self):\n        return 3.14 * self.r ** 2\n');
await put('use.py', 'from geo.shapes import Circle\n\nc = Circle(2)\nprint(c.area())\n');
await put('log.py', 'a = 1\nprint("[INFO]", a)\nif a:\n    print("[INFO]",  "готово")\n');
// Языки первой волны: реальные программы из тестов ядра.
const WAVE1 = [['shapes.ts', 'shapes.ts.txt'], ['geometry.cpp', 'geometry.cpp'], ['Library.java', 'Library.java'], ['Inventory.cs', 'Inventory.cs'], ['server.go', 'server.go']];
for (const [name, fixture] of WAVE1) await put(name, readFileSync(path.join(here, '..', 'src', 'ub', 'fixtures', fixture), 'utf8'));

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: Number(process.env.UB_DSF ?? 1) });
const problems = [];
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && problems.push(`[console] ${m.text()}`));
const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const blocks = () => page.locator('.ub-block');
const block = (label) => page.locator(`.ub-block[aria-label=${JSON.stringify(label)}]`);
/** Щелчок по строке-заголовку блока (центр составного блока приходится на вложенные блоки). */
const head = (label) => block(label).locator('> .ub-head');
const codeText = async () => (await page.getByTestId('ub-code').locator('.view-lines').innerText()).replace(/\u00a0/g, ' ');
const waitCode = async (needle, absent = false) => {
  for (let i = 0; i < 50; i++) {
    const t = await codeText();
    if (absent ? !t.includes(needle) : t.includes(needle)) return t;
    await page.waitForTimeout(100);
  }
  throw new Error(`код ${absent ? 'всё ещё содержит' : 'не содержит'}: ${needle}\n${await codeText()}`);
};

try {
  await step('Block Studio открывает main.py блоками, код справа', async () => {
    await page.goto(`${BASE}/p/${pid}/blocks?f=main.py`);
    await page.getByTestId('ub-studio').waitFor({ timeout: 20_000 });
    await block('for i in range(3):').waitFor({ timeout: 20_000 });
    expect((await blocks().count()) === 4, `блоков ${await blocks().count()}`);
    expect((await block('for i in range(3):').getAttribute('data-ub-kind')) === 'loop', 'вид блока for — цикл');
    await waitCode('total += i');
    await page.screenshot({ path: shot('ub-01-split') });
  });

  await step('Палитра: «Если» вставляется после выделенного и сразу правится', async () => {
    await head('total = 0').click();
    await page.getByTestId('ub-snippet-if').click();
    const input = page.locator('.ub-input');
    await input.waitFor({ timeout: 5_000 });
    expect((await input.inputValue()) === 'if x > 0:', `текст правки: ${await input.inputValue()}`);
    await input.fill('if total == 0:');
    await input.press('Enter');
    await waitCode('if total == 0:');
    const code = await codeText();
    expect(/total = 0\nif total == 0:\n\s+pass\nfor i in range\(3\):/.test(code), `код после вставки:\n${code}`);
  });

  await step('Перетаскивание: print(total) внутрь if вместо pass', async () => {
    await block('print(total)').dragTo(block('pass'), { targetPosition: { x: 40, y: 4 } });
    await waitCode('pass', true).catch(() => undefined);
    const code = await codeText();
    expect(/if total == 0:\n\s+print\(total\)\n\s+pass\n/.test(code) || /if total == 0:\n\s+print\(total\)\n/.test(code), `код после переноса:\n${code}`);
  });

  await step('Клавиатура: Delete удаляет pass, Alt+↑ поднимает цикл', async () => {
    if (await block('pass').count()) {
      await head('pass').click();
      await page.keyboard.press('Delete');
      await waitCode('pass', true);
    }
    await head('for i in range(3):').click();
    await page.keyboard.press('Alt+ArrowUp');
    const code = await waitCode('total = 0\nfor i in range(3):');
    expect(code.indexOf('for i') < code.indexOf('if total'), `порядок:\n${code}`);
  });

  await step('Курсор в коде выделяет блок, выделенный блок подсвечивает строки', async () => {
    await page.getByTestId('ub-code').locator('.view-line', { hasText: 'total += i' }).click();
    await page.locator('.ub-block.is-sel[aria-label="total += i"]').waitFor({ timeout: 5_000 });
    await head('total = 0').click();
    await page.locator('.ubs-code-hl').first().waitFor({ timeout: 5_000 });
  });

  await step('«Показать как код» — блоки без оформления, тот же текст', async () => {
    await page.getByTestId('ub-convert').click();
    await page.locator('.ub-editor.ub-as-code').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: shot('ub-02-as-code') });
    await page.getByTestId('ub-convert').click();
  });

  await step('Сохранение: файл на сервере совпадает с кодом', async () => {
    await page.getByTestId('ub-save').click();
    await page.getByTestId('ub-save').filter({ hasText: /Сохранено|Saved/ }).waitFor({ timeout: 10_000 });
    const server = await api('GET', `/projects/${pid}/files/content?path=main.py`);
    const local = await codeText();
    expect(server.content.trimEnd() === local.trimEnd(), `сервер:\n${server.content}\nредактор:\n${local}`);
  });

  await step('JavaScript-файл тоже открывается блоками', async () => {
    await page.goto(`${BASE}/p/${pid}/blocks?f=app.js`);
    await block('function sum(a, b) {').waitFor({ timeout: 20_000 });
    expect((await block('return a + b;').count()) === 1, 'тело функции — вложенный блок');
    await page.screenshot({ path: shot('ub-03-js') });
  });

  await step('Свой блок: «Сделать блоком» → узнаётся в файле, поле меняет код', async () => {
    await page.goto(`${BASE}/p/${pid}/blocks?f=log.py`);
    await head('print("[INFO]", a)').waitFor({ timeout: 20_000 });
    await head('print("[INFO]", a)').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Сделать блоком|Make a block/ }).click();
    await page.getByTestId('ub-custom-name').fill('Журнал');
    await page.getByTestId('ub-custom-template').fill('print("[INFO]", {{сообщение}})');
    await page.getByTestId('ub-custom-save').click();
    await page.locator('.ub-k-custom[data-ub-kind="custom"]').nth(1).waitFor({ timeout: 10_000 });
    expect((await page.locator('.ub-block[data-ub-kind="custom"]').count()) === 2, 'оба вызова узнаны как свой блок');
    const field = page.getByTestId('ub-field-сообщение').first();
    await field.fill('a + 1');
    await field.press('Enter');
    await waitCode('print("[INFO]", a + 1)');
    await page.getByTestId('ub-custom-Журнал').waitFor();
    await page.screenshot({ path: shot('ub-05-custom') });
  });

  await step('ИИ и агенты: скрипт обучения узнаётся блоками набора, схема агента уходит в Agent Studio', async () => {
    await page.goto(`${BASE}/p/${pid}/blocks?f=train_iris.py`);
    await page.getByTestId('ub-ai-pack').waitFor({ timeout: 20_000 });
    await page.locator('.ub-block[data-ub-kind="custom"]').nth(12).waitFor({ timeout: 20_000 });
    expect((await page.locator('.ub-block.is-error').count()) === 0, 'ошибок разбора нет');
    await page.screenshot({ path: shot('ub-06-ai') });
    await page.goto(`${BASE}/p/${pid}/blocks?f=agent.py`);
    await page.getByTestId('ub-agent-scheme').click({ timeout: 20_000 });
    await page.waitForURL(/\/agents/, { timeout: 10_000 });
    await page.getByTestId('ag-node-n3').waitFor({ timeout: 15_000 });
    const types = await page.locator('.ag-node__title').allInnerTexts();
    expect(types.join('|') === 'Запуск|Подсказка модели|Преобразование|Результат', `узлы: ${types.join('|')}`);
    await page.waitForTimeout(500);
    await page.screenshot({ path: shot('ub-07-agent-scheme') });
  });

  await step('Проект: Ctrl+щелчок по имени ведёт к определению в другом файле, поиск по проекту', async () => {
    await page.goto(`${BASE}/p/${pid}/blocks?f=use.py`);
    const target = page.locator('.ub-block[aria-label="c = Circle(2)"] .ub-text').first();
    await target.waitFor({ timeout: 20_000 });
    const box = await target.boundingBox();
    // Щелчок по слову Circle: «c = » — 4 знака, слово начинается дальше.
    const text = await target.innerText();
    const charW = box.width / Math.max(text.length, 1);
    await page.keyboard.down('Control');
    await page.mouse.click(box.x + charW * 6.5, box.y + box.height / 2);
    await page.keyboard.up('Control');
    await page.locator('.ub-block.is-sel[aria-label="class Circle:"]').waitFor({ timeout: 20_000 });
    await page.getByTestId('ub-project-search-toggle').click();
    await page.getByTestId('ub-project-search').fill('area');
    await page.getByTestId('ub-search-symbol').first().waitFor({ timeout: 20_000 });
    await page.screenshot({ path: shot('ub-08-project-search') });
    await page.getByTestId('ub-search-symbol').first().click();
    await page.locator('.ub-block.is-sel[aria-label="def area(self):"]').waitFor({ timeout: 10_000 });
    await page.getByTestId('ub-project-search-toggle').click();
  });

  await step('Холст: карточки переставляются свободно, код не меняется, место запоминается', async () => {
    await page.goto(`${BASE}/p/${pid}/blocks?f=train_iris.py`);
    await page.locator('.ub-block').first().waitFor({ timeout: 20_000 });
    await page.getByRole('radio', { name: /Холст|Canvas/ }).click();
    const card = page.locator('.ub-card').nth(2);
    await card.waitFor();
    const before = await card.getAttribute('style');
    const bar = card.locator('.ub-card-bar');
    const b = await bar.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 300, b.y + 200, { steps: 8 });
    await page.mouse.up();
    const after = await card.getAttribute('style');
    expect(before !== after, 'карточка сдвинулась');
    const server = await api('GET', `/projects/${pid}/files/content?path=train_iris.py`);
    expect(server.content === readFileSync(path.join(here, '..', 'src', 'ub', 'fixtures', 'train_iris.py'), 'utf8'), 'код не изменился');
    await page.reload();
    await page.locator('.ub-card').nth(2).waitFor({ timeout: 20_000 });
    expect((await page.locator('.ub-card').nth(2).getAttribute('style')) === after, 'место карточки запомнилось');
    await page.screenshot({ path: shot('ub-09-canvas') });
    await page.getByRole('radio', { name: /Блоки и код|Blocks and code/ }).click();
  });

  await step('TypeScript, C++, Java, C#, Go: файлы открываются блоками без ошибок разбора', async () => {
    for (const [name] of WAVE1) {
      await page.goto(`${BASE}/p/${pid}/blocks?f=${encodeURIComponent(name)}`);
      await page.locator('.ub-block').first().waitFor({ timeout: 20_000 });
      const n = await blocks().count();
      const errors = await page.locator('.ub-block.is-error').count();
      const nested = await page.locator('.ub-block .ub-block .ub-block').count();
      expect(n > 10 && errors === 0 && nested > 0, `${name}: блоков ${n}, ошибок ${errors}, вложенных ${nested}`);
    }
    await page.screenshot({ path: shot('ub-04-go') });
  });

  expect(problems.length === 0, `ошибки страницы:\n${problems.join('\n')}`);
  console.log('Итог: универсальные блоки работают в браузере');
} finally {
  await browser.close();
  await api('DELETE', `/projects/${pid}?confirm=${pid}`).catch(() => {});
}
