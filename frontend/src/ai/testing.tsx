/** Общие фикстуры и обёртки тестов AI-модуля (jsdom). Используются только в *.test.tsx. */
import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { jsonResponse, mockFetch, type FetchCall } from '../test-utils';
import type { AiStatus, ProjectAiPolicy } from '../api/types';
import { DEFAULT_PARAMS, type AiProfileX, type ProviderInfoX } from './aiApi';

export const FAKE_KEY = 'sk-demo-NOT-A-REAL-KEY-0000';

export const PROVIDERS: ProviderInfoX[] = [
  { provider: 'openrouter', title: 'OpenRouter', default_base_url: 'https://openrouter.ai/api/v1', kind: 'external', key_required: true, models_endpoint: '/models', docs_url: 'https://openrouter.ai/keys' },
  { provider: 'mistral', title: 'Mistral', default_base_url: 'https://api.mistral.ai/v1', kind: 'external', key_required: true, models_endpoint: '/models', docs_url: '' },
  { provider: 'openai', title: 'OpenAI', default_base_url: 'https://api.openai.com/v1', kind: 'external', key_required: true, models_endpoint: '/models', docs_url: '' },
  { provider: 'openai_compatible', title: 'OpenAI-compatible', default_base_url: '', kind: 'custom_server', key_required: false, models_endpoint: '/models', docs_url: '' },
  { provider: 'ollama', title: 'Ollama (локально)', default_base_url: 'http://localhost:11434', kind: 'local', key_required: false, models_endpoint: '/api/tags', docs_url: '' },
  { provider: 'custom', title: 'Custom Provider', default_base_url: '', kind: 'custom_server', key_required: false, models_endpoint: '/models', docs_url: '' },
];

export function profile(p: Partial<AiProfileX> & { id: string }): AiProfileX {
  return {
    name: 'Основной',
    provider: 'openrouter',
    kind: 'external',
    base_url: 'https://openrouter.ai/api/v1',
    key_storage: 'session',
    has_key: true,
    default_model: 'mistralai/codestral-2508',
    language: 'ui',
    params: { ...DEFAULT_PARAMS },
    custom: null,
    status: 'ok',
    latency_ms: 412,
    warnings: [],
    ...p,
  };
}

export const OR = profile({ id: 'aip_or' });
export const OL = profile({ id: 'aip_ol', name: 'Локально', provider: 'ollama', kind: 'local', base_url: 'http://localhost:11434', has_key: false, default_model: 'qwen2.5-coder:14b', status: 'unreachable' });

export const MODELS = {
  models: [
    { id: 'mistralai/codestral-2508', context_length: 256000, capabilities: ['chat', 'code', 'tools'], pricing: { in_per_1m: 0.3, out_per_1m: 0.9 } },
    { id: 'deepseek/deepseek-chat-v3', context_length: 128000, capabilities: ['chat', 'tools'], pricing: { in_per_1m: 0.27, out_per_1m: 1.1 } },
    { id: 'qwen/qwen-2.5-coder-32b', context_length: 32768, capabilities: ['chat'], pricing: undefined },
    { id: 'tiny/small-8k', context_length: 8192, capabilities: ['chat'] },
  ],
  state: 'partial' as const,
  fetched_at: '2026-12-10T10:00:00Z',
  cached: false,
};

export const POLICY: ProjectAiPolicy = {
  profile_id: null,
  fallback_chain: [],
  fallback: 'ask',
  never_send: ['.env', '*.key', 'secrets/'],
  external_consent_given: false,
  require_review: true,
};

export function status(p: AiProfileX | null, enabled = true): AiStatus {
  return { enabled, active_profile_id: p?.id ?? null, profile: (p as AiStatus['profile']) ?? null, status: p ? p.status : 'unconfigured' };
}

type Route = (c: FetchCall) => Response | Promise<Response>;

/** Базовые маршруты AI + переопределения. */
export function mockAi(over: Record<string, Route> = {}, opts: { profiles?: AiProfileX[]; active?: AiProfileX | null; enabled?: boolean } = {}): FetchCall[] {
  const profiles = opts.profiles ?? [OR, OL];
  const active = opts.active === undefined ? profiles[0] ?? null : opts.active;
  const base: Record<string, Route> = {
    'GET /api/v2/ai/providers': () => jsonResponse(PROVIDERS),
    'GET /api/v2/ai/status': () => jsonResponse(status(active, opts.enabled ?? true)),
    'GET /api/v2/ai/profiles': () => jsonResponse(profiles),
    'GET /api/v2/ai/assignments': () => jsonResponse([]),
    'GET /api/v2/ai/logs': () => jsonResponse([]),
    'GET /api/v2/projects/p1/ai-policy': () => jsonResponse(POLICY),
    'POST /api/v2/ai/estimate': (c) => {
      const b = c.body as { input_tokens: number; max_tokens: number };
      return jsonResponse({ input_tokens: b.input_tokens, max_tokens: b.max_tokens, cost_usd: (b.input_tokens * 0.3 + b.max_tokens * 0.9) / 1e6, note: '' });
    },
    'GET /api/v2/projects/p1/files': () => jsonResponse([{ path: 'main.py', version: 'sha256:1', size: 10, language: 'python', updated_at: '', origin: 'user' }]),
  };
  for (const p of profiles) base[`GET /api/v2/ai/profiles/${p.id}/models`] = () => jsonResponse(MODELS);
  return mockFetch({ ...base, ...over });
}

export function renderAi(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const r = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...r, qc };
}

/** Ответ SSE из списка событий; hang=true — поток не закрывается (для проверки «Стоп»). */
export function sseResponse(events: { event: string; data: unknown }[], opts: { hang?: boolean; signal?: AbortSignal } = {}): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (const e of events) ctrl.enqueue(enc.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
      if (!opts.hang) ctrl.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}
