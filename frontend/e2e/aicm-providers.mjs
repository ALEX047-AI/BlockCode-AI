/**
 * OPE-005 D: e2e AI Connection Manager для шести типов провайдеров на имитации HTTP (без реальных запросов).
 *
 * Скрипт поднимает локальный имитатор API провайдеров (порт AICM_MOCK_PORT, по умолчанию 8790):
 *   /<provider>/<mode>/…  — OpenAI-формат (/models, /chat/completions), OpenRouter (/key, цены), Ollama (/api/*);
 *   mode: ok | 401 | 429 | 404model | 500.
 * Профили указывают на http://127.0.0.1:<порт>/…, поэтому их тип — «локальное» (данные не покидают машину).
 * Нужен backend с собранным frontend (как в scripts/test.sh e2e):
 *   BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=$PWD/frontend/dist \
 *     .venv/bin/python -m uvicorn blockcode.api.app:app --port 8781
 *   (cd frontend && BC_URL=http://127.0.0.1:8781 node e2e/aicm-providers.mjs)
 *
 * Сценарий: для OpenRouter, Mistral, OpenAI, OpenAI-compatible, Ollama, Custom — создать профиль в окне AICM,
 * сохранить и сделать активным, проверить подключение (с генерацией), каталог моделей; затем дублирование и удаление,
 * параметры, ручной ввод модели, назначение, оценка стоимости, журнал, состояния ошибок (неверный ключ, лимит,
 * модель не найдена, ошибка провайдера, сервер недоступен), отключение AI, экспорт профилей без ключей.
 */
import { chromium } from '@playwright/test';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8781';
const MOCK_PORT = Number(process.env.AICM_MOCK_PORT ?? 8790);
const DEAD_PORT = Number(process.env.AICM_DEAD_PORT ?? MOCK_PORT + 1); // никто не слушает → unreachable
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const KEY = 'sk-e2e-NOT-A-REAL-KEY-000000000000';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `aicm-${name}.png`);
fs.mkdirSync(path.join(here, 'screens'), { recursive: true });

const PROVIDERS = {
  openrouter: { model: 'mistralai/codestral-2508', key: true, title: 'OpenRouter' },
  mistral: { model: 'mistral-small-latest', key: true, title: 'Mistral' },
  openai: { model: 'gpt-4o-mini', key: true, title: 'OpenAI' },
  openai_compatible: { model: 'qwen2.5-coder', key: false, title: 'OpenAI-compatible' },
  ollama: { model: 'qwen2.5-coder:14b', key: false, title: 'Ollama' },
  custom: { model: 'team-llm', key: true, title: 'Custom' },
};
const baseFor = (prov, mode = 'ok') => (prov === 'ollama' ? `${MOCK}/${prov}/${mode}` : `${MOCK}/${prov}/${mode}/v1`);

// ------------------------------------------------------------------ имитатор провайдеров
const requests = [];
const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const [, prov, mode, ...rest] = req.url.split('?')[0].split('/');
    const p = '/' + rest.join('/');
    requests.push(`${req.method} ${req.url}`);
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const spec = PROVIDERS[prov];
    if (!spec) return send(404, { error: 'unknown' });
    if (p === '/api/version') return send(200, { version: '0.5.0' });
    if (mode === '500') return send(502, { error: { message: 'bad gateway' } });
    if (mode === '401') return send(401, { error: { message: 'Invalid API key' } });
    if (mode === '429') {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '90' });
      return res.end(JSON.stringify({ error: { message: 'rate limit' } }));
    }
    if (p === '/v1/key') return send(200, { data: { label: 'e2e' } });
    if (p === '/v1/models') {
      const item = { id: spec.model };
      if (prov === 'openrouter') Object.assign(item, { context_length: 256000, supported_parameters: ['tools'], pricing: { prompt: '0.0000003', completion: '0.0000009' } });
      return send(200, { data: [item, { id: 'other-model' }] });
    }
    if (p === '/api/tags') return send(200, { models: [{ name: spec.model, size: 1 }] });
    if (p === '/v1/chat/completions' || p === '/api/chat') {
      const body = JSON.parse(raw || '{}');
      if (mode === '404model' || (body.model !== spec.model)) return send(404, { error: { message: `model ${body.model} not found` } });
      if (prov === 'ollama') return send(200, { message: { content: 'pong' }, done: true });
      if (body.stream) {
        const sse = ['po', 'ng'].map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
        return send(200, sse, 'text/event-stream');
      }
      return send(200, { choices: [{ message: { content: 'pong' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } });
    }
    return send(404, { error: 'not found' });
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));

// ------------------------------------------------------------------ браузер
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => {
  // ответы 4xx/5xx backend на заведомо ошибочные действия сценария не считаются проблемой интерфейса
  if ((m.type() === 'error' || m.type() === 'warning') && !/status of (4\d\d|5\d\d)/.test(m.text())) problems.push(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const tid = (id) => page.getByTestId(id);
const call = async (method, url, data) => {
  const r = await page.request.fetch(`${BASE}/api/v2${url}`, { method, data });
  return { status: r.status(), body: await r.json().catch(() => null), text: await r.text() };
};
const aicm = () => tid('aicm');
const tab = (name) => aicm().getByRole('tab', { name }).click();
async function testStatus() {
  const inc = tid('test-include-generation');
  if (!(await inc.isChecked())) await inc.check();
  await tid('aicm-test-run').click();
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="aicm-test-status"]');
    return el && !['connecting', 'unconfigured'].includes(el.getAttribute('data-status') ?? '');
  }, null, { timeout: 30_000 });
  return tid('aicm-test-status').getAttribute('data-status');
}

const created = {};
try {
  await step('чистое состояние AI, открыть AICM (Ctrl Alt A)', async () => {
    await page.goto(`${BASE}/settings`);
    for (const p of (await call('GET', '/ai/profiles')).body) await call('DELETE', `/ai/profiles/${p.id}`);
    await call('POST', '/ai/enable');
    await page.goto(`${BASE}/`);
    await page.locator('body').click({ position: { x: 700, y: 400 } });
    await page.keyboard.press('Control+Alt+KeyA');
    await aicm().waitFor();
  });

  for (const [prov, spec] of Object.entries(PROVIDERS)) {
    await step(`${spec.title}: создать, сохранить и сделать активным`, async () => {
      if (Object.keys(created).length) await tid('aicm-new').click();
      await tab('Подключение');
      await tid(`aicm-provider-${prov}`).click();
      await page.locator('#aicm-field-name').fill(`E2E · ${spec.title}`);
      if (await page.locator('#aicm-field-api_key').count()) await page.locator('#aicm-field-api_key').fill(spec.key ? KEY : '');
      await page.locator('#aicm-field-base_url').fill(baseFor(prov));
      await page.locator('#aicm-field-default_model').fill(spec.model);
      const kind = await tid('aicm-kind').getAttribute('class');
      if (!kind.includes('local')) throw new Error(`тип подключения для 127.0.0.1: ${kind}`);
      await tid('aicm-save-activate').click();
      await tid('aicm-dirty').waitFor({ state: 'detached' });
      const list = (await call('GET', '/ai/profiles')).body;
      const prof = list.find((x) => x.provider === prov);
      if (!prof) throw new Error('профиль не сохранён');
      if (spec.key && !prof.has_key) throw new Error('ключ не сохранён');
      created[prov] = prof.id;
      if ((await call('GET', '/ai/status')).body.active_profile_id !== prof.id) throw new Error('профиль не активен');
    });

    await step(`${spec.title}: проверка подключения с генерацией → ok, каталог моделей`, async () => {
      const st = await testStatus();
      if (st !== 'ok') throw new Error(`статус ${st}`);
      await tab('Модели');
      await tid(`model-row-${spec.model}`).waitFor();
      await page.screenshot({ path: shot(`${prov}-models`) });
      await tab('Подключение');
    });
  }

  await step('дублирование и удаление профиля', async () => {
    const before = (await call('GET', '/ai/profiles')).body.length;
    await aicm().getByRole('button', { name: 'Дублировать' }).click();
    await page.waitForFunction(async ([u, n]) => (await (await fetch(u)).json()).length === n + 1, [`${BASE}/api/v2/ai/profiles`, before]);
    const list = (await call('GET', '/ai/profiles')).body;
    const copy = list.find((x) => x.name.includes('копия'));
    if (!copy) throw new Error('копия не найдена');
    await tid(`aicm-profile-${copy.id}`).click();
    await tid('aicm-delete').click();
    await tid('aicm-delete-confirm').click();
    await page.waitForFunction(async ([u, n]) => (await (await fetch(u)).json()).length === n, [`${BASE}/api/v2/ai/profiles`, before]);
  });

  await step('параметры, ручной ввод модели, оценка стоимости (OpenRouter)', async () => {
    await tid(`aicm-profile-${created.openrouter}`).click();
    await tab('Параметры');
    const mt = page.locator('#aicm-field-max_tokens');
    await mt.fill('777');
    await tab('Модели');
    const manual = tid('models-manual');
    await manual.fill('mistralai/codestral-2508');
    await manual.press('Enter');
    await tid('aicm-save').click();
    await tid('aicm-dirty').waitFor({ state: 'detached' });
    const prof = (await call('GET', `/ai/profiles/${created.openrouter}`)).body;
    if (prof.params.max_tokens !== 777) throw new Error(`max_tokens ${prof.params.max_tokens}`);
    await tid('aicm-cost-value').waitFor();
    const cost = await tid('aicm-cost-value').innerText();
    if (!/\$/.test(cost)) throw new Error(`стоимость: ${cost}`);
    await page.screenshot({ path: shot('params-cost') });
  });

  await step('назначение функции и журнал (без ключей)', async () => {
    const put = await call('PUT', '/ai/assignments', [{ feature: 'agents_llm', profile_id: created.mistral, model: PROVIDERS.mistral.model }]);
    if (put.status !== 200) throw new Error(`assignments ${put.status}`);
    await tab('Назначение');
    await tid('assign-agents_llm').waitFor();
    await tab('Журнал');
    await page.getByRole('table', { name: 'Журнал подключений' }).waitFor();
    const logs = await call('GET', '/ai/logs');
    if (logs.text.includes(KEY)) throw new Error('ключ в журнале');
    await page.screenshot({ path: shot('log') });
    await tab('Подключение');
  });

  const ERRORS = [
    ['mistral', '401', 'invalid_key'],
    ['openrouter', '429', 'rate_limited'],
    ['openai', '404model', 'model_unavailable'],
    ['custom', '500', 'provider_error'],
    ['openai_compatible', 'dead', 'unreachable'],
    ['ollama', 'dead', 'unreachable'],
  ];
  for (const [prov, mode, expected] of ERRORS) {
    await step(`состояние ошибки ${PROVIDERS[prov].title}: ${expected}`, async () => {
      const base = mode === 'dead' ? `http://127.0.0.1:${DEAD_PORT}${prov === 'ollama' ? '' : '/v1'}` : baseFor(prov, mode);
      const body = { name: `Ошибка · ${prov} · ${mode}`, provider: prov, base_url: base, default_model: PROVIDERS[prov].model,
        params: { retries: 0, timeout_sec: 5 } };
      if (PROVIDERS[prov].key) body.api_key = KEY;
      const r = await call('POST', '/ai/profiles', body);
      if (r.status !== 200) throw new Error(`создание: ${r.status} ${r.text}`);
      // профиль создан через API: перезагрузка страницы, чтобы окно перечитало список
      await page.reload();
      await page.locator('body').click({ position: { x: 700, y: 400 } });
      await page.keyboard.press('Control+Alt+KeyA');
      await aicm().waitFor();
      await tid(`aicm-profile-${r.body.id}`).click();
      const st = await testStatus();
      if (st !== expected) throw new Error(`ожидался ${expected}, получено ${st}`);
      if (expected === 'unreachable' && prov === 'ollama') await tid('ollama-hints').waitFor();
      if (expected === 'rate_limited') await tid('rate-timer').waitFor();
      await page.screenshot({ path: shot(`error-${expected}-${prov}`) });
      await call('DELETE', `/ai/profiles/${r.body.id}`);
    });
  }

  await step('экспорт профилей без ключей', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), tid('aicm-export').click()]);
    const file = path.join(here, 'screens', '.aicm-export.json');
    await dl.saveAs(file);
    const text = fs.readFileSync(file, 'utf8');
    fs.unlinkSync(file);
    if (text.includes(KEY) || text.includes('key_ref')) throw new Error('в экспорте есть ключ');
    const data = JSON.parse(text);
    if (data.profiles.length < 6) throw new Error(`профилей в экспорте: ${data.profiles.length}`);
  });

  await step('отключить AI полностью и включить обратно', async () => {
    await aicm().getByRole('switch', { name: 'Отключить AI полностью' }).click();
    await page.locator('[data-testid="aicm-header-status"][data-status="disabled"]').waitFor();
    if ((await call('GET', '/ai/status')).body.enabled !== false) throw new Error('AI не отключён');
    const before = requests.length;
    await call('POST', '/ai/profiles/' + created.openrouter + '/test', { include_generation: true });
    await page.screenshot({ path: shot('disabled') });
    await aicm().getByRole('switch', { name: 'Отключить AI полностью' }).click();
    if ((await call('GET', '/ai/status')).body.enabled !== true) throw new Error('AI не включён');
    console.log(`(запросов к имитатору при отключённом AI: ${requests.length - before}) `);
  });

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
  await browser.close();
  mock.close();
}
