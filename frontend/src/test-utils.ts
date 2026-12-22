/** Вспомогательные функции тестов (jsdom): matchMedia, ответы fetch. */
const mqlState: Record<string, boolean> = {};

/** Задать результат window.matchMedia(query). */
export function setMatchMedia(query: string, matches: boolean): void {
  mqlState[query] = matches;
}

export function installMatchMedia(): void {
  if (typeof window === 'undefined') return; // тесты в среде node

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string): MediaQueryList =>
      ({
        matches: !!mqlState[query],
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export interface FetchCall {
  method: string;
  url: string;
  body: unknown;
}

/**
 * Мок fetch по таблице маршрутов: ключ «METHOD /path» (без query) → обработчик.
 * Возвращает журнал вызовов.
 */
export function mockFetch(routes: Record<string, (call: FetchCall) => Response | Promise<Response>>): FetchCall[] {
  const calls: FetchCall[] = [];
  const fn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: unknown = undefined;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call = { method, url: url.pathname + url.search, body };
    calls.push(call);
    const handler = routes[`${method} ${url.pathname}`];
    if (!handler) return jsonResponse({ error: { code: 'not_found', message: `нет мока для ${method} ${url.pathname}` } }, 404);
    return handler(call);
  };
  globalThis.fetch = fn as typeof fetch;
  return calls;
}
