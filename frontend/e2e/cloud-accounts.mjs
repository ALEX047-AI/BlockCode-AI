/**
 * E2E облачного режима (OPE-005): production-сборка, backend с BLOCKCODE_MODE=cloud и чистым каталогом данных.
 *   BLOCKCODE_MODE=cloud BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_STATIC_DIR=$PWD/frontend/dist \
 *     .venv/bin/python -m uvicorn blockcode.api.app:app --port 8811 &
 *   (cd frontend && BC_URL=http://127.0.0.1:8811 node e2e/cloud-accounts.mjs)
 * Сценарий: без сессии → /login; регистрация A → онбординг → Hub → проект и файл; меню пользователя → выход;
 * регистрация B в другом браузерном контексте: проекта A не видно, API отвечает 404, запрос без CSRF — 403;
 * B выходит; A входит снова — проект и содержимое файла на месте; /reset честно сообщает, что почты нет.
 * Скриншоты: e2e/screens/cloud-*.png.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8811';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `cloud-${name}.png`);
const PASSWORD_A = 'alice-long-password';
const PASSWORD_B = 'bob-long-password-2';
const CONTENT = 'print("секрет Алисы")\n';

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const problems = [];

async function newPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => {
    // 401 до входа и 404 на чужие ресурсы ожидаемы — их журнал браузера не считается ошибкой сценария
    if (m.type() === 'error' && !/status of (401|403|404)/.test(m.text())) problems.push(`[console.error] ${m.text()}`);
  });
  return { context, page };
}

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};

/** Запрос к API из страницы с cookie-сессией и CSRF-заголовком (как делает api-клиент IDE). */
function api(page, method, url, body, { csrf = true } = {}) {
  return page.evaluate(
    async ([m, u, b, withCsrf]) => {
      const token = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith('bc_csrf='));
      const headers = { 'Content-Type': 'application/json' };
      if (withCsrf && token) headers['X-CSRF-Token'] = decodeURIComponent(token.slice(8));
      const r = await fetch(u, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
      let json = null;
      try {
        json = await r.json();
      } catch {
        json = null;
      }
      return { status: r.status, json };
    },
    [method, url, body, csrf],
  );
}

async function register(page, name, email, password) {
  await page.goto(BASE + '/register');
  await page.getByTestId('register-form').waitFor();
  await page.getByLabel('Имя').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByLabel('Пароль ещё раз').fill(password);
  await page.getByRole('button', { name: 'Создать учётную запись' }).click();
  // Новый пользователь проходит онбординг (настройки — свои у каждого пользователя)
  await page.waitForURL('**/onboarding', { timeout: 15_000 });
  await page.getByTestId('onb-skip').click();
  await page.waitForURL(BASE + '/');
  await page.getByTestId('user-menu').waitFor();
}

async function logout(page) {
  await page.getByTestId('user-menu').click();
  await page.getByRole('menuitem', { name: 'Выйти' }).click();
  await page.waitForURL('**/login', { timeout: 10_000 });
}

let alicePid = '';
try {
  const a = await newPage();
  await step('без сессии IDE уводит на /login', async () => {
    await a.page.goto(BASE + '/p/anything/code');
    await a.page.waitForURL('**/login?next=*', { timeout: 10_000 });
    await a.page.getByTestId('login-form').waitFor();
    const r = await api(a.page, 'GET', '/api/v2/projects');
    if (r.status !== 401) throw new Error(`без сессии /projects → ${r.status}`);
    const sys = await api(a.page, 'GET', '/api/v2/system');
    if (sys.json.mode !== 'cloud' || sys.json.features.password_reset_email !== false) throw new Error(JSON.stringify(sys.json));
    await a.page.screenshot({ path: shot('login') });
  });

  await step('/reset: восстановление по почте честно недоступно', async () => {
    await a.page.goto(BASE + '/reset');
    await a.page.getByText('Восстановление по почте недоступно').waitFor();
    await a.page.getByTestId('reset-token-form').waitFor();
    await a.page.screenshot({ path: shot('reset') });
  });

  await step('регистрация пользователя A → онбординг → Hub', async () => {
    await register(a.page, 'Алиса', 'alice@example.org', PASSWORD_A);
    await a.page.screenshot({ path: shot('hub-alice') });
  });

  await step('A создаёт проект и сохраняет файл', async () => {
    await a.page.getByTestId('hub-new').click();
    await a.page.getByTestId('create-name').fill('Проект Алисы');
    await a.page.getByTestId('create-submit').click();
    await a.page.waitForURL('**/p/**', { timeout: 15_000 });
    alicePid = decodeURIComponent(new URL(a.page.url()).pathname.split('/')[2]);
    const put = await api(a.page, 'PUT', `/api/v2/projects/${alicePid}/files/content`, { path: 'main.py', content: CONTENT });
    if (put.status !== 200) throw new Error(`PUT файла → ${put.status} ${JSON.stringify(put.json)}`);
    const noCsrf = await api(a.page, 'PUT', `/api/v2/projects/${alicePid}/files/content`, { path: 'main.py', content: 'x' }, { csrf: false });
    if (noCsrf.status !== 403 || noCsrf.json.error.code !== 'csrf_failed') throw new Error(`без CSRF → ${noCsrf.status}`);
  });

  await step('страница учётной записи и выход A', async () => {
    await a.page.goto(BASE + '/account');
    await a.page.getByTestId('account-page').waitFor();
    await a.page.getByTestId('session-list').getByText('эта сессия').waitFor();
    await a.page.screenshot({ path: shot('account') });
    await logout(a.page);
    const r = await api(a.page, 'GET', '/api/v2/projects');
    if (r.status !== 401) throw new Error(`после выхода /projects → ${r.status}`);
  });

  const b = await newPage();
  await step('пользователь B не видит данных A', async () => {
    await register(b.page, 'Боб', 'bob@example.org', PASSWORD_B);
    await b.page.waitForTimeout(500);
    if (await b.page.getByText('Проект Алисы').count()) throw new Error('B видит проект A в Hub');
    const list = await api(b.page, 'GET', '/api/v2/projects');
    if (list.json.some((p) => p.id === alicePid)) throw new Error('B видит проект A в API');
    for (const url of [`/api/v2/projects/${alicePid}`, `/api/v2/projects/${alicePid}/files/content?path=main.py`,
      `/api/v2/projects/${alicePid}/revisions`, `/api/v2/projects/${alicePid}/runs`]) {
      const r = await api(b.page, 'GET', url);
      if (r.status !== 404) throw new Error(`B: GET ${url} → ${r.status}`);
    }
    const del = await api(b.page, 'DELETE', `/api/v2/projects/${alicePid}?confirm=${alicePid}`);
    if (del.status !== 404) throw new Error(`B: DELETE → ${del.status}`);
    await b.page.goto(BASE + `/p/${alicePid}/code`);
    await b.page.waitForTimeout(1500);
    if (await b.page.getByText('секрет Алисы').count()) throw new Error('B видит содержимое файла A');
    await b.page.screenshot({ path: shot('bob-foreign-project') });
    await b.page.goto(BASE + '/');
    await b.page.getByTestId('user-menu').waitFor();
    await logout(b.page);
  });

  await step('повторный вход A: проект и файл на месте', async () => {
    await a.page.goto(BASE + '/login');
    await a.page.getByLabel('Email').fill('alice@example.org');
    await a.page.getByLabel('Пароль').fill('wrong-password-123');
    await a.page.getByRole('button', { name: 'Войти' }).click();
    await a.page.getByText('Неверный email или пароль').waitFor();
    await a.page.getByLabel('Пароль').fill(PASSWORD_A);
    await a.page.getByRole('button', { name: 'Войти' }).click();
    await a.page.waitForURL(BASE + '/', { timeout: 10_000 });
    await a.page.getByText('Проект Алисы').first().waitFor({ timeout: 10_000 });
    const file = await api(a.page, 'GET', `/api/v2/projects/${alicePid}/files/content?path=main.py`);
    if (file.status !== 200 || file.json.content !== CONTENT) throw new Error(`файл A: ${file.status} ${JSON.stringify(file.json)}`);
    await a.page.screenshot({ path: shot('alice-again') });
  });

  if (problems.length) {
    console.log('\nОшибки страницы:');
    for (const p of problems) console.log('  ' + p);
    process.exitCode = 1;
  } else {
    console.log('\nСценарий облачного режима пройден, ошибок страницы нет.');
  }
} catch (e) {
  console.log('FAIL');
  console.error(e);
  for (const p of problems) console.log('  ' + p);
  process.exitCode = 1;
} finally {
  await browser.close();
}
