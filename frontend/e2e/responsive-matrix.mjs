/**
 * Адаптивность (OPE-005, Design Compliance, раздел D): матрица «экран × размер окна» на production-сборке.
 * Не входит в vitest. Результаты — docs/QA/DESIGN_COMPLIANCE.md §5.
 *
 *   cd frontend && npx vite build
 *   # локальный backend с демо-проектом calc_engine (его создаёт design-compliance.mjs или этот скрипт)
 *   # и облачный backend для страниц учётной записи:
 *   BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=$PWD/dist \
 *     ../.venv/bin/python -m uvicorn blockcode.api.app:app --port 8860 &
 *   BLOCKCODE_MODE=cloud BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_STATIC_DIR=$PWD/dist \
 *     ../.venv/bin/python -m uvicorn blockcode.api.app:app --port 8863 &
 *   BC_URL=http://127.0.0.1:8860 BC_CLOUD_URL=http://127.0.0.1:8863 node e2e/responsive-matrix.mjs
 *
 * Размеры: 360×740 / 740×360, 390×844 / 844×390, 430×932 / 932×430 (телефон, портрет/альбом),
 * 768×1024 / 1024×768 (планшет), 1280×800, 1440×900, 1920×1080. Экраны: Hub, онбординг, 6 студий,
 * настройки (глобальные и проекта), AICM (на телефоне — лист «Подключения»), облачные /login, /register,
 * /reset, /account. Проверки на каждом снимке:
 *  - горизонтальное переполнение документа;
 *  - интерактивные элементы за краем окна (видимая часть с учётом обрезающих контейнеров);
 *  - перекрытые элементы: центр видимой части не попадает в сам элемент (elementFromPoint); при открытом
 *    модальном окне проверяется только содержимое окна;
 *  - цели касания < 40 px при ширине < 1024 (сенсорные оболочки); строчные ссылки в тексте не считаются;
 *  - диалоги: выходят за окно или перекрывают друг друга.
 * Отдельно: потеря состояния при смене ориентации (в т. ч. со сменой оболочки), «виртуальная клавиатура»
 * (высота окна уменьшается при фокусе в поле ввода — поле должно остаться видимым), масштаб 200 %
 * (1280×720 при deviceScaleFactor 2 = 640×360 CSS px) и запрет масштабирования в meta viewport.
 * Снимки: screens/responsive/<ШxВ>-<экран>.png, итог — screens/responsive/rm-report.json.
 * Код возврата 1 — если есть переполнение, недоступные/перекрытые элементы, потеря состояния или ошибки консоли.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8860';
const CLOUD = process.env.BC_CLOUD_URL ?? '';
const PID = 'calc_engine';
const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'screens', 'responsive');
fs.mkdirSync(outDir, { recursive: true });
const SHOTS = process.env.RM_SHOTS !== '0';

const ONLY = (process.env.RM_ONLY ?? '').split(',').filter(Boolean); // matrix,state,keyboard,zoom
const want = (x) => !ONLY.length || ONLY.includes(x);
const VP_FILTER = (process.env.RM_VP ?? '').split(',').filter(Boolean); // например 768x1024,390x844
const ALL_VIEWPORTS = [
  [360, 740], [740, 360], [390, 844], [844, 390], [430, 932], [932, 430],
  [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080],
];
const VIEWPORTS = ALL_VIEWPORTS.filter(([w, h]) => !VP_FILTER.length || VP_FILTER.includes(`${w}x${h}`));
/**
 * Принятые отличия (не дефекты) — с обоснованием, попадают в отчёт отдельно.
 * Пустое состояние Block Studio («У файла ещё нет блоков») лежит поверх холста Blockly и закрывает корзину:
 * удалять нечего, а действие «Импортировать в блоки» на виду.
 */
const ACCEPTED = [{ screen: 'blocks', covered: /^g «Trash/, reason: 'пустое состояние Block Studio поверх холста закрывает корзину Blockly — удалять нечего' }];
const report = { cells: [], state: [], keyboard: [], zoom: [], meta: null, console: [], failed: [] };
let current = '';

async function api(method, p, body) {
  const r = await fetch(`${BASE}/api/v2${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status}`);
  return r.json();
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });

async function newPage(w, h, opts = {}) {
  const touch = w < 1024 || h < 500;
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    hasTouch: touch,
    isMobile: w < 768 || (touch && h < 500),
    deviceScaleFactor: opts.dsf ?? 1,
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text().split('\n')[0];
    // 401 до входа в облачном режиме ожидаем
    if (opts.cloud && /status of 40[01]/.test(t)) return;
    report.console.push(`(${current}) ${t}`);
  });
  page.on('pageerror', (e) => report.console.push(`(${current}) [pageerror] ${e.message}`));
  return { ctx, page };
}
const settle = async (page, ms = 600) => {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(ms);
};
const tid = (page, id) => page.getByTestId(id);

/** Проверки одного экрана — выполняются в странице. */
function audit(touchMin) {
  const W = innerWidth;
  const H = innerHeight;
  const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=option], [role=switch], [role=checkbox], [role=radio], [role=treeitem], [role=link]';
  const desc = (e) => {
    const id = e.getAttribute('data-testid');
    const name = (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const cls = typeof e.className === 'string' ? e.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    return `${e.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${id ? `[${id}]` : ''}${name ? ` «${name}»` : ''}`;
  };
  const shown = (e) => {
    if (e.closest('[aria-hidden="true"], [inert], .monaco-editor .inputarea, .monaco-aria-container')) return false;
    const cs = getComputedStyle(e);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
    const r = e.getBoundingClientRect();
    return r.width >= 4 && r.height >= 4;
  };
  /** Видимая часть элемента с учётом предков, обрезающих содержимое. */
  const visibleRect = (e) => {
    const r = e.getBoundingClientRect();
    let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.contain.includes('paint')) {
        const pr = p.getBoundingClientRect();
        if (cs.overflowX !== 'visible') { l = Math.max(l, pr.left); rr = Math.min(rr, pr.right); }
        if (cs.overflowY !== 'visible') { t = Math.max(t, pr.top); b = Math.min(b, pr.bottom); }
      }
      if (cs.position === 'fixed') break;
    }
    return { l, t, r: rr, b, empty: rr - l < 2 || b - t < 2 };
  };
  const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  const modal = [...document.querySelectorAll('[aria-modal="true"], [role="dialog"], [role="alertdialog"]')].filter(shown);
  const top = modal.length ? modal[modal.length - 1] : null;
  const offscreen = [];
  const covered = [];
  const small = [];
  for (const e of document.querySelectorAll(SEL)) {
    if (!shown(e) || e.disabled) continue;
    if (e.closest('.blocklyToolboxDiv, .blocklySvg, .react-flow__minimap')) {
      /* внутренности холстов проверяются отдельно (масштабируемые) */
    }
    const v = visibleRect(e);
    if (v.empty) continue;
    if (v.r > W + 1 || v.l < -1) offscreen.push(desc(e));
    if (top && !top.contains(e)) continue;
    const cx = Math.min(Math.max((Math.max(v.l, 0) + Math.min(v.r, W)) / 2, 0), W - 1);
    const cy = Math.min(Math.max((Math.max(v.t, 0) + Math.min(v.b, H)) / 2, 0), H - 1);
    if (v.b <= 0 || v.t >= H) continue;
    const hit = document.elementFromPoint(cx, cy);
    const labelFor = e.id ? document.querySelector(`label[for="${CSS.escape(e.id)}"]`) : null;
    if (hit && !(hit === e || e.contains(hit) || hit.contains(e) || (labelFor && labelFor.contains(hit)) || hit.closest('label')?.contains(e))) {
      covered.push(`${desc(e)} ← ${desc(hit)}`);
    }
    if (touchMin) {
      // Флажок или переключатель внутри <label>: цель касания — вся подпись.
      const lab = (e.tagName === 'INPUT' && /checkbox|radio/.test(e.type)) ? e.closest('label') ?? labelFor : null;
      const r = (lab ?? e).getBoundingClientRect();
      const inlineText = e.tagName === 'A' && getComputedStyle(e).display === 'inline';
      const inCanvas = e.closest('.monaco-editor, .blocklySvg, .react-flow__renderer');
      if (!inlineText && !inCanvas && Math.min(r.width, r.height) < touchMin - 0.5) small.push(`${desc(e)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
  }
  const dialogs = modal.map((d) => d.getBoundingClientRect());
  const dialogOut = dialogs.filter((r) => r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1).length;
  let dialogOverlap = 0;
  for (let i = 0; i < dialogs.length; i++)
    for (let j = i + 1; j < dialogs.length; j++) {
      const a = dialogs[i];
      const b = dialogs[j];
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom && !modal[i].contains(modal[j]) && !modal[j].contains(modal[i])) dialogOverlap++;
    }
  return {
    overflow: sw > W ? sw - W : 0,
    shell: document.querySelector('[data-shell]')?.getAttribute('data-shell') ?? null,
    offscreen: [...new Set(offscreen)],
    covered: [...new Set(covered)],
    small: [...new Set(small)],
    dialogs: dialogs.length,
    dialogOut,
    dialogOverlap,
  };
}

async function check(page, vp, screen) {
  current = `${vp} · ${screen}`;
  const w = page.viewportSize().width;
  const res = await page.evaluate(audit, w < 1024 ? 40 : 0);
  if (SHOTS) await page.screenshot({ path: path.join(outDir, `${vp}-${screen}.png`) });
  const accepted = [];
  res.covered = res.covered.filter((c) => {
    const a = ACCEPTED.find((x) => x.screen === screen && x.covered.test(c));
    if (a) accepted.push(`${c} — ${a.reason}`);
    return !a;
  });
  report.cells.push({ viewport: vp, screen, ...res, accepted });
  const bad = res.overflow || res.offscreen.length || res.covered.length || res.dialogOut || res.dialogOverlap;
  console.log(`  ${screen.padEnd(16)} ${res.shell ?? '-'} ${bad ? 'ПРОБЛЕМЫ' : 'ok'}${res.overflow ? ` overflow+${res.overflow}` : ''}${res.offscreen.length ? ` за краем:${res.offscreen.length}` : ''}${res.covered.length ? ` перекрыто:${res.covered.length}` : ''}${res.small.length ? ` <40px:${res.small.length}` : ''}${res.dialogOut ? ' диалог за краем' : ''}${res.dialogOverlap ? ' диалоги перекрываются' : ''}`);
}

async function step(page, vp, screen, fn) {
  try {
    await fn();
    await settle(page, 500);
    await check(page, vp, screen);
  } catch (e) {
    report.failed.push({ viewport: vp, screen, error: String(e.message ?? e).split('\n')[0] });
    console.log(`  ${screen.padEnd(16)} НЕ ОТКРЫТ: ${String(e.message ?? e).split('\n')[0]}`);
    await page.keyboard.press('Escape').catch(() => {});
  }
}

/* ---------------------------------------------------------------- подготовка */
const settings = await api('GET', '/settings');
await api('PUT', '/settings', { ...settings, onboarding_done: true, theme: 'dark', language: 'ru' });
if (!(await api('GET', '/projects')).some((p) => p.id === PID))
  await api('POST', '/projects', { id: PID, name: 'Python Calculator', template_id: 'calc_engine' });

// AI-состояния — только тестовый провайдер-эхо (BLOCKCODE_ENABLE_TEST_PROVIDER=1), не реальная модель.
const profiles = await api('GET', '/ai/profiles');
const list = Array.isArray(profiles) ? profiles : profiles.profiles ?? [];
if (!list.some((p) => p.provider === 'test')) {
  const prof = await api('POST', '/ai/profiles', { name: 'Тестовый (эхо)', provider: 'test', default_model: 'test-echo' });
  await api('POST', `/ai/profiles/${prof.id}/activate`);
}

let cloudCookies = null;
if (CLOUD && want('matrix')) {
  const { ctx, page } = await newPage(1440, 900, { cloud: true });
  current = 'cloud login';
  const EMAIL = 'responsive-check@example.org';
  const PASS = 'responsive-long-password';
  // Учётная запись создаётся один раз на каталог данных; при повторном запуске — вход.
  await page.goto(CLOUD + '/login');
  await tid(page, 'login-form').waitFor();
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Пароль').fill(PASS);
  await page.getByRole('button', { name: 'Войти' }).click();
  const loggedIn = await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 5_000 }).then(() => true, () => false);
  if (!loggedIn) {
    current = 'cloud register';
    await page.goto(CLOUD + '/register');
    await tid(page, 'register-form').waitFor();
    await page.getByLabel('Имя').fill('Проверка адаптивности');
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Пароль', { exact: true }).fill(PASS);
    await page.getByLabel('Пароль ещё раз').fill(PASS);
    await page.getByRole('button', { name: 'Создать учётную запись' }).click();
    await page.waitForURL('**/onboarding', { timeout: 15_000 });
    await tid(page, 'onb-skip').click();
  }
  await page.waitForURL(CLOUD + '/');
  cloudCookies = await ctx.cookies();
  await ctx.close();
}

/* ---------------------------------------------------------------- матрица */
for (const [w, h] of want('matrix') ? VIEWPORTS : []) {
  const vp = `${w}x${h}`;
  console.log(`• ${vp}`);
  const { ctx, page } = await newPage(w, h);
  const phone = w < 768 || (h < 500 && w < 1024);
  await step(page, vp, 'hub', async () => {
    await page.goto(BASE + '/');
    await page.locator('[data-shell]').waitFor({ timeout: 20_000 });
  });
  await step(page, vp, 'onboarding', async () => {
    await page.goto(BASE + '/onboarding');
    await page.locator('[data-testid^="onb"]').first().waitFor({ timeout: 10_000 });
  });
  await step(page, vp, 'settings', async () => {
    await page.goto(BASE + '/settings');
    await page.locator('[data-shell]').waitFor();
  });
  await step(page, vp, 'project-settings', async () => {
    await page.goto(`${BASE}/p/${PID}/settings`);
    await page.locator('[data-shell]').waitFor();
  });
  for (const s of ['blocks', 'code', 'map', 'exec', 'agents', 'app'])
    await step(page, vp, s, async () => {
      await page.goto(`${BASE}/p/${PID}/${s}`);
      await page.locator('[data-shell]').waitFor({ timeout: 20_000 });
      await page.waitForTimeout(600);
    });
  await step(page, vp, 'aicm', async () => {
    await page.goto(`${BASE}/p/${PID}/code`);
    await page.locator('[data-shell]').waitFor({ timeout: 20_000 });
    if (await tid(page, 'm-tab-ai').isVisible().catch(() => false)) {
      await tid(page, 'm-tab-ai').click();
      await tid(page, 'm-ai-connections').click();
      await tid(page, 'm-connections').waitFor();
    } else {
      await page.waitForTimeout(500);
      await page.keyboard.press('Control+Alt+a');
      await tid(page, 'aicm').waitFor({ timeout: 10_000 });
    }
  });
  await ctx.close();
  if (CLOUD) {
    const c = await newPage(w, h, { cloud: true });
    for (const s of ['login', 'register', 'reset'])
      await step(c.page, vp, `cloud-${s}`, async () => {
        await c.page.goto(`${CLOUD}/${s}`);
        await c.page.locator('form, [data-testid$="-form"]').first().waitFor({ timeout: 10_000 });
      });
    await c.ctx.addCookies(cloudCookies);
    await step(c.page, vp, 'cloud-account', async () => {
      await c.page.goto(`${CLOUD}/account`);
      await c.page.locator('[data-shell]').waitFor({ timeout: 10_000 });
    });
    await c.ctx.close();
  }
  void phone;
}


/** Открыть панель AI-ассистента командой палитры (Ctrl K → «AI: открыть ассистента»). */
async function openAssistant(page) {
  if (await page.locator('[data-testid="chat-input"]:visible, [data-testid="m-ai-input"]:visible').count()) return;
  // Планшет в портрете: AI — в нижнем листе (раскрыть, вкладка «AI»).
  if (await page.getByTestId('t-sheet-toggle').isVisible().catch(() => false)) {
    if ((await page.getByTestId('t-sheet-toggle').getAttribute('aria-expanded')) !== 'true') await page.getByTestId('t-sheet-toggle').click();
    await page.getByTestId('t-side-ai').click().catch(() => {});
    await page.waitForTimeout(500);
    if (await page.locator('[data-testid="m-ai-input"]:visible').count()) return;
  }
  // Планшет: вкладка «AI» в боковой панели или листе.
  const tab = page.getByRole('tab', { name: /^AI/ }).or(page.getByRole('button', { name: /^AI$/ })).first();
  if (await tab.isVisible().catch(() => false)) {
    // Вкладка dockview может перерисовываться (подсказка, активация) — не ждём её дольше 3 с, есть команда Ctrl K.
    await tab.click({ timeout: 3_000 }).catch(() => {});
    if (await page.locator('[data-testid="chat-input"]:visible, [data-testid="m-ai-input"]:visible').first().waitFor({ timeout: 3_000 }).then(() => true, () => false)) return;
  }
  await page.keyboard.press('Control+k');
  const cmdk = page.getByRole('combobox');
  await cmdk.waitFor();
  await cmdk.fill('открыть ассистента');
  await page.getByRole('option', { name: /открыть ассистента/ }).first().click();
}
/* ---------------------------------------------------------------- смена ориентации */
async function readState(page) {
  return page.evaluate(() => ({
    path: location.pathname + location.search,
    shell: document.querySelector('[data-shell]')?.getAttribute('data-shell') ?? null,
    text: document.body.innerText,
    inputs: [...document.querySelectorAll('input, textarea')].map((e) => e.value).filter(Boolean),
  }));
}
async function rotate(name, from, to, prepare, marker, opts = {}) {
  current = `ориентация ${name}`;
  const { ctx, page } = await newPage(...from);
  const rec = { name, from: from.join('x'), to: to.join('x'), ok: false, details: '' };
  try {
    await prepare(page);
    const before = await readState(page);
    await page.setViewportSize({ width: to[0], height: to[1] });
    await settle(page, 900);
    const mid = await readState(page);
    await page.setViewportSize({ width: from[0], height: from[1] });
    await settle(page, 900);
    const after = await readState(page);
    const has = (s) => s.inputs.some((v) => v.includes(marker)) || s.text.includes(marker);
    // opts.hiddenMid: в промежуточном размере поле может быть скрыто (панель поверх закрыта) — важно, что ввод не потерян после возврата.
    rec.ok = mid.path === before.path && after.path === before.path && (opts.hiddenMid || has(mid)) && has(after);
    rec.details = `оболочка ${before.shell} → ${mid.shell} → ${after.shell}; маршрут ${before.path === mid.path && mid.path === after.path ? 'сохранён' : `${before.path} → ${mid.path} → ${after.path}`}; ввод «${marker}» ${has(mid) ? 'есть' : opts.hiddenMid ? 'скрыт (панель закрыта)' : 'ПОТЕРЯН'} после поворота, ${has(after) ? 'есть' : 'ПОТЕРЯН'} после возврата`;
  } catch (e) {
    rec.details = `не воспроизведено: ${String(e.message ?? e).split('\n')[0]}`;
  }
  report.state.push(rec);
  console.log(`  ${rec.ok ? 'ok  ' : 'FAIL'} ${name}: ${rec.details}`);
  await ctx.close();
}
if (want('state')) {
console.log('• смена ориентации');
await rotate('телефон: поиск проектов', [390, 844], [844, 390], async (page) => {
  await page.goto(BASE + '/');
  await page.locator('[data-shell]').waitFor();
  const s = page.locator('input[type=search], input[placeholder]').first();
  await s.fill('calc');
}, 'calc');
await rotate('телефон: черновик AI-сообщения', [360, 740], [740, 360], async (page) => {
  await page.goto(`${BASE}/p/${PID}/code`);
  await tid(page, 'm-tab-ai').click();
  await tid(page, 'm-ai-input').fill('черновик-вопроса');
}, 'черновик-вопроса');
await rotate('планшет: несохранённая правка в редакторе (смена оболочки tablet → desktop)', [768, 1024], [1024, 768], async (page) => {
  await page.goto(`${BASE}/p/${PID}/code`);
  await page.locator('[data-shell]').waitFor();
  // Code Studio открывает main.py сам; в портрете планшета дерево свёрнуто в лист.
  const line = page.locator('.monaco-editor .view-line').first();
  await line.waitFor({ timeout: 15_000 });
  await line.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('# правка-до-поворота\n');
  await page.waitForTimeout(400);
}, 'правка-до-поворота');
await rotate('десктоп: черновик AI-панели при сужении 1440 → 1024', [1440, 900], [1024, 768], async (page) => {
  await page.goto(`${BASE}/p/${PID}/code`);
  await page.locator('[data-shell]').waitFor();
  await page.waitForTimeout(1500);
  await openAssistant(page);
  await page.waitForTimeout(800);
  const ta = page.locator('[data-testid="chat-input"]:visible').first();
  await ta.waitFor({ timeout: 10_000 });
  await ta.fill('черновик-десктоп');
}, 'черновик-десктоп', { hiddenMid: true });

}
/* ---------------------------------------------------------------- виртуальная клавиатура */
async function keyboard(name, size, kbH, prepare, focusSel) {
  current = `клавиатура ${name}`;
  const { ctx, page } = await newPage(...size);
  const rec = { name, viewport: `${size[0]}x${size[1]} → ${size[0]}x${size[1] - kbH}`, ok: false, details: '' };
  try {
    await prepare(page);
    const el = page.locator(focusSel).first();
    await el.focus();
    await page.setViewportSize({ width: size[0], height: size[1] - kbH });
    await settle(page, 500);
    const m = await el.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const fits = r.top >= 0 && r.bottom <= innerHeight;
      e.scrollIntoView({ block: 'nearest' });
      const r2 = e.getBoundingClientRect();
      return { fits, fitsAfterScroll: r2.top >= 0 && r2.bottom <= innerHeight, bottom: Math.round(r.bottom), h: innerHeight, focused: document.activeElement === e, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    rec.ok = (m.fits || m.fitsAfterScroll) && m.focused;
    rec.details = `${m.fits ? 'поле видно сразу' : m.fitsAfterScroll ? 'поле видно после прокрутки к фокусу (как в мобильном браузере)' : `поле перекрыто (низ ${m.bottom} > ${m.h})`}; фокус ${m.focused ? 'сохранён' : 'ПОТЕРЯН'}`;
  } catch (e) {
    rec.details = `не воспроизведено: ${String(e.message ?? e).split('\n')[0]}`;
  }
  report.keyboard.push(rec);
  console.log(`  ${rec.ok ? 'ok  ' : 'FAIL'} ${name}: ${rec.details}`);
  await ctx.close();
}
if (want('keyboard')) {
console.log('• виртуальная клавиатура');
await keyboard('телефон: AI-диалог', [390, 844], 336, async (page) => {
  await page.goto(`${BASE}/p/${PID}/code`);
  await tid(page, 'm-tab-ai').click();
  await tid(page, 'm-ai-input').waitFor();
}, '[data-testid="m-ai-input"]');
await keyboard('телефон: правка строки кода (панель символов)', [360, 740], 300, async (page) => {
  await page.goto(`${BASE}/p/${PID}/code`);
  await tid(page, 'm-file-calculator/evaluator.py').click();
  await page.locator('[data-line="12"][data-first="1"]').click();
  await tid(page, 'm-sheet-edit').click();
  await tid(page, 'm-line-input').waitFor();
}, '[data-testid="m-line-input"]');
await keyboard('телефон: новый проект (имя)', [390, 844], 336, async (page) => {
  await page.goto(BASE + '/');
  await tid(page, 'm-new-project').click();
  await tid(page, 'm-create-name').waitFor();
}, '[data-testid="m-create-name"]');
await keyboard('планшет: поле AI-сообщения', [768, 1024], 320, async (page) => {
  await page.goto(`${BASE}/p/${PID}/code`);
  await page.locator('[data-shell]').waitFor();
  await page.waitForTimeout(800);
  await openAssistant(page);
  await page.locator('[data-testid="chat-input"]:visible, [data-testid="m-ai-input"]:visible').first().waitFor({ timeout: 10_000 });
}, '[data-testid="chat-input"]:visible, [data-testid="m-ai-input"]:visible');
await keyboard('планшет, альбом: поле AI-сообщения (высота падает ниже 500 — оболочка не должна смениться)', [1023, 768], 350, async (page) => {
  await page.goto(`${BASE}/p/${PID}/code`);
  await page.locator('[data-shell]').waitFor();
  await page.waitForTimeout(800);
  await openAssistant(page);
  await page.locator('[data-testid="chat-input"]:visible, [data-testid="m-ai-input"]:visible').first().waitFor({ timeout: 10_000 });
}, '[data-testid="chat-input"]:visible, [data-testid="m-ai-input"]:visible');
if (CLOUD)
  await keyboard('облако: вход (пароль)', [360, 740], 300, async (page) => {
    await page.goto(CLOUD + '/login');
    await page.locator('input[type=password]').waitFor();
  }, 'input[type=password]');

}
/* ---------------------------------------------------------------- масштаб */
if (want('zoom')) {
console.log('• масштаб 200 % (1280×720 → 640×360 CSS px) и meta viewport');
{
  const { ctx, page } = await newPage(640, 360, { dsf: 2 });
  for (const [screen, url] of [['hub', '/'], ['code', `/p/${PID}/code`], ['settings', '/settings']]) {
    current = `масштаб 200% ${screen}`;
    await page.goto(BASE + url);
    await page.locator('[data-shell]').waitFor({ timeout: 20_000 });
    await settle(page, 800);
    const res = await page.evaluate(audit, 0);
    if (SHOTS) await page.screenshot({ path: path.join(outDir, `zoom200-${screen}.png`) });
    report.zoom.push({ screen, ...res });
    console.log(`  ${screen.padEnd(10)} ${res.shell} overflow ${res.overflow} за краем ${res.offscreen.length} перекрыто ${res.covered.length}`);
  }
  report.meta = await page.evaluate(() => document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? null);
  const blocksZoom = /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(report.meta ?? '');
  console.log(`  meta viewport: «${report.meta}» — масштабирование ${blocksZoom ? 'ЗАПРЕЩЕНО' : 'разрешено'}`);
  if (blocksZoom) report.failed.push({ viewport: 'meta', screen: 'viewport', error: 'масштабирование запрещено' });
  await ctx.close();
}
}

await browser.close();

/* ---------------------------------------------------------------- итог */
fs.writeFileSync(path.join(outDir, 'rm-report.json'), JSON.stringify(report, null, 2));
const bad = report.cells.filter((c) => c.overflow || c.offscreen.length || c.covered.length || c.dialogOut || c.dialogOverlap);
const small = report.cells.filter((c) => c.small.length);
console.log(`\n== Ячеек: ${report.cells.length}, не открыто: ${report.failed.length}, с проблемами: ${bad.length}`);
for (const c of bad) {
  console.log(`  ${c.viewport} ${c.screen}: overflow ${c.overflow}`);
  for (const x of c.offscreen.slice(0, 5)) console.log(`     за краем: ${x}`);
  for (const x of c.covered.slice(0, 5)) console.log(`     перекрыто: ${x}`);
}
console.log(`== Цели касания < 40 px (ширина < 1024): ${small.length} ячеек`);
const smallAgg = new Map();
for (const c of small) for (const s of c.small) smallAgg.set(s.replace(/ \d+×\d+$/, ''), (smallAgg.get(s.replace(/ \d+×\d+$/, '')) ?? 0) + 1);
for (const [k, n] of [...smallAgg].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`  ${String(n).padStart(3)}× ${k}`);
console.log(`== Ориентация: ${report.state.filter((s) => s.ok).length}/${report.state.length}; клавиатура: ${report.keyboard.filter((s) => s.ok).length}/${report.keyboard.length}`);
console.log(`== Консоль: ${report.console.length ? report.console.slice(0, 20).join('\n  ') : 'ошибок нет'}`);
if (bad.length || report.failed.length || report.console.length || report.state.some((s) => !s.ok) || report.keyboard.some((s) => !s.ok)) process.exitCode = 1;
