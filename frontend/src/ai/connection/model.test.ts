/** Логика AICM: тип подключения, форма по провайдерам, модели, параметры, назначения, статусы. */
import type { ConnStatus, ModelInfo } from '../../api/types';
import { MODELS, PROVIDERS, OR, OL } from '../testing';
import {
  baseUrlError,
  computeKind,
  effectiveAssignment,
  filterModels,
  formatContext,
  formatPricing,
  formatUsd,
  formsEqual,
  formToInput,
  fromRows,
  insecureHttp,
  keyHidden,
  newDraft,
  parseHeaders,
  profileToForm,
  retryAfterFrom,
  similarModels,
  statusActions,
  switchProvider,
  toRows,
  validateForm,
  validateParams,
} from './model';

const models = MODELS.models as ModelInfo[];
const ctx = { apiKeyEntered: false, hasStoredKey: false, keyRequired: true, passwordEntered: false };

describe('тип подключения', () => {
  it('loopback — всегда локальное, даже у OpenAI-compatible; внешние провайдеры — external', () => {
    expect(computeKind('openai_compatible', 'http://127.0.0.1:8000/v1')).toBe('local');
    expect(computeKind('ollama', 'http://localhost:11434')).toBe('local');
    expect(computeKind('custom', 'http://[::1]:9000')).toBe('local');
    expect(computeKind('openrouter', 'https://openrouter.ai/api/v1')).toBe('external');
    expect(computeKind('ollama', 'http://gpu.lan:11434')).toBe('custom_server');
    expect(computeKind('openai_compatible', 'https://llm.corp.example/v1')).toBe('custom_server');
  });

  it('http без TLS у своего сервера — предупреждение; у локального — нет', () => {
    expect(insecureHttp('custom_server', 'http://llm.corp/v1')).toBe(true);
    expect(insecureHttp('custom_server', 'https://llm.corp/v1')).toBe(false);
    expect(insecureHttp('local', 'http://localhost:11434')).toBe(false);
  });

  it('Base URL проверяется как в netpolicy backend', () => {
    expect(baseUrlError('')).toBe('required');
    expect(baseUrlError('ftp://x')).toBe('scheme');
    expect(baseUrlError('https://u:p@x.org')).toBe('credentials');
    expect(baseUrlError('https://x.org/v1?a=1')).toBe('query');
    expect(baseUrlError('https://x.org/v1')).toBeNull();
  });
});

describe('форма по провайдерам', () => {
  it('Ollama: адрес по умолчанию localhost:11434, ключ скрыт и не требуется', () => {
    const f = newDraft('ollama', PROVIDERS);
    expect(f.base_url).toBe('http://localhost:11434');
    expect(f.kind).toBe('local');
    expect(keyHidden('ollama')).toBe(true);
    expect(validateForm(f, { ...ctx, keyRequired: false })).toEqual({});
  });

  it('OpenRouter без ключа — ошибка поля ключа; с сохранённым ключом — нет', () => {
    const f = newDraft('openrouter', PROVIDERS);
    expect(f.base_url).toBe('https://openrouter.ai/api/v1');
    expect(validateForm(f, ctx).api_key).toBe('required');
    expect(validateForm(f, { ...ctx, hasStoredKey: true }).api_key).toBeUndefined();
  });

  it('browser_encrypted требует пароль, если введён ключ', () => {
    const f = { ...newDraft('openrouter', PROVIDERS), key_storage: 'browser_encrypted' as const };
    expect(validateForm(f, { ...ctx, apiKeyEntered: true }).key_password).toBe('required');
    expect(validateForm(f, { ...ctx, apiKeyEntered: true, passwordEntered: true }).key_password).toBeUndefined();
  });

  it('смена провайдера подставляет его адрес, но сохраняет пользовательский', () => {
    const f = newDraft('openrouter', PROVIDERS);
    expect(switchProvider(f, 'mistral', PROVIDERS).base_url).toBe('https://api.mistral.ai/v1');
    const custom = { ...newDraft('openai_compatible', PROVIDERS), base_url: 'https://llm.corp/v1' };
    expect(switchProvider(custom, 'custom', PROVIDERS).base_url).toBe('https://llm.corp/v1');
    expect(switchProvider(f, 'custom', PROVIDERS).custom?.request_format).toBe('openai_chat');
  });

  it('вход профиля не содержит ключа; форма профиля сравнивается без учёта kind', () => {
    const f = profileToForm(OR);
    const input = formToInput(f) as unknown as Record<string, unknown>;
    expect('api_key' in input).toBe(false);
    expect(formsEqual(f, profileToForm(OR))).toBe(true);
    expect(formsEqual(f, { ...f, name: 'Другое' })).toBe(false);
  });

  it('доп. заголовки Custom: разбор и запрет Authorization/Host', () => {
    expect(parseHeaders('X-Team: blockcode; X-Region: eu')).toEqual({ headers: { 'X-Team': 'blockcode', 'X-Region': 'eu' }, error: null });
    expect(parseHeaders('Authorization: x').error).toBe('forbidden');
    expect(parseHeaders('broken').error).toBe('format');
  });
});

describe('модели', () => {
  it('поиск и фильтры код / tools / ≥32K', () => {
    const f = { query: '', code: false, tools: false, ctx32k: false };
    expect(filterModels(models, { ...f, query: 'deepseek' }).map((m) => m.id)).toEqual(['deepseek/deepseek-chat-v3']);
    expect(filterModels(models, { ...f, code: true }).map((m) => m.id)).toEqual(['mistralai/codestral-2508', 'qwen/qwen-2.5-coder-32b']);
    expect(filterModels(models, { ...f, tools: true })).toHaveLength(2);
    expect(filterModels(models, { ...f, ctx32k: true }).map((m) => m.id)).not.toContain('tiny/small-8k');
  });

  it('«—» при отсутствии данных, форматы контекста и цены', () => {
    expect(formatContext(256000)).toBe('256K');
    expect(formatContext(undefined)).toBe('—');
    expect(formatPricing(undefined)).toBe('—');
    expect(formatPricing({ in_per_1m: 0.3, out_per_1m: 0.9 })).toBe('$0.30 / $0.90');
  });

  it('похожие модели для 404', () => {
    expect(similarModels('qwen/qwen-2.5-coder-7b', models)[0].id).toBe('qwen/qwen-2.5-coder-32b');
  });
});

describe('параметры и назначения', () => {
  it('max_tokens и лимит контекста проверяются по контексту модели', () => {
    const p = { ...profileToForm(OR).params, max_tokens: 9000, context_limit: 32000 };
    const e = validateParams(p, 8192);
    expect(e.max_tokens?.key).toBe('overModel');
    expect(e.context_limit?.key).toBe('overModel');
    expect(validateParams({ ...p, max_tokens: 40000, context_limit: 32000 }, 256000).max_tokens?.key).toBe('overLimit');
    expect(validateParams({ ...p, max_tokens: 4096 }, 256000)).toEqual({});
  });

  it('назначение: наследование профиля/модели/t° и переопределение', () => {
    const rows = toRows([{ feature: 'map_questions', profile_id: 'aip_ol', model: 'llama3.1:8b', params_override: { temperature: 0.4 } }]);
    expect(rows).toHaveLength(7);
    const chat = effectiveAssignment(rows[0], [OR, OL], 'aip_or');
    expect(chat).toMatchObject({ inheritedProfile: true, model: 'mistralai/codestral-2508', inheritedModel: true, temperature: 0.2 });
    const map = effectiveAssignment(rows.find((r) => r.feature === 'map_questions')!, [OR, OL], 'aip_or');
    expect(map).toMatchObject({ inheritedProfile: false, model: 'llama3.1:8b', temperature: 0.4 });
    rows[0] = { ...rows[0], profile_id: 'aip_or', temperature: 0.1 };
    expect(fromRows(rows)).toEqual([
      { feature: 'assistant_chat', profile_id: 'aip_or', params_override: { temperature: 0.1 } },
      { feature: 'map_questions', profile_id: 'aip_ol', model: 'llama3.1:8b', params_override: { temperature: 0.4 } },
    ]);
  });
});

describe('ConnStatus → поведение UI', () => {
  it.each<[ConnStatus, string[], string | undefined]>([
    ['invalid_key', ['focusKey', 'getKey'], 'api_key'],
    ['unreachable', ['ollamaHints', 'retry'], 'base_url'],
    ['model_unavailable', ['similarModels'], 'default_model'],
    ['rate_limited', ['waitRetry'], undefined],
    ['network_error', ['retry', 'proxyHint'], 'base_url'],
    ['timeout', ['increaseTimeout', 'reduceContext'], 'timeout_sec'],
    ['disabled', ['enableAi'], undefined],
    ['unconfigured', ['connect'], 'api_key'],
    ['provider_error', ['retry'], undefined],
    ['ok', [], undefined],
  ])('%s', (s, actions, field) => {
    const r = statusActions(s, 'ollama');
    expect(r.actions).toEqual(actions);
    expect(r.field).toBe(field);
  });

  it('Retry-After и формат стоимости', () => {
    expect(retryAfterFrom('429 Retry-After: 30')).toBe(30);
    expect(retryAfterFrom('лимит, повтор через 45 с')).toBe(45);
    expect(retryAfterFrom('нет данных')).toBeNull();
    expect(formatUsd(0.0043)).toBe('$0.0043');
    expect(formatUsd(null)).toBe('—');
  });
});
