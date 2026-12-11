/**
 * SSE для POST-стримов: fetch + ReadableStream, разбор полей event:/data:.
 * EventSource не подходит — он умеет только GET.
 */
import { ApiError } from './errors';
import { API_BASE, buildUrl, toApiError } from './http';
import { csrfHeaders, noteAuthFailure } from './session';

export interface RawSseEvent {
  event: string;
  data: string;
  id?: string;
}

/** Инкрементальный парсер потока text/event-stream (спецификация WHATWG, упрощённо). */
export class SseParser {
  private buffer = '';
  private eventName = '';
  private dataLines: string[] = [];
  private lastId: string | undefined;

  /** Подать очередной кусок текста; вернуть завершённые события. */
  feed(chunk: string): RawSseEvent[] {
    this.buffer += chunk;
    const out: RawSseEvent[] = [];
    // Строки разделяются \n, \r\n или \r.
    for (;;) {
      const m = /\r\n|\n|\r/.exec(this.buffer);
      if (!m) break;
      // Одиночный \r в конце буфера может оказаться началом \r\n — ждём следующий кусок.
      if (m[0] === '\r' && m.index === this.buffer.length - 1) break;
      const line = this.buffer.slice(0, m.index);
      this.buffer = this.buffer.slice(m.index + m[0].length);
      const ev = this.processLine(line);
      if (ev) out.push(ev);
    }
    return out;
  }

  /** Завершить поток: отдать незавершённое событие, если есть данные. */
  flush(): RawSseEvent[] {
    const out: RawSseEvent[] = [];
    if (this.buffer.length > 0) {
      const ev = this.processLine(this.buffer);
      this.buffer = '';
      if (ev) out.push(ev);
    }
    const tail = this.dispatch();
    if (tail) out.push(tail);
    return out;
  }

  private processLine(line: string): RawSseEvent | null {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) return null; // комментарий / keep-alive
    const idx = line.indexOf(':');
    const field = idx === -1 ? line : line.slice(0, idx);
    let value = idx === -1 ? '' : line.slice(idx + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'event':
        this.eventName = value;
        break;
      case 'data':
        this.dataLines.push(value);
        break;
      case 'id':
        this.lastId = value;
        break;
      default:
        break; // retry и неизвестные поля игнорируем
    }
    return null;
  }

  private dispatch(): RawSseEvent | null {
    if (this.dataLines.length === 0) {
      this.eventName = '';
      return null;
    }
    const ev: RawSseEvent = { event: this.eventName || 'message', data: this.dataLines.join('\n') };
    if (this.lastId !== undefined) ev.id = this.lastId;
    this.eventName = '';
    this.dataLines = [];
    return ev;
  }
}

/** Типизированное событие: data уже разобрано из JSON. */
export interface ParsedSseEvent<E extends string = string, D = unknown> {
  event: E;
  data: D;
}

function parseData(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export interface StreamOptions<T extends ParsedSseEvent> {
  body?: unknown;
  signal?: AbortSignal;
  onEvent: (ev: T) => void;
  /** Таймаут ожидания ответа (заголовков), мс. Сам поток не ограничен. */
  connectTimeoutMs?: number;
}

/**
 * POST-запрос с потоковым ответом SSE. Возвращает промис, который завершается
 * по окончании потока. Ошибки HTTP — ApiError; отмена — ApiError('aborted').
 */
export async function streamSse<T extends ParsedSseEvent>(path: string, opts: StreamOptions<T>): Promise<void> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), opts.connectTimeoutMs ?? 30_000);
  let res: Response;
  try {
    res = await fetch(buildUrl(API_BASE + path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...csrfHeaders('POST') },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
    if (opts.signal?.aborted) throw new ApiError(0, 'aborted', 'Запрос отменён');
    if (ctrl.signal.aborted) throw new ApiError(0, 'timeout', 'Backend не ответил вовремя');
    throw new ApiError(0, 'network_error', 'Backend недоступен', String(e));
  }
  clearTimeout(timer);
  try {
    if (!res.ok) {
      const err = await toApiError(res);
      noteAuthFailure(err.status, err.code);
      throw err;
    }
    if (!res.body) throw new ApiError(res.status, 'empty_stream', 'Пустой поток ответа');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    const emit = (raw: RawSseEvent[]) => {
      for (const r of raw) opts.onEvent({ event: r.event, data: parseData(r.data) } as T);
    };
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (e) {
        if (opts.signal?.aborted) throw new ApiError(0, 'aborted', 'Запрос отменён');
        throw new ApiError(0, 'network_error', 'Поток прерван', String(e));
      }
      if (chunk.done) break;
      emit(parser.feed(decoder.decode(chunk.value, { stream: true })));
    }
    emit(parser.feed(decoder.decode()));
    emit(parser.flush());
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
  }
}
