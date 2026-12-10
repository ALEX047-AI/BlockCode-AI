/**
 * Сценарий AI-чата вне React: отправка (SSE), стоп (Esc → abort + POST /ai/requests/{id}/cancel),
 * согласие на внешнюю передачу и резерв, создание changeset из предложений (только ревью — без применения).
 */
import { api } from '../../api/api';
import { ApiError } from '../../api/errors';
import { i18n } from '../../i18n';
import { registerAiI18n } from '../i18n';
import { aiApi, newRequestId, type ChatEventX, type ChatRequestX, type DoneEvent } from '../aiApi';
import { aiErrorToast } from '../notify';
import { useAiUi } from '../store';
import { buildContext, msgId, useChatStore, type ChatMsg } from './chatStore';

interface Running {
  ctrl: AbortController;
  requestId: string;
  msgId: string;
  stopped: boolean;
}

const running = new Map<string, Running>();

export function isStreaming(pid: string): boolean {
  return running.has(pid);
}

const tr = (key: string, vars?: Record<string, unknown>) => {
  registerAiI18n();
  return i18n.t(`ai:${key}`, vars ?? {}) as string;
};

/** История для модели: только завершённые/остановленные ответы и вопросы, не более 20 последних. */
export function historyFor(messages: ChatMsg[]): { role: 'user' | 'assistant'; content: string }[] {
  return messages
    .filter((m) => m.text.trim() && (m.role === 'user' || m.status === 'done' || m.status === 'stopped'))
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.text }));
}

export interface SendOptions {
  /** Повтор последнего вопроса (после согласия/резерва) — без нового сообщения пользователя. */
  resend?: boolean;
  fallbackConsent?: string;
  profileId?: string;
  model?: string;
}

export async function sendChat(pid: string, text: string, opts: SendOptions = {}): Promise<void> {
  if (running.has(pid)) return;
  const store = useChatStore.getState();
  const chat = store.get(pid);
  if (!opts.resend) {
    store.addMessage(pid, { id: msgId(), role: 'user', text, at: Date.now(), status: 'done' });
  }
  const messages = historyFor(useChatStore.getState().get(pid).messages);
  const requestId = newRequestId();
  const aid = msgId();
  store.patch(pid, { pending: null });
  store.addMessage(pid, { id: aid, role: 'assistant', text: '', at: Date.now(), status: 'streaming', requestId });
  const ctrl = new AbortController();
  const run: Running = { ctrl, requestId, msgId: aid, stopped: false };
  running.set(pid, run);

  const req: ChatRequestX = {
    feature: 'assistant_chat',
    messages,
    context: buildContext(chat.context),
    request_id: requestId,
  };
  if (opts.fallbackConsent) req.fallback_consent = opts.fallbackConsent;
  if (opts.profileId) req.profile_id = opts.profileId;
  if (opts.model) req.model = opts.model;

  const upd = (p: Partial<ChatMsg> | ((m: ChatMsg) => Partial<ChatMsg>)) => useChatStore.getState().updateMessage(pid, aid, p);
  let finished = false;

  const onEvent = (ev: ChatEventX) => {
    if (finished) return;
    switch (ev.event) {
      case 'meta':
        upd({ model: ev.data.model, profileId: ev.data.profile, profileName: ev.data.profile_name, kind: ev.data.kind, fallbackFrom: ev.data.fallback_from ?? null, requestId: ev.data.request_id });
        useAiUi.getState().setFallback(ev.data.fallback_from ? { profileName: ev.data.profile_name ?? ev.data.profile, reason: '' } : null);
        break;
      case 'delta':
        if (!run.stopped) upd((m) => ({ text: m.text + ev.data.text }));
        break;
      case 'consent_required':
        finished = true;
        useChatStore.getState().removeMessage(pid, aid);
        useChatStore.getState().patch(pid, { pending: { type: 'consent', data: ev.data, text } });
        break;
      case 'fallback_required':
        finished = true;
        useChatStore.getState().removeMessage(pid, aid);
        useChatStore.getState().patch(pid, { pending: { type: 'fallback', data: ev.data, text } });
        break;
      case 'done':
        finished = true;
        if (run.stopped) break;
        upd({ text: ev.data.text, status: 'done', usage: ev.data.usage ?? null, excluded: ev.data.excluded, model: ev.data.model ?? undefined, proposals: ev.data.proposals.length });
        if (ev.data.proposals.length) void createChangesetFromDone(pid, aid, ev.data);
        break;
      case 'error': {
        finished = true;
        const st = String(ev.data.status);
        if (st === 'cancelled') {
          upd((m) => ({ status: 'stopped', text: m.text || ev.data.partial_text || '' }));
        } else {
          upd({ status: 'error', error: { status: st, message: ev.data.message } });
          const msg = useChatStore.getState().get(pid).messages.find((m) => m.id === aid);
          aiErrorToast(st, ev.data.message, msg?.profileId);
        }
        break;
      }
      default:
        break;
    }
  };

  try {
    await aiApi.chat(pid, req, onEvent, ctrl.signal);
    if (!finished) {
      // Поток закрылся без done — честно помечаем как прерванный.
      upd(() => ({ status: run.stopped ? 'stopped' : 'error', error: run.stopped ? undefined : { status: 'network_error', message: tr('chat.streamClosed') } }));
    }
  } catch (e) {
    if (run.stopped || (e instanceof ApiError && e.code === 'aborted')) {
      upd({ status: 'stopped' });
    } else {
      const message = e instanceof Error ? e.message : String(e);
      upd({ status: 'error', error: { status: e instanceof ApiError ? e.code : 'network_error', message } });
    }
  } finally {
    running.delete(pid);
  }
}

/** Стоп: частичный ответ сохраняется, changeset не создаётся. */
export async function stopChat(pid: string): Promise<void> {
  const run = running.get(pid);
  if (!run) return;
  run.stopped = true;
  useChatStore.getState().updateMessage(pid, run.msgId, { status: 'stopped' });
  run.ctrl.abort();
  try {
    await api.cancelAiRequest(run.requestId);
  } catch {
    /* запрос мог уже завершиться — это не ошибка для пользователя */
  }
}

/** Предложения из done → POST changeset (origin ai, модель). Применяется только после ревью. */
export async function createChangesetFromDone(pid: string, aid: string, done: DoneEvent): Promise<void> {
  const msg = useChatStore.getState().get(pid).messages.find((m) => m.id === aid);
  const firstLine = (useChatStore.getState().get(pid).messages.filter((m) => m.role === 'user').pop()?.text ?? '').split('\n')[0].slice(0, 80);
  try {
    const cs = await api.createChangeset(pid, {
      title: firstLine ? tr('chat.csTitle', { q: firstLine }) : tr('chat.csTitleDefault'),
      explanation: explanationFrom(done.text),
      origin: { kind: 'ai', model: done.model ?? msg?.model, profile_id: done.profile ?? msg?.profileId },
      files: done.proposals.map((p) => ({ path: p.path, new_content: p.content })),
    });
    useChatStore.getState().updateMessage(pid, aid, { changesetId: cs.id });
  } catch (e) {
    const code = e instanceof ApiError ? e.code : '';
    useChatStore.getState().updateMessage(pid, aid, {
      changesetError: code === 'no_changes' ? tr('chat.csNoChanges') : e instanceof Error ? e.message : String(e),
    });
  }
}

/** Объяснение для ревью: текст ответа без блоков кода. */
export function explanationFrom(text: string): string {
  return text.replace(/```[\s\S]*?```/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
}
