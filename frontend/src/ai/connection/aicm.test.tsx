/** AI Connection Manager: форма по провайдерам, ключ, сохранение/активация, проверка, модели, назначение, стоимость. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { jsonResponse } from '../../test-utils';
import { useProjectStore } from '../../state/project';
import { useUiStore } from '../../state/ui';
import { useNotifications } from '../../state/notifications';
import type { ConnectionTestResult, ConnStatus } from '../../api/types';
import { useAiUi } from '../store';
import { useChatStore } from '../assistant/chatStore';
import { FAKE_KEY, MODELS, OL, OR, mockAi, profile, renderAi } from '../testing';
import { AiConnectionManager } from './AiConnectionManager';

function open(t: Parameters<ReturnType<typeof useAiUi.getState>['openAicm']>[0] = {}) {
  act(() => useAiUi.getState().openAicm(t));
}

beforeEach(() => {
  act(() => {
    useAiUi.getState().closeAicm();
    useProjectStore.getState().setActiveProject('p1', 'Проект');
  });
  localStorage.clear();
  sessionStorage.clear();
});

const testResult = (s: ConnStatus, detail?: string): ConnectionTestResult => ({
  status: s,
  latency_ms: 412,
  stages: [
    { id: 'reachability', status: s === 'unreachable' ? 'failed' : 'ok', latency_ms: 20, detail: s === 'unreachable' ? 'connect refused' : undefined },
    { id: 'auth', status: s === 'invalid_key' || s === 'rate_limited' ? 'failed' : s === 'unreachable' ? 'skipped' : 'ok', detail: detail },
    { id: 'model', status: s === 'model_unavailable' || s === 'timeout' ? 'failed' : 'ok' },
    { id: 'generation', status: 'skipped', detail: 'не запрашивалась' },
  ],
});

describe('AICM: форма по провайдерам', () => {
  it('Ollama — без поля ключа, локальное, с пометкой про localhost машины backend', async () => {
    mockAi();
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_ol' });
    await screen.findByTestId('aicm-local-note');
    expect(screen.queryByTestId('aicm-api-key')).toBeNull();
    expect(screen.getByText(/Ключ не требуется\. Ollama/)).toBeInTheDocument();
    expect(screen.getByTestId('aicm-kind')).toHaveTextContent('локальное');
  });

  it('OpenRouter без ключа — ошибка поля, профиль не создаётся', async () => {
    const calls = mockAi({}, { profiles: [], active: null });
    renderAi(<AiConnectionManager />);
    open({ newProvider: 'openrouter' });
    await screen.findByTestId('aicm-api-key');
    fireEvent.click(screen.getByTestId('aicm-save-activate'));
    expect(await screen.findByText('Для этого провайдера нужен ключ')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/v2/ai/profiles')).toBe(false);
  });

  it('пользовательский сервер по http — предупреждение о TLS', async () => {
    mockAi({}, { profiles: [], active: null });
    renderAi(<AiConnectionManager />);
    open({ newProvider: 'openai_compatible' });
    const url = await screen.findByLabelText('Base URL');
    fireEvent.change(url, { target: { value: 'http://llm.corp.example/v1' } });
    expect(await screen.findByText('Соединение без TLS')).toBeInTheDocument();
    expect(screen.getByTestId('aicm-kind')).toHaveTextContent('свой сервер');
  });
});

describe('AICM: ключ и сохранение', () => {
  it('создание + ключ + активация; ключ уходит только в PUT /key и нигде не остаётся', async () => {
    const created = profile({ id: 'aip_new', has_key: false, status: 'unconfigured' });
    const logs: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a)));
    const calls = mockAi(
      {
        'POST /api/v2/ai/profiles': () => jsonResponse(created),
        'PUT /api/v2/ai/profiles/aip_new/key': () => jsonResponse({ ...created, has_key: true }),
        'POST /api/v2/ai/profiles/aip_new/activate': () => jsonResponse({ ...created, has_key: true }),
      },
      { profiles: [], active: null },
    );
    renderAi(<AiConnectionManager />);
    open({ newProvider: 'openrouter' });
    const key = (await screen.findByTestId('aicm-api-key')) as HTMLInputElement;
    expect(key.type).toBe('password');
    expect(key.autocomplete).toBe('off');
    fireEvent.change(key, { target: { value: FAKE_KEY } });
    expect(screen.getByTestId('aicm-dirty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('aicm-save-activate'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/v2/ai/profiles/aip_new/activate')).toBe(true));

    const post = calls.find((c) => c.method === 'POST' && c.url === '/api/v2/ai/profiles')!;
    expect(JSON.stringify(post.body)).not.toContain(FAKE_KEY);
    const put = calls.find((c) => c.url === '/api/v2/ai/profiles/aip_new/key')!;
    expect(put.body).toEqual({ api_key: FAKE_KEY, storage: 'session' });
    // Поле очищено, ключ не в хранилищах, сторах и логах.
    await waitFor(() => expect((screen.getByTestId('aicm-api-key') as HTMLInputElement).value).toBe(''));
    const dump = [
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
      JSON.stringify(useAiUi.getState()),
      JSON.stringify(useChatStore.getState().chats),
      JSON.stringify(useProjectStore.getState()),
      JSON.stringify(useUiStore.getState()),
      JSON.stringify(useNotifications.getState().toasts),
      JSON.stringify(logs),
    ].join('\n');
    expect(dump).not.toContain(FAKE_KEY);
    spies.forEach((s) => s.mockRestore());
  });

  it('server_secret: ключ отправляется с хранилищем server_secret', async () => {
    const calls = mockAi({
      'PUT /api/v2/ai/profiles/aip_or': (c) => jsonResponse({ ...OR, ...(c.body as object) }),
      'PUT /api/v2/ai/profiles/aip_or/key': () => jsonResponse({ ...OR, key_storage: 'server_secret' }),
    });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByTestId('aicm-api-key');
    fireEvent.click(screen.getByText('Секреты сервера BlockCode'));
    fireEvent.change(screen.getByTestId('aicm-api-key'), { target: { value: FAKE_KEY } });
    fireEvent.click(screen.getByTestId('aicm-save'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/v2/ai/profiles/aip_or/key')?.body).toEqual({ api_key: FAKE_KEY, storage: 'server_secret' }));
    const put = calls.find((c) => c.method === 'PUT' && c.url === '/api/v2/ai/profiles/aip_or')!;
    expect((put.body as { key_storage: string }).key_storage).toBe('server_secret');
  });

  it('переключение профиля с несохранёнными изменениями — подтверждение', async () => {
    mockAi();
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    const name = await screen.findByLabelText('Название профиля');
    fireEvent.change(name, { target: { value: 'Изменено' } });
    fireEvent.click(screen.getByTestId('aicm-profile-aip_ol'));
    expect(await screen.findByText('Есть несохранённые изменения', { selector: 'h2' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('aicm-discard'));
    await waitFor(() => expect(screen.getByLabelText('Название профиля')).toHaveValue('Локально'));
  });

  it('закрытие с несохранёнными изменениями — предупреждение; без изменений — закрывается', async () => {
    mockAi();
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    const name = await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByTestId('aicm-close'));
    expect(useAiUi.getState().aicmOpen).toBe(false);
    open({ profileId: 'aip_or' });
    fireEvent.change(await screen.findByLabelText('Название профиля'), { target: { value: 'X' } });
    fireEvent.click(screen.getByTestId('aicm-close'));
    expect(await screen.findByTestId('aicm-discard')).toBeInTheDocument();
    expect(useAiUi.getState().aicmOpen).toBe(true);
    expect(name).toBeDefined();
  });

  it('дублирование, удаление с подтверждением, экспорт без ключей', async () => {
    const copy = profile({ id: 'aip_copy', name: 'Основной (копия)' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    let list = [OR, OL];
    const calls = mockAi({
      'GET /api/v2/ai/profiles': () => jsonResponse(list),
      'POST /api/v2/ai/profiles/aip_or/duplicate': () => {
        list = [OR, OL, copy];
        return jsonResponse(copy);
      },
      'DELETE /api/v2/ai/profiles/aip_copy': () => jsonResponse({ deleted: true }),
      'GET /api/v2/ai/profiles/export': () => jsonResponse({ profiles: [{ name: 'Основной' }] }),
    });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByText('Дублировать'));
    await waitFor(() => expect(screen.getByLabelText('Название профиля')).toHaveValue('Основной (копия)'));
    fireEvent.click(screen.getByTestId('aicm-delete'));
    fireEvent.click(await screen.findByTestId('aicm-delete-confirm'));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/v2/ai/profiles/aip_copy')).toBe(true));
    fireEvent.click(screen.getByTestId('aicm-export'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/v2/ai/profiles/export')).toBe(true));
  });
});

describe('AICM: проверка подключения', () => {
  async function runWith(p: typeof OR, result: ConnectionTestResult) {
    const calls = mockAi({ [`POST /api/v2/ai/profiles/${p.id}/test`]: () => jsonResponse(result) }, { profiles: [p, OL] });
    renderAi(<AiConnectionManager />);
    open({ profileId: p.id });
    await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByTestId('aicm-test-run'));
    await waitFor(() => expect(screen.getByTestId('aicm-test-status')).toHaveAttribute('data-status', result.status));
    return calls;
  }

  it('ok: этапы и задержка; генерация без флажка не запрашивается', async () => {
    const calls = await runWith(OR, testResult('ok'));
    expect(screen.getByTestId('aicm-test-status')).toHaveTextContent('Подключено · 412 мс');
    expect(screen.getByTestId('stage-auth')).toHaveAttribute('data-state', 'ok');
    expect(screen.getByTestId('stage-generation')).toHaveAttribute('data-state', 'skipped');
    expect(calls.find((c) => c.url.endsWith('/test'))?.body).toMatchObject({ include_generation: false });
  });

  it('флажок «отправить тестовый запрос» включает этап генерации', async () => {
    const calls = mockAi({ 'POST /api/v2/ai/profiles/aip_or/test': () => jsonResponse(testResult('ok')) });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByTestId('test-include-generation'));
    fireEvent.click(screen.getByTestId('aicm-test-run'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/test'))?.body).toMatchObject({ include_generation: true, model: 'mistralai/codestral-2508' }));
  });

  it('invalid_key: поле ключа подсвечено, «Вставить снова»', async () => {
    await runWith(OR, testResult('invalid_key'));
    expect(screen.getByTestId('aicm-api-key')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Ключ отклонён провайдером (401). Вставьте ключ заново.')).toBeInTheDocument();
    expect(screen.getByText('Вставить снова')).toBeInTheDocument();
  });

  it('unreachable (Ollama): подсказки ollama serve, адрес и проверка с машины backend', async () => {
    await runWith(OL, testResult('unreachable'));
    const hints = screen.getByTestId('ollama-hints');
    expect(hints).toHaveTextContent('ollama serve');
    expect(hints).toHaveTextContent('http://localhost:11434');
    expect(hints).toHaveTextContent('с машины backend');
    expect(screen.getByText('Повторить')).toBeInTheDocument();
  });

  it('model_unavailable: похожие модели, выбор подставляет модель', async () => {
    const p = profile({ id: 'aip_or', default_model: 'qwen/qwen-2.5-coder-7b' });
    await runWith(p, testResult('model_unavailable'));
    const box = await screen.findByTestId('similar-models');
    fireEvent.click(within(box).getByText('qwen/qwen-2.5-coder-32b'));
    expect(screen.getByLabelText('Модель по умолчанию')).toHaveValue('qwen/qwen-2.5-coder-32b');
  });

  it('rate_limited: таймер до сброса из Retry-After', async () => {
    await runWith(OR, testResult('rate_limited', 'HTTP 429, Retry-After: 30'));
    expect(screen.getByTestId('rate-timer')).toHaveTextContent(/Повторить через 0:(30|29)/);
  });

  it('timeout: «Увеличить тайм-аут» удваивает значение и открывает параметры', async () => {
    await runWith(OR, testResult('timeout'));
    fireEvent.click(screen.getByText('Увеличить тайм-аут'));
    expect(await screen.findByTestId('param-timeout')).toHaveValue(120);
  });

  it.each<ConnStatus>(['network_error', 'provider_error'])('%s — честный статус и «Повторить»', async (s) => {
    await runWith(OR, testResult(s));
    expect(screen.getByTestId('aicm-test-status')).toHaveTextContent(s === 'network_error' ? 'Ошибка сети' : 'Ошибка провайдера');
    expect(screen.getByText('Повторить')).toBeInTheDocument();
  });

  it('AI отключён: проверка не выполняется, статус в заголовке', async () => {
    const calls = mockAi({}, { enabled: false });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByLabelText('Название профиля');
    expect(screen.getByTestId('aicm-header-status')).toHaveAttribute('data-status', 'disabled');
    fireEvent.click(screen.getByTestId('aicm-test-run'));
    expect(calls.some((c) => c.url.endsWith('/test'))).toBe(false);
  });
});

describe('AICM: модели, параметры, назначение, стоимость', () => {
  it('таблица моделей: поиск, partial, «—», ручной ввод', async () => {
    mockAi();
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByRole('tab', { name: 'Модели' }));
    await screen.findByTestId('models-table');
    expect(screen.getByTestId('models-partial')).toBeInTheDocument();
    expect(within(screen.getByTestId('model-row-tiny/small-8k')).getAllByText('—').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByTestId('models-search'), { target: { value: 'deepseek' } });
    expect(screen.getByTestId('models-count')).toHaveTextContent('Показано 1 из 4');
    fireEvent.click(screen.getByTestId('model-row-deepseek/deepseek-chat-v3'));
    fireEvent.change(screen.getByTestId('models-manual'), { target: { value: 'anthropic/x-model' } });
    fireEvent.click(screen.getByText('Использовать'));
    fireEvent.click(screen.getByRole('tab', { name: 'Подключение' }));
    expect(screen.getByLabelText('Модель по умолчанию')).toHaveValue('anthropic/x-model');
  });

  it('«Обновить список» — скелетон, затем refresh=1', async () => {
    let release: () => void = () => undefined;
    const calls = mockAi({
      'GET /api/v2/ai/profiles/aip_or/models': (c) =>
        c.url.includes('refresh=1') ? new Promise<Response>((r) => (release = () => r(jsonResponse({ ...MODELS, state: 'ok' })))) : jsonResponse(MODELS),
    });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByRole('tab', { name: 'Модели' }));
    await screen.findByTestId('models-table');
    fireEvent.click(screen.getByTestId('models-refresh'));
    expect(await screen.findByTestId('models-skeleton')).toBeInTheDocument();
    act(() => release());
    await screen.findByText(/Список обновлён · 4 моделей/);
    expect(calls.some((c) => c.url.includes('refresh=1'))).toBe(true);
  });

  it('параметры проверяются по контексту модели', async () => {
    mockAi({}, { profiles: [profile({ id: 'aip_or', default_model: 'tiny/small-8k' })] });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByRole('tab', { name: /Параметры/ }));
    expect(await screen.findByText('Больше контекста модели (8192)')).toBeInTheDocument();
  });

  it('назначение функции профилю и политика резерва сохраняются', async () => {
    const calls = mockAi({
      'PUT /api/v2/ai/assignments': (c) => jsonResponse(c.body),
      'PUT /api/v2/projects/p1/ai-policy': (c) => jsonResponse(c.body),
    });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await screen.findByLabelText('Название профиля');
    fireEvent.click(screen.getByRole('tab', { name: 'Назначение' }));
    const row = await screen.findByTestId('assign-project_summaries');
    fireEvent.click(within(row).getByRole('button', { name: 'Профиль' }));
    fireEvent.click(within(row).getByRole('option', { name: /Локально/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Разрешить для проекта' }));
    fireEvent.click(screen.getByRole('button', { name: '+ добавить резерв' }));
    fireEvent.click(screen.getByRole('option', { name: /Локально/ }));
    expect(screen.getByTestId('policy-chain')).toHaveTextContent('Локально');
    fireEvent.click(screen.getByTestId('aicm-save'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/v2/ai/assignments' && c.method === 'PUT')?.body).toEqual([{ feature: 'project_summaries', profile_id: 'aip_ol' }]));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/v2/projects/p1/ai-policy' && c.method === 'PUT')?.body).toMatchObject({ fallback: 'allow', fallback_chain: ['aip_ol'], require_review: true }));
  });

  it('оценка стоимости: цена из /ai/estimate; локальное — без оплаты провайдеру', async () => {
    mockAi();
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await waitFor(() => expect(screen.getByTestId('aicm-cost-value')).toHaveTextContent('≈ $0.0043'));
    fireEvent.click(screen.getByTestId('aicm-profile-aip_ol'));
    await waitFor(() => expect(screen.getByTestId('aicm-cost-note')).toHaveTextContent('без оплаты провайдеру'));
  });

  it('оценка недоступна без цен', async () => {
    mockAi({ 'POST /api/v2/ai/estimate': () => jsonResponse({ input_tokens: 1900, max_tokens: 4096, cost_usd: null, note: 'оценка недоступна' }) });
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or' });
    await waitFor(() => expect(screen.getByTestId('aicm-cost-note')).toHaveTextContent('оценка недоступна'));
  });

  it('тост «Исправить» открывает окно на профиле и поле', async () => {
    mockAi();
    renderAi(<AiConnectionManager />);
    open({ profileId: 'aip_or', field: 'timeout_sec' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('param-timeout')));
  });
});
