/**
 * Состояние AI-диалога на телефоне (SSE /projects/{pid}/ai/chat). Редьюсер чистый: события
 * потока → сообщения, мета модели, требования согласия/резерва, предложения изменений.
 * Ответ модели никогда не имитируется: без AI — честное состояние ошибки.
 */
import type { ChatStreamEvent, ConnectionKind } from '../../api/types';

export interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model?: string;
  profile?: string;
  kind?: ConnectionKind;
  /** Ответ остановлен пользователем. */
  stopped?: boolean;
  proposals?: { path: string; content: string }[];
  fallbackFrom?: string | null;
}

/** Данные consent_required / fallback_required (передача контекста). */
export interface ConsentInfo {
  type: 'consent' | 'fallback';
  destination: string;
  profileId: string | null;
  profileName: string;
  kind: ConnectionKind | null;
  model: string;
  items: { type: string; ref: string; tokens: number }[];
  inputTokens: number;
  cost: number | null;
  /** Пояснение к оценке («оценка недоступна», «без оплаты провайдеру»). */
  costNote: string | null;
  reason: string | null;
  retryAfter: number | null;
  sameService: boolean;
  message: string;
}

export interface ChatState {
  messages: ChatMsg[];
  streaming: boolean;
  requestId: string | null;
  error: { status: string; message: string } | null;
  consent: ConsentInfo | null;
}

export const initialChat: ChatState = { messages: [], streaming: false, requestId: null, error: null, consent: null };

export type ChatAction =
  | { type: 'send'; id: string; text: string }
  | { type: 'event'; event: ChatStreamEvent }
  | { type: 'stopped' }
  | { type: 'finished' }
  | { type: 'failed'; message: string }
  | { type: 'retry' }
  | { type: 'clearConsent' }
  | { type: 'reset' };

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function toConsent(type: 'consent' | 'fallback', d: Record<string, unknown>): ConsentInfo {
  const items = Array.isArray(d.items) ? (d.items as { type: string; ref: string; tokens: number }[]) : [];
  return {
    type,
    destination: str(d.destination),
    profileId: typeof d.profile_id === 'string' ? d.profile_id : typeof d.profile === 'string' ? d.profile : null,
    profileName: str(d.profile_name, str(d.profile)),
    kind: (typeof d.kind === 'string' ? d.kind : null) as ConnectionKind | null,
    model: str(d.model),
    items,
    inputTokens: num(d.input_tokens) ?? items.reduce((s, i) => s + (i.tokens || 0), 0),
    cost: num(d.cost) ?? (d.cost && typeof d.cost === 'object' ? num((d.cost as Record<string, unknown>).cost_usd) : null),
    costNote: d.cost && typeof d.cost === 'object' && typeof (d.cost as Record<string, unknown>).note === 'string' ? ((d.cost as Record<string, unknown>).note as string) : null,
    reason: typeof d.reason === 'string' ? d.reason : null,
    retryAfter: num(d.retry_after),
    sameService: d.same_service === true,
    message: str(d.message),
  };
}

function lastAssistant(messages: ChatMsg[]): ChatMsg | null {
  const m = messages[messages.length - 1];
  return m && m.role === 'assistant' ? m : null;
}

function patchLast(messages: ChatMsg[], patch: (m: ChatMsg) => ChatMsg): ChatMsg[] {
  const last = lastAssistant(messages);
  if (!last) return messages;
  return [...messages.slice(0, -1), patch(last)];
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'send':
      return {
        ...state,
        messages: [...state.messages, { id: action.id, role: 'user', text: action.text }],
        streaming: true,
        error: null,
        consent: null,
        requestId: null,
      };
    case 'event': {
      const e = action.event;
      if (e.event === 'meta') {
        const d = e.data as Record<string, unknown>;
        const msg: ChatMsg = {
          id: `a-${str(d.request_id)}-${state.messages.length}`,
          role: 'assistant',
          text: '',
          model: str(d.model),
          profile: str(d.profile_name, str(d.profile)),
          kind: d.kind as ConnectionKind,
          fallbackFrom: typeof d.fallback_from === 'string' ? d.fallback_from : null,
        };
        // Резерв после ошибки основного профиля начинает новый ответ только если прежний пуст.
        const last = lastAssistant(state.messages);
        const messages = last && !last.text ? [...state.messages.slice(0, -1), msg] : [...state.messages, msg];
        return { ...state, requestId: str(d.request_id) || state.requestId, messages };
      }
      if (e.event === 'delta') {
        return { ...state, messages: patchLast(state.messages, (m) => ({ ...m, text: m.text + e.data.text })) };
      }
      if (e.event === 'done') {
        return {
          ...state,
          streaming: false,
          messages: patchLast(state.messages, (m) => ({ ...m, text: e.data.text || m.text, proposals: e.data.proposals ?? [] })),
        };
      }
      if (e.event === 'consent_required') {
        return { ...state, streaming: false, consent: toConsent('consent', e.data) };
      }
      if (e.event === 'fallback_required') {
        return { ...state, streaming: false, consent: toConsent('fallback', e.data) };
      }
      if (e.event === 'error') {
        const status = String(e.data.status);
        if (status === 'cancelled') {
          return { ...state, streaming: false, messages: patchLast(state.messages, (m) => ({ ...m, stopped: true })) };
        }
        return { ...state, streaming: false, error: { status, message: e.data.message } };
      }
      return state;
    }
    case 'stopped':
      return { ...state, streaming: false, messages: patchLast(state.messages, (m) => ({ ...m, stopped: true })) };
    case 'finished':
      return { ...state, streaming: false };
    case 'failed':
      return { ...state, streaming: false, error: { status: 'network_error', message: action.message } };
    case 'retry':
      return { ...state, streaming: true, error: null, consent: null, requestId: null };
    case 'clearConsent':
      return { ...state, consent: null };
    case 'reset':
      return initialChat;
    default:
      return state;
  }
}

/** Последнее сообщение пользователя (для повтора после согласия). */
export function lastUserText(state: ChatState): string | null {
  for (let i = state.messages.length - 1; i >= 0; i--) if (state.messages[i].role === 'user') return state.messages[i].text;
  return null;
}
