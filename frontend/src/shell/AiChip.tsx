/**
 * Чип AI: «● провайдер · модель» или «AI не подключён».
 * Щелчок — быстрый переключатель (если подключено) или AI Connection Manager.
 * Сами окна реализует модуль src/ai/connection (через события оболочки).
 */
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { useAiStatus } from '../api/hooks';
import { Icon } from '../ds';
import type { ConnStatus } from '../api/types';
import { openAiConnectionManager, openQuickSwitch } from './events';

export function statusTone(s: ConnStatus): 'ok' | 'warn' | 'err' | 'fg3' | 'acc' {
  if (s === 'ok') return 'ok';
  if (s === 'connecting') return 'acc';
  if (s === 'rate_limited' || s === 'timeout' || s === 'model_unavailable') return 'warn';
  if (s === 'unconfigured' || s === 'disabled') return 'fg3';
  return 'err';
}

export function AiChip() {
  const { t } = useTranslation();
  const q = useAiStatus();
  const st = q.data;
  const connected = !!st?.enabled && !!st.profile;
  if (!connected) {
    return (
      <button
        type="button"
        className="bc-aichip bc-aichip--off"
        onClick={() => openAiConnectionManager()}
        title={q.error ? t('ai.chip.statusUnknown') : t('ai.chip.openManager')}
      >
        <Icon icon={Sparkles} size={14} />
        <span className="bc-ellipsis">{t('ai.chip.off')}</span>
      </button>
    );
  }
  const profile = st.profile!;
  const tone = statusTone(st.status);
  return (
    <button
      type="button"
      className="bc-aichip"
      onClick={() => openQuickSwitch()}
      aria-label={t('ai.chip.label', { provider: profile.provider, model: profile.default_model, status: t(`ai.status.${st.status}`) })}
      title={t(`ai.status.${st.status}`)}
    >
      <span className={`bc-dot bc-dot--${tone}`} aria-hidden="true" />
      <span className="bc-ellipsis">
        {profile.name || profile.provider} · {profile.default_model || '—'}
      </span>
    </button>
  );
}
