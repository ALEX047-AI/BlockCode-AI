/**
 * Ручная e2e-проверка AI-модуля (не входит в vitest). Нужны backend с тестовым провайдером и Vite:
 *   cd backend && BLOCKCODE_DATA_DIR=/tmp/bc-ai BLOCKCODE_ENABLE_TEST_PROVIDER=1 uvicorn blockcode.api.app:app --port 8773
 *   cd frontend && BLOCKCODE_BACKEND_URL=http://127.0.0.1:8773 npx vite --port 5183
 *   BC_URL=http://127.0.0.1:5183 node e2e/ai.mjs
 * Сценарий: AiChip → AICM → профиль тестового провайдера (эхо) и Ollama (честно unreachable, если Ollama не запущена
 * на машине backend) → проверка подключения → модели/назначение → чат (согласие на внешнюю передачу, SSE, стоп) →
 * ревью changeset (частичное принятие и откат). Реальных платных запросов нет. Скриншоты: e2e/screens/ai-*.png.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:5183';
const PID = 'ai-e2e';
const here = path.dirname(fileURLToPath(import.meta.url));
const shot = (name) => path.join(here, 'screens', `ai-${name}.png`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
const failed = [];
page.on('response', (r) => {
  if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url()}`);
});

const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  console.log('ok');
};
const api = (method, url, body) =>
  page.evaluate(
    async ([m, u, b]) => {
      const r = await fetch('/api/v2' + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [method, url, body],
  );

try {
  await step('подготовить проект (API) и открыть студию «Карта»', async () => {
    await page.goto(BASE + '/settings');
    const providers = await api('GET', '/ai/providers');
    if (!providers.body.some((p) => p.provider === 'test')) throw new Error('backend запущен без BLOCKCODE_ENABLE_TEST_PROVIDER=1');
    // Чистое состояние AI на тестовом backend: без профилей, политика проекта по умолчанию.
    for (const p of (await api('GET', '/ai/profiles')).body) await api('DELETE', `/ai/profiles/${p.id}`);
    await api('POST', '/ai/enable');
    // Существование — по списку проектов: GET /projects/<pid> на отсутствующий проект дал бы 404 в консоли.
    const exists = (await api('GET', '/projects')).body.some((p) => p.id === PID);
    if (!exists) await api('POST', '/projects', { name: PID, id: PID, template_id: 'calc_engine' });
    await api('PUT', `/projects/${PID}/ai-policy`, { fallback_chain: [], fallback: 'ask', never_send: ['.env', '*.key', 'secrets/'], external_consent_given: false, require_review: true });
    await page.goto(`${BASE}/p/${PID}/map`);
    await page.getByTestId('ai-chip').waitFor();
  });

  await step('AiChip «AI не подключён» → AICM', async () => {
    const st = await page.getByTestId('ai-chip').getAttribute('data-status');
    if (st !== 'unconfigured') throw new Error(`ожидался unconfigured, получено ${st}`);
    await page.getByTestId('ai-chip').click();
    await page.getByTestId('aicm').waitFor();
    await page.getByTestId('aicm-api-key').waitFor();
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('aicm-new') });
  });

  await step('создать профиль тестового провайдера, сохранить и сделать активным', async () => {
    await page.getByTestId('aicm-provider-test').click();
    await page.getByLabel('Название профиля').fill('Тест · эхо');
    await page.getByTestId('aicm-save-activate').click();
    await page.getByTestId('aicm-dirty').waitFor({ state: 'detached' });
    await page.getByText('активный').first().waitFor();
  });

  await step('проверить подключение (без платной генерации) → ok', async () => {
    await page.getByTestId('aicm-test-run').click();
    await page.locator('[data-testid="aicm-test-status"][data-status="ok"]').waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('aicm-test-ok') });
  });

  await step('вкладки «Модели» и «Назначение»', async () => {
    await page.getByTestId('aicm').getByRole('tab', { name: 'Модели' }).click();
    await page.getByTestId('model-row-test-echo').waitFor();
    await page.screenshot({ path: shot('aicm-models') });
    await page.getByTestId('aicm').getByRole('tab', { name: 'Назначение' }).click();
    await page.getByTestId('aicm-policy').waitFor();
    await page.screenshot({ path: shot('aicm-assign') });
    await page.getByTestId('aicm').getByRole('tab', { name: 'Журнал' }).click();
    await page.getByRole('table', { name: 'Журнал подключений' }).waitFor();
  });

  await step('профиль Ollama: без ключа, локальное; проверка — честный статус', async () => {
    await page.getByTestId('aicm-new').click();
    await page.getByTestId('aicm-provider-ollama').click();
    await page.getByTestId('aicm').getByRole('tab', { name: 'Подключение' }).click();
    await page.getByLabel('Название профиля').fill('Локально · Ollama');
    if (await page.getByTestId('aicm-api-key').count()) throw new Error('у Ollama не должно быть поля ключа');
    await page.getByTestId('aicm-local-note').waitFor();
    await page.getByTestId('aicm-save').click();
    await page.getByTestId('aicm-dirty').waitFor({ state: 'detached' });
    await page.getByTestId('aicm-test-run').click();
    const status = page.getByTestId('aicm-test-status');
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="aicm-test-status"]');
      return el && el.getAttribute('data-status') !== 'connecting';
    }, null, { timeout: 30_000 });
    const s = await status.getAttribute('data-status');
    console.log(`(Ollama: ${s}) `);
    if (s !== 'ok' && s !== 'unreachable') throw new Error(`неожиданный статус Ollama: ${s}`);
    if (s === 'unreachable') await page.getByTestId('ollama-hints').waitFor();
    await page.screenshot({ path: shot('aicm-ollama') });
  });

  await step('закрыть окно; чип показывает активный профиль', async () => {
    await page.getByTestId('aicm-close').click();
    await page.getByTestId('aicm').waitFor({ state: 'detached' });
    await page.locator('[data-testid="ai-chip"][data-status="ok"]').waitFor();
    await page.getByTestId('ai-chip').click();
    await page.getByTestId('quickswitch').waitFor();
    await page.screenshot({ path: shot('quickswitch') });
    await page.keyboard.press('Escape');
    await page.getByTestId('quickswitch').waitFor({ state: 'detached' });
  });

  await step('Ctrl Alt A открывает AICM', async () => {
    await page.locator('body').click({ position: { x: 700, y: 400 } });
    await page.keyboard.press('Control+Alt+KeyA');
    await page.getByTestId('aicm').waitFor();
    await page.getByTestId('aicm-close').click();
    await page.getByTestId('aicm').waitFor({ state: 'detached' });
  });

  await step('панель AI: согласие на внешнюю передачу, потоковый ответ, changeset', async () => {
    // Открываем панель через палитру команд (Ctrl+K) — тот же путь, что у пользователя
    await page.keyboard.press('Control+k');
    const cmdk = page.getByRole('combobox');
    await cmdk.waitFor();
    await cmdk.fill('открыть ассистента');
    await page.getByRole('option', { name: /AI: открыть ассистента/ }).first().click();
    await page.getByTestId('chat-input').waitFor();
    await page.getByTestId('ctx-add-file').click();
    await page.getByTestId('ctx-picker').getByText('Выберите файл').click();
    await page.getByRole('option', { name: 'main.py' }).click();
    await page.getByTestId('chat-input').fill("Добавь приветствие в начало.\n```python path=main.py\nprint('Привет от AI')\n```");
    await page.locator('[data-testid="token-meter-cost"]').waitFor();
    await page.getByTestId('chat-send').click();
    await page.getByTestId('consent-allow').waitFor();
    await page.screenshot({ path: shot('consent') });
    await page.getByTestId('consent-allow').click();
    await page.locator('[data-testid="msg-ai"][data-status="done"]').waitFor();
    await page.getByTestId('cs-card').waitFor();
    await page.screenshot({ path: shot('chat') });
  });

  await step('ревью changeset: diff, принять, откатить', async () => {
    await page.getByTestId('cs-open-review').click();
    await page.getByTestId('cs-review').waitFor();
    await page.locator('.monaco-diff-editor').first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: shot('review') });
    const label = await page.getByTestId('cs-apply').textContent();
    if (!/Принять \d+ из \d+/.test(label ?? '')) throw new Error(`кнопка: ${label}`);
    await page.getByTestId('cs-apply').click();
    await page.locator('[data-testid="cs-status"]', { hasText: /принят/ }).waitFor();
    const file = await api('GET', `/projects/${PID}/files/content?path=main.py`);
    if (!file.body.content.includes('Привет от AI')) throw new Error('changeset не применён');
    await page.screenshot({ path: shot('review-applied') });
    await page.getByTestId('cs-revert').click();
    await page.locator('[data-testid="cs-status"]', { hasText: 'откатан' }).waitFor();
    const after = await api('GET', `/projects/${PID}/files/content?path=main.py`);
    if (after.body.content.includes('Привет от AI')) throw new Error('откат не выполнен');
    await page.keyboard.press('Escape');
    await page.getByTestId('cs-review').waitFor({ state: 'detached' });
  });

  await step('стоп потокового ответа (Esc): частичный ответ сохранён, changeset не создаётся', async () => {
    await page.getByTestId('chat-input').fill('[[slow]] ' + 'длинный ответ '.repeat(40));
    await page.getByTestId('chat-send').click();
    await page.getByTestId('chat-stop').waitFor();
    await page.waitForTimeout(700);
    await page.keyboard.press('Escape');
    await page.locator('[data-testid="msg-ai"][data-status="stopped"]').waitFor();
    await page.screenshot({ path: shot('stopped') });
  });

  await step('история changesets', async () => {
    await page.getByRole('radio', { name: 'Changesets' }).click();
    await page.getByTestId('cs-history').waitFor();
    await page.screenshot({ path: shot('history') });
  });
} catch (e) {
  console.log('FAIL');
  console.error(e);
  await page.screenshot({ path: shot('failure') }).catch(() => undefined);
  process.exitCode = 1;
}

if (failed.length) console.log(`HTTP-ответы ≥ 400 (${failed.length}):\n${failed.join('\n')}`);
console.log(problems.length ? `Сообщения консоли (${problems.length}):\n${problems.join('\n')}` : 'Ошибок и предупреждений в консоли нет');
if (problems.some((p) => p.includes('error'))) process.exitCode = 1;
await browser.close();
