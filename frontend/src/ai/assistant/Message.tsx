/** Сообщение диалога: AI-ответ с метаданными модели (AiBadge), код-блоки, копирование, карточка changeset. */
import { Fragment, useState } from 'react';
import { Check, Copy, GitPullRequest } from 'lucide-react';
import { AiBadge, Button, IconButton, Spinner } from '../../ds';
import { useAiT } from '../i18n';
import { useAiUi } from '../store';
import { aiErrorToast } from '../notify';
import type { ChatMsg } from './chatStore';

function hm(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Текст с блоками ``` → абзацы и <pre>. Никакого HTML из ответа модели. */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/(```[^\n]*\n[\s\S]*?(?:```|$))/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = /^```([^\n]*)\n([\s\S]*?)(?:```)?$/.exec(p);
        if (m) {
          return (
            <figure key={i} className="ai-code">
              {m[1].trim() && <figcaption className="ai-small ai-mono ai-muted">{m[1].trim()}</figcaption>}
              <pre className="ai-mono">{m[2]}</pre>
            </figure>
          );
        }
        return p.trim() ? (
          <Fragment key={i}>
            {p.split(/\n{2,}/).map((para, j) => (
              <p key={j} className="ai-para">
                {para}
              </p>
            ))}
          </Fragment>
        ) : null;
      })}
    </>
  );
}

export function Message({ m, pid }: { m: ChatMsg; pid: string }) {
  const tr = useAiT();
  const [copied, setCopied] = useState(false);
  const openReview = useAiUi((s) => s.openReview);
  if (m.role === 'user') {
    return (
      <div className="ai-msg ai-msg--user" data-testid="msg-user">
        <RichText text={m.text} />
      </div>
    );
  }
  const tokens = (m.usage?.input_tokens ?? 0) + (m.usage?.output_tokens ?? 0);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* буфер недоступен */
    }
  };
  return (
    <div className={`ai-msg ai-msg--ai ai-msg--${m.status}`} data-testid="msg-ai" data-status={m.status}>
      <div className="ai-msg__meta">
        <AiBadge />
        <span className="ai-small ai-muted">
          {[m.model, m.profileName, hm(m.at), tokens ? tr('msg.tokens', { n: tokens }) : null].filter(Boolean).join(' · ')}
        </span>
        {m.fallbackFrom && <span className="ai-small ai-warn">{tr('msg.fallback')}</span>}
        <span className="ai-grow" />
        {m.text && m.status !== 'streaming' && <IconButton icon={copied ? Check : Copy} size="sm" label={tr('msg.copy')} onClick={() => void copy()} />}
      </div>
      {m.text ? <RichText text={m.text} /> : m.status === 'streaming' ? <Spinner size={14} label={tr('msg.waiting')} /> : null}
      {m.status === 'streaming' && m.text && <span className="ai-caret" aria-hidden="true" />}
      {m.status === 'stopped' && <p className="ai-small ai-muted" data-testid="msg-stopped">{tr('msg.stopped')}</p>}
      {m.status === 'error' && m.error && (
        <div className="ai-msg__error" role="alert">
          <span>{m.error.message}</span>
          <Button size="sm" variant="ghost" onClick={() => aiErrorToast(m.error!.status, m.error!.message, m.profileId)}>
            {tr('toast.fix')}
          </Button>
        </div>
      )}
      {m.changesetId && (
        <div className="ai-cscard" data-testid="cs-card">
          <AiBadge />
          <span className="ai-grow ai-small">
            {tr('msg.changeset', { n: m.proposals ?? 0 })} · <span className="ai-mono">{m.changesetId}</span>
          </span>
          <Button size="sm" variant="ai" icon={GitPullRequest} onClick={() => openReview(pid, m.changesetId!)} data-testid="cs-open-review">
            {tr('msg.openReview')}
          </Button>
        </div>
      )}
      {m.changesetError && <p className="ai-small ai-muted">{m.changesetError}</p>}
      {m.status === 'done' && !!m.proposals && !m.changesetId && !m.changesetError && <Spinner size={12} label={tr('msg.creatingCs')} />}
    </div>
  );
}
