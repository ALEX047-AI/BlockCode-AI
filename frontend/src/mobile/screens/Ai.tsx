/**
 * Mob-3 / Mob-7: AI на телефоне. Диалог (SSE /ai/chat, остановка), ревью changeset (ханки с
 * флажками, «Принять N из M» / «Отклонить»), подключения — лист (профили, активация, проверка,
 * модель, ключ, политика резерва). Передача контекста внешнему сервису и резерв — только через
 * лист подтверждения (AI_CONNECTION_SPEC §9). Без AI — честное состояние, ответ не имитируется.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Check, Plug, Plus, RefreshCw, Sparkles, Square, X } from 'lucide-react';
import {
  AiBadge,
  Banner,
  Button,
  Checkbox,
  Chip,
  ConnKindBadge,
  EmptyState,
  Input,
  SecretInput,
  SegmentedControl,
  Select,
  Sheet,
  SkeletonRows,
  StatusDot,
  Switch,
} from '../../ds';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import { qk, useAiPolicy, useAiProfiles, useAiStatus, useSaveAiPolicy } from '../../api/hooks';
import type { AiProfile, AiProfileInput, Changeset, ChatMessage, ConnStatus, ConnectionTestResult, FallbackPolicy } from '../../api/types';
import { toast } from '../../state/notifications';
import { mapi, mk, useAiModels, useAiProviders, useChangeset, useChangesets } from '../data';
import { useMt } from '../i18n';
import { chatReducer, initialChat, lastUserText, type ConsentInfo } from '../lib/chat';
import { AppBar, BottomActions, ListRow, MSheet, SectionTitle, errText } from '../ui';
import { appPathname } from '../../basePath';

/** embedded — внутри панели планшета (без кнопки «назад» у диалога). */
export default function AiScreen({ pid, embedded }: { pid: string | null; embedded?: boolean }) {
  const [params] = useSearchParams();
  const cs = params.get('cs');
  if (pid && cs) return <ChangesetReview pid={pid} cid={cs} />;
  return <ChatScreen pid={pid} embedded={embedded} />;
}

function closeAiTab(navigate: ReturnType<typeof useNavigate>, params: URLSearchParams) {
  const next = new URLSearchParams(params);
  next.delete('tab');
  next.delete('cs');
  next.delete('ctx');
  const qs = next.toString();
  navigate(`${appPathname()}${qs ? `?${qs}` : ''}`);
}

export function statusTone(s: ConnStatus | undefined): 'ok' | 'warn' | 'err' | 'fg3' {
  if (s === 'ok') return 'ok';
  if (s === 'rate_limited' || s === 'timeout' || s === 'connecting') return 'warn';
  if (s === 'unconfigured' || s === 'disabled' || !s) return 'fg3';
  return 'err';
}

/* -------------------------------------------------------------------- чат */

function ChatScreen({ pid, embedded }: { pid: string | null; embedded?: boolean }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const status = useAiStatus();
  const changesets = useChangesets(pid);
  const [state, dispatch] = useReducer(chatReducer, initialChat);
  const [text, setText] = useState('');
  const [connOpen, setConnOpen] = useState(false);
  const ctxParam = params.get('ctx');
  const fileParam = params.get('f');
  const [chips, setChips] = useState<string[]>(() => [fileParam, ctxParam].filter((x): x is string => !!x));
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const enable = useMutation({ mutationFn: () => api.aiEnable(), onSuccess: (s) => qc.setQueryData(qk.aiStatus, s) });

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [state.messages]);
  useEffect(() => () => abort.current?.abort(), []);

  const ai = status.data;
  const pending = (changesets.data ?? []).filter((c) => c.status === 'pending');
  const unavailable: string | null = !pid
    ? mt('ai.needProject')
    : status.isLoading
      ? null
      : status.error
        ? mt('ai.statusFailed')
        : !ai?.enabled
          ? mt('ai.disabled')
          : !ai.active_profile_id
            ? mt('ai.notConnected')
            : null;

  const history = (): ChatMessage[] =>
    state.messages.filter((m) => m.text).map((m) => ({ role: m.role, content: m.text }));

  const context = () => {
    const files = chips.map((c) => c.split(':')[0]).filter((c) => /\.[a-z0-9]+$/i.test(c));
    const sel = chips.map((c) => /^(.+):(\d+)$/.exec(c)).find(Boolean);
    return {
      files: files.length ? [...new Set(files)] : undefined,
      selection: sel ? { path: sel[1], start_line: Number(sel[2]), end_line: Number(sel[2]) } : undefined,
      entity_id: chips.find((c) => !c.includes('/') && !c.includes(':') && !/\.[a-z0-9]+$/i.test(c)),
    };
  };

  const stream = async (messages: ChatMessage[], extra: { fallback_consent?: string; profile_id?: string } = {}) => {
    if (!pid) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      await mapi.chat(pid, { feature: 'assistant_chat', messages, context: context(), ...extra }, (e) => dispatch({ type: 'event', event: e }), ctrl.signal);
      dispatch({ type: 'finished' });
    } catch (e) {
      if (ctrl.signal.aborted) dispatch({ type: 'stopped' });
      else dispatch({ type: 'failed', message: errText(e) });
    }
  };

  const send = () => {
    const q = text.trim();
    if (!q || state.streaming || unavailable) return;
    setText('');
    dispatch({ type: 'send', id: `u-${Date.now()}`, text: q });
    void stream([...history(), { role: 'user', content: q }]);
  };

  const stop = () => {
    const rid = state.requestId;
    abort.current?.abort();
    if (rid) void api.cancelAiRequest(rid).catch(() => undefined);
    dispatch({ type: 'stopped' });
  };

  const retry = (extra: { fallback_consent?: string; profile_id?: string } = {}) => {
    if (!lastUserText(state)) return;
    dispatch({ type: 'retry' });
    void stream(history(), extra);
  };

  const makeChangeset = useMutation({
    mutationFn: (proposals: { path: string; content: string }[]) =>
      api.createChangeset(pid as string, {
        title: mt('ai.changesetTitle', { count: proposals.length }),
        explanation: lastUserText(state) ?? '',
        origin: { kind: 'ai', model: state.messages.at(-1)?.model, profile_id: ai?.active_profile_id ?? undefined },
        files: proposals.map((p) => ({ path: p.path, new_content: p.content })),
      }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: mk.changesets(pid as string) });
      void qc.invalidateQueries({ queryKey: qk.inbox });
      const next = new URLSearchParams(params);
      next.set('cs', c.id);
      navigate(`${appPathname()}?${next.toString()}`);
    },
  });

  return (
    <div className="bc-m-screen" data-testid="m-ai">
      <AppBar
        title={mt('ai.title')}
        subtitle={ai?.profile ? `${ai.profile.name} · ${ai.profile.default_model || '—'}` : mt('ai.noProfile')}
        onBack={embedded ? undefined : () => closeAiTab(navigate, params)}
        actions={<Button size="lg" icon={Plug} onClick={() => setConnOpen(true)} data-testid="m-ai-connections">{mt('ai.connections')}</Button>}
      />
      <div className="bc-m-scroll" data-m-scroll>
        {pending.length > 0 && (
          <ListRow
            icon={Sparkles}
            title={mt('ai.pendingReview', { count: pending.length })}
            subtitle={pending[0].title}
            chevron
            onTap={() => navigate(`${appPathname()}?tab=ai&cs=${encodeURIComponent(pending[0].id)}`)}
          />
        )}
        {unavailable && (
          <EmptyState
            icon={Sparkles}
            title={unavailable}
            description={pid ? mt('ai.unavailableDesc') : undefined}
            actions={
              <div className="bc-m-sheetactions">
                {ai && !ai.enabled && <Button size="lg" variant="ai" loading={enable.isPending} onClick={() => enable.mutate()}>{mt('ai.enable')}</Button>}
                <Button size="lg" icon={Plug} onClick={() => setConnOpen(true)}>{mt('ai.connections')}</Button>
              </div>
            }
          />
        )}
        <div className="bc-m-chat" data-testid="m-chat" aria-live="polite">
          {state.messages.map((m) => (
            <div key={m.id} className={`bc-m-msg bc-m-msg--${m.role}`}>
              {m.role === 'assistant' && (
                <div className="bc-m-msg__meta">
                  <AiBadge />
                  <span className="bc-faint">{[m.profile, m.model].filter(Boolean).join(' · ')}</span>
                  {m.kind && <ConnKindBadge kind={m.kind} />}
                  {m.fallbackFrom && <span className="bc-faint">{mt('ai.viaFallback')}</span>}
                </div>
              )}
              <div className="bc-m-msg__text">{m.text || (state.streaming ? '…' : '')}</div>
              {m.stopped && <span className="bc-faint">{mt('ai.stopped')}</span>}
              {m.proposals && m.proposals.length > 0 && (
                <div className="bc-m-proposal">
                  <span>{mt('ai.proposals', { count: m.proposals.length })}</span>
                  <Button variant="ai" size="lg" loading={makeChangeset.isPending} onClick={() => makeChangeset.mutate(m.proposals ?? [])}>
                    {mt('ai.toReview')}
                  </Button>
                </div>
              )}
            </div>
          ))}
          {state.error && (
            <Banner kind={state.error.status === 'rate_limited' || state.error.status === 'timeout' ? 'warn' : 'err'} title={mt('ai.errorTitle', { status: state.error.status })} actions={<Button size="sm" icon={RefreshCw} onClick={() => retry()}>{mt('common.retry')}</Button>}>
              {state.error.message}
            </Banner>
          )}
          {makeChangeset.error && <Banner kind="err">{errText(makeChangeset.error)}</Banner>}
          <div ref={endRef} />
        </div>
      </div>
      {chips.length > 0 && (
        <div className="bc-m-chips bc-m-pad" aria-label={mt('ai.context')}>
          {chips.map((c) => (
            <Chip key={c} ai onRemove={() => setChips((x) => x.filter((y) => y !== c))} removeLabel={mt('ai.removeContext', { name: c })}>
              {c}
            </Chip>
          ))}
        </div>
      )}
      <div className="bc-m-composer">
        <textarea
          className="bc-m-composer__input"
          rows={1}
          value={text}
          placeholder={mt('ai.placeholder')}
          aria-label={mt('ai.placeholder')}
          disabled={!!unavailable}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          data-testid="m-ai-input"
        />
        {state.streaming ? (
          <Button size="lg" variant="danger" icon={Square} onClick={stop} aria-label={mt('ai.stop')} data-testid="m-ai-stop">
            {mt('ai.stop')}
          </Button>
        ) : (
          <Button size="lg" variant="ai" icon={ArrowUp} aria-label={mt('ai.send')} disabledReason={unavailable ?? (text.trim() ? undefined : mt('ai.typeFirst'))} onClick={send} data-testid="m-ai-send" />
        )}
      </div>
      <ConsentSheet
        pid={pid}
        consent={state.consent}
        onCancel={() => dispatch({ type: 'clearConsent' })}
        onRetry={(extra) => retry(extra)}
      />
      <ConnectionsSheet open={connOpen} onClose={() => setConnOpen(false)} pid={pid} />
    </div>
  );
}

/* ---------------------------------------------------- лист подтверждения */

export interface ConsentSheetProps {
  pid: string | null;
  consent: ConsentInfo | null;
  onCancel: () => void;
  onRetry: (extra?: { fallback_consent?: string; profile_id?: string }) => void;
}

/** Согласие на внешнюю передачу и на резерв — только здесь, с объёмом и оценкой стоимости. */
export function ConsentSheet({ pid, consent, onCancel, onRetry }: ConsentSheetProps) {
  const mt = useMt();
  const policy = useAiPolicy(pid);
  const savePolicy = useSaveAiPolicy(pid ?? '');
  const profiles = useAiProfiles();
  const [remember, setRemember] = useState(false);
  const [wait, setWait] = useState<number | null>(null);
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  useEffect(() => {
    if (wait === null) return;
    if (wait <= 0) {
      setWait(null);
      retryRef.current();
      return;
    }
    const t = setTimeout(() => setWait((w) => (w === null ? null : w - 1)), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  if (!consent) return null;
  const local = (profiles.data ?? []).find((p) => p.kind === 'local' && p.id !== consent.profileId && p.status !== 'unreachable');
  const costText = consent.cost !== null ? `≈ $${consent.cost.toFixed(4)}` : consent.costNote ?? mt('consent.noCost');
  const approveConsent = async () => {
    if (!pid || !policy.data) return;
    // Согласие на внешнюю передачу хранится в политике AI проекта (backend проверяет его при каждом запросе).
    await savePolicy.mutateAsync({ ...policy.data, external_consent_given: true });
    onRetry();
  };
  const approveFallback = async () => {
    if (remember && pid && policy.data) await savePolicy.mutateAsync({ ...policy.data, fallback: 'allow', external_consent_given: true });
    onRetry({ fallback_consent: consent.profileId ?? undefined });
  };
  return (
    <Sheet
      open
      onClose={onCancel}
      title={consent.type === 'consent' ? mt('consent.title', { dest: consent.destination || consent.profileName }) : mt('consent.fallbackTitle', { name: consent.profileName })}
      footer={
        consent.type === 'consent' ? (
          <div className="bc-m-sheetactions bc-m-grow" data-testid="m-consent-actions">
            <Button size="lg" variant="primary" loading={savePolicy.isPending} onClick={() => void approveConsent()} data-testid="m-consent-allow">
              {mt('consent.allow', { dest: consent.destination || consent.profileName })}
            </Button>
            <Button size="lg" onClick={onCancel}>{mt('consent.deny')}</Button>
          </div>
        ) : (
          <div className="bc-m-sheetactions bc-m-grow" data-testid="m-consent-actions">
            <Button size="lg" variant="primary" loading={savePolicy.isPending} onClick={() => void approveFallback()} data-testid="m-fallback-send">
              {mt('consent.sendTo', { name: consent.profileName })}
            </Button>
            {local && <Button size="lg" onClick={() => onRetry({ profile_id: local.id })}>{mt('consent.useLocal', { name: local.name })}</Button>}
            <Button size="lg" onClick={() => setWait(Math.ceil(consent.retryAfter ?? 30))} disabled={wait !== null}>
              {wait !== null ? mt('consent.waiting', { count: wait }) : mt('consent.wait', { count: Math.ceil(consent.retryAfter ?? 30) })}
            </Button>
            <Button size="lg" variant="ghost" onClick={onCancel}>{mt('common.cancel')}</Button>
          </div>
        )
      }
    >
      <div className="bc-m-stack" data-testid="m-consent-sheet">
        {consent.type === 'fallback' && consent.reason && <Banner kind="warn">{mt('consent.reason', { reason: consent.reason, message: consent.message })}</Banner>}
        <p className="bc-m-para">{consent.type === 'consent' ? mt('consent.desc') : consent.sameService ? mt('consent.sameService') : mt('consent.otherOwner')}</p>
        <div className="bc-m-kv">
          <span className="bc-faint">{mt('consent.destination')}</span>
          <span>{consent.destination || '—'} {consent.kind && <ConnKindBadge kind={consent.kind} />}</span>
          <span className="bc-faint">{mt('consent.model')}</span>
          <span className="bc-mono">{consent.model || '—'}</span>
          <span className="bc-faint">{mt('consent.tokens')}</span>
          <span>{mt('consent.tokensValue', { count: consent.inputTokens })}</span>
          <span className="bc-faint">{mt('consent.cost')}</span>
          <span>{costText}</span>
        </div>
        {consent.items.length > 0 && (
          <>
            <span className="bc-label">{mt('consent.items')}</span>
            <ul className="bc-m-list">
              {consent.items.map((i) => (
                <li key={`${i.type}:${i.ref}`} className="bc-mono">{`${i.ref} · ${i.tokens}`}</li>
              ))}
            </ul>
          </>
        )}
        {consent.type === 'consent' ? (
          <Note>{mt('consent.persisted')}</Note>
        ) : (
          <Checkbox checked={remember} onChange={setRemember} label={mt('consent.remember', { pid: pid ?? '' })} />
        )}
        {savePolicy.error && <Banner kind="err">{errText(savePolicy.error)}</Banner>}
      </div>
    </Sheet>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="bc-faint bc-m-para">{children}</p>;
}

/* ------------------------------------------------------- ревью changeset */

export function hunkSelection(cs: Changeset, accepted: Set<string>): { n: number; m: number; all: boolean } {
  const m = cs.hunks.length;
  const n = cs.hunks.filter((h) => accepted.has(h.id)).length;
  return { n, m, all: n === m };
}

export function ChangesetReview({ pid, cid }: { pid: string; cid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const csQ = useChangeset(pid, cid);
  const [accepted, setAccepted] = useState<Set<string> | null>(null);
  const cs = csQ.data;
  useEffect(() => {
    if (cs && accepted === null) setAccepted(new Set(cs.hunks.map((h) => h.id)));
  }, [cs, accepted]);
  const done = (c: Changeset) => {
    qc.setQueryData(mk.changeset(pid, cid), c);
    void qc.invalidateQueries({ queryKey: mk.changesets(pid) });
    void qc.invalidateQueries({ queryKey: qk.inbox });
    void qc.invalidateQueries({ queryKey: ['project', pid] });
  };
  const apply = useMutation({
    mutationFn: () => {
      const sel = hunkSelection(cs as Changeset, accepted ?? new Set());
      return api.applyChangeset(pid, cid, sel.all ? undefined : [...(accepted ?? [])]);
    },
    onSuccess: (c) => {
      done(c);
      toast.ok(mt('review.applied'), { message: c.title });
    },
  });
  const reject = useMutation({
    mutationFn: () => api.rejectChangeset(pid, cid),
    onSuccess: (c) => {
      done(c);
      toast.info(mt('review.rejected'), { message: c.title });
    },
  });
  const byFile = useMemo(() => {
    const m = new Map<string, Changeset['hunks']>();
    for (const h of cs?.hunks ?? []) m.set(h.path, [...(m.get(h.path) ?? []), h]);
    return [...m.entries()];
  }, [cs]);
  const sel = cs && accepted ? hunkSelection(cs, accepted) : { n: 0, m: 0, all: false };
  const isPending = cs?.status === 'pending';
  const toggle = (id: string, v: boolean) =>
    setAccepted((s) => {
      const n = new Set(s ?? []);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });
  const back = () => {
    const next = new URLSearchParams(params);
    next.delete('cs');
    navigate(`${appPathname()}?${next.toString()}`);
  };
  return (
    <div className="bc-m-screen" data-testid="m-review">
      <AppBar title={mt('review.title', { id: cid })} subtitle={cs?.title} onBack={back} />
      <div className="bc-m-scroll" data-m-scroll>
        {csQ.isLoading && <div className="bc-m-pad"><SkeletonRows rows={8} /></div>}
        {csQ.error && <div className="bc-m-pad"><Banner kind="err">{errText(csQ.error)}</Banner></div>}
        {cs && (
          <>
            <div className="bc-m-pad bc-m-stack">
              <div className="bc-m-inline">
                {cs.origin.kind === 'ai' && <AiBadge />}
                <StatusDot status={cs.status === 'applied' ? 'ok' : cs.status === 'rejected' || cs.status === 'conflict' ? 'err' : cs.status === 'pending' ? 'warn' : 'fg3'}>{mt(`review.status.${cs.status}`)}</StatusDot>
                {cs.origin.model && <span className="bc-faint bc-mono">{cs.origin.model}</span>}
              </div>
              {cs.explanation && <p className="bc-m-para">{cs.explanation}</p>}
            </div>
            {byFile.map(([path, hunks]) => (
              <div key={path} data-testid={`m-review-file-${path}`}>
                <SectionTitle>{mt('review.file', { path, count: hunks.length })}</SectionTitle>
                {hunks.map((h) => (
                  <div key={h.id} className="bc-m-hunk" data-testid={`m-hunk-${h.id}`}>
                    <Checkbox
                      checked={accepted?.has(h.id) ?? false}
                      disabled={!isPending}
                      onChange={(v) => toggle(h.id, v)}
                      label={<span className="bc-mono">{h.header || `@@ ${h.old_start},${h.old_lines} ${h.new_start},${h.new_lines}`}</span>}
                      aria-label={mt('review.hunk', { path, header: h.header })}
                    />
                    <pre className="bc-m-diff bc-mono">
                      {h.lines.map((l, i) => (
                        <span key={i} className={l.startsWith('+') ? 'bc-m-diff__add' : l.startsWith('-') ? 'bc-m-diff__del' : undefined}>
                          {l}
                          {'\n'}
                        </span>
                      ))}
                    </pre>
                  </div>
                ))}
              </div>
            ))}
            {cs.hunks.length === 0 && <EmptyState title={mt('review.noHunks')} />}
            {(apply.error || reject.error) && (
              <div className="bc-m-pad">
                <Banner kind="err" title={isApiError(apply.error) && apply.error.status === 409 ? mt('review.conflict') : mt('review.failed')}>
                  {errText(apply.error ?? reject.error)}
                </Banner>
              </div>
            )}
          </>
        )}
      </div>
      {cs && isPending && (
        <BottomActions>
          <Button size="lg" variant="danger" icon={X} loading={reject.isPending} onClick={() => reject.mutate()} data-testid="m-review-reject">
            {mt('review.reject')}
          </Button>
          <Button size="lg" variant="primary" icon={Check} className="bc-m-grow" loading={apply.isPending} disabledReason={sel.n === 0 ? mt('review.selectSome') : undefined} onClick={() => apply.mutate()} data-testid="m-review-apply">
            {mt('review.accept', { n: sel.n, m: sel.m })}
          </Button>
        </BottomActions>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- подключения */

function profileInput(p: AiProfile, patch: Partial<AiProfileInput> = {}): AiProfileInput {
  return {
    id: p.id,
    name: p.name,
    provider: p.provider,
    kind: p.kind,
    base_url: p.base_url,
    key_storage: p.key_storage,
    default_model: p.default_model,
    language: p.language,
    params: p.params,
    custom: p.custom ?? null,
    ...patch,
  };
}

/** Лист «Подключения»: профили, активный, проверка, модель, ключ, AI вкл/выкл, политика резерва. */
export function ConnectionsSheet({ open, onClose, pid }: { open: boolean; onClose: () => void; pid: string | null }) {
  const mt = useMt();
  const qc = useQueryClient();
  const status = useAiStatus();
  const profiles = useAiProfiles();
  const policy = useAiPolicy(pid);
  const savePolicy = useSaveAiPolicy(pid ?? '');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: qk.aiProfiles });
    void qc.invalidateQueries({ queryKey: qk.aiStatus });
  };
  const toggleAi = useMutation({
    mutationFn: (on: boolean) => (on ? api.aiEnable() : api.aiDisable()),
    onSuccess: (s) => {
      qc.setQueryData(qk.aiStatus, s);
      invalidate();
    },
  });
  const list = profiles.data ?? [];
  const activeId = status.data?.active_profile_id ?? null;
  return (
    <MSheet open={open} onClose={onClose} title={mt('conn.title')} data-testid="m-connections">
      <Switch checked={!!status.data?.enabled} onChange={(v) => toggleAi.mutate(v)} label={mt('conn.aiEnabled')} />
      {profiles.isLoading && <SkeletonRows rows={3} height={36} />}
      {profiles.error && <Banner kind="err">{errText(profiles.error)}</Banner>}
      {!profiles.isLoading && list.length === 0 && <p className="bc-faint bc-m-para">{mt('conn.none')}</p>}
      <div role="list">
        {list.map((p) => (
          <div key={p.id} role="listitem" className="bc-m-conn">
            <ListRow
              data-testid={`m-profile-${p.id}`}
              title={<span className="bc-m-inline">{p.name}{p.id === activeId && <span className="bc-m-tag">{mt('conn.active')}</span>}</span>}
              subtitle={<span className="bc-m-inline"><ConnKindBadge kind={p.kind} /><span className="bc-mono bc-ellipsis">{p.default_model || '—'}</span></span>}
              trailing={<StatusDot status={statusTone(p.status)}>{mt(`conn.status.${p.status}`)}{p.latency_ms ? ` · ${p.latency_ms} ${mt('exec.ms')}` : ''}</StatusDot>}
              onTap={() => setExpanded(expanded === p.id ? null : p.id)}
              aria-expanded={expanded === p.id}
            />
            {expanded === p.id && <ProfileDetails profile={p} active={p.id === activeId} onChanged={invalidate} />}
          </div>
        ))}
      </div>
      {adding ? <AddProfile onDone={() => { setAdding(false); invalidate(); }} /> : (
        <Button size="lg" icon={Plus} onClick={() => setAdding(true)} data-testid="m-conn-add">{mt('conn.add')}</Button>
      )}
      {pid && policy.data && (
        <div className="bc-m-stack">
          <span className="bc-label">{mt('conn.fallback')}</span>
          <SegmentedControl<FallbackPolicy>
            label={mt('conn.fallback')}
            value={policy.data.fallback}
            onChange={(v) => savePolicy.mutate({ ...policy.data!, fallback: v })}
            options={[
              { value: 'deny', label: mt('conn.fb.deny') },
              { value: 'ask', label: mt('conn.fb.ask') },
              { value: 'allow', label: mt('conn.fb.allow') },
            ]}
          />
          <Select
            label={mt('conn.fallbackProfile')}
            value={policy.data.fallback_chain?.[0] ?? ''}
            options={[{ value: '', label: mt('conn.noFallback') }, ...list.filter((p) => p.id !== activeId).map((p) => ({ value: p.id, label: p.name }))]}
            onChange={(v) => savePolicy.mutate({ ...policy.data!, fallback_chain: v ? [v] : [] })}
          />
          <span className="bc-faint">{policy.data.external_consent_given ? mt('conn.consentGiven') : mt('conn.consentNotGiven')}</span>
          {savePolicy.error && <Banner kind="err">{errText(savePolicy.error)}</Banner>}
        </div>
      )}
      <p className="bc-faint bc-m-para">{mt('conn.desktopHint')}</p>
    </MSheet>
  );
}

function ProfileDetails({ profile, active, onChanged }: { profile: AiProfile; active: boolean; onChanged: () => void }) {
  const mt = useMt();
  const models = useAiModels(profile.id);
  const [key, setKey] = useState('');
  const [test, setTest] = useState<ConnectionTestResult | null>(null);
  const activate = useMutation({ mutationFn: () => api.activateAiProfile(profile.id), onSuccess: onChanged });
  const check = useMutation({
    mutationFn: () => api.testAiProfile(profile.id, { model: profile.default_model || undefined, include_generation: false }),
    onSuccess: (r) => {
      setTest(r);
      onChanged();
    },
  });
  const setModel = useMutation({ mutationFn: (m: string) => api.updateAiProfile(profile.id, profileInput(profile, { default_model: m })), onSuccess: onChanged });
  const saveKey = useMutation({
    mutationFn: () => api.setAiKey(profile.id, key, 'session'),
    onSuccess: () => {
      setKey('');
      onChanged();
    },
  });
  const modelOpts = (models.data?.models ?? []).map((m) => ({ value: m.id, label: m.name ? `${m.name} · ${m.id}` : m.id }));
  if (profile.default_model && !modelOpts.some((o) => o.value === profile.default_model)) modelOpts.unshift({ value: profile.default_model, label: profile.default_model });
  return (
    <div className="bc-m-pad bc-m-stack bc-m-conn__details">
      <div className="bc-m-sheetactions">
        <Button size="lg" variant={active ? 'secondary' : 'primary'} disabledReason={active ? mt('conn.alreadyActive') : undefined} loading={activate.isPending} onClick={() => activate.mutate()} data-testid="m-conn-activate">
          {mt('conn.activate')}
        </Button>
        <Button size="lg" icon={RefreshCw} loading={check.isPending} onClick={() => check.mutate()} data-testid="m-conn-test">{mt('conn.test')}</Button>
      </div>
      {test && (
        <ul className="bc-m-list" data-testid="m-conn-test-result">
          {test.stages.map((s) => (
            <li key={s.id}>
              <StatusDot status={s.status === 'ok' ? 'ok' : s.status === 'failed' ? 'err' : 'fg3'}>{`${mt(`conn.stage.${s.id}`)}${s.latency_ms ? ` · ${s.latency_ms} ${mt('exec.ms')}` : ''}${s.detail ? ` · ${s.detail}` : ''}`}</StatusDot>
            </li>
          ))}
        </ul>
      )}
      {check.error && <Banner kind="err">{errText(check.error)}</Banner>}
      <Select
        label={mt('conn.model')}
        searchable
        value={profile.default_model || null}
        placeholder={models.isLoading ? mt('common.loading') : mt('conn.pickModel')}
        options={modelOpts}
        onChange={(v) => setModel.mutate(v)}
      />
      {models.error && <span className="bc-faint">{mt('conn.modelsUnavailable', { message: errText(models.error) })}</span>}
      {setModel.error && <Banner kind="err">{errText(setModel.error)}</Banner>}
      <SecretInput label={profile.has_key ? mt('conn.replaceKey') : mt('conn.key')} value={key} onChange={setKey} hint={mt('conn.keyHint')} />
      <Button size="lg" disabledReason={key ? undefined : mt('conn.enterKey')} loading={saveKey.isPending} onClick={() => saveKey.mutate()}>{mt('conn.saveKey')}</Button>
      {saveKey.error && <Banner kind="err">{errText(saveKey.error)}</Banner>}
    </div>
  );
}

function AddProfile({ onDone }: { onDone: () => void }) {
  const mt = useMt();
  const providers = useAiProviders();
  const [provider, setProvider] = useState<string>('');
  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [key, setKey] = useState('');
  const info = (providers.data ?? []).find((p) => p.provider === provider);
  const create = useMutation({
    mutationFn: () =>
      api.createAiProfile({
        name: name.trim() || info?.title || provider,
        provider: provider as AiProfileInput['provider'],
        base_url: baseUrl.trim() || info?.default_base_url || '',
        default_model: model.trim(),
        key_storage: 'session',
        ...(key ? { api_key: key } : {}),
      } as unknown as AiProfileInput),
    onSuccess: () => onDone(),
  });
  return (
    <div className="bc-m-stack bc-m-conn__details" data-testid="m-conn-form">
      <Select
        label={mt('conn.provider')}
        value={provider || null}
        placeholder={mt('conn.pickProvider')}
        options={(providers.data ?? []).map((p) => ({ value: p.provider, label: p.title, hint: mt(`conn.kind.${p.kind}`) }))}
        onChange={setProvider}
      />
      <Input className="bc-m-input" sans placeholder={mt('conn.name')} aria-label={mt('conn.name')} value={name} onChange={(e) => setName(e.target.value)} />
      <Input className="bc-m-input" placeholder={info?.default_base_url || 'https://…'} aria-label={mt('conn.baseUrl')} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
      <Input className="bc-m-input" placeholder={mt('conn.model')} aria-label={mt('conn.model')} value={model} onChange={(e) => setModel(e.target.value)} />
      {info?.key_required && <SecretInput label={mt('conn.key')} value={key} onChange={setKey} hint={mt('conn.keyHint')} />}
      {info?.kind === 'external' && <Banner kind="warn">{mt('conn.externalNote')}</Banner>}
      {create.error && <Banner kind="err">{errText(create.error)}</Banner>}
      <div className="bc-m-sheetactions">
        <Button size="lg" onClick={onDone}>{mt('common.cancel')}</Button>
        <Button size="lg" variant="primary" disabledReason={provider ? undefined : mt('conn.pickProvider')} loading={create.isPending} onClick={() => create.mutate()} data-testid="m-conn-create">
          {mt('conn.create')}
        </Button>
      </div>
    </div>
  );
}
