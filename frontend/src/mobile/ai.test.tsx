/** Лист чата AI на телефоне: поток SSE, остановка, согласие через лист, недоступность. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { jsonResponse, mockFetch } from '../test-utils';
import AiScreen from './screens/Ai';

const enc = new TextEncoder();
const sse = (events: [string, unknown][]) =>
  events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
const sseResponse = (text: string) => new Response(text, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

const STATUS = { enabled: true, active_profile_id: 'p1', status: 'ok' };
const POLICY = { profile_id: null, fallback_chain: [], fallback: 'ask', never_send: [], external_consent_given: false, require_review: true };

function renderAi(url = '/p/calc/code?tab=ai') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <AiScreen pid="calc" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const base = {
  'GET /api/v2/ai/status': () => jsonResponse(STATUS),
  'GET /api/v2/projects/calc/changesets': () => jsonResponse([]),
  'GET /api/v2/ai/profiles': () => jsonResponse([]),
  'GET /api/v2/projects/calc/ai-policy': () => jsonResponse(POLICY),
};

const ask = async (q: string) => {
  const input = await screen.findByTestId('m-ai-input');
  fireEvent.change(input, { target: { value: q } });
  await waitFor(() => expect(screen.getByTestId('m-ai-send')).not.toHaveAttribute('aria-disabled'));
  fireEvent.click(screen.getByTestId('m-ai-send'));
};

afterEach(cleanup);

describe('ChatScreen (SSE)', () => {
  it('потоковый ответ собирается из delta; в запросе — история и контекст файла', async () => {
    const calls = mockFetch({
      ...base,
      'POST /api/v2/projects/calc/ai/chat': () =>
        sseResponse(sse([['meta', { request_id: 'r1', model: 'test-model', profile_name: 'Тест', kind: 'local' }], ['delta', { text: 'Функция ' }], ['delta', { text: 'складывает.' }], ['done', { text: '', proposals: [] }]])),
    });
    renderAi('/p/calc/code?tab=ai&f=main.py');
    await ask('Что делает add?');
    await waitFor(() => expect(screen.getByTestId('m-chat')).toHaveTextContent('Функция складывает.'));
    expect(screen.getByTestId('m-chat')).toHaveTextContent('Что делает add?');
    const body = calls.find((c) => c.url.endsWith('/ai/chat'))?.body as { messages: { content: string }[]; context: { files?: string[] } };
    expect(body.messages.at(-1)?.content).toBe('Что делает add?');
    expect(body.context.files).toEqual(['main.py']);
  });

  it('«Стоп» прерывает поток и отменяет запрос на backend', async () => {
    let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    const calls = mockFetch({
      ...base,
      'POST /api/v2/ai/requests/r9/cancel': () => jsonResponse({ cancelled: true }),
      'POST /api/v2/projects/calc/ai/chat': () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              ctrl = c;
              c.enqueue(enc.encode(sse([['meta', { request_id: 'r9', model: 'm', kind: 'local' }], ['delta', { text: 'Начинаю…' }]])));
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    });
    renderAi();
    await ask('Долгий ответ');
    await waitFor(() => expect(screen.getByTestId('m-chat')).toHaveTextContent('Начинаю…'));
    fireEvent.click(await screen.findByTestId('m-ai-stop'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/ai/requests/r9/cancel'))).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('m-ai-stop')).toBeNull());
    (ctrl as ReadableStreamDefaultController<Uint8Array> | null)?.close();
  });

  it('consent_required → лист согласия; после «Разрешить» запрос повторяется и приходит ответ', async () => {
    let n = 0;
    const calls = mockFetch({
      ...base,
      'PUT /api/v2/projects/calc/ai-policy': (c) => jsonResponse(c.body),
      'POST /api/v2/projects/calc/ai/chat': () =>
        sseResponse(
          n++ === 0
            ? sse([['consent_required', { destination: 'api.example.com', profile_id: 'p1', model: 'm', items: [{ type: 'file', ref: 'main.py', tokens: 40 }], cost: { cost_usd: null, note: 'оценка недоступна' } }]])
            : sse([['meta', { request_id: 'r2', model: 'm', kind: 'external' }], ['delta', { text: 'Готово' }], ['done', { text: 'Готово', proposals: [] }]]),
        ),
    });
    renderAi();
    await ask('Объясни');
    const sheet = await screen.findByTestId('m-consent-sheet');
    expect(sheet).toHaveTextContent('api.example.com');
    expect(sheet).toHaveTextContent('оценка недоступна');
    expect(calls.filter((c) => c.url.endsWith('/ai/chat'))).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId('m-consent-allow')).not.toHaveAttribute('aria-busy'));
    fireEvent.click(screen.getByTestId('m-consent-allow'));
    await waitFor(() => expect(screen.getByTestId('m-chat')).toHaveTextContent('Готово'));
    expect(calls.filter((c) => c.url.endsWith('/ai/chat'))).toHaveLength(2);
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ external_consent_given: true });
    expect(screen.queryByTestId('m-consent-sheet')).toBeNull();
  });

  it('AI отключён — честное состояние вместо поля ввода-обещания', async () => {
    mockFetch({ ...base, 'GET /api/v2/ai/status': () => jsonResponse({ enabled: false, status: 'ok' }) });
    renderAi();
    expect((await screen.findAllByText(/AI отключ/)).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('m-ai-stop')).toBeNull();
  });
});
