/**
 * Честная заглушка студии: «Студия подключается в следующем инкременте» — без фальшивых данных.
 * Используется точками входа src/studios/<x>/index.tsx до прихода реализации.
 */
import { useTranslation } from 'react-i18next';
import { Construction } from 'lucide-react';
import { EmptyState } from '../ds';
import type { Projection } from '../state/types';
import { studioMeta } from './studios';

export function StudioPlaceholder({ studio }: { studio: Projection }) {
  const { t } = useTranslation();
  const name = t(studioMeta(studio).labelKey);
  return (
    <div className="bc-studio-page" data-testid={`studio-placeholder-${studio}`}>
      <EmptyState icon={Construction} title={t('studio.pending', { name })} description={t('studio.pendingDesc')} />
    </div>
  );
}
