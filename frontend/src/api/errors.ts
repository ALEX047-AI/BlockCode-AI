/** Структурированная ошибка API: {status, code, message, details}. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details ?? null;
    this.requestId = requestId ?? null;
  }

  /** Backend недоступен (сеть, таймаут, прокси без upstream). */
  get isUnavailable(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }

  get isConflict(): boolean {
    return this.status === 409;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

/** Достаёт problems[] из details ответа 422 (импорт, целостность). */
export function problemsOf(e: unknown): string[] {
  if (!isApiError(e) || e.details === null || typeof e.details !== 'object') return [];
  const raw = (e.details as { problems?: unknown }).problems;
  if (!Array.isArray(raw)) return [];
  return raw.map((p) => {
    if (typeof p === 'string') return p;
    if (p && typeof p === 'object') {
      const o = p as { path?: unknown; message?: unknown };
      const msg = typeof o.message === 'string' ? o.message : JSON.stringify(p);
      return typeof o.path === 'string' ? `${o.path}: ${msg}` : msg;
    }
    return String(p);
  });
}
