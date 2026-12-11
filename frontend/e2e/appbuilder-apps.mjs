/**
 * OPE-005 A: UI-сценарий App Builder на четырёх контрольных приложениях (calculator, todo, validated_api, library_db).
 *
 * Нужен backend с собранным frontend (как в scripts/test.sh e2e):
 *   BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_STATIC_DIR=$PWD/frontend/dist \
 *     .venv/bin/python -m uvicorn blockcode.api.app:app --port 8781
 *   (cd frontend && BC_URL=http://127.0.0.1:8781 node e2e/appbuilder-apps.mjs)
 *
 * Для каждого приложения: проект из демо-шаблона (calculator — кнопкой «Создать из шаблона calc_web» в студии),
 * шесть разделов (UI, Backend, API, База данных, Preview, Export), модель не меняется от открытия в UI,
 * Preview в iframe sandbox="allow-scripts" (запрос API попадает в журнал, сеть не используется), проверки экспорта,
 * скачивание zip. Затем zip распаковывается во временный каталог вне репозитория, приложение запускается
 * (uvicorn, Python из BC_PYTHON, по умолчанию ../.venv/bin/python) и его собственный интерфейс проверяется в браузере.
 * Порты экспортированных приложений: APP_PORT_BASE (по умолчанию 8852) … +3.
 */
import { chromium } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8781';
const here = path.dirname(fileURLToPath(import.meta.url));
const PY = process.env.BC_PYTHON ?? path.resolve(here, '../../.venv/bin/python');
const PORT_BASE = Number(process.env.APP_PORT_BASE ?? 8852);
const shot = (name) => path.join(here, 'screens', `apps-${name}.png`);
fs.mkdirSync(path.join(here, 'screens'), { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-apps-e2e-'));

const APPS = [
  { key: 'calculator', template: 'empty_python', name: 'calc_web', tree: 'EvaluateButton', route: 'evaluate', table: 'history',
    previewClick: 'EvaluateButton', previewPath: '/api/evaluate' },
  { key: 'todo', template: 'web_app', name: 'todo_app', tree: 'AddTask', route: 'tasks_update', table: 'tasks',
    previewClick: 'AddTask', previewPath: '/api/tasks' },
  { key: 'validated_api', template: 'api_service', name: 'contacts_api', tree: 'RegisterButton', route: 'contacts_create',
    table: 'contacts', previewClick: 'RegisterButton', previewPath: '/api/contacts' },
  { key: 'library_db', template: 'database_app', name: 'library_db', tree: 'AddBook', route: 'books_create', table: 'books',
    previewClick: 'AddBook', previewPath: '/api/books' },
];

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
const procs = [];

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const api = (p) => `${BASE}/api/v2${p}`;
const tid = (id) => page.getByTestId(id);
const section = (name) => page.locator('.ab-subnav [role="tab"]', { hasText: name }).click();
const getJson = async (p) => (await page.request.get(api(p))).json();

async function startApp(root, port) {
  const proc = spawn(PY, ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: path.join(root, 'backend'),
    env: { PATH: process.env.PATH, APP_DB_PATH: path.join(root, 'app.db'), PYTHONDONTWRITEBYTECODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  procs.push(proc);
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return proc;
    } catch { /* ещё стартует */ }
    if (proc.exitCode !== null || Date.now() > deadline) throw new Error(`приложение не запустилось:\n${log.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** Сценарии собственного интерфейса экспортированного приложения. */
const UI_SCENARIOS = {
  async calculator(app) {
    await app.locator('[data-bc-id="Key_7"]').click();
    await app.locator('[data-bc-id="Key_mul"]').click();
    await app.locator('[data-bc-id="Key_6"]').click();
    await app.locator('[data-bc-id="EvaluateButton"]').click();
    await app.locator('[data-bc-id="ResultText"]', { hasText: '7*6 = 42' }).waitFor();
    await app.locator('[data-bc-id="RefreshHistory"]').click();
    await app.locator('[data-bc-id="HistoryList"] tbody tr', { hasText: '7*6' }).waitFor();
  },
  async todo(app) {
    await app.locator('[data-bc-id="NewTitle"]').fill('Проверить экспорт');
    await app.locator('[data-bc-id="AddTask"]').click();
    const res = app.locator('[data-bc-id="LastResult"]');
    await res.filter({ hasText: 'Добавлено: Проверить экспорт' }).waitFor();
    const id = /\(([0-9a-f-]{36})\)/.exec(await res.textContent())[1];
    await app.locator('[data-bc-id="MarkId"]').fill(id);
    await app.locator('[data-bc-id="MarkTask"]').click();
    await res.filter({ hasText: 'готово = true' }).waitFor();
    await app.locator('[data-bc-id="RefreshTasks"]').click();
    await app.locator('[data-bc-id="TasksTable"] tbody tr', { hasText: 'Проверить экспорт' }).filter({ hasText: 'true' }).waitFor();
    await app.locator('[data-bc-id="NewTitle"]').fill('   ');
    await app.locator('[data-bc-id="AddTask"]').click();
    await app.locator('[data-bc-id="TodoError"]', { hasText: 'Введите название задачи' }).waitFor();
    await app.locator('[data-bc-id="DeleteId"]').fill(id);
    await app.locator('[data-bc-id="DeleteTask"]').click();
    await res.filter({ hasText: `Удалено: ${id}` }).waitFor();
    await app.locator('[data-bc-id="RefreshTasks"]').click();
    await app.locator('[data-bc-id="TasksTable"] tbody tr.bc-empty').waitFor();
  },
  async validated_api(app) {
    await app.locator('[data-bc-id="NameInput"]').fill('Анна');
    await app.locator('[data-bc-id="EmailInput"]').fill('не-почта');
    await app.locator('[data-bc-id="AgeInput"]').fill('30');
    await app.locator('[data-bc-id="RegisterButton"]').click();
    await app.locator('[data-bc-id="RegisterError"]', { hasText: 'Некорректный e-mail' }).waitFor();
    await app.locator('[data-bc-id="EmailInput"]').fill('anna@example.org');
    await app.locator('[data-bc-id="RegisterButton"]').click();
    await app.locator('[data-bc-id="RegisterResult"]', { hasText: 'Зарегистрирован: Анна <anna@example.org>' }).waitFor();
    await app.locator('[data-bc-id="WeightInput"]').fill('70');
    await app.locator('[data-bc-id="HeightInput"]').fill('1.75');
    await app.locator('[data-bc-id="BmiButton"]').click();
    await app.locator('[data-bc-id="BmiResult"]', { hasText: 'ИМТ 22.9: норма' }).waitFor();
  },
  async library_db(app) {
    await app.locator('[data-bc-id="MainNav"] a', { hasText: 'Авторы' }).click();
    await app.locator('[data-bc-id="AuthorName"]').fill('Толстой');
    await app.locator('[data-bc-id="AddAuthor"]').click();
    await app.locator('[data-bc-id="AuthorResult"]', { hasText: 'Автор Толстой: id 1' }).waitFor();
    await app.locator('[data-bc-id="AuthorsNav"] a', { hasText: 'Книги' }).click();
    await app.locator('[data-bc-id="BookTitle"]').fill('Война и мир');
    await app.locator('[data-bc-id="BookAuthor"]').fill('99');
    await app.locator('[data-bc-id="AddBook"]').click();
    await app.locator('[data-bc-id="BooksError"]', { hasText: 'Нарушено ограничение' }).waitFor();
    await app.locator('[data-bc-id="BookAuthor"]').fill('1');
    await app.locator('[data-bc-id="BookYear"]').fill('1869');
    await app.locator('[data-bc-id="AddBook"]').click();
    await app.locator('[data-bc-id="BookResult"]', { hasText: 'Книга «Война и мир» сохранена' }).waitFor();
    await app.locator('[data-bc-id="LoadBooks"]').click();
    await app.locator('[data-bc-id="BooksTable"] tbody tr', { hasText: '1869' }).waitFor();
  },
};

try {
  for (const [i, spec] of APPS.entries()) {
    let pid;
    let original;
    await step(`${spec.key}: проект «${spec.template}» и App Builder`, async () => {
      const r = await page.request.post(api('/projects'), { data: { name: `E2E ${spec.key}`, template_id: spec.template } });
      if (!r.ok()) throw new Error(`создание проекта: ${r.status()}`);
      pid = (await r.json()).id;
      await page.goto(`${BASE}/p/${pid}/app`);
      await tid('app-studio').waitFor({ timeout: 15_000 });
      if (spec.key === 'calculator') await tid('ab-create-template').click();
      await tid('ab-ui-canvas').waitFor({ timeout: 15_000 });
      await tid(`ab-tree-${spec.tree}`).waitFor();
      original = await getJson(`/projects/${pid}/app`);
      if (original.name !== spec.name) throw new Error(`модель ${original.name}`);
      await page.screenshot({ path: shot(`${spec.key}-ui`) });
    });

    await step(`${spec.key}: Backend, API, База данных`, async () => {
      await section('Backend');
      await page.waitForTimeout(400);
      await section('API');
      await tid(`ab-route-${spec.route}`).click();
      await tid('ab-route-editor').waitFor();
      await section('База данных');
      await tid(`ab-tablebox-${spec.table}`).waitFor();
      await page.screenshot({ path: shot(`${spec.key}-db`) });
      const now = await getJson(`/projects/${pid}/app`);
      if (JSON.stringify(now) !== JSON.stringify(original)) throw new Error('модель изменилась от просмотра в UI');
    });

    await step(`${spec.key}: Preview (sandbox, журнал запросов)`, async () => {
      await section('Preview');
      const frame = tid('ab-preview-iframe-desktop');
      await frame.waitFor({ timeout: 15_000 });
      if ((await frame.getAttribute('sandbox')) !== 'allow-scripts') throw new Error('sandbox');
      const inner = page.frameLocator('[data-testid="ab-preview-iframe-desktop"]');
      await inner.locator(`[data-bc-id="${spec.previewClick}"]`).dispatchEvent('click');
      await page.waitForFunction((p) => (document.querySelector('[data-testid="ab-preview-log"]')?.textContent ?? '').includes(p),
        spec.previewPath, { timeout: 10_000 });
      await page.screenshot({ path: shot(`${spec.key}-preview`) });
    });

    let root;
    await step(`${spec.key}: Export — проверки, zip, распаковка вне репозитория`, async () => {
      await section('Export');
      await tid('ab-export-check').click();
      await page.locator('[data-testid="ab-export-checks"]').waitFor({ timeout: 60_000 });
      if ((await tid('ab-export-checks').getAttribute('data-ok')) !== 'true') {
        throw new Error(`export check: ${await tid('ab-export-checks').innerText()}`);
      }
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), tid('ab-export-download').click()]);
      const zip = path.join(work, `${spec.key}.zip`);
      await dl.saveAs(zip);
      const dest = path.join(work, spec.key);
      execFileSync(PY, ['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, dest]);
      root = path.join(dest, spec.name);
      const mainPy = fs.readFileSync(path.join(root, 'backend', 'main.py'), 'utf8');
      if (/^\s*(from|import)\s+blockcode/m.test(mainPy)) throw new Error('экспорт импортирует blockcode');
      await page.screenshot({ path: shot(`${spec.key}-export`) });
    });

    await step(`${spec.key}: экспортированное приложение — свой интерфейс в браузере`, async () => {
      const port = PORT_BASE + i;
      await startApp(root, port);
      const app = await ctx.newPage();
      app.on('pageerror', (e) => problems.push(`[app ${spec.key} pageerror] ${e.message}`));
      await app.goto(`http://127.0.0.1:${port}/`);
      await UI_SCENARIOS[spec.key](app);
      await app.screenshot({ path: shot(`${spec.key}-running`) });
      await app.close();
    });
  }

  if (problems.length) {
    console.log('\nКонсоль:\n' + problems.join('\n'));
    process.exitCode = 1;
  } else console.log('\nКонсоль чистая.');
} catch (e) {
  console.log('FAIL');
  console.error(e);
  await page.screenshot({ path: shot('fail') }).catch(() => {});
  process.exitCode = 1;
} finally {
  for (const p of procs) p.kill();
  await browser.close();
  fs.rmSync(work, { recursive: true, force: true });
}
