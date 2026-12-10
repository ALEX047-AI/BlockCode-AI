/**
 * Тонкая надстройка над типизированным клиентом api для AI-модуля:
 * поля, которые backend уже отдаёт, но которых нет в общих типах (is_test, warnings, profile_name…),
 * отмена проверки подключения через AbortSignal и client-side request_id чата.
 *
 * Ключ API проходит через этот модуль только в setKey() и никуда не сохраняется.
 */
import { api } from '../api/api';
import { http } from '../api/http';
import { streamSse } from '../api/sse';
import type {
  AiParams,
  AiProfile,
  AiProfileInput,
  AiProvider,
  ChatMessage,
  ConnectionKind,
  ConnectionTestResult,
  ConnStatus,
  EstimateResult,
  FeatureId,
  ModelInfo,
  ProviderInfo,
} from '../api/types';

/** Backend дополнительно поддерживает тестовый провайдер `test` (эхо, только для автотестов). */
export type AiProviderX = AiProvider | 'test';

export interface AiProfileX extends Omit<AiProfile, 'provider'> {
  provider: AiProviderX;
  is_test?: boolean;
  warnings?: string[];
}

export interface ProviderInfoX extends Omit<ProviderInfo, 'provider'> {
  provider: AiProviderX;
  is_test?: boolean;
}

export type KeyStorageX = 'session' | 'server_secret' | 'browser_encrypted';

/** Вход профиля без ключа: ключ отправляется отдельно (PUT /key). */
export interface ProfileInputX extends Omit<AiProfileInput, 'provider' | 'key_storage'> {
  provider: AiProviderX;
  key_storage: KeyStorageX;
}

export interface LogEntryX {
  id?: number | null;
  at: string;
  profile_id?: string | null;
  provider?: string | null;
  operation: string;
  status: string;
  latency_ms?: number | null;
  detail?: string | null;
}

export interface ContextItem {
  type: string;
  ref: string;
  tokens: number;
}
export interface ExcludedItem {
  ref: string;
  reason: string;
}

export interface ContextPreviewX {
  profile: string;
  profile_name?: string;
  model: string;
  kind: ConnectionKind;
  destination: string;
  items: ContextItem[];
  excluded: ExcludedItem[];
  input_tokens: number;
  max_tokens?: number;
  tokens_note?: string;
  cost: EstimateResult | number | null;
  consent_required?: boolean;
}

export interface ChatContextX {
  files?: string[];
  selection?: { path: string; start_line: number; end_line: number };
  entity_id?: string;
  include_graph?: boolean;
  include_diagnostics?: boolean;
  run_id?: string;
}

export interface ChatRequestX {
  feature: FeatureId;
  messages: ChatMessage[];
  context: ChatContextX;
  fallback_consent?: string;
  profile_id?: string;
  model?: string;
  request_id?: string;
}

export interface MetaEvent {
  request_id: string;
  profile: string;
  profile_name?: string;
  model: string;
  kind: ConnectionKind;
  fallback_from?: string | null;
}
export interface DoneEvent {
  request_id?: string;
  text: string;
  usage?: { input_tokens?: number | null; output_tokens?: number | null } | null;
  proposals: { path: string; content: string }[];
  profile?: string;
  model?: string;
  excluded?: ExcludedItem[];
}
export interface ErrorEvent {
  status: ConnStatus | 'cancelled' | number;
  message: string;
  retry_after?: number | null;
  partial_text?: string;
  request_id?: string;
}
/** Общая часть consent_required и fallback_required — то, что уйдёт провайдеру. */
export interface TransferEvent extends ContextPreviewX {
  message?: string;
  request_id?: string;
  /** только fallback_required */
  reason?: ConnStatus;
  retry_after?: number | null;
  from_profile?: string;
  profile_id?: string;
  same_service?: boolean;
  notice?: boolean;
}

export type ChatEventX =
  | { event: 'meta'; data: MetaEvent }
  | { event: 'delta'; data: { text: string } }
  | { event: 'consent_required'; data: TransferEvent }
  | { event: 'fallback_required'; data: TransferEvent }
  | { event: 'done'; data: DoneEvent }
  | { event: 'error'; data: ErrorEvent };

export interface ModelListX {
  models: ModelInfo[];
  state: 'ok' | 'partial';
  fetched_at: string;
  cached: boolean;
}

export type Sig = AbortSignal | undefined;

const enc = encodeURIComponent;

/** Случайный идентификатор запроса чата (формат backend: req_[A-Za-z0-9]{6,32}). */
export function newRequestId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return 'req_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const aiApi = {
  providers: (signal?: Sig) => api.aiProviders(signal) as Promise<ProviderInfoX[]>,
  profiles: (signal?: Sig) => api.aiProfiles(signal) as Promise<AiProfileX[]>,
  createProfile: (input: ProfileInputX) => api.createAiProfile(input as unknown as AiProfileInput) as Promise<AiProfileX>,
  updateProfile: (id: string, input: ProfileInputX) =>
    api.updateAiProfile(id, input as unknown as AiProfileInput) as Promise<AiProfileX>,
  deleteProfile: (id: string) => api.deleteAiProfile(id),
  duplicateProfile: (id: string) => api.duplicateAiProfile(id) as Promise<AiProfileX>,
  activateProfile: (id: string) => api.activateAiProfile(id) as Promise<AiProfileX>,
  /** Единственное место, где ключ уходит из браузера. Значение не сохраняется и не логируется. */
  setKey: (id: string, apiKey: string, storage: KeyStorageX) =>
    http<AiProfileX>('PUT', `/ai/profiles/${enc(id)}/key`, { body: { api_key: apiKey, storage } }),
  deleteKey: (id: string) => api.deleteAiKey(id) as Promise<AiProfileX>,
  models: (id: string, refresh = false, signal?: Sig) => api.aiModels(id, refresh, signal) as Promise<ModelListX>,
  test: (id: string, body: { model?: string; include_generation: boolean }, signal?: Sig) =>
    http<ConnectionTestResult>('POST', `/ai/profiles/${enc(id)}/test`, { body, signal, timeoutMs: 60_000 }),
  logs: (signal?: Sig) => http<LogEntryX[]>('GET', '/ai/logs', { signal, query: { limit: 200 } }),
  contextPreview: (pid: string, req: ChatRequestX, signal?: Sig) =>
    http<ContextPreviewX>('POST', `/projects/${enc(pid)}/ai/context-preview`, { body: req, signal }),
  chat: (pid: string, req: ChatRequestX, onEvent: (e: ChatEventX) => void, signal?: Sig) =>
    streamSse<ChatEventX>(`/projects/${enc(pid)}/ai/chat`, { body: req, onEvent, signal }),
};

/** Параметры по умолчанию (как у backend AiParams). */
export const DEFAULT_PARAMS: AiParams = {
  temperature: 0.2,
  top_p: 1,
  max_tokens: 4096,
  timeout_sec: 60,
  retries: 2,
  parallel: 1,
  stream: true,
  context_limit: 32_000,
};

/** Стоимость из превью: backend отдаёт объект EstimateResult (старые версии — число). */
export function previewCost(p: Pick<ContextPreviewX, 'cost' | 'input_tokens' | 'max_tokens' | 'kind'>): EstimateResult {
  if (p.cost && typeof p.cost === 'object') return p.cost;
  return {
    input_tokens: p.input_tokens,
    max_tokens: p.max_tokens ?? 0,
    cost_usd: typeof p.cost === 'number' ? p.cost : p.kind === 'local' ? 0 : null,
    note: p.kind === 'local' ? 'без оплаты провайдеру' : typeof p.cost === 'number' ? '' : 'оценка недоступна',
  };
}
