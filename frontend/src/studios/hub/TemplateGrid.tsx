/** Сетка шаблонов (GET /templates): щелчок — диалог создания с выбранным шаблоном. */
import { useTranslation } from 'react-i18next';
import { AppWindow, Bot, Calculator, Database, FileCode, Files, Layers, Network, RefreshCw, Sigma, type LucideIcon } from 'lucide-react';
import { Banner, Button, Chip, Icon, Skeleton } from '../../ds';
import { useTemplates } from '../../api/hooks';
import { errorText } from './actions';
import { templateText } from './format';

const KIND_ICON: Record<string, LucideIcon> = {
  python: FileCode,
  algorithm: Sigma,
  multi_file: Files,
  agent: Bot,
  web: AppWindow,
  api: Network,
  demo: Calculator,
  architecture: Layers,
  database: Database,
};

export interface TemplateGridProps {
  onPick: (templateId: string) => void;
  limit?: number;
}

export function TemplateGrid({ onPick, limit }: TemplateGridProps) {
  const { t } = useTranslation();
  const q = useTemplates();
  if (q.isLoading) {
    return (
      <div className="bc-hub-templates">
        {Array.from({ length: limit ?? 4 }, (_, i) => (
          <Skeleton key={i} height={72} />
        ))}
      </div>
    );
  }
  if (q.error) {
    return (
      <Banner kind="err" title={t('hub.templates.failed')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void q.refetch()}>{t('common.retry')}</Button>}>
        {errorText(q.error)}
      </Banner>
    );
  }
  const list = q.data ?? [];
  // Демо-проект первым: в нём работают все студии.
  const sorted = [...list].sort((a, b) => Number(b.kind === 'demo') - Number(a.kind === 'demo'));
  const shown = limit ? sorted.slice(0, limit) : sorted;
  return (
    <div className="bc-hub-templates" data-testid="template-grid">
      {shown.map((tpl) => {
        const text = templateText(tpl, t);
        return (
        <button key={tpl.id} type="button" className="bc-hub-template" onClick={() => onPick(tpl.id)} data-template={tpl.id}>
          <span className="bc-hub-template__icon">
            <Icon icon={KIND_ICON[tpl.kind] ?? FileCode} size={16} />
          </span>
          <span className="bc-hub-template__body">
            <span className="bc-hub-template__name">
              {text.name}
              {(tpl.demo ?? tpl.kind === 'demo') && <Chip dot="acc">{t('hub.demo')}</Chip>}
            </span>
            <span className="bc-hub-template__desc">{text.description}</span>
            <span className="bc-faint bc-mono">{t('hub.templates.files', { count: tpl.files })}</span>
          </span>
        </button>
        );
      })}
    </div>
  );
}
