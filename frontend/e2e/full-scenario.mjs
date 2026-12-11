/**
 * Полный браузерный сценарий QA (BC-TC-064, BC-TC-110) на production-сборке: backend раздаёт frontend/dist.
 *
 *   cd frontend && npx vite build
 *   cd backend && BLOCKCODE_DATA_DIR=/tmp/bc-full BLOCKCODE_ENABLE_TEST_PROVIDER=1 \
 *     BLOCKCODE_STATIC_DIR=$PWD/../frontend/dist uvicorn blockcode.api.app:app --port 8780
 *   BC_URL=http://127.0.0.1:8780 node e2e/full-scenario.mjs
 *
 * Нужен ЧИСТЫЙ каталог данных (первый запуск). Шаги:
 *  1. первый запуск → онбординг (7 шагов; на шаге AI кнопка «Открыть AI Connection Manager» открывает окно —
 *     AiHost смонтирован в корневом layout) → «Новый проект» → диалог создания → шаблон calc_engine;
 *  2. без AI-профиля (BC-TC-060): чип «AI не подключён», панель AI — честное приглашение подключить;
 *  3. Code Studio: правка main.py и Ctrl+S; Block Studio: импорт evaluator.py в блоки и генерация с предпросмотром;
 *  4. Architecture Map: анализ, граф (режим «Модули»), двойной щелчок по узлу → Code Studio;
 *  5. Live Execution: первый Run из TopBar (запрос не теряется: предзагрузка студии + очередь событий),
 *     запись, ZeroDivisionError в calculator/ops.py:9, шаги таймлайна, переход к строке в Code Studio;
 *  6. Agent Studio: Structured Text Analysis без AI; App Builder: calc_web из шаблона, preview, export zip;
 *  7. AI с тестовым провайдером (эхо, без сети): профиль, проверка подключения, чат, changeset из двух файлов,
 *     частичное принятие (один файл), откат;
 *  8. экспорт проекта .bcproj.zip (в хранилище есть ключ другого профиля — его не должно быть в архиве),
 *     импорт в новый проект, сравнение файлов;
 *  9. backend недоступен (BC-TC-059): запросы /api обрываются — баннер, IDE не падает; восстановление.
 * Ошибки консоли и pageerror — дефект (кроме шага 9, где сетевые ошибки ожидаемы).
 * Скриншоты: e2e/screens/qa-*.png.
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8780';
const here = path.dirname(fileURLToPath(import.meta.url));
const shotsDir = path.join(here, 'screens');
fs.mkdirSync(shotsDir, { recursive: true });
let shotN = 0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-qa-'));
const FAKE_KEY = 'sk-or-v1-QAFAKEKEY0123456789abcdef';

const api = async (method, p, body) => {
  const r = await fetch(`${BASE}/api/v2${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${await r.text()}`);
  return r.json();
};

/** Список файлов ZIP и их содержимое (через python3 zipfile: без зависимостей node). */
function readZip(file) {
  const out = execFileSync('python3', ['-I', '-c', `
import json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
res = {}
for n in z.namelist():
    b = z.read(n)
    try:
        res[n] = b.decode('utf-8')
    except UnicodeDecodeError:
        res[n] = None
print(json.dumps(res))
`, file], { maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(out.toString());
}

// --- предусловия: чистый backend с тестовым провайдером
const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
const settings0 = await api('GET', '/settings');
const projects0 = await api('GET', '/projects');
if (settings0.onboarding_done || projects0.length) {
  console.error('Нужен чистый каталог данных: онбординг не пройден, проектов нет.');
  process.exit(2);
}
if (!(await api('GET', '/ai/providers')).some((p) => p.provider === 'test')) {
  console.error('backend запущен без BLOCKCODE_ENABLE_TEST_PROVIDER=1');
  process.exit(2);
}
const index = await fetch(`${BASE}/`).then((r) => r.text());
if (!index.includes('<div id="root">') || index.includes('/@vite/client')) {
  console.error('Ожидалась production-сборка, раздаваемая backend (BLOCKCODE_STATIC_DIR).');
  process.exit(2);
}
console.log(`backend ${health.version}, python ${health.python}; production-сборка раздаётся backend`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const problems = [];
let current = 'старт';
let expectNetworkErrors = false;
page.on('console', (m) => {
  if (m.type() !== 'error' && m.type() !== 'warning') return;
  if (expectNetworkErrors && /Failed to load resource|ERR_FAILED|NetworkError|Failed to fetch/i.test(m.text())) return;
  problems.push(`(${current}) [console.${m.type()}] ${m.text().split('\n')[0]}`);
});
page.on('pageerror', (e) => problems.push(`(${current}) [pageerror] ${e.message}`));
const httpErrors = [];
page.on('response', (r) => {
  if (r.status() >= 400 && !expectNetworkErrors) httpErrors.push(`(${current}) ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
});

const results = [];
const step = async (name, fn) => {
  current = name;
  process.stdout.write(`• ${name} … `);
  const t0 = Date.now();
  await fn();
  results.push(name);
  console.log(`ok (${((Date.now() - t0) / 1000).toFixed(1)} с)`);
};
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const shot = async (name) => {
  shotN += 1;
  await page.screenshot({ path: path.join(shotsDir, `qa-${String(shotN).padStart(2, '0')}-${name}.png`) });
};
const tid = (id) => page.getByTestId(id);
const waitApi = (re, method, timeout = 30_000) =>
  page.waitForResponse((r) => re.test(new URL(r.url()).pathname) && r.request().method() === method, { timeout });
const gotoStudio = (name) => page.locator('.bc-topbar .bc-studio-tab', { hasText: name }).first().click();
const editorA = () => tid('code-editor-A');
const openTree = async (p) => {
  const parts = p.split('/');
  for (let i = 1; i < parts.length; i++) {
    const dir = page.locator(`[role="treeitem"][data-path="${parts.slice(0, i).join('/')}"]`);
    if ((await dir.getAttribute('aria-expanded')) !== 'true') await dir.click();
  }
  await page.locator(`[role="treeitem"][data-path="${p}"]`).dblclick();
};
const openAssistant = async () => {
  await page.keyboard.press('Control+k');
  const cmdk = page.getByRole('combobox');
  await cmdk.waitFor();
  await cmdk.fill('открыть ассистента');
  await page.getByRole('option', { name: /AI: открыть ассистента/ }).first().click();
};

let pid = '';
let importedPid = '';

try {
  /* ------------------------------------------------------------ 1. онбординг */
  await step('первый запуск → онбординг', async () => {
    await page.goto(BASE + '/');
    await page.waitForURL('**/onboarding', { timeout: 15_000 });
    await tid('onboarding').waitFor();
    await shot('onboarding-welcome');
  });

  await step('онбординг: язык, тема, «Новый проект»', async () => {
    await tid('onb-next').click(); // → язык
    await tid('onb-next').click(); // → тема
    await tid('onb-next').click(); // → проект
    await page.getByRole('radio', { name: /Новый проект/ }).click();
    await shot('onboarding-project');
    await tid('onb-next').click(); // → AI
  });

  await step('онбординг: «Облачный провайдер» → окно AI Connection Manager открывается', async () => {
    await page.getByRole('radio', { name: /Облачный провайдер/ }).click();
    await tid('onb-open-aicm').click();
    await tid('aicm').waitFor({ timeout: 10_000 });
    expect((await tid('aicm').count()) === 1, 'окно AICM смонтировано дважды');
    await shot('onboarding-aicm');
    await tid('aicm-close').click();
    // Черновик нового профиля не сохранён — окно спрашивает, отбросить ли изменения.
    if (await tid('aicm-discard').waitFor({ timeout: 2_000 }).then(() => true, () => false)) await tid('aicm-discard').click();
    await tid('aicm').waitFor({ state: 'detached' });
    await page.getByRole('radio', { name: /Позже/ }).click();
    await tid('onb-next').click(); // → инструменты
    await tid('onb-next').click(); // → готово
    await shot('onboarding-done');
    await tid('onb-finish').click();
  });

  await step('создание проекта из шаблона calc_engine', async () => {
    await tid('create-name').waitFor({ timeout: 15_000 });
    const dlg = page.getByRole('dialog');
    await dlg.locator('.bc-select__trigger').click();
    const search = dlg.locator('.bc-select__search');
    if (await search.count()) await search.fill('Python Calculator');
    await dlg.getByRole('option', { name: /^Python Calculator(?! \(простой\))/ }).click();
    await tid('create-name').fill('QA calc engine');
    await shot('create-dialog');
    const created = waitApi(/\/api\/v2\/projects$/, 'POST');
    await tid('create-submit').click();
    const res = await created;
    expect(res.ok(), `POST /projects → ${res.status()}`);
    const body = await res.json();
    expect(body.template === 'calc_engine', `шаблон проекта: ${body.template}`);
    pid = body.id;
    await page.waitForURL(new RegExp(`/p/${pid}/`), { timeout: 15_000 });
    const files = await api('GET', `/projects/${pid}/files`);
    expect(files.some((f) => f.path === 'calculator/ops.py'), 'нет calculator/ops.py');
    const s = await api('GET', '/settings');
    expect(s.onboarding_done === true, 'onboarding_done не сохранён');
  });

  /* ------------------------------------------------- 2. без AI-профиля */
  await step('без AI-профиля: чип «AI не подключён», панель AI — приглашение', async () => {
    await page.locator('[data-testid="ai-chip"][data-status="unconfigured"]').waitFor({ timeout: 10_000 });
    await gotoStudio(/^Код$/);
    await tid('code-studio').waitFor({ timeout: 20_000 });
    await openAssistant();
    await tid('ai-panel-cta').waitFor({ timeout: 10_000 });
    await shot('no-ai-panel');
  });

  /* ---------------------------------------------------- 3. Code и Blocks */
  await step('Code Studio: правка main.py → Ctrl+S', async () => {
    await tid('file-tree').waitFor();
    await openTree('main.py');
    await editorA().locator('.view-line', { hasText: 'def main' }).waitFor({ timeout: 15_000 });
    await editorA().locator('.view-lines').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\n# QA: правка в Code Studio\n');
    await page.locator('.bc-code-tab__dirty').first().waitFor({ timeout: 5_000 });
    const put = waitApi(/\/files\/content$/, 'PUT');
    await page.keyboard.press('Control+s');
    const res = await put;
    expect(res.ok(), `PUT /files/content → ${res.status()}`);
    await page.locator('.bc-code-tab__dirty').first().waitFor({ state: 'detached', timeout: 5_000 });
    const f = await api('GET', `/projects/${pid}/files/content?path=main.py`);
    expect(f.content.includes('# QA: правка в Code Studio'), 'правка не сохранена на сервере');
    await shot('code-saved');
  });

  await step('Block Studio: импорт calculator/evaluator.py в блоки', async () => {
    await openTree('calculator/evaluator.py');
    await editorA().locator('.view-line', { hasText: 'class Evaluator' }).waitFor({ timeout: 15_000 });
    await gotoStudio(/^Блоки$/);
    await tid('blocks-studio').waitFor({ timeout: 20_000 });
    await tid('blockly-host').locator('.blocklySvg').waitFor({ timeout: 20_000 });
    const imp = waitApi(/\/blocks\/import$/, 'POST');
    await tid('blocks-import').click();
    expect((await imp).ok(), 'POST /blocks/import');
    await page.locator('.blocklyBlockCanvas .blocklyDraggable').first().waitFor({ timeout: 10_000 });
    const n = await page.locator('.blocklyBlockCanvas .blocklyDraggable').count();
    expect(n > 5, `на холсте ${n} блоков`);
    await page.waitForTimeout(500);
    await shot('blocks-imported');
  });

  await step('Block Studio: правка блоков («/» → print) и генерация кода с предпросмотром', async () => {
    // Сразу после импорта генерация ничего не меняет (текст совпадает) — добавляем блок print.
    await tid('blockly-host').click({ position: { x: 40, y: 400 } });
    await page.keyboard.press('/');
    await tid('block-search').waitFor({ timeout: 5_000 });
    await page.keyboard.type('print');
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await tid('block-search').waitFor({ state: 'detached', timeout: 5_000 });
    await tid('blocks-generate').click();
    const confirm = tid('preview-confirm');
    await confirm.waitFor({ timeout: 10_000 });
    await shot('blocks-preview');
    const put = waitApi(/\/files\/content$/, 'PUT');
    await confirm.click();
    const res = await put;
    expect(res.ok(), `PUT → ${res.status()}`);
    expect(JSON.parse(res.request().postData() ?? '{}').source === 'blocks', 'source != blocks');
    const f = await api('GET', `/projects/${pid}/files/content?path=calculator/evaluator.py`);
    expect(f.content.includes('class Evaluator') && f.content.includes('print('), 'после генерации нет class Evaluator/print(');
    await page.waitForTimeout(500);
  });

  /* ------------------------------------------------------- 4. карта */
  await step('Architecture Map: анализ и граф модулей', async () => {
    await gotoStudio(/^Карта$/);
    const nodes = page.locator('.react-flow__node');
    const empty = page.locator('.bc-arch button', { hasText: /Проанализировать проект/ });
    const refresh = page.locator('.bc-arch__bar button', { hasText: /Обновить анализ/ });
    await Promise.race([empty.waitFor({ timeout: 20_000 }), nodes.first().waitFor({ timeout: 20_000 })]);
    const btn = (await empty.isVisible()) ? empty : refresh;
    const done = waitApi(/\/projects\/[^/]+\/analyze$/, 'POST');
    await btn.click();
    expect((await done).ok(), 'POST /analyze');
    await page.locator('.bc-arch__modes [role="tab"]').nth(1).click(); // «Модули»
    await nodes.first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    expect((await nodes.count()) >= 3, 'в графе меньше 3 узлов');
    await page.locator('.react-flow__node[data-id$="calculator.evaluator"]').first().click();
    await tid('map-inspector').waitFor();
    await shot('map-modules');
  });

  await step('Architecture Map: переход к коду («Показать в коде» в инспекторе сущности)', async () => {
    // Выбранный узел calculator.evaluator: панель «Инспектор» (сущность UPG) → «Показать в коде».
    await page.getByRole('button', { name: 'Показать в коде' }).first().click();
    await page.waitForURL(/\/code$/, { timeout: 10_000 });
    await tid('code-studio').waitFor();
    await page.locator('.bc-code-tab[aria-selected="true"], [role="tab"][aria-selected="true"]', { hasText: 'evaluator.py' }).first().waitFor({ timeout: 10_000 });
    await shot('map-to-code');
  });

  /* ------------------------------------------------- 5. исполнение */
  await step('Run в TopBar (первое нажатие, без тоста «студия не загружена») → запись запуска', async () => {
    const runs = waitApi(/\/projects\/[^/]+\/runs(\/stream)?$/, 'POST', 30_000);
    await page.locator('.bc-topbar .bc-btn', { hasText: /Запустить main\.py/ }).click();
    await page.waitForURL(/\/exec$/, { timeout: 10_000 });
    const res = await runs;
    expect(res.ok(), `запуск → ${res.status()}`);
    const toastTexts = await page.locator('.bc-toasts').innerText().catch(() => '');
    expect(!/не подключена|не загружена/.test(toastTexts), `тост о незагруженной студии: ${toastTexts}`);
    await tid('replay-step').waitFor({ timeout: 30_000 });
  });

  await step('Live Execution: ZeroDivisionError в calculator/ops.py:9', async () => {
    await tid('to-error').click();
    const tb = tid('exec-studio').getByTestId('traceback'); // та же трасса есть и во вкладке «Консоль приложения»
    await tb.waitFor({ timeout: 10_000 });
    const text = await tb.innerText();
    expect(/ZeroDivisionError/.test(text), 'нет ZeroDivisionError');
    expect(/ops\.py/.test(text) && /\b9\b/.test(text), `нет ops.py:9: ${text.slice(0, 200)}`);
    await shot('exec-error');
  });

  await step('Live Execution: шаги таймлайна назад/вперёд', async () => {
    const before = await tid('replay-step').innerText();
    await tid('step-prev').click();
    await tid('step-prev').click();
    const after = await tid('replay-step').innerText();
    expect(before !== after, `шаг не изменился: ${before}`);
    await tid('step-next').click();
    await tid('vars').waitFor();
    await shot('exec-timeline');
  });

  await step('Live Execution: переход к строке ops.py:9 в Code Studio', async () => {
    await tid('to-error').click();
    await tid('event-to-code').click();
    await page.waitForURL(/\/code/, { timeout: 10_000 });
    await editorA().locator('.view-line', { hasText: 'def ' }).first().waitFor({ timeout: 15_000 });
    await page.waitForFunction(() => {
      const ed = document.querySelector('[data-testid="code-editor-A"]');
      const n = ed?.querySelector('.line-numbers.active-line-number');
      return n?.textContent?.trim() === '9';
    }, null, { timeout: 10_000 });
    const tab = await page.locator('[role="tab"][aria-selected="true"]', { hasText: 'ops.py' }).count();
    expect(tab > 0, 'активная вкладка не ops.py');
    await shot('exec-to-line');
  });

  /* -------------------------------------------- 6. агенты и App Builder */
  await step('Agent Studio: Structured Text Analysis без AI', async () => {
    await gotoStudio(/^Агенты$/);
    await tid('ag-left').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(600);
    if (!(await tid('ag-wf-wf_text_analysis').count())) {
      const btn = (await tid('ag-add-demos-center').count()) ? tid('ag-add-demos-center') : tid('ag-add-demos');
      await btn.click();
      await tid('ag-wf-wf_text_analysis').waitFor({ timeout: 15_000 });
    }
    await tid('ag-wf-wf_text_analysis').click();
    await tid('ag-wf-name').waitFor();
    await page.waitForTimeout(500);
    await tid('ag-run').click();
    await tid('ag-run-input').fill('BlockCode AI — веб-IDE. Она объединяет блоки, код и агентов. Это QA.');
    await tid('ag-run-start').click();
    await page.locator('[data-testid="ag-runbanner"][data-status="ok"]').waitFor({ timeout: 30_000 });
    const states = await page.locator('[data-testid^="ag-node-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-status')));
    expect(!states.some((s) => s === 'error' || s === 'blocked'), `узлы: ${states.join(',')}`);
    await shot('agents-text-analysis');
  });

  await step('App Builder: calc_web из шаблона, preview', async () => {
    await gotoStudio(/^Приложение$/);
    await tid('app-studio').waitFor({ timeout: 20_000 });
    await tid('ab-create-template').click();
    await tid('ab-ui-canvas').waitFor({ timeout: 15_000 });
    await page.locator('.ab-subnav [role="tab"]', { hasText: 'Preview' }).click();
    const frame = tid('ab-preview-iframe-desktop');
    await frame.waitFor({ timeout: 15_000 });
    expect((await frame.getAttribute('sandbox')) === 'allow-scripts', 'sandbox iframe');
    await page.frameLocator('[data-testid="ab-preview-iframe-desktop"]').locator('[data-bc-id="EvaluateButton"]').waitFor({ timeout: 10_000 });
    await shot('app-preview');
  });

  await step('App Builder: export zip', async () => {
    await page.locator('.ab-subnav [role="tab"]', { hasText: 'Export' }).click();
    await tid('ab-export-check').click();
    await tid('ab-export-checks').waitFor({ timeout: 60_000 });
    expect((await tid('ab-export-checks').getAttribute('data-ok')) === 'true', 'проверки экспорта не пройдены');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), tid('ab-export-download').click()]);
    const file = path.join(tmp, dl.suggestedFilename());
    await dl.saveAs(file);
    const zip = readZip(file);
    const names = Object.keys(zip);
    expect(names.length >= 5, `в архиве приложения ${names.length} файлов`);
    expect(names.some((n) => /main\.py$|app\.py$/.test(n)), `нет backend-файла: ${names.join(', ')}`);
    console.log(`(${dl.suggestedFilename()}: ${names.length} файлов) `);
    await shot('app-export');
  });

  /* ----------------------------------------- 7. AI: тестовый провайдер */
  await step('AI: профиль тестового провайдера, проверка подключения', async () => {
    // Тост об ошибке программы исчезает сам (8 с) — дожидаемся, чтобы он не перекрывал подвал окна.
    await page.locator('.bc-toast--err').first().waitFor({ state: 'detached', timeout: 15_000 });
    await page.locator('[data-testid="ai-chip"][data-status="unconfigured"]').click();
    await tid('aicm').waitFor();
    await tid('aicm-provider-test').click();
    await page.getByLabel('Название профиля').fill('QA · эхо');
    await tid('aicm-save-activate').click();
    await tid('aicm-dirty').waitFor({ state: 'detached' });
    await tid('aicm-test-run').click();
    await page.locator('[data-testid="aicm-test-status"][data-status="ok"]').waitFor({ timeout: 20_000 });
    await shot('ai-test-ok');
    await tid('aicm-close').click();
    await tid('aicm').waitFor({ state: 'detached' });
    await page.locator('[data-testid="ai-chip"][data-status="ok"]').waitFor({ timeout: 10_000 });
  });

  await step('AI: чат → changeset из двух файлов', async () => {
    await api('PUT', `/projects/${pid}/ai-policy`, { fallback_chain: [], fallback: 'ask', never_send: ['.env', '*.key', 'secrets/'], external_consent_given: false, require_review: true });
    await openAssistant();
    await tid('chat-input').waitFor({ timeout: 10_000 });
    const mainNow = (await api('GET', `/projects/${pid}/files/content?path=main.py`)).content;
    const notes = '# QA: файл заметок от AI\nNOTES = ["частичное принятие"]\n';
    await tid('chat-input').fill(
      'Добавь приветствие и файл заметок.\n```python path=main.py\nprint("Привет от AI")\n' + mainNow + '\n```\n```python path=qa_notes.py\n' + notes + '```',
    );
    await tid('chat-send').click();
    const consent = tid('consent-allow');
    if (await consent.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await consent.click();
    await page.locator('[data-testid="msg-ai"][data-status="done"]').last().waitFor({ timeout: 30_000 });
    await tid('cs-card').last().waitFor({ timeout: 15_000 });
    await shot('ai-chat');
  });

  await step('AI: ревью changeset — частичное принятие и откат', async () => {
    await tid('cs-open-review').last().click();
    await tid('cs-review').waitFor();
    await page.locator('.monaco-diff-editor').first().waitFor({ timeout: 15_000 });
    const files = await tid('cs-files').locator('li').count();
    expect(files === 2, `в changeset ${files} файлов, ожидалось 2`);
    await page.getByRole('checkbox', { name: /qa_notes\.py/ }).uncheck();
    const label = (await tid('cs-apply').textContent()) ?? '';
    const m = /Принять (\d+) из (\d+)/.exec(label);
    expect(m && Number(m[1]) < Number(m[2]), `ожидалось частичное принятие: «${label}»`);
    await shot('ai-review-partial');
    await tid('cs-apply').click();
    await page.locator('[data-testid="cs-status"]', { hasText: /принят/ }).waitFor({ timeout: 15_000 });
    const mainAfter = (await api('GET', `/projects/${pid}/files/content?path=main.py`)).content;
    expect(mainAfter.includes('Привет от AI'), 'принятая часть не применена');
    const list = await api('GET', `/projects/${pid}/files`);
    expect(!list.some((f) => f.path === 'qa_notes.py'), 'непринятый файл создан');
    const cs = (await api('GET', `/projects/${pid}/changesets`))[0];
    expect(cs.status === 'partially_applied', `статус changeset: ${cs.status}`);
    await shot('ai-review-applied');
    await tid('cs-revert').click();
    await page.locator('[data-testid="cs-status"]', { hasText: 'откатан' }).waitFor({ timeout: 15_000 });
    const reverted = (await api('GET', `/projects/${pid}/files/content?path=main.py`)).content;
    expect(!reverted.includes('Привет от AI'), 'откат не выполнен');
    await page.keyboard.press('Escape');
    await tid('cs-review').waitFor({ state: 'detached' });
  });

  /* ------------------------------------------- 8. экспорт и импорт */
  let exported = {};
  await step('экспорт проекта .bcproj.zip из Hub (без секретов)', async () => {
    // Второй профиль с поддельным ключом в секретах сервера: ключ не должен попасть в архив проекта.
    const decoy = await api('POST', '/ai/profiles', { name: 'QA decoy', provider: 'openrouter', base_url: 'https://openrouter.ai/api/v1', default_model: 'mistralai/codestral-2508', key_storage: 'server_secret' });
    await api('PUT', `/ai/profiles/${decoy.id}/key`, { api_key: FAKE_KEY, storage: 'server_secret' });
    await page.locator('.bc-topbar__brand').click();
    await page.waitForURL(BASE + '/');
    await page.getByRole('row', { name: /QA calc engine/ }).first().click();
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.locator('.bc-hub-side__item', { hasText: 'Экспорт проекта' }).click(),
    ]);
    expect(/\.bcproj\.zip$/.test(dl.suggestedFilename()), `имя файла: ${dl.suggestedFilename()}`);
    const file = path.join(tmp, dl.suggestedFilename());
    await dl.saveAs(file);
    exported = { file, zip: readZip(file) };
    const all = Object.values(exported.zip).filter(Boolean).join('\n');
    expect(!all.includes(FAKE_KEY), 'ключ API найден в экспорте');
    expect(!/sk-or-v1-|"api_key"\s*:\s*"[^"]+"/.test(all), 'похожие на ключ строки в экспорте');
    console.log(`(${dl.suggestedFilename()}: ${Object.keys(exported.zip).length} записей) `);
    await shot('hub-exported');
  });

  await step('импорт .bcproj.zip в новый проект, файлы совпадают', async () => {
    const imported = waitApi(/\/projects\/import$/, 'POST');
    await tid('import-input').setInputFiles(exported.file);
    const res = await imported;
    expect(res.ok(), `POST /projects/import → ${res.status()}`);
    importedPid = (await res.json()).id;
    expect(importedPid && importedPid !== pid, `импорт в тот же проект: ${importedPid}`);
    const a = await api('GET', `/projects/${pid}/files`);
    const b = await api('GET', `/projects/${importedPid}/files`);
    const pa = a.map((f) => f.path).sort();
    const pb = b.map((f) => f.path).sort();
    expect(JSON.stringify(pa) === JSON.stringify(pb), `списки файлов различаются:\n${pa}\n${pb}`);
    for (const p of pa) {
      const ca = (await api('GET', `/projects/${pid}/files/content?path=${encodeURIComponent(p)}`)).content;
      const cb = (await api('GET', `/projects/${importedPid}/files/content?path=${encodeURIComponent(p)}`)).content;
      expect(ca === cb, `содержимое различается: ${p}`);
    }
    const integ = await api('GET', `/projects/${importedPid}/integrity`);
    expect(integ.ok, `integrity: ${JSON.stringify(integ.problems)}`);
    console.log(`(${importedPid}: ${pa.length} файлов совпадают) `);
    await page.waitForTimeout(500);
    await shot('hub-imported');
  });

  /* ------------------------------------------ 9. backend недоступен */
  await step('backend недоступен: баннер, IDE не падает, восстановление', async () => {
    await page.goto(`${BASE}/p/${pid}/code`);
    await tid('code-studio').waitFor({ timeout: 20_000 });
    expectNetworkErrors = true;
    await page.route('**/api/**', (r) => r.abort('connectionrefused'));
    await page.getByText('Backend недоступен.').first().waitFor({ timeout: 40_000 });
    await gotoStudio(/^Карта$/);
    await page.waitForTimeout(800);
    await gotoStudio(/^Код$/);
    await tid('code-studio').waitFor();
    await shot('backend-offline');
    await page.unroute('**/api/**');
    await page.getByRole('button', { name: 'Повторить' }).first().click();
    await page.getByText('Backend недоступен.').first().waitFor({ state: 'detached', timeout: 20_000 });
    expectNetworkErrors = false;
  });
} catch (e) {
  console.log('FAIL');
  console.error(e);
  problems.push(`(${current}) [fail] ${e.message.split('\n')[0]}`);
  await shot('failure').catch(() => {});
} finally {
  await browser.close();
  // Уборка: удаление требует ?confirm=<pid>
  for (const p of [importedPid]) if (p) await api('DELETE', `/projects/${p}?confirm=${p}`).catch(() => {});
  for (const pr of await api('GET', '/ai/profiles').catch(() => [])) if (pr.name === 'QA decoy') await api('DELETE', `/ai/profiles/${pr.id}`).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nШагов пройдено: ${results.length}`);
if (httpErrors.length) console.log(`HTTP ≥ 400 (${httpErrors.length}):\n  ${httpErrors.join('\n  ')}`);
if (problems.length) {
  console.log(`Проблемы (${problems.length}):\n  ${problems.join('\n  ')}`);
  process.exitCode = 1;
} else console.log('Ошибок и предупреждений в консоли нет.');
