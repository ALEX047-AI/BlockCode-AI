/**
 * ExternalConsentDialog (consent_required) и FallbackConsentDialog (fallback_required):
 * куда уйдут данные, что именно, сколько токенов и сколько это может стоить. Решение — только явное.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Checkbox, ConnKindBadge, Dialog } from '../../ds';
import { useAiT } from '../i18n';
import { previewCost, type AiProfileX, type TransferEvent } from '../aiApi';
import { formatCountdown, formatTokens, formatUsd } from '../connection/model';
import { excludedReason } from './ContextChips';

function Transfer({ data }: { data: TransferEvent }) {
  const tr = useAiT();
  const cost = previewCost(data);
  return (
    <div className="ai-transfer" data-testid="transfer">
      <div className="ai-row">
        <ConnKindBadge kind={data.kind} />
        <span className="ai-mono">{data.destination}</span>
        <span className="ai-muted ai-small">· {data.model}</span>
      </div>
      <div className="ai-small ai-label">{tr('consent.willSend')}</div>
      <ul className="ai-transfer__items">
        {data.items.map((i) => (
          <li key={`${i.type}:${i.ref}`}>
            <span className="ai-mono">{i.ref}</span> <span className="ai-muted">({i.type})</span>
            <span className="ai-mono ai-muted"> · {tr('ctx.tokens', { n: i.tokens })}</span>
          </li>
        ))}
        {!data.items.length && <li className="ai-muted">{tr('consent.onlyMessage')}</li>}
      </ul>
      {data.excluded.filter((e) => !e.ref.startsWith('messages[')).length > 0 && (
        <>
          <div className="ai-small ai-label">{tr('consent.excluded')}</div>
          <ul className="ai-transfer__items">
            {data.excluded.filter((e) => !e.ref.startsWith('messages[')).map((e) => (
              <li key={e.ref}>
                <s className="ai-mono">{e.ref}</s> <span className="ai-muted ai-small">— {excludedReason(e.reason, tr)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="ai-small" data-testid="transfer-total">
        {tr('consent.total', { n: formatTokens(data.input_tokens) })} ·{' '}
        {data.kind === 'local' ? tr('cost.local') : cost.cost_usd == null ? tr('cost.unavailable') : `${tr('consent.estimate')} ≈ ${formatUsd(cost.cost_usd)}`}
      </p>
    </div>
  );
}

export function ExternalConsentDialog({ data, projectName, pid, onAllow, onCancel, busy }: { data: TransferEvent; projectName: string; pid: string; onAllow: () => void; onCancel: () => void; busy: boolean }) {
  const tr = useAiT();
  const navigate = useNavigate();
  return (
    <Dialog
      open
      onClose={onCancel}
      width={560}
      title={tr('consent.title', { project: projectName })}
      description={tr('consent.desc', { dest: data.destination })}
      footer={
        <>
          <Button onClick={onCancel}>{tr('common.cancel')}</Button>
          <Button variant="ghost" onClick={() => navigate(`/p/${encodeURIComponent(pid)}/settings`)}>
            {tr('consent.configure')}
          </Button>
          <Button variant="primary" onClick={onAllow} loading={busy} data-testid="consent-allow">
            {tr('consent.allow')}
          </Button>
        </>
      }
    >
      <Transfer data={data} />
      <p className="ai-small ai-muted">{tr('consent.neverSendNote')}</p>
    </Dialog>
  );
}

export interface FallbackChoice {
  action: 'send' | 'local' | 'wait';
  remember: boolean;
  localProfileId?: string;
}

export function FallbackConsentDialog({ data, profiles, onChoose, onCancel }: { data: TransferEvent; profiles: AiProfileX[]; onChoose: (c: FallbackChoice) => void; onCancel: () => void }) {
  const tr = useAiT();
  const [remember, setRemember] = useState(false);
  const target = profiles.find((p) => p.id === data.profile_id);
  const from = profiles.find((p) => p.id === data.from_profile);
  const local = profiles.find((p) => p.kind === 'local' && p.id !== data.profile_id && p.id !== data.from_profile);
  const wait = data.retry_after && data.retry_after > 0 ? data.retry_after : 60;
  const [left, setLeft] = useState<number | null>(null);
  const chooseRef = useRef(onChoose);
  chooseRef.current = onChoose;
  useEffect(() => {
    if (left === null) return;
    if (left <= 0) {
      chooseRef.current({ action: 'wait', remember: false });
      return;
    }
    const id = setTimeout(() => setLeft((l) => (l === null ? null : l - 1)), 1000);
    return () => clearTimeout(id);
  }, [left]);
  const otherOwner = !data.same_service && data.kind === 'external';
  const name = target?.name ?? data.profile_name ?? data.destination;
  return (
    <Dialog
      open
      onClose={onCancel}
      width={600}
      title={otherOwner ? tr('fallback.titleExternal') : tr('fallback.titleSame', { name })}
      description={tr('fallback.desc', { from: from?.name ?? data.from_profile ?? '—', reason: tr(`status.title.${data.reason ?? 'provider_error'}`), name })}
      footer={
        <>
          <Checkbox checked={remember} onChange={setRemember} label={tr('fallback.remember')} data-testid="fallback-remember" />
          <span className="ai-grow" />
          <Button onClick={() => setLeft(left === null ? wait : null)} data-testid="fallback-wait">
            {left === null ? tr('fallback.wait', { t: formatCountdown(wait) }) : tr('fallback.waiting', { t: formatCountdown(left) })}
          </Button>
          {local && (
            <Button onClick={() => onChoose({ action: 'local', remember, localProfileId: local.id })} data-testid="fallback-local">
              {tr('fallback.local', { name: local.name })}
            </Button>
          )}
          <Button variant="primary" onClick={() => onChoose({ action: 'send', remember })} data-testid="fallback-send">
            {tr('fallback.send', { name })}
          </Button>
        </>
      }
    >
      {data.notice && <p className="ai-small">{tr('fallback.notice')}</p>}
      <Transfer data={data} />
    </Dialog>
  );
}
