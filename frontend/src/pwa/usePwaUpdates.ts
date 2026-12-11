/** Уведомление «Доступна новая версия»: обновление — только по действию пользователя. */
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '../state/notifications';
import { onUpdateAvailable } from './register';

/** Тост держится сутки (или до закрытия); закрытие = «обновить позже», версия активируется при следующем запуске. */
const UPDATE_TOAST_MS = 24 * 60 * 60 * 1000;

export function usePwaUpdates(): void {
  const { t } = useTranslation();
  useEffect(
    () =>
      onUpdateAvailable((apply) => {
        toast.info(t('pwa.updateTitle'), {
          message: t('pwa.updateMessage'),
          action: { label: t('pwa.updateAction'), run: apply },
          timeoutMs: UPDATE_TOAST_MS,
        });
      }),
    [t],
  );
}
