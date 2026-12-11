/**
 * Design Compliance (OPE-005): снимки продукта для каждого продуктового артборда docs/DESIGN/artboards
 * и количественные проверки против docs/DESIGN/handoff (tokens.json, RESPONSIVE_SPEC, INTERACTION_SPEC).
 * Не входит в vitest. Отчёт — docs/QA/DESIGN_COMPLIANCE.md, матрица — docs/QA/design_compliance.csv.
 *
 *   cd frontend && npx vite build
 *   # основной backend (демо-проекты создаются скриптом) и «чистый» backend для первого запуска/онбординга:
 *   BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=$PWD/dist \
 *     ../.venv/bin/python -m uvicorn blockcode.api.app:app --port 8860 &
 *   BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=$PWD/dist \
 *     ../.venv/bin/python -m uvicorn blockcode.api.app:app --port 8862 &
 *   (cd ../docs/DESIGN/artboards && python3 -I -m http.server 8861 --bind 127.0.0.1) &
 *   BC_URL=http://127.0.0.1:8860 BC_CLEAN_URL=http://127.0.0.1:8862 ART_URL=http://127.0.0.1:8861 \
 *     node e2e/design-compliance.mjs
 *
 * Разделы (DC_ONLY=art,desktop,mobile,tablet,tokens,keys — выборочно):
 *  art     — рендер всех 78 артбордов в их собственном размере (canvas.json) → screens/design/art/<id>.png.
 *            Рантайм холста (_runtime/support.js) в экспорт не входит: интерактивные артборды (Onboarding,
 *            AICM-Proto, AIA-Review) показывают шаблонные подстановки {{…}} — это свойство экспорта, не продукта.
 *            Шрифты Google Fonts подменяются локальными @fontsource (те же IBM Plex Sans / JetBrains Mono).
 *  desktop — продукт 1440×900 (размер артбордов) в состояниях артбордов страниц 04–13, 15.
 *  mobile  — 390×844 (Mob-1…7), tablet — 1023×768 (Tab-Land) и 820×1180 (Tab-Port).
 *  tokens  — значения CSS-переменных продукта против tokens.json (тёмная и светлая темы).
 *  keys    — горячие клавиши INTERACTION_SPEC §1–2, §4.
 * Все AI-ответы — от тестового провайдера (эхо, BLOCKCODE_ENABLE_TEST_PROVIDER=1), а не от реальной модели.
 * Итог: screens/design/dc-report.json (снимки, метрики, отличия токенов, клавиши). Код возврата 1 — если
 * состояние не удалось воспроизвести или есть горизонтальное переполнение / ошибки консоли.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8860';
const CLEAN = process.env.BC_CLEAN_URL ?? '';
const ART = process.env.ART_URL ?? 'http://127.0.0.1:8861';
const PID = 'calc_engine';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const outDir = path.join(here, 'screens', 'design');
const artDir = path.join(outDir, 'art');
const prodDir = path.join(outDir, 'product');
for (const d of [artDir, prodDir]) fs.mkdirSync(d, { recursive: true });
const ONLY = (process.env.DC_ONLY ?? '').split(',').filter(Boolean);
const want = (s) => !ONLY.length || ONLY.includes(s);

const report = { shots: [], failed: [], console: [], tokens: [], keys: [], metrics: [] };
let current = '';

const mkApi = (base) => async (method, p, body) => {
  const r = await fetch(`${base}/api/v2${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${(await r.text()).slice(0, 200)}`);
  const ct = r.headers.get('content-type') ?? '';
  return ct.includes('json') ? r.json() : r.text();
};
const api = mkApi(BASE);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });

/* ---------------------------------------------------------------- артборды */
const FONTS = path.join(here, '..', 'node_modules', '@fontsource');
function fontCss() {
  let s = '';
  for (const [fam, dir] of [['IBM Plex Sans', 'ibm-plex-sans'], ['JetBrains Mono', 'jetbrains-mono']])
    for (const w of [400, 500, 600, 700])
      for (const sub of ['latin', 'cyrillic']) {
        const f = `${dir}-${sub}-${w}-normal.woff2`;
        if (fs.existsSync(path.join(FONTS, dir, 'files', f)))
          s += `@font-face{font-family:'${fam}';font-weight:${w};font-style:normal;src:url(https://fonts.local/${dir}/${f}) format('woff2');}\n`;
      }
  return s;
}
if (want('art')) {
  const canvas = JSON.parse(fs.readFileSync(path.join(root, 'docs/DESIGN/artboards/canvas.json'), 'utf8'));
  const css = fontCss();
  for (const a of canvas.artboards) {
    const ctx = await browser.newContext({ viewport: { width: a.w, height: a.h } });
    const p = await ctx.newPage();
    await p.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ contentType: 'text/css', body: css }));
    await p.route('https://fonts.local/**', (r) => {
      const [, dir, f] = new URL(r.request().url()).pathname.split('/');
      r.fulfill({ contentType: 'font/woff2', body: fs.readFileSync(path.join(FONTS, dir, 'files', f)) });
    });
    await p.route(/_runtime\//, (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await p.goto(`${ART}/${a.file}`);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(200);
    await p.screenshot({ path: path.join(artDir, a.file.replace('.dc.html', '.png')) });
    await ctx.close();
  }
  console.log(`• артборды: ${canvas.artboards.length} снимков → ${path.relative(here, artDir)}`);
}

/* ---------------------------------------------------------------- продукт: общие помощники */
async function newPage(w, h, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    hasTouch: w < 1024,
    isMobile: !!opts.mobile,
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text().split('\n')[0];
    if (opts.allowNetErrors && /Failed to load resource|ERR_|Failed to fetch/i.test(t)) return;
    // Состояние «конфликт версий» воспроизводится ответом 409 — это ожидаемая ошибка ресурса.
    if (/конфликт версий 409/.test(current) && /status of 409/.test(t)) return;
    report.console.push(`(${current}) ${t}`);
  });
  page.on('pageerror', (e) => report.console.push(`(${current}) [pageerror] ${e.message}`));
  return { ctx, page };
}
const settle = async (page, ms = 700) => {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(ms);
};

/** Метрики экрана: переполнение, оболочка, тема, перекрытие диалогов. */
async function measure(page) {
  return page.evaluate(() => {
    const h = (s) => {
      const e = document.querySelector(s);
      return e ? Math.round(e.getBoundingClientRect().height) : null;
    };
    const w = (s) => {
      const e = document.querySelector(s);
      return e ? Math.round(e.getBoundingClientRect().width) : null;
    };
    const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    return {
      overflow: sw > innerWidth ? sw - innerWidth : 0,
      shell: document.querySelector('[data-shell]')?.getAttribute('data-shell') ?? null,
      theme: document.documentElement.dataset.theme ?? null,
      topbar: h('.bc-topbar'),
      rail: w('.bc-rail'),
      statusbar: h('.bc-statusbar'),
      font: getComputedStyle(document.body).fontFamily.split(',')[0].replace(/["']/g, ''),
    };
  });
}

/**
 * Снимок состояния артборда. id — имя файла (dc-<id>.png), artboard — id артборда, state — описание.
 * fn готовит состояние; при ошибке состояние записывается в report.failed (а не подменяется).
 */
async function cap(page, id, artboard, state, fn, extra = {}) {
  current = `${artboard} · ${state}`;
  process.stdout.write(`• ${artboard} — ${state} … `);
  try {
    await fn();
    await page.waitForTimeout(extra.wait ?? 400);
    const m = await measure(page);
    const vp = page.viewportSize();
    const file = `dc-${id}.png`;
    await page.screenshot({ path: path.join(prodDir, file) });
    report.shots.push({ file, artboard, state, viewport: `${vp.width}x${vp.height}`, ai: !!extra.ai, ...m });
    console.log(m.overflow ? `ПЕРЕПОЛНЕНИЕ ${m.overflow}px` : 'ok');
  } catch (e) {
    report.failed.push({ id, artboard, state, error: String(e.message ?? e).split('\n')[0] });
    console.log(`НЕ ВОСПРОИЗВЕДЕНО: ${String(e.message ?? e).split('\n')[0]}`);
    await page.keyboard.press('Escape').catch(() => {});
  }
}

const tid = (page, id) => page.getByTestId(id);
const gotoStudio = (page, name) => page.locator('.bc-topbar .bc-studio-tab', { hasText: name }).first().click();
const editorA = (page) => tid(page, 'code-editor-A');
async function openTree(page, p) {
  const parts = p.split('/');
  for (let i = 1; i < parts.length; i++) {
    const dir = page.locator(`[role="treeitem"][data-path="${parts.slice(0, i).join('/')}"]`);
    if ((await dir.getAttribute('aria-expanded')) !== 'true') await dir.click();
  }
  await page.locator(`[role="treeitem"][data-path="${p}"]`).dblclick();
}
async function runCommand(page, query, name) {
  await page.keyboard.press('Control+k');
  const cmdk = page.getByRole('combobox');
  await cmdk.waitFor();
  await cmdk.fill(query);
  await page.getByRole('option', { name }).first().click();
}

/* ---------------------------------------------------------------- данные */
const DEMO = [
  ['calc_engine', 'Python Calculator', 'calc_engine'],
  ['inventory_cli', 'Multi-file Python App', 'multi_file'],
  ['algo_lab', 'Algorithm Explorer', 'algorithm'],
  ['code_helper', 'AI Code Assistant', 'ai_agent'],
  ['ticket_triage', 'AI Workflow', 'agent_workflow'],
  ['task_board_app', 'Application Builder', 'web_app'],
];
const LONG_PID = 'dc_long_run';
async function seed() {
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), onboarding_done: true, theme: 'dark', language: 'ru', density: 'standard' });
  const have = (await api('GET', '/projects')).map((p) => p.id);
  for (const [id, name, t] of DEMO) if (!have.includes(id)) await api('POST', '/projects', { id, name, template_id: t });
  if (!have.includes(LONG_PID)) {
    const p = await api('POST', '/projects', { id: LONG_PID, name: 'Долгий запуск (пауза)', template_id: 'empty_python' });
    await api('PATCH', `/projects/${LONG_PID}`, {
      settings: { ...(p.settings ?? {}), execution: { ...(p.settings?.execution ?? {}), timeout_s: 30, max_steps: 5000000, max_events: 50000 } },
    });
    await api('PUT', `/projects/${LONG_PID}/files/content`, {
      path: 'main.py', content: 'total = 0\nfor i in range(400000):\n    total += i\nprint(total)\n', source: 'code',
    });
  }
  await api('POST', `/projects/${PID}/analyze`, {});
  // AI в начале выключен (нет профилей): первые состояния — «AI не подключён».
  for (const p of await api('GET', '/ai/profiles')) await api('DELETE', `/ai/profiles/${p.id}`);
  await api('POST', '/ai/enable');
}

/* ================================================================ desktop 1440×900 */
let testProfile = null;
async function ensureTestProfile() {
  if (testProfile) return testProfile;
  testProfile = await api('POST', '/ai/profiles', { name: 'Тестовый (эхо)', provider: 'test', default_model: 'test-echo' });
  await api('POST', `/ai/profiles/${testProfile.id}/activate`);
  return testProfile;
}

if (want('desktop')) {
  await seed();

  /* ---- чистый backend: первый запуск, онбординг */
  if (CLEAN) {
    const capi = mkApi(CLEAN);
    const s = await capi('GET', '/settings');
    const fresh = !s.onboarding_done && !(await capi('GET', '/projects')).length;
    const { ctx, page } = await newPage(1440, 900);
    if (fresh) {
      await cap(page, 'Onboarding-1', 'Onboarding', 'шаг 1 «Приветствие» (первый запуск)', async () => {
        await page.goto(CLEAN + '/');
        await page.waitForURL('**/onboarding', { timeout: 15_000 });
        await tid(page, 'onboarding').waitFor();
      });
      await cap(page, 'Onboarding-3', 'Onboarding', 'шаг 3 «Тема»', async () => {
        await tid(page, 'onb-next').click();
        await tid(page, 'onb-next').click();
      });
      await cap(page, 'Onboarding-5', 'Onboarding', 'шаг 5 «AI» (необязательный)', async () => {
        await tid(page, 'onb-next').click();
        await page.getByRole('radio', { name: /Открыть демо|Демо/ }).first().click().catch(() => {});
        await tid(page, 'onb-next').click();
      });
      await cap(page, 'Onboarding-7', 'Onboarding', 'шаг 7 «Готово»', async () => {
        await page.getByRole('radio', { name: /Позже/ }).click().catch(() => {});
        await tid(page, 'onb-next').click();
        await tid(page, 'onb-next').click();
      });
      // Пропустить онбординг без проекта → Hub «первый запуск».
      await capi('PUT', '/settings', { ...(await capi('GET', '/settings')), onboarding_done: true });
    }
    await cap(page, 'Hub-States-first-run', 'Hub-States', 'первый запуск: проектов нет', async () => {
      await page.goto(CLEAN + '/');
      await tid(page, 'hub-first-run').waitFor({ timeout: 10_000 });
    });
    await ctx.close();
  }

  const { ctx, page } = await newPage(1440, 900);

  /* ---- Hub */
  await cap(page, 'Hub-Main', 'Hub-Main', 'список проектов, выбран calc_engine, инспектор', async () => {
    await page.goto(BASE + '/');
    await settle(page);
    await page.getByRole('row', { name: /Python Calculator/ }).first().click();
    await tid(page, 'project-inspector').waitFor();
  });
  await cap(page, 'Hub-States-restore', 'Hub-States', 'восстановление ревизии (диалог)', async () => {
    await page.locator('.bc-hub-side__item', { hasText: /Восстановить ревизию/ }).click();
    await page.getByRole('dialog').waitFor();
  });
  await page.keyboard.press('Escape');
  await cap(page, 'Hub-States-search-empty', 'Hub-States', 'фильтр без результатов', async () => {
    await tid(page, 'hub-search').locator('input').first().fill('нет-такого-проекта').catch(async () => tid(page, 'hub-search').fill('нет-такого-проекта'));
  });

  /* ---- Code Studio, без AI */
  await cap(page, 'Code-States-no-ai', 'AIA-States', 'AI не подключён: приглашение в AI-панели', async () => {
    await page.goto(`${BASE}/p/${PID}/code`);
    await tid(page, 'code-studio').waitFor({ timeout: 20_000 });
    await runCommand(page, 'открыть ассистента', /AI: открыть ассистента/);
    await tid(page, 'ai-panel-cta').waitFor({ timeout: 10_000 });
  });
  await cap(page, 'Code-States-dirty', 'Code-States', 'несохранённые изменения (● на вкладке)', async () => {
    await openTree(page, 'calculator/evaluator.py');
    await editorA(page).locator('.view-line', { hasText: 'class Evaluator' }).waitFor({ timeout: 15_000 });
    await editorA(page).locator('.view-lines').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\n# правка без сохранения\n');
    await page.locator('.bc-code-tab__dirty').first().waitFor({ timeout: 5_000 });
  });
  await cap(page, 'Code-States-conflict', 'Code-States', 'конфликт версий 409: «моя / входящая»', async () => {
    const cur = await api('GET', `/projects/${PID}/files/content?path=calculator/evaluator.py`);
    await api('PUT', `/projects/${PID}/files/content`, { path: 'calculator/evaluator.py', content: cur.content.replace('class Evaluator', '# внешняя правка\nclass Evaluator'), base_version: cur.version, source: 'code' });
    await page.waitForTimeout(800);
    await editorA(page).locator('.view-lines').click();
    await page.keyboard.press('Control+s');
    await page.getByRole('dialog').waitFor({ timeout: 8_000 });
  });
  // Разрешить конфликт: принять входящую (вернёт файл к серверной версии).
  await page.getByRole('button', { name: /Принять входящую/ }).click().catch(() => page.keyboard.press('Escape'));
  await page.waitForTimeout(600);
  await cap(page, 'Code-Diff-history', 'Code-Diff', 'история файла: diff с ревизией', async () => {
    await page.getByRole('button', { name: /История файла/ }).first().click();
    await page.getByRole('dialog').waitFor({ timeout: 5_000 });
    await page.locator('.monaco-diff-editor').first().waitFor({ timeout: 10_000 });
  }, { wait: 900 });
  await page.keyboard.press('Escape');
  await cap(page, 'Code-Diff-search', 'Code-Diff', 'поиск и замена (Ctrl+H, виджет Monaco)', async () => {
    await editorA(page).locator('.view-lines').click();
    await page.keyboard.press('Control+h');
    await page.locator('.find-widget textarea').first().fill('apply_op');
  });
  await page.keyboard.press('Escape');
  await cap(page, 'Code-States-peek', 'Code-Main', 'F12: peek-карточка с «На карте»', async () => {
    await editorA(page).locator('.view-line', { hasText: 'apply_op' }).first().click();
    await page.keyboard.press('Control+f');
    await page.keyboard.type('apply_op');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.keyboard.press('F12');
    await tid(page, 'peek-card').waitFor({ timeout: 8_000 });
  });
  await page.keyboard.press('Escape');

  /* ---- Block Studio */
  await cap(page, 'Block-States-empty', 'Block-States', 'файл без блоков: импорт в блоки', async () => {
    await openTree(page, 'main.py');
    await gotoStudio(page, /^Блоки$/);
    await tid(page, 'blocks-studio').waitFor({ timeout: 20_000 });
    await tid(page, 'blockly-host').locator('.blocklySvg').waitFor({ timeout: 20_000 });
  }, { wait: 900 });
  await cap(page, 'Block-Main', 'Block-Main', 'evaluator.py: блоки ⇄ Python (split), инспектор блока', async () => {
    await gotoStudio(page, /^Код$/);
    await tid(page, 'code-studio').waitFor();
    await openTree(page, 'calculator/evaluator.py');
    await gotoStudio(page, /^Блоки$/);
    await tid(page, 'blockly-host').locator('.blocklySvg').waitFor({ timeout: 20_000 });
    if (await tid(page, 'blocks-import').isVisible().catch(() => false)) await tid(page, 'blocks-import').click();
    await page.locator('.blocklyBlockCanvas .blocklyDraggable').first().waitFor({ timeout: 15_000 });
    if ((await tid(page, 'python-pane').count()) === 0) await tid(page, 'blocks-split').click();
    await tid(page, 'python-pane').waitFor({ timeout: 10_000 });
    await page.locator('.blocklyBlockCanvas .blocklyDraggable').nth(2).click({ force: true }).catch(() => {});
  }, { wait: 900 });
  await cap(page, 'Block-States-search', 'Block-States', 'поиск блока «/»', async () => {
    await tid(page, 'blockly-host').click({ position: { x: 40, y: 420 } });
    await page.keyboard.press('/');
    await tid(page, 'block-search').waitFor({ timeout: 5_000 });
    await page.keyboard.type('round');
  });
  await page.keyboard.press('Escape');
  await cap(page, 'Block-Diverge-banner', 'Block-Diverge', 'баннер «Расхождение» после ручной правки кода', async () => {
    // Блоки становятся источником файла (генерация), затем код правится вручную (source=code).
    await tid(page, 'blocks-generate').click();
    const confirm = tid(page, 'preview-confirm');
    if (await confirm.waitFor({ timeout: 6_000 }).then(() => true, () => false)) await confirm.click();
    await page.waitForTimeout(800);
    const cur = await api('GET', `/projects/${PID}/files/content?path=calculator/evaluator.py`);
    await api('PUT', `/projects/${PID}/files/content`, {
      path: 'calculator/evaluator.py',
      content: cur.content.replace('class Evaluator', 'GLOBAL_LIMIT = [x for x in range(3)]  # ручная правка\n\n\nclass Evaluator'),
      base_version: cur.version, source: 'code',
    });
    await gotoStudio(page, /^Код$/);
    await tid(page, 'code-studio').waitFor();
    await gotoStudio(page, /^Блоки$/);
    await tid(page, 'divergence-banner').waitFor({ timeout: 20_000 });
  }, { wait: 900 });
  await cap(page, 'Block-Diverge-dialog', 'Block-Diverge', 'диалог разрешения расхождения', async () => {
    await tid(page, 'divergence-banner').getByRole('button').first().click();
    await tid(page, 'diverge-apply').waitFor({ timeout: 5_000 });
  }, { wait: 900 });
  await page.keyboard.press('Escape');

  /* ---- Architecture Map */
  const MODES = ['overview', 'modules', 'classes', 'calls', 'exec', 'canvas'];
  const modeTab = (m) => page.locator('.bc-arch__modes [role="tab"]').nth(MODES.indexOf(m));
  await cap(page, 'Arch-Main', 'Arch-Main', 'режим «Зависимости модулей», выбран calculator.evaluator', async () => {
    await gotoStudio(page, /^Карта$/);
    await page.locator('.react-flow__node, .bc-arch button').first().waitFor({ timeout: 20_000 });
    const empty = page.locator('.bc-arch button', { hasText: /Проанализировать проект/ });
    if (await empty.isVisible().catch(() => false)) await empty.click();
    await modeTab('modules').click();
    await page.locator('.react-flow__node').first().waitFor({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await page.locator('.react-flow__node[data-id$="calculator.evaluator"]').first().click();
    await tid(page, 'map-inspector').waitFor();
  }, { wait: 900 });
  for (const m of ['overview', 'classes', 'calls']) {
    await cap(page, `Arch-Modes-${m}`, 'Arch-Modes', `режим ${m}`, async () => {
      await modeTab(m).click();
      await page.waitForTimeout(1200);
    });
  }
  await cap(page, 'UPG-Nav-reveal', 'UPG-Nav', 'карта → «Показать в коде»: строка «из: Карта ← назад»', async () => {
    await page.goto(`${BASE}/p/${PID}/map`);
    await modeTab('modules').click();
    const node = page.locator('.react-flow__node[data-id$="calculator.evaluator"]').first();
    await node.waitFor({ timeout: 20_000 });
    await node.click();
    await page.locator('.bc-arch-insp__reveal button', { hasText: /в коде|in code/i }).first().click();
    await page.waitForURL(/\/code$/, { timeout: 10_000 });
  }, { wait: 900 });

  /* ---- Live Execution */
  await cap(page, 'Exec-States-empty', 'Exec-States', 'запусков нет (inventory_cli)', async () => {
    await page.goto(`${BASE}/p/inventory_cli/exec`);
    await tid(page, 'exec-studio').waitFor({ timeout: 20_000 });
  });
  await cap(page, 'Exec-Replay', 'Exec-Replay', 'записанная трасса: шаг к ошибке, переменные, стек', async () => {
    await page.goto(`${BASE}/p/${PID}/exec`);
    await tid(page, 'exec-studio').waitFor({ timeout: 20_000 });
    await tid(page, 'mode-recorded').click();
    await tid(page, 'run-start').click();
    await tid(page, 'replay-step').waitFor({ timeout: 30_000 });
    await tid(page, 'to-error').click();
    await tid(page, 'step-prev').click();
    await tid(page, 'vars').waitFor();
  }, { wait: 900 });
  await cap(page, 'Exec-States-error', 'Exec-States', 'ошибка: ZeroDivisionError в ops.py:9 (traceback)', async () => {
    await tid(page, 'to-error').click();
    await tid(page, 'exec-studio').getByTestId('traceback').waitFor({ timeout: 10_000 });
  });
  await cap(page, 'Arch-Modes-exec', 'Arch-Modes', 'режим «Исполнение» после запуска', async () => {
    await gotoStudio(page, /^Карта$/);
    await modeTab('exec').click();
    await page.waitForTimeout(1200);
  });
  await cap(page, 'Arch-Canvas', 'Arch-Canvas', 'код на холсте (read-only фреймы Monaco)', async () => {
    await modeTab('canvas').click();
    await page.waitForTimeout(1500);
  }, { wait: 1200 });
  await cap(page, 'Exec-Live', 'Exec-Live', 'живое исполнение на паузе (проект с длинным циклом)', async () => {
    await page.goto(`${BASE}/p/${LONG_PID}/exec`);
    await tid(page, 'exec-studio').waitFor({ timeout: 20_000 });
    await tid(page, 'mode-live').click();
    await tid(page, 'run-start').click();
    const pause = tid(page, 'live-pause');
    await pause.waitFor({ timeout: 20_000 });
    await page.waitForFunction(() => !document.querySelector('[data-testid="live-pause"]')?.getAttribute('aria-disabled'), null, { timeout: 20_000 });
    await pause.click();
    await tid(page, 'live-resume').waitFor({ timeout: 10_000 });
  }, { wait: 900 });
  await tid(page, 'live-resume').click().catch(() => {});
  await tid(page, 'run-start').waitFor({ timeout: 60_000 }).catch(() => {});

  /* ---- Agent Studio (без AI → LLM blocked) */
  await cap(page, 'Agent-Main', 'Agent-Main', 'граф calc_assistant (14 узлов), палитра, инспектор', async () => {
    await page.goto(`${BASE}/p/${PID}/agents`);
    await tid(page, 'ag-left').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(600);
    if (!(await tid(page, 'ag-wf-calc_assistant').count())) {
      const btn = (await tid(page, 'ag-add-demos-center').count()) ? tid(page, 'ag-add-demos-center') : tid(page, 'ag-add-demos');
      await btn.click();
      await tid(page, 'ag-wf-calc_assistant').waitFor({ timeout: 15_000 });
    }
    await tid(page, 'ag-wf-calc_assistant').click();
    await tid(page, 'ag-wf-name').waitFor();
    await page.waitForTimeout(800);
    await page.locator('[data-testid^="ag-node-"]').filter({ hasText: /Tool|calc_evaluate/ }).first().click().catch(() => {});
  }, { wait: 900 });
  await cap(page, 'Agent-States-perms', 'Agent-States', 'разрешения узла Tool', async () => {
    await tid(page, 'ag-right').getByRole('tab', { name: /Разрешения/ }).click();
    await tid(page, 'ag-perms').waitFor({ timeout: 5_000 });
  });
  await cap(page, 'Agent-States-blocked', 'Agent-States', 'тестовый запуск без AI: LLM-узел blocked', async () => {
    await tid(page, 'ag-run').click();
    await tid(page, 'ag-run-start').click();
    await tid(page, 'ag-runbanner').waitFor({ timeout: 30_000 });
  }, { wait: 900 });

  /* ---- App Builder */
  await cap(page, 'App-UI', 'App-UI', 'calc_web: UI Designer', async () => {
    await page.goto(`${BASE}/p/${PID}/app`);
    await tid(page, 'app-studio').waitFor({ timeout: 20_000 });
    if (await tid(page, 'ab-create-template').isVisible().catch(() => false)) await tid(page, 'ab-create-template').click();
    await tid(page, 'ab-ui-canvas').waitFor({ timeout: 15_000 });
    await page.locator('[data-testid^="ab-el-"]', { hasText: /Вычислить/ }).first().click().catch(() => {});
  }, { wait: 900 });
  for (const [tab, art, state] of [
    ['Backend', 'App-Backend', 'Backend Designer'],
    ['API', 'App-API', 'API Designer'],
    ['Database', 'App-DB', 'Database Designer'],
    ['Preview', 'App-Preview', 'Preview (все размеры)'],
    ['Export', 'App-Export', 'Export: проверки'],
  ]) {
    await cap(page, art, art, state, async () => {
      await page.locator('.ab-subnav [role="tab"]', { hasText: new RegExp(tab === 'Database' ? 'Database|База данных' : tab) }).first().click();
      if (tab === 'Preview') {
        const all = page.getByRole('radio', { name: /Все|All/ });
        if (await all.count()) await all.first().click().catch(() => {});
        await page.waitForTimeout(1200);
      }
      if (tab === 'Export') {
        await tid(page, 'ab-export-check').click();
        await tid(page, 'ab-export-checks').waitFor({ timeout: 60_000 });
      }
    }, { wait: 900 });
  }

  /* ---- Settings */
  await cap(page, 'Set-Global', 'Set-Global', 'настройки приложения: внешний вид', async () => {
    await page.goto(`${BASE}/settings`);
    await tid(page, 'settings').waitFor();
  });
  await cap(page, 'Set-Sections-keys', 'Set-Sections', 'раздел «Горячие клавиши»', async () => {
    await page.goto(`${BASE}/settings?section=keys`);
    await tid(page, 'settings').waitFor();
  });
  await cap(page, 'Set-Sections-editor', 'Set-Sections', 'раздел «Редактор»', async () => {
    await page.goto(`${BASE}/settings?section=editor`);
    await tid(page, 'settings').waitFor();
  });
  await cap(page, 'Set-Project', 'Set-Project', 'настройки проекта: AI-политика', async () => {
    await page.goto(`${BASE}/p/${PID}/settings?section=ai-policy`);
    await tid(page, 'settings').waitFor();
  });

  /* ---- AICM: без профиля */
  await cap(page, 'AICM-States-unconfigured', 'AICM-States', 'нет конфигурации: окно AICM, новый профиль', async () => {
    await page.goto(`${BASE}/p/${PID}/code`);
    await tid(page, 'code-studio').waitFor({ timeout: 20_000 });
    await page.locator('[data-testid="ai-chip"]').first().click();
    await tid(page, 'aicm').waitFor({ timeout: 10_000 });
  });
  await cap(page, 'AICM-Entry-ollama', 'AICM-Entry', 'Ollama: без ключа, подсказки', async () => {
    await tid(page, 'aicm-provider-ollama').click();
    await tid(page, 'ollama-hints').waitFor({ timeout: 5_000 }).catch(() => {});
  });
  await tid(page, 'aicm-close').click().catch(() => {});
  if (await tid(page, 'aicm-discard').waitFor({ timeout: 2_000 }).then(() => true, () => false)) await tid(page, 'aicm-discard').click();

  /* ---- AI с тестовым провайдером */
  const prof = await ensureTestProfile();
  await cap(page, 'AICM-Proto', 'AICM-Proto', 'окно AICM: профиль тестового провайдера, вкладка «Подключение»', async () => {
    await page.reload();
    await tid(page, 'code-studio').waitFor({ timeout: 20_000 });
    await page.keyboard.press('Control+Alt+a');
    await tid(page, 'aicm').waitFor({ timeout: 10_000 });
    await tid(page, `aicm-profile-${prof.id}`).click().catch(() => {});
  }, { ai: true });
  await cap(page, 'AICM-States-ok', 'AICM-States', 'успешная проверка подключения (тестовый провайдер)', async () => {
    await tid(page, 'aicm-test-run').click();
    await page.locator('[data-testid="aicm-test-status"][data-status="ok"]').waitFor({ timeout: 20_000 });
  }, { ai: true });
  await cap(page, 'AICM-States-models', 'AICM-States', 'вкладка «Модели»', async () => {
    await tid(page, 'aicm').getByRole('tab').nth(1).click();
    await tid(page, 'aicm-tab-models').waitFor({ timeout: 10_000 });
  }, { ai: true });
  await cap(page, 'AICM-Policy-assign', 'AICM-Policy', 'назначение функций и резерв', async () => {
    await tid(page, 'aicm').getByRole('tab').nth(3).click();
    await tid(page, 'aicm-tab-assign').waitFor({ timeout: 10_000 });
  }, { ai: true });
  await tid(page, 'aicm-close').click().catch(() => {});
  if (await tid(page, 'aicm-discard').waitFor({ timeout: 1_500 }).then(() => true, () => false)) await tid(page, 'aicm-discard').click();
  await cap(page, 'AICM-Entry-quickswitch', 'AICM-Entry', 'быстрый переключатель из чипа AI', async () => {
    await page.locator('[data-testid="ai-chip"]').first().click();
    await tid(page, 'quickswitch').waitFor({ timeout: 5_000 });
  }, { ai: true });
  await page.keyboard.press('Escape');

  await api('PUT', `/projects/${PID}/ai-policy`, { fallback_chain: [], fallback: 'ask', never_send: ['.env', '*.key', 'secrets/'], external_consent_given: false, require_review: true });
  await cap(page, 'AIA-Main', 'AIA-Main', 'диалог AI, контекст-чипы, changeset (ответ тестового провайдера)', async () => {
    await openTree(page, 'calculator/ops.py');
    await editorA(page).locator('.view-line', { hasText: 'def apply_op' }).waitFor({ timeout: 15_000 });
    await runCommand(page, 'открыть ассистента', /AI: открыть ассистента/);
    await tid(page, 'chat-input').waitFor({ timeout: 10_000 });
    const ops = (await api('GET', `/projects/${PID}/files/content?path=calculator/ops.py`)).content;
    const fixed = ops.replace('return a / b', 'if b == 0:\n            raise CalcError("деление на ноль")\n        return a / b');
    await tid(page, 'chat-input').fill('Почему run падает на делении на ноль? Исправь.\n```python path=calculator/ops.py\n' + fixed + '```\n```python path=tests/test_div_zero.py\nfrom calculator.ops import apply_op\n\n\ndef test_div_zero():\n    pass\n```');
    await tid(page, 'chat-send').click();
    const consent = tid(page, 'consent-allow');
    if (await consent.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await consent.click();
    await page.locator('[data-testid="msg-ai"][data-status="done"]').last().waitFor({ timeout: 30_000 });
    await tid(page, 'cs-card').last().waitFor({ timeout: 15_000 });
  }, { ai: true, wait: 900 });
  await cap(page, 'Code-Main', 'Code-Main', 'разделённый редактор (Ctrl+\\), AI-панель, нижняя панель', async () => {
    await editorA(page).locator('.view-lines').click();
    await page.keyboard.press('Control+\\');
    await tid(page, 'code-editor-B').waitFor({ timeout: 5_000 });
  }, { ai: true, wait: 900 });
  await cap(page, 'AIA-Review', 'AIA-Review', 'ревью changeset: частичное принятие (снят 1 файл)', async () => {
    await tid(page, 'cs-open-review').last().click();
    await tid(page, 'cs-review').waitFor();
    await page.locator('.monaco-diff-editor').first().waitFor({ timeout: 15_000 });
    await page.getByRole('checkbox', { name: /test_div_zero\.py/ }).uncheck();
  }, { ai: true, wait: 900 });
  await cap(page, 'AIA-States-partial', 'AIA-States', 'частично принятый changeset', async () => {
    await tid(page, 'cs-apply').click();
    await page.locator('[data-testid="cs-status"]', { hasText: /принят/ }).waitFor({ timeout: 15_000 });
  }, { ai: true, wait: 900 });
  await page.keyboard.press('Escape');
  await cap(page, 'AI-provenance-code', 'AIA-Review', 'после принятия: метки AI на строках ops.py', async () => {
    await tid(page, 'cs-review').waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {});
    await openTree(page, 'calculator/ops.py');
    await editorA(page).locator('.view-line', { hasText: 'def apply_op' }).waitFor({ timeout: 15_000 });
    await page.locator('.bc-glyph--ai, [class*="glyph--ai"]').first().waitFor({ timeout: 10_000 });
  }, { ai: true, wait: 900 });
  await cap(page, 'Code-Light', 'Code-Light', 'светлая тема Code Studio', async () => {
    await api('PUT', '/settings', { ...(await api('GET', '/settings')), theme: 'light' });
    await page.reload();
    await tid(page, 'code-studio').waitFor({ timeout: 20_000 });
    await openTree(page, 'calculator/ops.py').catch(() => {});
  }, { ai: true, wait: 1200 });
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), theme: 'dark' });
  await cap(page, 'Agent-Run', 'Agent-Run', 'тестовый запуск calc_assistant с тестовым провайдером', async () => {
    await page.goto(`${BASE}/p/${PID}/agents`);
    await tid(page, 'ag-left').waitFor({ timeout: 20_000 });
    await tid(page, 'ag-wf-calc_assistant').click();
    await tid(page, 'ag-wf-name').waitFor();
    await tid(page, 'ag-run').click();
    await tid(page, 'ag-run-start').click();
    await tid(page, 'ag-runbanner').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
  }, { ai: true, wait: 900 });
  await ctx.close();

  /* ---- backend недоступен (Hub-States) */
  {
    const { ctx: c2, page: p2 } = await newPage(1440, 900, { allowNetErrors: true });
    await cap(p2, 'Hub-States-backend-down', 'Hub-States', 'ошибка backend: баннер, IDE не падает', async () => {
      await p2.goto(BASE + '/');
      await settle(p2);
      await p2.route('**/api/**', (r) => r.abort('connectionrefused'));
      await p2.reload();
      await p2.waitForTimeout(3000);
    });
    await c2.close();
  }
}

/* ================================================================ mobile 390×844 */
if (want('mobile')) {
  await ensureTestProfile();
  const { ctx, page } = await newPage(390, 844, { mobile: true });
  await cap(page, 'Mob-1-projects', 'Mob-1', 'список проектов', async () => {
    await page.goto(BASE + '/');
    await tid(page, 'm-tabbar').waitFor();
  });
  await cap(page, 'Mob-1-overview', 'Mob-1', 'обзор проекта calc_engine', async () => {
    await page.goto(`${BASE}/?p=${PID}`);
    await tid(page, 'm-overview').waitFor({ timeout: 10_000 });
  });
  // changeset для «Входящих» и ревью
  const ops = await api('GET', `/projects/${PID}/files/content?path=calculator/ops.py`);
  const ev = await api('GET', `/projects/${PID}/files/content?path=calculator/evaluator.py`);
  await api('POST', `/projects/${PID}/changesets`, {
    title: 'Проверка деления на ноль', explanation: 'Перенести проверку в apply_op и добавить тест.',
    origin: { kind: 'ai', model: 'test-echo' },
    files: [
      { path: 'calculator/ops.py', base_version: ops.version, new_content: ops.content + '\n# проверка деления в apply_op\n' },
      { path: 'calculator/evaluator.py', base_version: ev.version, new_content: ev.content + '\n# см. apply_op\n' },
      { path: 'tests/test_div_zero.py', base_version: null, new_content: 'def test_div_zero():\n    pass\n' },
    ],
  });
  await cap(page, 'Mob-1-inbox', 'Mob-1', 'входящие: changeset, неудачный запуск', async () => {
    await page.goto(BASE + '/?tab=inbox');
    await tid(page, 'm-inbox-list').waitFor();
  });
  await cap(page, 'Mob-3-review', 'Mob-3', 'ревью changeset «Принять N из M»', async () => {
    await page.getByText('Проверка деления на ноль').first().click();
    await tid(page, 'm-review').waitFor();
    await page.locator('.bc-m-hunk input[type=checkbox]').last().uncheck().catch(() => {});
  }, { ai: true });
  await cap(page, 'Mob-5-files', 'Mob-5', 'файлы проекта', async () => {
    await page.goto(`${BASE}/p/${PID}/code`);
    await tid(page, 'm-files').waitFor({ timeout: 10_000 });
  });
  await cap(page, 'Mob-2-code', 'Mob-2', 'код с переносом строк', async () => {
    await tid(page, 'm-file-calculator/evaluator.py').click();
    await tid(page, 'm-code').waitFor();
  });
  await cap(page, 'Mob-2-line-sheet', 'Mob-2', 'лист строки', async () => {
    await page.locator('[data-line="12"][data-first="1"]').click();
    await tid(page, 'm-line-sheet').waitFor();
  });
  await cap(page, 'Mob-2-edit', 'Mob-2', 'правка строки с панелью символов', async () => {
    await tid(page, 'm-sheet-edit').click();
    await tid(page, 'm-line-editor').waitFor();
    await tid(page, 'm-line-input').focus();
  });
  await page.keyboard.press('Escape');
  await cap(page, 'Mob-6-drilldown', 'Mob-6', 'архитектура: drill-down список', async () => {
    await page.goto(`${BASE}/p/${PID}/map`);
    await tid(page, 'm-map').waitFor();
    if (await tid(page, 'm-analyze').isVisible().catch(() => false)) await tid(page, 'm-analyze').click();
    await tid(page, 'm-drilldown').waitFor({ timeout: 20_000 });
    await tid(page, 'm-node-calculator.evaluator').click();
  });
  await cap(page, 'Mob-2-map', 'Mob-2', 'карта (упрощённая)', async () => {
    await page.getByRole('radio', { name: 'Карта' }).click();
    await tid(page, 'm-minimap').waitFor();
  });
  await cap(page, 'Mob-6-exec', 'Mob-6', 'управление исполнением', async () => {
    await page.goto(`${BASE}/p/${PID}/exec`);
    await tid(page, 'm-run-grid').waitFor();
  });
  await cap(page, 'Mob-4-trace', 'Mob-4', 'трасса запуска', async () => {
    await tid(page, 'm-run-start').click();
    await tid(page, 'm-trace').waitFor({ timeout: 30_000 });
  });
  await cap(page, 'Mob-6-blocks', 'Mob-6', 'блоки списком', async () => {
    await page.goto(`${BASE}/p/${PID}/blocks?f=calculator/ops.py`);
    await tid(page, 'm-block-list').waitFor({ timeout: 20_000 });
  });
  await cap(page, 'Mob-7-workflow', 'Mob-7', 'workflow списком шагов', async () => {
    await page.goto(`${BASE}/p/${PID}/agents`);
    await tid(page, 'm-workflows').waitFor();
    await page.locator('[data-testid="m-wf-calc_assistant"], [data-testid^="m-wf-"]').first().click();
    await tid(page, 'm-step-list').waitFor();
  });
  await cap(page, 'Mob-4-preview', 'Mob-4', 'preview приложения calc_web', async () => {
    await page.goto(`${BASE}/p/${PID}/app`);
    await tid(page, 'm-preview').waitFor();
    await tid(page, 'm-preview-frame').waitFor({ timeout: 15_000 });
  }, { wait: 1200 });
  await cap(page, 'Mob-3-ai', 'Mob-3', 'AI-диалог (ответ тестового провайдера)', async () => {
    await page.goto(`${BASE}/p/${PID}/code`);
    await tid(page, 'm-tab-ai').click();
    await tid(page, 'm-ai-input').waitFor();
    await tid(page, 'm-ai-input').fill('Почему 12 / (3 - 3) падает?');
    await tid(page, 'm-ai-send').click();
    if (await tid(page, 'm-consent-sheet').waitFor({ timeout: 4_000 }).then(() => true, () => false)) await tid(page, 'm-consent-allow').click();
    await page.getByText('Эхо:', { exact: false }).first().waitFor({ timeout: 15_000 });
  }, { ai: true });
  await cap(page, 'Mob-7-connections', 'Mob-7', 'подключения AI', async () => {
    await tid(page, 'm-ai-connections').click();
    await tid(page, 'm-connections').waitFor();
  }, { ai: true });
  await page.keyboard.press('Escape');
  await cap(page, 'Mob-5-create', 'Mob-5', 'новый проект из шаблона', async () => {
    await page.goto(BASE + '/');
    await tid(page, 'm-new-project').click();
    await tid(page, 'm-create').waitFor();
    await tid(page, 'm-create-name').fill('calc_engine_mobile');
    await tid(page, 'm-tpl-calc_engine').click();
  });
  await ctx.close();
}

/* ================================================================ tablet */
if (want('tablet')) {
  {
    const { ctx, page } = await newPage(1023, 768);
    await cap(page, 'Tab-Land-code', 'Tab-Land', 'ландшафт 1023×768: Code, дерево, AI', async () => {
      await page.goto(`${BASE}/p/${PID}/code`);
      await tid(page, 't-landscape').waitFor({ timeout: 15_000 });
      await settle(page);
    }, { wait: 1000 });
    await ctx.close();
  }
  for (const [w, h, studio] of [[820, 1180, 'blocks'], [820, 1180, 'map']]) {
    const { ctx, page } = await newPage(w, h);
    await cap(page, `Tab-Port-${studio}`, 'Tab-Port', `портрет ${w}×${h}: ${studio}`, async () => {
      await page.goto(`${BASE}/p/${PID}/${studio}`);
      await tid(page, 't-portrait').waitFor({ timeout: 15_000 });
      await settle(page);
    }, { wait: 1200 });
    await ctx.close();
  }
}

/* ================================================================ токены */
if (want('tokens')) {
  const tokens = JSON.parse(fs.readFileSync(path.join(root, 'docs/DESIGN/handoff/tokens.json'), 'utf8'));
  const { ctx, page } = await newPage(1440, 900);
  await page.goto(BASE + '/settings');
  await settle(page);
  // Цвета и тени сравниваются после нормализации браузером (#fff ≡ #ffffff, rgba(...) ≡ #rrggbbaa).
  const norm = (vals) =>
    page.evaluate((vs) => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      const out = vs.map((v) => {
        el.style.cssText = '';
        if (/px/.test(v)) {
          el.style.boxShadow = v;
          return getComputedStyle(el).boxShadow;
        }
        el.style.color = v;
        return getComputedStyle(el).color;
      });
      el.remove();
      return out;
    }, vals);
  for (const theme of ['dark', 'light']) {
    const spec = tokens.color?.[theme] ?? {};
    const names = Object.keys(spec);
    const got = await page.evaluate(([t, ns]) => {
      document.documentElement.dataset.theme = t;
      const cs = getComputedStyle(document.documentElement);
      return ns.map((n) => cs.getPropertyValue(`--${n}`).trim());
    }, [theme, names]);
    const wantN = await norm(names.map((n) => String(spec[n])));
    const gotN = await norm(got.map((g) => g || 'transparent'));
    names.forEach((name, i) =>
      report.tokens.push({ theme, name, spec: String(spec[name]), product: got[i] || '(нет)', ok: !!got[i] && wantN[i] === gotN[i] }),
    );
  }
  // Размеры, радиусы, шрифты (переменные --size-*, --radius-*, --font-*).
  const dims = [
    ...Object.entries(tokens.size).map(([k, v]) => [`size-${k}`, `${v}px`, `size.${k}`]),
    ...Object.entries(tokens.radius).map(([k, v]) => [`radius-${k}`, `${v}px`, `radius.${k}`]),
    ['font-sans', tokens.font.sans, 'font.sans'],
    ['font-mono', tokens.font.mono, 'font.mono'],
  ];
  const gotD = await page.evaluate((ns) => {
    const cs = getComputedStyle(document.documentElement);
    return ns.map((n) => cs.getPropertyValue(`--${n}`).trim());
  }, dims.map((d) => d[0]));
  dims.forEach(([v, w, name], i) => {
    const g = gotD[i];
    const ok = name.startsWith('font') ? g.replace(/["']/g, '').split(',')[0].trim() === w : g === w;
    report.tokens.push({ theme: 'any', name: `${name} (--${v})`, spec: w, product: g || '(нет)', ok });
  });
  await ctx.close();
}

/* ================================================================ горячие клавиши */
if (want('keys')) {
  await api('PUT', '/settings', { ...(await api('GET', '/settings')), theme: 'dark' });
  const { ctx, page } = await newPage(1440, 900);
  current = 'клавиши';
  await page.goto(`${BASE}/p/${PID}/code`);
  await tid(page, 'code-studio').waitFor({ timeout: 20_000 });
  await settle(page);
  const k = async (combo, spec, check) => {
    let ok = false;
    let note = '';
    try {
      await page.mouse.click(720, 880).catch(() => {});
      await page.keyboard.press(combo);
      ok = await check();
    } catch (e) {
      note = String(e.message ?? e).split('\n')[0];
    }
    report.keys.push({ combo, spec, ok, note });
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(300);
  };
  const urlIs = (re) => async () => {
    await page.waitForURL(re, { timeout: 5_000 });
    return true;
  };
  const visible = (sel) => async () => page.locator(sel).first().waitFor({ timeout: 5_000 }).then(() => true, () => false);
  await k('Alt+1', 'INTERACTION_SPEC §1: Alt 1…6 — студии (Блоки)', urlIs(/\/blocks$/));
  await k('Alt+3', 'Alt 3 — Карта', urlIs(/\/map$/));
  await k('Alt+4', 'Alt 4 — Исполнение', urlIs(/\/exec$/));
  await k('Alt+5', 'Alt 5 — Агенты', urlIs(/\/agents$/));
  await k('Alt+6', 'Alt 6 — Приложение', urlIs(/\/app$/));
  await k('Alt+2', 'Alt 2 — Код', urlIs(/\/code$/));
  await k('Control+k', '§1: Ctrl K — палитра команд', visible('[role="combobox"]'));
  await k('Control+Alt+a', 'AICM: Ctrl Alt A — окно AI Connection Manager', visible('[data-testid="aicm"]'));
  await page.keyboard.press('Escape');
  await k('Control+Alt+u', '§2: Ctrl Alt U — все проекции UPG', visible('[role="dialog"], [role="menu"], .bc-reveal'));
  await k('Control+j', 'Ctrl J — нижняя панель (проверяется только отсутствие ошибок, состояние панели не сверяется)', async () => true);
  await k('Control+Comma', 'Ctrl , — настройки', urlIs(/\/settings/));
  // §2: переходы reveal и история. Выделение — модуль calculator.evaluator на карте (режим «Модули»).
  const selectOnMap = async () => {
    await page.goto(`${BASE}/p/${PID}/map`);
    await page.locator('.bc-arch__modes [role="tab"]').nth(1).click();
    const node = page.locator('.react-flow__node[data-id$="calculator.evaluator"]').first();
    await node.waitFor({ timeout: 20_000 });
    await node.click();
    await page.waitForTimeout(300);
  };
  const seq = async (combo, spec, check) => {
    let ok = false;
    let note = '';
    try {
      await page.keyboard.press(combo);
      ok = await check();
    } catch (e) {
      note = String(e.message ?? e).split('\n')[0];
    }
    report.keys.push({ combo, spec, ok, note });
    await page.waitForTimeout(400);
  };
  await selectOnMap();
  await seq('F4', '§2: F4 — показать в коде', urlIs(/\/code$/));
  await seq('Alt+ArrowLeft', '§2: Alt ← — назад по истории переходов', urlIs(/\/map$/));
  await seq('Alt+ArrowRight', '§2: Alt → — вперёд по истории переходов', urlIs(/\/code$/));
  await selectOnMap();
  await seq('Alt+b', '§2: Alt B — показать в блоках', urlIs(/\/blocks$/));
  await selectOnMap();
  await seq('Alt+t', '§2: Alt T — показать в трассе', urlIs(/\/exec$/));
  await page.goto(`${BASE}/p/${PID}/code`);
  await tid(page, 'code-studio').waitFor({ timeout: 20_000 });
  await openTree(page, 'calculator/evaluator.py');
  await editorA(page).locator('.view-line').nth(5).click();
  await page.waitForTimeout(500);
  await seq('Alt+F7', '§2: Alt F7 — показать на карте (из кода, курсор в файле)', urlIs(/\/map$/));
  await ctx.close();
}

await browser.close();

/* ---------------------------------------------------------------- отчёт */
fs.writeFileSync(path.join(outDir, ONLY.length ? `dc-report-${ONLY.join('_')}.json` : 'dc-report.json'), JSON.stringify(report, null, 2));
const over = report.shots.filter((s) => s.overflow);
console.log(`\n== Снимки продукта: ${report.shots.length}, не воспроизведено: ${report.failed.length} ==`);
for (const f of report.failed) console.log(`  НЕТ ${f.artboard} · ${f.state}: ${f.error}`);
console.log(`== Горизонтальное переполнение: ${over.length ? over.map((s) => `${s.file} +${s.overflow}px`).join(', ') : 'нет'}`);
if (report.tokens.length) {
  const bad = report.tokens.filter((t) => !t.ok);
  console.log(`== Токены: ${report.tokens.length - bad.length}/${report.tokens.length} совпадают с tokens.json`);
  for (const t of bad) console.log(`  DIFF ${t.theme} --${t.name}: tokens.json ${t.spec} · продукт ${t.product || '(нет)'}`);
}
if (report.keys.length) {
  console.log(`== Горячие клавиши: ${report.keys.filter((x) => x.ok).length}/${report.keys.length}`);
  for (const x of report.keys) console.log(`  ${x.ok ? 'ok  ' : 'FAIL'} ${x.combo} — ${x.spec}${x.note ? ` (${x.note})` : ''}`);
}
console.log(`== Консоль: ${report.console.length ? report.console.join('\n  ') : 'ошибок нет'}`);
if (report.failed.length || over.length || report.console.length) process.exitCode = 1;
