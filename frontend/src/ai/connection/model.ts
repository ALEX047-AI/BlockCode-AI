/**
 * Чистая логика AI Connection Manager: провайдеры, тип подключения, форма профиля,
 * проверка параметров по контексту модели, фильтры моделей, состояния ConnStatus.
 * Никаких секретов: форма профиля не содержит ключа (ключ живёт отдельно и только до отправки).
 */
import type { AiParams, ConnectionKind, ConnStatus, FeatureAssignment, FeatureId, ModelInfo } from '../../api/types';
import { DEFAULT_PARAMS, type AiProfileX, type AiProviderX, type KeyStorageX, type ProfileInputX, type ProviderInfoX } from '../aiApi';

/* --------------------------------------------------------------- провайдеры */

/** Значения по умолчанию из AI_CONNECTION_SPEC §4 (если backend недоступен — используются они). */
export const PROVIDER_DEFAULTS: Record<AiProviderX, { baseUrl: string; keyRequired: boolean; title: string; model: string }> = {
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', keyRequired: true, title: 'OpenRouter', model: 'mistralai/codestral-2508' },
  mistral: { baseUrl: 'https://api.mistral.ai/v1', keyRequired: true, title: 'Mistral', model: 'codestral-latest' },
  openai: { baseUrl: 'https://api.openai.com/v1', keyRequired: true, title: 'OpenAI', model: '' },
  openai_compatible: { baseUrl: '', keyRequired: false, title: 'OpenAI-compatible', model: '' },
  ollama: { baseUrl: 'http://localhost:11434', keyRequired: false, title: 'Ollama', model: 'qwen2.5-coder:14b' },
  custom: { baseUrl: '', keyRequired: false, title: 'Custom Provider', model: '' },
  test: { baseUrl: 'https://echo.test.invalid', keyRequired: false, title: 'Test (echo)', model: 'test-echo' },
};

export const PROVIDER_ORDER: AiProviderX[] = ['openrouter', 'mistral', 'openai', 'openai_compatible', 'ollama', 'custom', 'test'];

export function providerTitle(p: AiProviderX, infos?: ProviderInfoX[]): string {
  return infos?.find((i) => i.provider === p)?.title ?? PROVIDER_DEFAULTS[p]?.title ?? p;
}

export function keyRequired(p: AiProviderX, infos?: ProviderInfoX[]): boolean {
  const info = infos?.find((i) => i.provider === p);
  return info ? info.key_required : PROVIDER_DEFAULTS[p]?.keyRequired ?? false;
}

/** Провайдер, у которого поле ключа вообще не показывается. */
export function keyHidden(p: AiProviderX): boolean {
  return p === 'ollama' || p === 'test';
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'localhost.localdomain']);

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (LOOPBACK.has(h) || h.endsWith('.localhost')) return true;
  return /^127\.\d+\.\d+\.\d+$/.test(h) || h === '::1';
}

const EXTERNAL = new Set<AiProviderX>(['openrouter', 'mistral', 'openai', 'test']);

/** Тип подключения так же, как его вычисляет backend (compute_kind): loopback всегда «локальное». */
export function computeKind(provider: AiProviderX, baseUrl: string): ConnectionKind {
  if (isLoopbackHost(hostOf(baseUrl))) return 'local';
  if (EXTERNAL.has(provider)) return 'external';
  return 'custom_server';
}

/** http без TLS для пользовательского сервера → предупреждение. */
export function insecureHttp(kind: ConnectionKind, baseUrl: string): boolean {
  return kind === 'custom_server' && /^http:\/\//i.test(baseUrl.trim());
}

/** Синтаксическая проверка Base URL (как netpolicy backend): http/https, без логина, query и fragment. */
export function baseUrlError(url: string): string | null {
  const v = url.trim();
  if (!v) return 'required';
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return 'invalid';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'scheme';
  if (u.username || u.password) return 'credentials';
  if (u.search || u.hash) return 'query';
  return null;
}

/* --------------------------------------------------------------- форма */

export type ProfileForm = ProfileInputX;

export interface FormContext {
  /** Ключ, введённый сейчас (не сохраняется в форме). */
  apiKeyEntered: boolean;
  /** У сохранённого профиля уже есть ключ на backend. */
  hasStoredKey: boolean;
  keyRequired: boolean;
  /** Пароль для browser_encrypted введён. */
  passwordEntered: boolean;
}

export type FormErrors = Partial<Record<'name' | 'base_url' | 'api_key' | 'default_model' | 'auth_header' | 'headers' | 'key_password', string>>;

export function newDraft(provider: AiProviderX, infos?: ProviderInfoX[], name?: string): ProfileForm {
  const info = infos?.find((i) => i.provider === provider);
  return {
    name: name ?? providerTitle(provider, infos),
    provider,
    base_url: info?.default_base_url || PROVIDER_DEFAULTS[provider].baseUrl,
    key_storage: 'session',
    default_model: PROVIDER_DEFAULTS[provider].model,
    language: 'ui',
    params: { ...DEFAULT_PARAMS },
    custom: provider === 'custom' ? { request_format: 'openai_chat', auth_header: 'Authorization', headers: {} } : null,
    kind: computeKind(provider, info?.default_base_url || PROVIDER_DEFAULTS[provider].baseUrl),
  };
}

/** Смена провайдера в черновике: адрес и модель по умолчанию — от нового провайдера, если пользователь их не менял. */
export function switchProvider(form: ProfileForm, provider: AiProviderX, infos?: ProviderInfoX[]): ProfileForm {
  const prev = PROVIDER_DEFAULTS[form.provider];
  const prevInfo = infos?.find((i) => i.provider === form.provider);
  const prevDefaultUrl = prevInfo?.default_base_url || prev.baseUrl;
  const next = newDraft(provider, infos, form.name === providerTitle(form.provider, infos) ? undefined : form.name);
  return {
    ...next,
    base_url: form.base_url && form.base_url !== prevDefaultUrl ? form.base_url : next.base_url,
    default_model: form.default_model && form.default_model !== prev.model ? form.default_model : next.default_model,
    params: form.params,
    language: form.language,
    key_storage: keyHidden(provider) ? 'session' : form.key_storage,
    kind: computeKind(provider, form.base_url && form.base_url !== prevDefaultUrl ? form.base_url : next.base_url),
  };
}

export function profileToForm(p: AiProfileX): ProfileForm {
  return {
    name: p.name,
    provider: p.provider,
    base_url: p.base_url,
    key_storage: p.key_storage as KeyStorageX,
    default_model: p.default_model,
    language: p.language,
    params: { ...DEFAULT_PARAMS, ...p.params },
    custom: p.custom ? { request_format: 'openai_chat', auth_header: p.custom.auth_header ?? undefined, headers: { ...(p.custom.headers ?? {}) } } : null,
    kind: p.kind,
  };
}

/** Вход для POST/PUT: kind вычисляется backend, ключ — никогда не здесь. */
export function formToInput(f: ProfileForm): ProfileInputX {
  const out: ProfileInputX = {
    name: f.name.trim(),
    provider: f.provider,
    base_url: f.base_url.trim(),
    key_storage: f.key_storage,
    default_model: f.default_model.trim(),
    language: f.language,
    params: { ...f.params },
    custom: f.provider === 'custom' && f.custom ? { request_format: 'openai_chat', auth_header: f.custom.auth_header || undefined, headers: f.custom.headers ?? {} } : null,
    kind: computeKind(f.provider, f.base_url),
  };
  return out;
}

function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val as Record<string, unknown>).filter(([, x]) => x !== undefined && x !== null).sort(([a], [b]) => a.localeCompare(b)))
      : val,
  );
}

export function formsEqual(a: ProfileForm | null, b: ProfileForm | null): boolean {
  if (!a || !b) return a === b;
  return stable({ ...formToInput(a), kind: undefined }) === stable({ ...formToInput(b), kind: undefined });
}

export function validateForm(f: ProfileForm, ctx: FormContext): FormErrors {
  const e: FormErrors = {};
  if (!f.name.trim()) e.name = 'required';
  const urlErr = baseUrlError(f.base_url);
  if (urlErr) e.base_url = urlErr;
  if (ctx.keyRequired && !keyHidden(f.provider) && !ctx.apiKeyEntered && !ctx.hasStoredKey) e.api_key = 'required';
  if (f.key_storage === 'browser_encrypted' && ctx.apiKeyEntered && !ctx.passwordEntered) e.key_password = 'required';
  if (f.provider === 'custom' && f.custom?.auth_header && !/^[A-Za-z0-9_-]{1,64}$/.test(f.custom.auth_header)) e.auth_header = 'invalid';
  return e;
}

/* ---------------------------------------------------- доп. заголовки Custom */

const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'cookie', 'proxy-authorization', 'te', 'upgrade', 'authorization']);

/** «X-Team: blockcode; X-Region: eu» или по строке на заголовок → объект; ошибка — ключ i18n. */
export function parseHeaders(text: string): { headers: Record<string, string>; error: string | null } {
  const headers: Record<string, string> = {};
  const parts = text.split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const idx = part.indexOf(':');
    if (idx <= 0) return { headers, error: 'format' };
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) return { headers, error: 'name' };
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) return { headers, error: 'forbidden' };
    headers[name] = value;
  }
  if (Object.keys(headers).length > 20) return { headers, error: 'tooMany' };
  return { headers, error: null };
}

export function headersToText(h: Record<string, string> | undefined | null): string {
  return Object.entries(h ?? {}).map(([k, v]) => `${k}: ${v}`).join('; ');
}

/* ------------------------------------------------------------------ модели */

export interface ModelFilter {
  query: string;
  code: boolean;
  tools: boolean;
  ctx32k: boolean;
}

const CODE_RE = /cod(e|er|estral)|devstral|starcoder|deepseek-coder|qwen.*coder/i;

export function isCodeModel(m: ModelInfo): boolean {
  return m.capabilities.includes('code') || CODE_RE.test(m.id) || CODE_RE.test(m.name ?? '');
}

export function filterModels(models: ModelInfo[], f: ModelFilter): ModelInfo[] {
  const q = f.query.trim().toLowerCase();
  return models.filter((m) => {
    if (q && !m.id.toLowerCase().includes(q) && !(m.name ?? '').toLowerCase().includes(q)) return false;
    if (f.code && !isCodeModel(m)) return false;
    if (f.tools && !m.capabilities.includes('tools')) return false;
    if (f.ctx32k && !((m.context_length ?? 0) >= 32_000)) return false;
    return true;
  });
}

/** 256000 → «256K», 1048576 → «1M», нет данных → «—». */
export function formatContext(n: number | null | undefined): string {
  if (!n) return '—';
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

function price(v: number): string {
  if (v === 0) return '0';
  return v < 0.01 ? v.toFixed(4) : v < 10 ? v.toFixed(2) : v.toFixed(1);
}

export function formatPricing(p: ModelInfo['pricing']): string {
  if (!p) return '—';
  return `$${price(p.in_per_1m)} / $${price(p.out_per_1m)}`;
}

export function formatCaps(m: ModelInfo): string {
  const caps = m.capabilities.filter((c) => c !== 'chat');
  return caps.length ? caps.join(', ') : '—';
}

/** Похожие модели для 404: общие сегменты идентификатора, затем общий префикс. */
export function similarModels(id: string, models: ModelInfo[], limit = 3): ModelInfo[] {
  const tokens = (s: string) => s.toLowerCase().split(/[/:._-]+/).filter((x) => x.length > 1);
  const want = new Set(tokens(id));
  const scored = models
    .filter((m) => m.id !== id)
    .map((m) => {
      const t = tokens(m.id);
      let score = t.filter((x) => want.has(x)).length * 10;
      let i = 0;
      while (i < Math.min(id.length, m.id.length) && id[i].toLowerCase() === m.id[i].toLowerCase()) i++;
      score += i;
      return { m, score };
    })
    .filter((x) => x.score > 2)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.m);
}

/* --------------------------------------------------------------- параметры */

export type ParamErrors = Partial<Record<keyof AiParams, { key: string; vars?: Record<string, string | number> }>>;

/** Проверка параметров (как backend при сохранении назначений) с учётом контекста модели. */
export function validateParams(p: AiParams, contextLength?: number | null): ParamErrors {
  const e: ParamErrors = {};
  if (!(p.temperature >= 0 && p.temperature <= 2)) e.temperature = { key: 'range', vars: { min: 0, max: 2 } };
  if (!(p.top_p >= 0 && p.top_p <= 1)) e.top_p = { key: 'range', vars: { min: 0, max: 1 } };
  if (!(p.max_tokens >= 1)) e.max_tokens = { key: 'range', vars: { min: 1, max: 1_000_000 } };
  if (!(p.timeout_sec >= 1 && p.timeout_sec <= 600)) e.timeout_sec = { key: 'range', vars: { min: 1, max: 600 } };
  if (!(p.retries >= 0 && p.retries <= 5)) e.retries = { key: 'range', vars: { min: 0, max: 5 } };
  if (!(p.parallel >= 1 && p.parallel <= 8)) e.parallel = { key: 'range', vars: { min: 1, max: 8 } };
  if (!(p.context_limit >= 256)) e.context_limit = { key: 'range', vars: { min: 256, max: 2_000_000 } };
  if (contextLength) {
    if (p.max_tokens > contextLength) e.max_tokens = { key: 'overModel', vars: { n: contextLength } };
    if (p.context_limit > contextLength) e.context_limit = { key: 'overModel', vars: { n: contextLength } };
  }
  if (!e.max_tokens && !e.context_limit && p.max_tokens >= p.context_limit) e.max_tokens = { key: 'overLimit', vars: { n: p.context_limit } };
  return e;
}

/* ------------------------------------------------------------- назначения */

export const FEATURES: FeatureId[] = [
  'assistant_chat',
  'changeset_review',
  'blocks_explain',
  'map_questions',
  'agents_llm',
  'app_generation',
  'project_summaries',
];

export interface AssignmentRow {
  feature: FeatureId;
  /** '' — наследовать (активный профиль / политика проекта). */
  profile_id: string;
  model: string;
  temperature: number | null;
}

export function toRows(items: FeatureAssignment[]): AssignmentRow[] {
  return FEATURES.map((f) => {
    const a = items.find((x) => x.feature === f);
    return { feature: f, profile_id: a?.profile_id ?? '', model: a?.model ?? '', temperature: a?.params_override?.temperature ?? null };
  });
}

export function fromRows(rows: AssignmentRow[], prev: FeatureAssignment[] = []): FeatureAssignment[] {
  return rows
    .filter((r) => r.profile_id)
    .map((r) => {
      const old = prev.find((x) => x.feature === r.feature);
      const override = { ...(old?.params_override ?? {}) } as Partial<AiParams>;
      if (r.temperature === null) delete override.temperature;
      else override.temperature = r.temperature;
      const out: FeatureAssignment = { feature: r.feature, profile_id: r.profile_id };
      if (r.model.trim()) out.model = r.model.trim();
      if (Object.keys(override).length) out.params_override = override;
      return out;
    });
}

/** Эффективные значения функции: профиль → модель → t° с указанием источника. */
export function effectiveAssignment(row: AssignmentRow, profiles: AiProfileX[], activeId: string | null | undefined, policyProfileId?: string | null) {
  const pid = row.profile_id || policyProfileId || activeId || '';
  const profile = profiles.find((p) => p.id === pid) ?? null;
  return {
    profile,
    inheritedProfile: !row.profile_id,
    model: row.model || profile?.default_model || '',
    inheritedModel: !row.model,
    temperature: row.temperature ?? profile?.params.temperature ?? DEFAULT_PARAMS.temperature,
    inheritedTemperature: row.temperature === null,
  };
}

/* ---------------------------------------------------------------- статусы */

export type Tone = 'ok' | 'acc' | 'warn' | 'err' | 'fg3';

export function statusTone(s: ConnStatus | string): Tone {
  if (s === 'ok') return 'ok';
  if (s === 'connecting') return 'acc';
  if (s === 'rate_limited' || s === 'timeout' || s === 'model_unavailable') return 'warn';
  if (s === 'unconfigured' || s === 'disabled') return 'fg3';
  return 'err';
}

export type StatusAction =
  | 'focusKey'
  | 'getKey'
  | 'retry'
  | 'similarModels'
  | 'waitRetry'
  | 'proxyHint'
  | 'increaseTimeout'
  | 'reduceContext'
  | 'enableAi'
  | 'connect'
  | 'ollamaHints';

/** Поведение UI для каждого ConnStatus (AI_CONNECTION_SPEC §8). Поле — для перехода «Исправить». */
export function statusActions(s: ConnStatus | string, provider?: AiProviderX): { actions: StatusAction[]; field?: string } {
  switch (s) {
    case 'invalid_key':
      return { actions: ['focusKey', 'getKey'], field: 'api_key' };
    case 'unreachable':
      return { actions: provider === 'ollama' ? ['ollamaHints', 'retry'] : ['retry'], field: 'base_url' };
    case 'model_unavailable':
      return { actions: ['similarModels'], field: 'default_model' };
    case 'rate_limited':
      return { actions: ['waitRetry'] };
    case 'network_error':
      return { actions: ['retry', 'proxyHint'], field: 'base_url' };
    case 'timeout':
      return { actions: ['increaseTimeout', 'reduceContext'], field: 'timeout_sec' };
    case 'disabled':
      return { actions: ['enableAi'] };
    case 'unconfigured':
      return { actions: ['connect'], field: 'api_key' };
    case 'provider_error':
      return { actions: ['retry'] };
    default:
      return { actions: [] };
  }
}

/** Секунды ожидания для 429: из подробностей проверки («Retry-After: 30», «через 30 с»), иначе null. */
export function retryAfterFrom(detail?: string | null): number | null {
  if (!detail) return null;
  const m = /(?:retry[- ]after[^0-9]*|через\s*)(\d{1,5})/i.exec(detail);
  return m ? Number(m[1]) : null;
}

export function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** $0.0043; совсем малые суммы — «<$0.0001». */
export function formatUsd(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (v === 0) return '$0';
  if (v < 0.0001) return '<$0.0001';
  return `$${v.toFixed(4)}`;
}

export function formatTokens(n: number, locale = 'ru'): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU').format(n);
}

/** Куда уходят данные (честно: запросы к провайдеру выполняет backend BlockCode). */
export function destinationOf(kind: ConnectionKind, baseUrl: string): string {
  try {
    const u = new URL(baseUrl);
    return kind === 'custom_server' ? u.origin + u.pathname.replace(/\/$/, '') : u.host;
  } catch {
    return baseUrl || '—';
  }
}
