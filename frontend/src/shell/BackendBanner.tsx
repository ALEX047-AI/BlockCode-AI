/** Баннер «Backend недоступен» с повтором (BC-TC-059). IDE продолжает работать. */
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { Banner, Button } from '../ds';
import { useBackendStore, useRetryHealth } from '../api/health';
import { useIsFetching } from '@tanstack/react-query';
import { qk } from '../api/hooks';

export function BackendBanner() {
  const { t } = useTranslation();
  const state = useBackendStore((s) => s.state);
  const lastError = useBackendStore((s) => s.lastError);
  const retry = useRetryHealth();
  const checking = useIsFetching({ queryKey: qk.health }) > 0;
  if (state !== 'offline') return null;
  return (
    <Banner
      kind="err"
      flush
      title={t('backend.unavailable')}
      actions={
        <Button size="sm" icon={RefreshCw} loading={checking} onClick={retry}>
          {t('common.retry')}
        </Button>
      }
    >
      {t('backend.unavailableDesc')}
      {lastError ? <span className="bc-faint"> ({lastError})</span> : null}
    </Banner>
  );
}
