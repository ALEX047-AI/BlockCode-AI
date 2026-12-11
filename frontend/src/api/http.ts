/** Низкоуровневый HTTP-слой: fetch, таймауты, AbortController, структурированные ошибки. */
import { ApiError } from './errors';
import type { ApiErrorBody } from './types';
import { csrfHeaders, noteAuthFailure } from './session';

export const API_BASE = '/api/v2';

/** Источник backend. В dev Vite проксирует /api, поэтому по умолчанию — относительный путь. */
const ORIGIN: string = (import.meta.env.VITE_API_ORIGIN as string | undefined) ?? '';

export function buildUrl(path: string, query?: Record<string, string | number | boolean | undefined | null>): string {
  let url = ORIGIN + path;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      qs.set(k, String(v));
    }
    const s = qs.toString();
    if (s) url += (url.includes('?') ? '&' : '?') + s;
  }
  return url;
}

function isErrorBody(x: unknown): x is ApiErrorBody {
  if (!x || typeof x !== 'object') return false;
  const e = (x as { error?: unknown }).error;
  return !!e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string';
}

/** Превращает неуспешный Response в ApiError (с разбором {"error": {...}}). */
export async function toApiError(res: Response): Promise<ApiError> {
  let body: unknown = null;
  const text = await res.text().catch(() => '');
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (isErrorBody(body)) {
    const e = body.error;
    return new ApiError(res.status, e.code, e.message, e.details, e.request_id ?? res.headers.get('X-Request-Id'));
  }
  // FastAPI по умолчанию: {"detail": ...}
  if (body && typeof body === 'object' && 'detail' in body) {
    const d = (body as { detail: unknown }).detail;
    return new ApiError(res.status, res.status === 422 ? 'validation_failed' : `http_${res.status}`,
      typeof d === 'string' ? d : `Ошибка запроса (HTTP ${res.status})`, d);
  }
  const code = res.status >= 500 ? 'server_error' : `http_${res.status}`;
  const message = res.status === 502 || res.status === 503 || res.status === 504
    ? 'Backend недоступен'
    : `Ошибка запроса (HTTP ${res.status})`;
  return new ApiError(res.status, code, message, text || null, res.headers.get('X-Request-Id'));
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  signal?: AbortSignal;
  /** Таймаут запроса, мс (по умолчанию 15 с). 0 — без таймаута. */
  timeoutMs?: number;
  /** Вернуть Response как есть (для бинарных ответов). */
  raw?: boolean;
}

export const DEFAULT_TIMEOUT_MS = 15_000;

/** Выполнить запрос. Объединяет внешний signal и внутренний таймаут. */
export async function http<T>(method: HttpMethod, path: string, opts: RequestOptions = {}): Promise<T> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = timeout > 0 ? setTimeout(() => { timedOut = true; ctrl.abort(); }, timeout) : null;
  const onAbort = () => ctrl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  const headers: Record<string, string> = { Accept: 'application/json', ...csrfHeaders(method) };
  if (opts.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  try {
    let res: Response;
    try {
      res = await fetch(buildUrl(API_BASE + path, opts.query), {
        method,
        headers,
        body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
        signal: ctrl.signal,
      });
    } catch (e) {
      if (timedOut) throw new ApiError(0, 'timeout', 'Backend не ответил вовремя');
      if (opts.signal?.aborted) throw new ApiError(0, 'aborted', 'Запрос отменён');
      throw new ApiError(0, 'network_error', 'Backend недоступен', String(e));
    }
    if (!res.ok) {
      const err = await toApiError(res);
      noteAuthFailure(err.status, err.code);
      throw err;
    }
    if (opts.raw) return res as unknown as T;
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(res.status, 'bad_json', 'Ответ backend не является JSON', text.slice(0, 200));
    }
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/** Загрузка файла с прогрессом (fetch не сообщает о прогрессе отправки — используется XHR). */
export function uploadWithProgress<T>(
  path: string,
  form: FormData,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', buildUrl(API_BASE + path));
    xhr.setRequestHeader('Accept', 'application/json');
    for (const [k, v] of Object.entries(csrfHeaders('POST'))) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, 'network_error', 'Backend недоступен'));
    xhr.onabort = () => reject(new ApiError(0, 'aborted', 'Запрос отменён'));
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve(body as T);
        return;
      }
      if (isErrorBody(body)) {
        noteAuthFailure(xhr.status, body.error.code);
        reject(new ApiError(xhr.status, body.error.code, body.error.message, body.error.details, body.error.request_id));
      } else {
        reject(new ApiError(xhr.status, `http_${xhr.status}`, `Ошибка импорта (HTTP ${xhr.status})`, body));
      }
    };
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

/** Скачать бинарный ответ и сохранить через временную ссылку. */
export async function downloadFile(path: string, fallbackName: string, method: HttpMethod = 'GET'): Promise<void> {
  const res = await http<Response>(method, path, { raw: true, timeoutMs: 120_000 });
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') ?? '';
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]) : fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
