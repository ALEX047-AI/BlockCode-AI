/**
 * Чип AI: «● профиль · модель» с реальным статусом /ai/status, «AI отключён» или «AI не подключён».
 * Щелчок — быстрый переключатель (если есть профиль) или AI Connection Manager.
 * Окна (AICM, QuickSwitch, ревью changeset) рисует AiHost из модуля src/ai — он монтируется здесь один раз.
 */
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { useAiStatus } from '../api/hooks';
import { Icon } from '../ds';
import type { ConnStatus } from '../api/types';
import { AiHost, useAiUi } from '../ai';
import { openAiConnectionManager, openQuickSwitch } from './events';

export function statusTone(s: ConnStatus): 'ok' | 'warn' | 'err' | 'fg3' | 'acc' {
  if (s === 'ok') return 'ok';
  if (s === 'connecting') return 'acc';
  if (s === 'rate_limited' || s === 'timeout' || s === 'model_unavailable') return 'warn';
  if (s === 'unconfigured' || s === 'disabled') return 'fg3';
  return 'err';
}

export function AiChip() {
  return (
    <>
      <AiChipButton />
      <AiHost />
    </>
  );
}

function AiChipButton() {
  const { t } = useTranslation();
  const q = useAiStatus();
  const fallback = useAiUi((s) => s.fallback);
  const st = q.data;
  if (st && !st.enabled) {
    return (
      <button type="button" className="bc-aichip bc-aichip--off" onClick={() => openQuickSwitch()} title={t('ai:status.title.disabled')} data-testid="ai-chip" data-status="disabled">
        <span className="bc-dot bc-dot--fg3" aria-hidden="true" />
        <span className="bc-ellipsis">{t('ai:status.title.disabled')}</span>
      </button>
    );
  }
  if (!st?.profile) {
    return (
      <button
        type="button"
        className="bc-aichip bc-aichip--off"
        onClick={() => openAiConnectionManager()}
        title={q.error ? t('ai.chip.statusUnknown') : t('ai.chip.openManager')}
        data-testid="ai-chip"
        data-status={q.error ? 'unknown' : 'unconfigured'}
      >
        <Icon icon={Sparkles} size={14} />
        <span className="bc-ellipsis">{t('ai.chip.off')}</span>
      </button>
    );
  }
  const profile = st.profile;
  const tone = statusTone(st.status);
  return (
    <button
      type="button"
      className="bc-aichip"
      onClick={() => openQuickSwitch()}
      aria-label={t('ai.chip.label', { provider: profile.name || profile.provider, model: profile.default_model || '—', status: t(`ai.status.${st.status}`) })}
      title={t(`ai.status.${st.status}`)}
      data-testid="ai-chip"
      data-status={st.status}
    >
      <span className={`bc-dot bc-dot--${fallback ? 'warn' : tone}`} aria-hidden="true" />
      <span className="bc-ellipsis">
        {fallback ? t('ai:panel.onFallback', { name: fallback.profileName }) : `${profile.name || profile.provider} · ${profile.default_model || '—'}`}
        {st.status !== 'ok' && !fallback ? ` · ${t(`ai.status.${st.status}`)}` : ''}
      </span>
    </button>
  );
}
