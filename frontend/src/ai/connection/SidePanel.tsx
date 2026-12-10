/** Правая колонка AICM: поэтапная проверка подключения, фактический результат с действиями, оценка стоимости, превью индикатора. */
import { useEffect, useState } from 'react';
import { CircleCheck, CircleDashed, CircleX, Play, Square } from 'lucide-react';
import { Banner, Button, Checkbox, Icon, NumberInput, Spinner } from '../../ds';
import type { ConnectionKind, ConnectionTestResult, EstimateResult, ModelInfo, TestStageId } from '../../api/types';
import { api } from '../../api/api';
import { useAiT } from '../i18n';
import type { AiProviderX } from '../aiApi';
import { formatCountdown, formatTokens, formatUsd, retryAfterFrom, similarModels, statusActions, statusTone, type StatusAction } from './model';

const STAGES: TestStageId[] = ['reachability', 'auth', 'model', 'generation'];

export interface ConnectionTestProps {
  canTest: boolean;
  dirty: boolean;
  testing: boolean;
  result: ConnectionTestResult | null;
  error: string | null;
  includeGeneration: boolean;
  onIncludeGeneration: (v: boolean) => void;
  onRun: () => void;
  onCancel: () => void;
  onAction: (a: StatusAction, arg?: string) => void;
  provider: AiProviderX;
  kind: ConnectionKind;
  baseUrl: string;
  model: string;
  models: ModelInfo[];
  docsUrl?: string;
}

export function ConnectionTest(p: ConnectionTestProps) {
  const tr = useAiT();
  const r = p.result;
  const status = p.testing ? 'connecting' : r?.status ?? null;
  const failed = r?.stages.find((s) => s.status === 'failed');
  const waitFor = r?.status === 'rate_limited' ? retryAfterFrom(failed?.detail) : null;
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (r?.status !== 'rate_limited') {
      setLeft(null);
      return;
    }
    const total = waitFor ?? 60;
    const started = Date.now();
    setLeft(total);
    const id = setInterval(() => {
      const rest = total - (Date.now() - started) / 1000;
      setLeft(rest > 0 ? rest : 0);
      if (rest <= 0) clearInterval(id);
    }, 500);
    return () => clearInterval(id);
  }, [r, waitFor]);

  const actions = r && r.status !== 'ok' ? statusActions(r.status, p.provider).actions : [];
  const similar = r?.status === 'model_unavailable' ? similarModels(p.model, p.models) : [];

  return (
    <section className="ai-side__block" aria-label={tr('test.title')} data-testid="aicm-test">
      <h3 className="ai-h3">{tr('test.title')}</h3>
      {status && (
        <div className="ai-status-line" role="status" data-testid="aicm-test-status" data-status={status}>
          <span className={`bc-dot bc-dot--${statusTone(status)}`} aria-hidden="true" />
          <strong>{status === 'ok' && r ? tr('status.title.okMs', { ms: r.latency_ms }) : tr(`status.title.${status}`)}</strong>
        </div>
      )}
      <ol className="ai-stages">
        {STAGES.map((id) => {
          const st = r?.stages.find((s) => s.id === id);
          const state = p.testing ? (id === 'generation' && !p.includeGeneration ? 'skipped' : 'running') : st?.status ?? 'idle';
          return (
            <li key={id} className={`ai-stage ai-stage--${state}`} data-testid={`stage-${id}`} data-state={state}>
              {state === 'running' ? (
                <Spinner size={12} />
              ) : (
                <Icon icon={state === 'ok' ? CircleCheck : state === 'failed' ? CircleX : CircleDashed} size={14} />
              )}
              <span className="ai-grow">
                {tr(`test.stage.${id}`)}
                {st?.detail && !p.testing && <span className="ai-small ai-muted ai-block">{st.detail}</span>}
              </span>
              <span className="ai-small ai-mono ai-muted">{st?.latency_ms != null && !p.testing ? tr('common.ms', { n: st.latency_ms }) : state === 'skipped' ? '—' : ''}</span>
            </li>
          );
        })}
      </ol>
      <Checkbox checked={p.includeGeneration} onChange={p.onIncludeGeneration} label={tr('test.includeGeneration')} disabled={p.testing} data-testid="test-include-generation" />
      {p.error && <Banner kind="err">{p.error}</Banner>}

      {r && r.status !== 'ok' && !p.testing && (
        <div className={`ai-result ai-result--${statusTone(r.status)}`} data-testid="aicm-test-actions">
          <p className="ai-small">{tr(`status.desc.${r.status}`)}</p>
          {actions.includes('ollamaHints') && (
            <ul className="ai-hints ai-small" data-testid="ollama-hints">
              <li>{tr('test.hint.serve')} <code>ollama serve</code></li>
              <li>{tr('test.hint.address', { url: p.baseUrl })}</li>
              <li>{tr('test.hint.backendHost')}</li>
              <li>{tr('test.hint.pull')} <code>ollama pull &lt;model&gt;</code></li>
            </ul>
          )}
          {actions.includes('proxyHint') && <p className="ai-small ai-muted">{tr('test.hint.proxy')}</p>}
          {similar.length > 0 && (
            <div data-testid="similar-models">
              <p className="ai-small">{tr('test.similar')}</p>
              <div className="ai-row ai-row--wrap">
                {similar.map((m) => (
                  <Button key={m.id} size="sm" onClick={() => p.onAction('similarModels', m.id)}>
                    {m.id}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {actions.includes('similarModels') && similar.length === 0 && <p className="ai-small ai-muted">{tr('test.noSimilar')}</p>}
          <div className="ai-row ai-row--wrap">
            {actions.includes('focusKey') && <Button size="sm" onClick={() => p.onAction('focusKey')}>{tr('test.act.pasteAgain')}</Button>}
            {actions.includes('getKey') && p.docsUrl && (
              <a className="bc-btn bc-btn--ghost bc-btn--sm" href={p.docsUrl} target="_blank" rel="noreferrer noopener">
                {tr('test.act.getKey')} ↗
              </a>
            )}
            {actions.includes('retry') && <Button size="sm" onClick={p.onRun}>{tr('test.act.retry')}</Button>}
            {actions.includes('waitRetry') && (
              <Button size="sm" onClick={p.onRun} disabledReason={left && left > 0 ? tr('test.wait', { t: formatCountdown(left) }) : undefined} data-testid="rate-timer">
                {left && left > 0 ? tr('test.retryIn', { t: formatCountdown(left) }) : tr('test.act.retry')}
              </Button>
            )}
            {actions.includes('increaseTimeout') && <Button size="sm" onClick={() => p.onAction('increaseTimeout')}>{tr('test.act.increaseTimeout')}</Button>}
            {actions.includes('reduceContext') && <Button size="sm" variant="ghost" onClick={() => p.onAction('reduceContext')}>{tr('test.act.reduceContext')}</Button>}
            {actions.includes('enableAi') && <Button size="sm" onClick={() => p.onAction('enableAi')}>{tr('test.act.enable')}</Button>}
          </div>
          {r.status === 'rate_limited' && waitFor === null && <p className="ai-small ai-muted">{tr('test.waitUnknown')}</p>}
        </div>
      )}

      <div className="ai-row">
        {p.testing ? (
          <Button icon={Square} onClick={p.onCancel} data-testid="aicm-test-cancel">
            {tr('test.cancel')}
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={Play}
            onClick={p.onRun}
            disabledReason={p.canTest ? undefined : tr('test.cannot')}
            data-testid="aicm-test-run"
          >
            {p.dirty ? tr('test.saveAndRun') : tr('test.run')}
          </Button>
        )}
      </div>
      <p className="ai-small ai-muted">{tr('test.note')}</p>
    </section>
  );
}

/* ------------------------------------------------------------ стоимость */

export function CostEstimate({ profileId, kind, model, maxTokens, saved }: { profileId: string | null; kind: ConnectionKind; model: string; maxTokens: number; saved: boolean }) {
  const tr = useAiT();
  const [inputTokens, setInputTokens] = useState<number | null>(1900);
  const [est, setEst] = useState<EstimateResult | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (kind === 'local' || !profileId || !saved || inputTokens === null) {
      setEst(null);
      return;
    }
    let alive = true;
    setLoading(true);
    const id = setTimeout(() => {
      api
        .aiEstimate({ profile_id: profileId, model: model || undefined, input_tokens: inputTokens, max_tokens: maxTokens })
        .then((r) => alive && setEst(r))
        .catch(() => alive && setEst(null))
        .finally(() => alive && setLoading(false));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [profileId, kind, model, maxTokens, inputTokens, saved]);

  let main: string;
  let note: string;
  if (kind === 'local') {
    main = '$0';
    note = tr('cost.local');
  } else if (!saved || !profileId) {
    main = '—';
    note = tr('cost.saveFirst');
  } else if (loading && !est) {
    main = '…';
    note = '';
  } else if (est && est.cost_usd != null) {
    main = `≈ ${formatUsd(est.cost_usd)}`;
    note = tr('cost.formula', { inp: formatTokens(est.input_tokens), out: formatTokens(est.max_tokens) });
  } else {
    main = `${formatTokens(inputTokens ?? 0)} + ≤ ${formatTokens(maxTokens)}`;
    note = tr('cost.unavailable');
  }
  return (
    <section className="ai-side__block" aria-label={tr('cost.title')} data-testid="aicm-cost">
      <h3 className="ai-h3">{tr('cost.title')}</h3>
      <div className="ai-cost" data-testid="aicm-cost-value">{main}</div>
      {note && <p className="ai-small ai-muted" data-testid="aicm-cost-note">{note}</p>}
      <NumberInput size="sm" label={tr('cost.inputTokens')} value={inputTokens} min={0} max={10_000_000} step={100} onChange={setInputTokens} />
    </section>
  );
}

/* --------------------------------------------------------------- превью */

export function IndicatorPreview({ name, model, status }: { name: string; model: string; status: string }) {
  const tr = useAiT();
  return (
    <section className="ai-side__block" aria-label={tr('preview.title')}>
      <h3 className="ai-h3">{tr('preview.title')}</h3>
      <span className="bc-aichip ai-preview-chip" data-testid="aicm-preview">
        <span className={`bc-dot bc-dot--${statusTone(status)}`} aria-hidden="true" />
        <span className="bc-ellipsis">
          {name || '—'} · {model || '—'}
        </span>
      </span>
      <p className="ai-small ai-muted">{tr(`status.short.${status}`)}</p>
    </section>
  );
}
