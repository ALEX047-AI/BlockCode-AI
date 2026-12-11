/** AI-ассистент: CTA без профиля, SSE-чат, стоп, контекст и neverSend, согласие, резерв, ошибки с «Исправить». */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { jsonResponse } from '../../test-utils';
import { useProjectStore } from '../../state/project';
import { useNotifications } from '../../state/notifications';
import { BC_EVENTS, emitBcEvent, onBcEvent } from '../../shell/events';
import { useAiUi } from '../store';
import { OL, OR, POLICY, mockAi, renderAi, sseResponse } from '../testing';
import { AssistantPanel } from './AssistantPanel';
import { buildContext, useChatStore } from './chatStore';
import { AiHost } from '../AiHost';

const PREVIEW = {
  profile: 'aip_or',
  profile_name: 'Основной',
  model: 'mistralai/codestral-2508',
  kind: 'external',
  destination: 'openrouter.ai',
  items: [{ type: 'file', ref: 'main.py', tokens: 310 }],
  excluded: [{ ref: '.env', reason: 'never_send: путь запрещён политикой проекта' }, { ref: 'secrets.py', reason: 'обнаружен возможный секрет: api_key' }],
  input_tokens: 1900,
  max_tokens: 4096,
  cost: { input_tokens: 1900, max_tokens: 4096, cost_usd: 0.0043, note: '' },
  consent_required: false,
};

const META = { event: 'meta', data: { request_id: 'req_abc123', profile: 'aip_or', profile_name: 'Основной', model: 'mistralai/codestral-2508', kind: 'external' } };

function setup(chat: (body: unknown, n: number) => Response, extra: NonNullable<Parameters<typeof mockAi>[0]> = {}) {
  let n = 0;
  const calls = mockAi({
    'POST /api/v2/projects/p1/ai/context-preview': () => jsonResponse(PREVIEW),
    'POST /api/v2/projects/p1/ai/chat': (c) => chat(c.body, n++),
    'POST /api/v2/projects/p1/changesets': () => jsonResponse({ id: 'cs_1', status: 'pending', files: [], hunks: [] }),
    'PUT /api/v2/projects/p1/ai-policy': (c) => jsonResponse(c.body),
    ...extra,
  });
  return calls;
}

function send(text: string) {
  fireEvent.change(screen.getByTestId('chat-input'), { target: { value: text } });
  fireEvent.click(screen.getByTestId('chat-send'));
}

beforeEach(() => {
  act(() => {
    useProjectStore.getState().setActiveProject('p1', 'Проект');
    useProjectStore.getState().openFile('main.py');
    useChatStore.setState({ chats: {}, askQueue: null });
    useNotifications.getState().clearToasts();
    useAiUi.setState({ aicmOpen: false, review: null, fallback: null });
  });
});

describe('правая панель AI', () => {
  it('черновик сообщения переживает перестроение панели (смена ширины окна)', async () => {
    setup(() => sseResponse([]));
    const first = renderAi(<AssistantPanel pid="p1" studio="code" />);
    fireEvent.change(await screen.findByTestId('chat-input'), { target: { value: 'недописанный вопрос' } });
    first.unmount();
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    expect(await screen.findByTestId('chat-input')).toHaveValue('недописанный вопрос');
  });

  it('без профиля AI-элементы скрыты, есть CTA «Подключить»', async () => {
    mockAi({}, { profiles: [], active: null });
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    fireEvent.click(await screen.findByTestId('panel-connect'));
    expect(screen.queryByTestId('chat-input')).toBeNull();
    expect(useAiUi.getState().aicmTarget).toEqual({ newProvider: 'openrouter' });
  });

  it('AI отключён — ничего не отправляется, только переход в подключения', async () => {
    mockAi({}, { enabled: false });
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    expect(await screen.findByTestId('ai-panel-disabled')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-input')).toBeNull();
  });

  it('контекст: текущий файл автоматически, исключённые (neverSend, секрет) видны, оценка токенов и стоимости', async () => {
    setup(() => sseResponse([]));
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    await screen.findByTestId('chat-input');
    await waitFor(() => expect(screen.getAllByTestId('ctx-excluded')).toHaveLength(2));
    const chips = screen.getByTestId('ctx-chips');
    expect(chips).toHaveTextContent('Текущий файл: main.py');
    expect(chips).toHaveTextContent('310 ток.');
    expect(chips).toHaveTextContent('исключено правилами');
    expect(chips).toHaveTextContent('возможный секрет');
    expect(screen.getByTestId('token-meter')).toHaveTextContent('≈ 1 900 / 32 000 токенов');
    expect(screen.getByTestId('token-meter-cost')).toHaveTextContent('≈ $0.0043');
    // Удаление чипа ✕
    fireEvent.click(within(chips).getByRole('button', { name: /Убрать «Текущий файл: main.py»/ }));
    expect(useChatStore.getState().get('p1').context).toEqual([]);
  });

  it('buildContext: чипы → ChatRequest.context', () => {
    expect(
      buildContext([
        { kind: 'file', path: 'a.py' },
        { kind: 'selection', path: 'b.py', start: 3, end: 5 },
        { kind: 'entity', id: 'fn:x' },
        { kind: 'graph' },
        { kind: 'diagnostics' },
        { kind: 'run', runId: 'run_1' },
      ]),
    ).toEqual({ files: ['a.py'], selection: { path: 'b.py', start_line: 3, end_line: 5 }, entity_id: 'fn:x', include_graph: true, include_diagnostics: true, run_id: 'run_1' });
  });

  it('SSE: потоковый ответ с метаданными модели, предложения → changeset (без применения)', async () => {
    const calls = setup(() =>
      sseResponse([
        META,
        { event: 'delta', data: { text: 'Причина. ' } },
        { event: 'delta', data: { text: 'Исправление ниже.' } },
        { event: 'done', data: { text: 'Причина. Исправление ниже.\n```python path=main.py\nprint(1)\n```', usage: { input_tokens: 100, output_tokens: 40 }, proposals: [{ path: 'main.py', content: 'print(1)\n' }], profile: 'aip_or', model: 'mistralai/codestral-2508' } },
      ]),
    );
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    await screen.findByTestId('chat-input');
    send('Почему падает?');
    const msg = await screen.findByTestId('msg-ai');
    await waitFor(() => expect(msg).toHaveAttribute('data-status', 'done'));
    expect(msg).toHaveTextContent('mistralai/codestral-2508 · Основной');
    expect(msg).toHaveTextContent('140 токенов');
    expect(await screen.findByTestId('cs-card')).toHaveTextContent('cs_1');
    const chat = calls.find((c) => c.url.endsWith('/ai/chat'))!.body as { request_id: string; context: { files: string[] }; messages: { content: string }[] };
    expect(chat.request_id).toMatch(/^req_[a-f0-9]{16}$/);
    expect(chat.context.files).toEqual(['main.py']);
    expect(chat.messages.at(-1)?.content).toBe('Почему падает?');
    const cs = calls.find((c) => c.url.endsWith('/changesets'))!.body as { origin: unknown; files: unknown };
    expect(cs.origin).toEqual({ kind: 'ai', model: 'mistralai/codestral-2508', profile_id: 'aip_or' });
    expect(cs.files).toEqual([{ path: 'main.py', new_content: 'print(1)\n' }]);
    expect(calls.some((c) => c.url.includes('/apply'))).toBe(false);
  });

  it('Стоп (Esc): отмена на backend, частичный ответ сохранён, changeset не создаётся', async () => {
    const calls = setup(() => jsonResponse({}));
    const base = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/ai/chat')) {
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(ctrl) {
            ctrl.enqueue(enc.encode(`event: meta\ndata: ${JSON.stringify(META.data)}\n\nevent: delta\ndata: {"text":"Частичный "}\n\n`));
            init?.signal?.addEventListener('abort', () => ctrl.error(new DOMException('aborted', 'AbortError')));
          },
        });
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
      }
      return base(input, init);
    }) as typeof fetch;
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    await screen.findByTestId('chat-input');
    send('Длинный вопрос');
    await waitFor(() => expect(screen.getByTestId('msg-ai')).toHaveTextContent('Частичный'));
    expect(screen.getByTestId('chat-stop')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('msg-ai')).toHaveAttribute('data-status', 'stopped'));
    expect(screen.getByTestId('msg-ai')).toHaveTextContent('Частичный');
    expect(screen.getByTestId('msg-stopped')).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => /\/ai\/requests\/req_[a-f0-9]+\/cancel$/.test(c.url))).toBe(true));
    expect(calls.some((c) => c.url.endsWith('/changesets'))).toBe(false);
    globalThis.fetch = base;
  });

  it('consent_required → согласие для проекта → PUT ai-policy и повтор без дублирования вопроса', async () => {
    const calls = setup((_b, n) =>
      n === 0
        ? sseResponse([{ event: 'consent_required', data: { ...PREVIEW, message: 'нужно согласие', request_id: 'req_x' } }])
        : sseResponse([META, { event: 'done', data: { text: 'Ответ', proposals: [] } }]),
    );
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    await screen.findByTestId('chat-input');
    send('Вопрос');
    expect(await screen.findByText(/Первый AI-запрос во внешний сервис/)).toBeInTheDocument();
    expect(screen.getByTestId('transfer')).toHaveTextContent('openrouter.ai');
    expect(screen.getByTestId('transfer-total')).toHaveTextContent('1 900');
    fireEvent.click(screen.getByTestId('consent-allow'));
    await waitFor(() => expect(screen.getByTestId('msg-ai')).toHaveAttribute('data-status', 'done'));
    expect(calls.find((c) => c.method === 'PUT' && c.url.endsWith('/ai-policy'))?.body).toMatchObject({ ...POLICY, external_consent_given: true });
    expect(screen.getAllByTestId('msg-user')).toHaveLength(1);
  });

  it('fallback_required → «Отправить в X» + «Запомнить» → политика allow и повтор с fallback_consent', async () => {
    const MISTRAL = { ...OR, id: 'aip_mi', name: 'Код · Mistral', provider: 'mistral' as const, base_url: 'https://api.mistral.ai/v1' };
    const calls = setup(
      (_b, n) =>
        n === 0
          ? sseResponse([META, { event: 'fallback_required', data: { ...PREVIEW, destination: 'api.mistral.ai', reason: 'rate_limited', retry_after: 178, from_profile: 'aip_or', profile_id: 'aip_mi', same_service: false, notice: true } }])
          : sseResponse([{ event: 'meta', data: { ...META.data, profile: 'aip_mi', fallback_from: 'aip_or' } }, { event: 'done', data: { text: 'Ответ резерва', proposals: [] } }]),
      { 'GET /api/v2/ai/profiles': () => jsonResponse([OR, MISTRAL, OL]) },
    );
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    await screen.findByTestId('chat-input');
    send('Вопрос');
    expect(await screen.findByText('Передать контекст другому внешнему сервису?')).toBeInTheDocument();
    expect(screen.getByText(/Превышен лимит · 429/)).toBeInTheDocument();
    expect(screen.getByTestId('fallback-wait')).toHaveTextContent('Подождать 2:58');
    expect(screen.getByTestId('fallback-local')).toHaveTextContent('Использовать Локально');
    fireEvent.click(screen.getByTestId('fallback-remember'));
    fireEvent.click(screen.getByTestId('fallback-send'));
    await waitFor(() => expect(screen.getByTestId('msg-ai')).toHaveTextContent('Ответ резерва'));
    const chats = calls.filter((c) => c.url.endsWith('/ai/chat'));
    expect((chats[1].body as { fallback_consent: string }).fallback_consent).toBe('aip_mi');
    expect(calls.find((c) => c.method === 'PUT' && c.url.endsWith('/ai-policy'))?.body).toMatchObject({ fallback: 'allow' });
    expect(useAiUi.getState().fallback).not.toBeNull();
  });

  it('ошибка AI → тост «Исправить» открывает AICM на профиле и поле ключа', async () => {
    setup(() => sseResponse([META, { event: 'error', data: { status: 'invalid_key', message: 'Неверный ключ · 401' } }]));
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    await screen.findByTestId('chat-input');
    send('Вопрос');
    await waitFor(() => expect(screen.getByTestId('msg-ai')).toHaveAttribute('data-status', 'error'));
    const t = useNotifications.getState().toasts.find((x) => x.title === 'Неверный ключ · 401');
    expect(t).toBeDefined();
    act(() => t!.action.run!());
    expect(useAiUi.getState().aicmTarget).toEqual({ profileId: 'aip_or', field: 'api_key' });
  });

  it('история диалога в памяти проекта и очистка', async () => {
    setup(() => sseResponse([META, { event: 'done', data: { text: 'Ок', proposals: [] } }]));
    renderAi(<AssistantPanel pid="p1" studio="code" />);
    await screen.findByTestId('chat-input');
    send('Раз');
    await waitFor(() => expect(screen.getByTestId('msg-ai')).toHaveAttribute('data-status', 'done'));
    expect(useChatStore.getState().get('p1').messages).toHaveLength(2);
    expect(localStorage.getItem('Раз')).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain('Раз');
    fireEvent.click(screen.getByTestId('chat-clear'));
    expect(useChatStore.getState().get('p1').messages).toHaveLength(0);
  });
});

describe('AiHost: события оболочки и команды', () => {
  it('bc:open-aicm, bc:ask-ai и bc:open-quickswitch обрабатываются', async () => {
    mockAi();
    renderAi(<AiHost />);
    await waitFor(() => expect(emitBcEvent(BC_EVENTS.openAiConnectionManager, { profileId: 'aip_ol', field: 'base_url' })).toBe(true));
    expect(useAiUi.getState().aicmTarget).toEqual({ profileId: 'aip_ol', field: 'base_url' });
    act(() => useAiUi.getState().closeAicm());
    const regions: unknown[] = [];
    const off = onBcEvent(BC_EVENTS.toggleRegion, (d) => regions.push(d));
    act(() => void emitBcEvent(BC_EVENTS.askAi, { question: 'Что делает main?', entityId: 'fn:main' }));
    expect(useChatStore.getState().askQueue).toEqual({ question: 'Что делает main?', entityId: 'fn:main' });
    expect(regions).toEqual([{ region: 'right', panelId: 'ai' }]);
    off();
    act(() => void emitBcEvent(BC_EVENTS.openQuickSwitch, {}));
    await screen.findByTestId('quickswitch');
    expect(screen.getByTestId('qs-profiles')).toHaveTextContent('Локально');
    fireEvent.click(screen.getByTestId('qs-open-aicm'));
    expect(useAiUi.getState().aicmOpen).toBe(true);
    void OL;
  });
});
