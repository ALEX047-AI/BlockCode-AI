/**
 * Ручная проверка мобильной и планшетной версий (не входит в vitest).
 * Нужны backend с тестовым провайдером и Vite:
 *   BLOCKCODE_DATA_DIR=/tmp/bc-mob BLOCKCODE_ENABLE_TEST_PROVIDER=1 uvicorn blockcode.api.app:app --port 8775
 *   BLOCKCODE_BACKEND_URL=http://127.0.0.1:8775 npx vite --port 5185
 *   BC_URL=http://127.0.0.1:5185 node e2e/mobile-tablet.mjs
 * 390×844: создать проект calc_engine, файлы, правка строки (+ конфликт), карта, запуск, AI (без AI —
 * честное состояние; с тестовым провайдером — согласие и диалог), блоки, ревью, workflow, preview.
 * Планшет: 1023×768 и 1024×768 (ландшафт), 820×1180 и 768×1024 (портрет). Скриншоты: e2e/screens/mob-*.png, tab-*.png.
 * На каждом экране проверяется отсутствие горизонтального переполнения и ошибок консоли.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:5185';
const API = `${BASE}/api/v2`;
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `${name}.png`);

async function api(method, p, body) {
  const res = await fetch(API + p, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok && res.status !== 404) throw new Error(`${method} ${p}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

// Чистое состояние: без проекта calc_engine и без AI-профилей, онбординг пройден.
// ONLY=tablet — только планшет (проект calc_engine уже должен существовать).
const ONLY = process.env.ONLY ?? '';
await api('PUT', '/settings', { onboarding_done: true, language: 'ru', theme: 'dark' });
if (ONLY !== 'tablet') for (const p of await api('GET', '/projects')) if (p.id.startsWith('calc_engine')) await api('DELETE', `/projects/${p.id}?confirm=${p.id}`);
if (ONLY !== 'tablet') for (const p of await api('GET', '/ai/profiles')) await api('DELETE', `/ai/profiles/${p.id}`);
await api('POST', '/ai/enable');

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const problems = [];
const results = [];

function watch(page) {
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`[console.${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
}

async function noOverflow(page, label) {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth }));
  const ok = r.sw <= r.iw && r.bw <= r.iw;
  results.push(`${ok ? 'ok ' : 'ERR'} overflow ${label}: scrollWidth=${r.sw} innerWidth=${r.iw}`);
  if (!ok) problems.push(`[overflow] ${label}: ${r.sw} > ${r.iw}`);
}

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};

async function snap(page, name) {
  await page.waitForTimeout(250);
  await noOverflow(page, name);
  await page.screenshot({ path: shot(name) });
}

try {
  /* ------------------------------------------------------------------ телефон */
  if (ONLY !== 'tablet') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  watch(page);

  await step('Mob-1: список проектов', async () => {
    await page.goto(BASE + '/');
    await page.getByTestId('m-tabbar').waitFor();
    await page.getByTestId('m-new-project').waitFor();
    await snap(page, 'mob-projects');
  });

  await step('Mob-5: создать проект calc_engine из шаблона', async () => {
    await page.getByTestId('m-new-project').click();
    await page.getByTestId('m-create').waitFor();
    await page.getByTestId('m-create-name').fill('calc_engine');
    await page.getByTestId('m-tpl-calc_engine').click();
    await snap(page, 'mob-create');
    await page.getByTestId('m-create-submit').click();
    await page.getByTestId('m-overview').waitFor();
    await page.waitForURL(/\?p=calc_engine/);
    await page.getByText('main.py').first().waitFor();
    await snap(page, 'mob-overview');
  });

  await step('Mob-5/2: файлы и просмотр кода с переносом строк', async () => {
    await page.getByTestId('m-open-code').click();
    await page.getByTestId('m-files').waitFor();
    await snap(page, 'mob-files');
    await page.getByTestId('m-file-calculator/evaluator.py').click();
    await page.getByTestId('m-code').waitFor();
    const wrapped = await page.locator('.bc-m-code__row--cont').count();
    const firstNums = await page.locator('[data-first="1"] .bc-m-code__ln').allTextContents();
    results.push(`ok  code rows: numbered=${firstNums.length}, wrapped parts without number=${wrapped}`);
    if (firstNums.length !== 17) problems.push(`[code] ожидалось 17 нумерованных строк, получено ${firstNums.length}`);
    await snap(page, 'mob-code');
  });

  await step('Mob-2: лист строки и правка строки с SymbolBar', async () => {
    await page.locator('[data-line="16"][data-first="1"]').click();
    await page.getByTestId('m-line-sheet').waitFor();
    await snap(page, 'mob-line-sheet');
    // Лист не перекрывает выбранную строку
    const covered = await page.evaluate(() => {
      const row = document.querySelector('[data-line="16"][data-first="1"]').getBoundingClientRect();
      const sheet = document.querySelector('[data-testid="m-line-sheet"]').getBoundingClientRect();
      return row.bottom > sheet.top;
    });
    if (covered) problems.push('[sheet] лист перекрывает выбранную строку');
    await page.getByTestId('m-sheet-edit').click();
    await page.getByTestId('m-line-editor').waitFor();
    const input = page.getByTestId('m-line-input');
    await input.fill('        return round(result, 10');
    await input.press('End');
    await page.getByTestId('m-symbolbar').getByRole('button', { name: '()' }).click();
    await input.fill('        return round(result, 10)');
    await snap(page, 'mob-edit');
    await page.getByTestId('m-line-save').click();
    await page.getByTestId('m-codeview').waitFor();
    const file = await api('GET', '/projects/calc_engine/files/content?path=calculator/evaluator.py');
    if (!file.content.includes('return round(result, 10)')) problems.push('[edit] строка не сохранена');
  });

  await step('Mob-2: конфликт версий при правке строки', async () => {
    await page.locator('[data-line="10"][data-first="1"]').click();
    await page.getByTestId('m-sheet-edit').click();
    await page.getByTestId('m-line-editor').waitFor();
    // Параллельная правка «с другого устройства»
    const cur = await api('GET', '/projects/calc_engine/files/content?path=calculator/evaluator.py');
    await api('PUT', '/projects/calc_engine/files/content', { path: 'calculator/evaluator.py', content: cur.content.replace('"""Вычисление дерева выражения."""', '"""Вычисление дерева выражения (правка с десктопа)."""'), base_version: cur.version, source: 'code' });
    await page.getByTestId('m-line-input').fill('            return float(node.value)');
    await page.getByTestId('m-line-save').click();
    await page.getByTestId('m-conflict').waitFor();
    await snap(page, 'mob-conflict');
    await page.getByTestId('m-conflict-apply').click();
    await page.getByTestId('m-codeview').waitFor();
    const file = await api('GET', '/projects/calc_engine/files/content?path=calculator/evaluator.py');
    if (!file.content.includes('правка с десктопа') || !file.content.includes('return float(node.value)')) problems.push('[conflict] правки не объединены');
    if (process.env.E2E_DEBUG) console.log('\n[evaluator] ' + JSON.stringify(file.content.split('\n').slice(6, 18)));
  });

  await step('Mob-6: карта — DrillDownList и упрощённая карта', async () => {
    await page.getByTestId('m-tab-map').click();
    await page.getByTestId('m-map').waitFor();
    const analyze = page.getByTestId('m-analyze');
    if (await analyze.isVisible().catch(() => false)) await analyze.click();
    await page.getByTestId('m-drilldown').waitFor({ timeout: 20_000 });
    await page.getByTestId('m-node-calculator.evaluator').click();
    await page.getByTestId('m-node-Evaluator').waitFor();
    await snap(page, 'mob-map');
    await page.getByRole('radio', { name: 'Карта' }).click();
    await page.getByTestId('m-minimap').waitFor();
    await snap(page, 'mob-minimap');
  });

  await step('Mob-4/6: запуск с записью, трасса, шаги, переход к строке', async () => {
    await page.goto(BASE + '/p/calc_engine/exec');
    await page.getByTestId('m-run-grid').waitFor();
    await page.getByTestId('m-run-start').click();
    await page.getByTestId('m-trace').waitFor({ timeout: 30_000 });
    if (process.env.E2E_DEBUG) console.log('\n[trace] ' + (await page.getByTestId('m-trace').innerText()).slice(0, 400).replace(/\n/g, ' | '));
    // Текущий шаг по умолчанию — ошибка ZeroDivisionError (не первый шаг): назад, затем вперёд
    await page.getByTestId('m-step-prev').click();
    await page.getByTestId('m-step-next').click();
    await snap(page, 'mob-exec');
    await page.getByTestId('m-goto-line').click();
    await page.getByTestId('m-codeview').waitFor();
  });

  await step('Mob-3: AI без подключения — честное состояние', async () => {
    await page.getByTestId('m-tab-ai').click();
    await page.getByTestId('m-ai').waitFor();
    await page.getByRole('heading', { name: 'AI не подключён' }).waitFor();
    await snap(page, 'mob-ai-off');
  });

  await step('Mob-3/7: AI с тестовым провайдером — согласие и диалог', async () => {
    const prof = await api('POST', '/ai/profiles', { name: 'Тестовый (эхо)', provider: 'test', default_model: 'test-echo' });
    await api('POST', `/ai/profiles/${prof.id}/activate`);
    await page.reload();
    await page.getByTestId('m-ai-input').waitFor();
    await page.getByTestId('m-ai-connections').click();
    await page.getByTestId('m-connections').waitFor();
    await page.getByTestId(`m-profile-${prof.id}`).click();
    await page.getByTestId('m-conn-test').click();
    await page.getByTestId('m-conn-test-result').waitFor();
    await snap(page, 'mob-connections');
    await page.keyboard.press('Escape');
    await page.getByTestId('m-ai-input').fill('Почему 12 / (3 - 3) падает?');
    await page.getByTestId('m-ai-send').click();
    await page.getByTestId('m-consent-sheet').waitFor();
    await snap(page, 'mob-consent');
    await page.getByTestId('m-consent-allow').click();
    await page.getByText('Эхо:', { exact: false }).first().waitFor({ timeout: 15_000 });
    await snap(page, 'mob-ai-chat');
  });

  await step('Mob-6: блоки на телефоне — универсальный редактор: перестановка, вставка из палитры, сохранение', async () => {
    const before = await api('GET', '/projects/calc_engine/files/content?path=calculator/ops.py');
    await page.goto(BASE + '/p/calc_engine/blocks?f=calculator/ops.py');
    await page.getByTestId('m-ub-blocks').waitFor({ timeout: 20_000 });
    await page.locator('.ub-block').first().waitFor({ timeout: 20_000 });
    await snap(page, 'mob-blocks');
    // Касание по последнему блоку верхнего уровня — панель действий — «Выше»
    const last = page.locator('[data-testid="m-ub-blocks"] .ub-body').first().locator(':scope > .ub-block').last();
    await last.locator(':scope > .ub-head').click();
    await page.getByTestId('m-ub-actions').waitFor();
    await page.getByRole('button', { name: 'Выше' }).click();
    await page.waitForTimeout(300);
    // Новый блок из палитры в нижнем листе
    await page.getByTestId('m-ub-add').click();
    await page.getByTestId('m-ub-palette').waitFor();
    await snap(page, 'mob-blocks-palette');
    await page.getByTestId('ub-snippet-comment').click();
    await page.locator('.ub-input').waitFor({ timeout: 5_000 });
    await page.keyboard.press('Enter');
    await page.getByTestId('m-ub-save').click();
    await page.waitForTimeout(1000);
    const after = await api('GET', '/projects/calc_engine/files/content?path=calculator/ops.py');
    if (after.content === before.content) problems.push('[blocks] правка блоков не сохранена в файл');
    if (!after.content.includes('#')) problems.push('[blocks] вставленный комментарий не сохранён');
  });

  await step('Mob-1/3: входящие и ревью changeset (принять N из M)', async () => {
    const ops = await api('GET', '/projects/calc_engine/files/content?path=calculator/ops.py');
    const ev = await api('GET', '/projects/calc_engine/files/content?path=calculator/evaluator.py');
    await api('POST', '/projects/calc_engine/changesets', {
      title: 'Проверка деления на ноль',
      explanation: 'Перенести проверку деления на ноль в apply_op.',
      origin: { kind: 'ai', model: 'test-echo' },
      files: [
        { path: 'calculator/ops.py', base_version: ops.version, new_content: ops.content.replace('        return a / b', '        if b == 0:\n            raise ZeroDivisionError("деление на ноль")\n        return a / b') },
        { path: 'calculator/evaluator.py', base_version: ev.version, new_content: ev.content + '\n# проверка в apply_op\n' },
      ],
    });
    await page.goto(BASE + '/?tab=inbox');
    await page.getByTestId('m-inbox-list').waitFor();
    await page.getByText('Проверка деления на ноль').first().waitFor();
    await snap(page, 'mob-inbox');
    await page.getByText('Проверка деления на ноль').first().click();
    await page.getByTestId('m-review').waitFor();
    await page.locator('.bc-m-hunk input[type=checkbox]').last().uncheck();
    await page.getByTestId('m-review-apply').waitFor();
    await snap(page, 'mob-review');
    await page.getByTestId('m-review-apply').click();
    await page.getByText('применён частично').waitFor({ timeout: 10_000 });
  });

  await step('Mob-7: workflow списком шагов', async () => {
    await page.goto(BASE + '/p/calc_engine/agents');
    await page.getByTestId('m-workflows').waitFor();
    await page.locator('[data-testid^="m-wf-"], button:has-text("Создать демо-workflows")').first().waitFor();
    const demo = page.getByRole('button', { name: 'Создать демо-workflows' });
    if (await demo.isVisible().catch(() => false)) await demo.click();
    await page.locator('[data-testid^="m-wf-"]').first().click();
    await page.getByTestId('m-step-list').waitFor();
    await snap(page, 'mob-workflow');
    await page.getByRole('radio', { name: 'Граф' }).click();
    await page.getByTestId('m-wf-graph').waitFor();
    await snap(page, 'mob-workflow-graph');
  });

  await step('Mob-4: preview приложения', async () => {
    await page.goto(BASE + '/p/calc_engine/app');
    await page.getByTestId('m-preview').waitFor();
    await page.locator('[data-testid="m-preview-frame"], button:has-text("Загрузить шаблон calc_web")').first().waitFor();
    const demo = page.getByRole('button', { name: 'Загрузить шаблон calc_web' });
    if (await demo.isVisible().catch(() => false)) await demo.click();
    await page.getByTestId('m-preview-frame').waitFor({ timeout: 15_000 });
    const sandbox = await page.getByTestId('m-preview-frame').getAttribute('sandbox');
    if (sandbox !== 'allow-scripts') problems.push(`[preview] sandbox=${sandbox}`);
    await snap(page, 'mob-preview');
  });
  await ctx.close();
  }

  /* ------------------------------------------------------------------ планшет */
  for (const [w, h, name] of [[1023, 768, 'tab-land'], [1024, 768, 'tab-1024'], [820, 1180, 'tab-port'], [768, 1024, 'tab-port768']]) {
    await step(`Планшет ${w}×${h}`, async () => {
      const tctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true });
      const tp = await tctx.newPage();
      watch(tp);
      await tp.goto(`${BASE}/p/calc_engine/${process.env.TAB_STUDIO ?? 'exec'}`);
      await tp.waitForTimeout(1500);
      const shell = await tp.evaluate(() => document.querySelector('[data-shell]')?.getAttribute('data-shell'));
      results.push(`ok  ${w}×${h}: shell=${shell}`);
      await snap(tp, name);
      if (shell === 'tablet') {
        if (w > h) {
          await tp.getByTestId('t-landscape').waitFor();
          // Все вкладки разделов (основные + «Ещё») целиком видны в шапке.
          const clipped = await tp.evaluate(() => {
            const nav = document.querySelector('[data-testid="t-topbar"] .bc-studio-tabs');
            if (!nav) return ['нет вкладок'];
            const nr = nav.getBoundingClientRect();
            return [...nav.querySelectorAll('.bc-studio-tab')]
              .filter((b) => { const r = b.getBoundingClientRect(); return r.left < nr.left - 0.5 || r.right > nr.right + 0.5 || r.right > window.innerWidth; })
              .map((b) => b.textContent);
          });
          if (clipped.length) problems.push(`[tabs] ${w}×${h}: обрезаны вкладки ${clipped.join(', ')}`);
          else results.push(`ok  ${w}×${h}: все вкладки студий видны`);
          await tp.locator('[data-testid="t-topbar"] .bc-studio-tab--more').click();
          await tp.getByRole('menuitem', { name: 'Приложение' }).click();
          await tp.waitForURL(/\/app$/);
          await tp.goBack();
          await tp.getByTestId('t-landscape').waitFor();
          await tp.keyboard.press('Control+b');
          await tp.getByTestId('t-show-tree').waitFor();
          await snap(tp, `${name}-collapsed`);
          await tp.keyboard.press('Control+b');
          await tp.getByTestId('t-side-inspector').click();
        } else {
          await tp.getByTestId('t-portrait').waitFor();
          await tp.getByTestId('t-studio-nav').waitFor();
          await tp.getByTestId('t-side-ai').click();
          await tp.getByTestId('m-ai').waitFor();
          await snap(tp, `${name}-sheet`);
          await tp.getByTestId('t-nav-agents').click();
          await tp.waitForURL(/\/agents/);
        }
        await tp.goto(BASE + '/');
        await tp.waitForTimeout(800);
        await snap(tp, `${name}-hub`);
      }
      await tctx.close();
    });
  }
} catch (e) {
  problems.push(`[fail] ${e.message}`);
  console.log('FAIL');
} finally {
  await browser.close();
}

console.log('\n' + results.join('\n'));
// 409 — ожидаемый ответ в сценарии конфликта версий (браузер пишет его в консоль сам).
const real = problems.filter((p) => !/Download the React DevTools|React Router Future Flag|status of 409 \(Conflict\)/.test(p));
if (real.length) {
  console.log('\nПроблемы:\n' + real.join('\n'));
  process.exitCode = 1;
} else {
  console.log('\nБез ошибок консоли и без горизонтального переполнения.');
}
