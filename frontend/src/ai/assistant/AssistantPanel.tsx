/**
 * Правая панель AI (registerDockPanel): диалог, контекст, оценка токенов/стоимости, стоп, согласие и резерв,
 * история changesets. Без профиля AI-элементы скрыты — только CTA «Подключить».
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eraser, Plug, Send, Sparkles, Square } from 'lucide-react';
import { Button, EmptyState, IconButton, SegmentedControl, TextArea, useLayer } from '../../ds';
import { api } from '../../api/api';
import { qk, useAiPolicy, useAiStatus } from '../../api/hooks';
import type { ProjectAiPolicy } from '../../api/types';
import type { DockPanelProps } from '../../shell/dockRegistry';
import { useProjectStore } from '../../state/project';
import { toast } from '../../state/notifications';
import { useAiT } from '../i18n';
import { aiApi, type ContextPreviewX } from '../aiApi';
import { useProfilesX } from '../queries';
import { useAiUi } from '../store';
import { statusTone } from '../connection/model';
import { ChangesetHistory } from '../changeset/ChangesetHistory';
import { buildContext, useChatStore, type ProjectChat } from './chatStore';
import { historyFor, isStreaming, sendChat, stopChat } from './chatEngine';
import { ContextChips, ContextPicker } from './ContextChips';
import { TokenCostMeter } from './TokenCostMeter';
import { Message } from './Message';
import { ExternalConsentDialog, FallbackConsentDialog, type FallbackChoice } from './ConsentDialogs';

const EMPTY_CHAT: ProjectChat = { messages: [], context: [], autoFileDismissed: null, pending: null };

export function AssistantPanel({ pid }: DockPanelProps) {
  const tr = useAiT();
  const status = useAiStatus();
  const profiles = useProfilesX();
  const openAicm = useAiUi((s) => s.openAicm);
  const st = status.data;
  const hasProfile = !!st?.profile || (profiles.data?.length ?? 0) > 0;

  if (status.isLoading) return <div className="ai-panel ai-pad ai-small ai-muted">{tr('common.loading')}</div>;
  if (!st || !hasProfile) {
    return (
      <div className="ai-panel" data-testid="ai-panel-cta">
        <EmptyState
          icon={Sparkles}
          title={status.error ? tr('panel.statusUnknown') : tr('panel.noProfile')}
          description={tr('panel.noProfileDesc')}
          actions={
            <div className="ai-col">
              <Button variant="ai" icon={Plug} onClick={() => openAicm({ newProvider: 'openrouter' })} data-testid="panel-connect">
                {tr('panel.connect')}
              </Button>
              <Button onClick={() => openAicm({ newProvider: 'ollama' })}>{tr('cta.ollama')}</Button>
            </div>
          }
        />
      </div>
    );
  }
  if (!st.enabled) {
    return (
      <div className="ai-panel" data-testid="ai-panel-disabled">
        <EmptyState
          title={tr('status.title.disabled')}
          description={tr('panel.disabledDesc')}
          actions={<Button onClick={() => openAicm()}>{tr('panel.connections')}</Button>}
        />
      </div>
    );
  }
  return <ChatView pid={pid} />;
}

function ChatView({ pid }: { pid: string }) {
  const tr = useAiT();
  const qc = useQueryClient();
  const status = useAiStatus().data;
  const profiles = useProfilesX().data ?? [];
  const policyQ = useAiPolicy(pid);
  const openAicm = useAiUi((s) => s.openAicm);
  const fallbackUi = useAiUi((s) => s.fallback);
  const chat = useChatStore((s) => s.chats[pid] ?? EMPTY_CHAT);
  const askQueue = useChatStore((s) => s.askQueue);
  const activeFile = useProjectStore((s) => s.activeFile);
  const projectName = useProjectStore((s) => s.projectName) ?? pid;
  const [view, setView] = useState<'chat' | 'changesets'>('chat');
  // Черновик хранится в сторе проекта, а не в состоянии компонента: при сужении окна панель перестраивается.
  const draft = useChatStore((s) => s.chats[pid]?.draft ?? '');
  const setDraft = useCallback((v: string) => useChatStore.getState().patch(pid, { draft: v }), [pid]);
  const [preview, setPreview] = useState<ContextPreviewX | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [, force] = useState(0);
  const threadRef = useRef<HTMLDivElement>(null);
  const streaming = chat.messages.some((m) => m.status === 'streaming') || isStreaming(pid);
  const profile = status?.profile ?? null;

  // Текущий файл — автоматический чип (пока пользователь его не убрал).
  useEffect(() => {
    const store = useChatStore.getState();
    const c = store.get(pid);
    const autos = c.context.filter((x) => x.kind === 'file' && x.auto);
    if (activeFile && c.autoFileDismissed !== activeFile && !autos.some((x) => x.kind === 'file' && x.path === activeFile)) {
      store.patch(pid, { context: [...c.context.filter((x) => !(x.kind === 'file' && x.auto)), { kind: 'file', path: activeFile, auto: true }] });
    }
  }, [activeFile, pid]);

  // Вопрос из палитры (askAi).
  useEffect(() => {
    if (!askQueue) return;
    useChatStore.getState().setAsk(null);
    if (askQueue.entityId) useChatStore.getState().addContext(pid, { kind: 'entity', id: askQueue.entityId });
    setView('chat');
    void sendChat(pid, askQueue.question);
  }, [askQueue, pid]);

  // Предпросмотр контекста: токены и стоимость до отправки.
  const ctxJson = JSON.stringify(buildContext(chat.context));
  useEffect(() => {
    const ctrl = new AbortController();
    setPreviewLoading(true);
    const id = setTimeout(() => {
      const messages = [...historyFor(useChatStore.getState().get(pid).messages), { role: 'user' as const, content: draft }];
      aiApi
        .contextPreview(pid, { feature: 'assistant_chat', messages, context: JSON.parse(ctxJson) }, ctrl.signal)
        .then((p) => {
          setPreview(p);
          setPreviewError(null);
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return;
          setPreview(null);
          setPreviewError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => !ctrl.signal.aborted && setPreviewLoading(false));
    }, 400);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [pid, draft, ctxJson, chat.messages.length, profile?.id, profile?.default_model]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.messages]);

  const stop = () => void stopChat(pid).then(() => force((x) => x + 1));
  useLayer(streaming, stop);

  const send = () => {
    const text = draft.trim();
    if (!text || streaming) return;
    setDraft('');
    void sendChat(pid, text).then(() => force((x) => x + 1));
  };

  const savePolicy = async (patch: Partial<ProjectAiPolicy>) => {
    const current = policyQ.data ?? (await api.aiPolicy(pid));
    const next = await api.putAiPolicy(pid, { ...current, ...patch });
    qc.setQueryData(qk.aiPolicy(pid), next);
  };

  const allowExternal = async () => {
    const p = chat.pending;
    if (!p) return;
    setConsentBusy(true);
    try {
      await savePolicy({ external_consent_given: true });
      useChatStore.getState().patch(pid, { pending: null });
      void sendChat(pid, p.text, { resend: true });
    } catch (e) {
      toast.err(tr('consent.failed'), { message: e instanceof Error ? e.message : String(e) });
    } finally {
      setConsentBusy(false);
    }
  };

  const chooseFallback = async (c: FallbackChoice) => {
    const p = chat.pending;
    if (!p || p.type !== 'fallback') return;
    try {
      if (c.remember) await savePolicy({ fallback: 'allow' });
    } catch (e) {
      toast.err(tr('consent.failed'), { message: e instanceof Error ? e.message : String(e) });
    }
    useChatStore.getState().patch(pid, { pending: null });
    if (c.action === 'send') void sendChat(pid, p.text, { resend: true, fallbackConsent: p.data.profile_id });
    else if (c.action === 'local') void sendChat(pid, p.text, { resend: true, profileId: c.localProfileId });
    else void sendChat(pid, p.text, { resend: true });
  };

  const limit = profile?.params.context_limit ?? null;

  return (
    <div className="ai-panel" data-testid="ai-panel">
      <div className="ai-panel__head">
        <button type="button" className="ai-modelpick" onClick={() => openAicm({ profileId: profile?.id })} title={tr('panel.connections')} data-testid="panel-model">
          <span className={`bc-dot bc-dot--${statusTone(status?.status ?? 'unconfigured')}`} aria-hidden="true" />
          <span className="bc-ellipsis">
            {profile ? `${profile.name} · ${profile.default_model || '—'}` : tr('panel.noActive')}
          </span>
        </button>
        <Button size="sm" variant="ghost" icon={Plug} onClick={() => openAicm({ profileId: profile?.id })} data-testid="panel-connections">
          {tr('panel.connections')}
        </Button>
      </div>
      {fallbackUi && <p className="ai-small ai-warn ai-pad">{tr('panel.onFallback', { name: fallbackUi.profileName })}</p>}
      <div className="ai-panel__tabs">
        <SegmentedControl<'chat' | 'changesets'>
          label={tr('panel.view')}
          value={view}
          onChange={setView}
          options={[
            { value: 'chat', label: tr('panel.chat') },
            { value: 'changesets', label: tr('panel.changesets') },
          ]}
        />
        {view === 'chat' && chat.messages.length > 0 && (
          <IconButton icon={Eraser} size="sm" label={tr('panel.clear')} onClick={() => useChatStore.getState().clear(pid)} disabled={streaming} data-testid="chat-clear" />
        )}
      </div>

      {view === 'changesets' ? (
        <ChangesetHistory pid={pid} />
      ) : (
        <>
          <div className="ai-thread" ref={threadRef} aria-live="polite" data-testid="chat-thread">
            {chat.messages.length === 0 ? (
              <p className="ai-small ai-muted ai-pad">{tr('panel.empty')}</p>
            ) : (
              chat.messages.map((m) => <Message key={m.id} m={m} pid={pid} />)
            )}
          </div>
          <div className="ai-composer">
            <ContextChips pid={pid} items={chat.context} preview={preview} />
            <ContextPicker pid={pid} />
            <TextArea
              aria-label={tr('panel.input')}
              placeholder={tr('panel.placeholder')}
              value={draft}
              rows={3}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  send();
                }
              }}
              data-testid="chat-input"
            />
            <div className="ai-row ai-row--between">
              <TokenCostMeter preview={preview} loading={previewLoading} limit={limit} error={previewError} />
              {streaming ? (
                <Button icon={Square} onClick={stop} data-testid="chat-stop">
                  {tr('panel.stop')}
                </Button>
              ) : (
                <Button variant="ai" icon={Send} onClick={send} disabled={!draft.trim()} data-testid="chat-send">
                  {tr('panel.send')}
                </Button>
              )}
            </div>
            <p className="ai-small ai-muted">{tr('panel.reviewNote')}</p>
          </div>
        </>
      )}

      {chat.pending?.type === 'consent' && (
        <ExternalConsentDialog
          data={chat.pending.data}
          projectName={projectName}
          pid={pid}
          busy={consentBusy}
          onAllow={() => void allowExternal()}
          onCancel={() => useChatStore.getState().patch(pid, { pending: null })}
        />
      )}
      {chat.pending?.type === 'fallback' && (
        <FallbackConsentDialog data={chat.pending.data} profiles={profiles} onChoose={(c) => void chooseFallback(c)} onCancel={() => useChatStore.getState().patch(pid, { pending: null })} />
      )}
    </div>
  );
}
