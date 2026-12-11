/** Вкладка «Модели»: GET /models, обновление, поиск, фильтры, таблица, partial-состояние, ручной ввод id. */
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Banner, Button, Chip, Input, Note, SkeletonRows } from '../../ds';
import { ApiError } from '../../api/errors';
import type { ModelInfo } from '../../api/types';
import { useAiT } from '../i18n';
import { aiApi, type AiProviderX } from '../aiApi';
import { aiq, useModels } from '../queries';
import { filterModels, formatCaps, formatContext, formatPricing, type ModelFilter } from './model';

export interface ModelsTabProps {
  profileId: string | null;
  provider: AiProviderX;
  selected: string;
  onSelect: (id: string) => void;
}

export function modelErrorStatus(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.details as { status?: string } | null;
    if (d && typeof d === 'object' && typeof d.status === 'string') return d.status;
    if (e.code === 'network_error' || e.code === 'timeout') return e.code;
    return 'provider_error';
  }
  return 'provider_error';
}

export function ModelsTab({ profileId, provider, selected, onSelect }: ModelsTabProps) {
  const tr = useAiT();
  const qc = useQueryClient();
  const q = useModels(profileId);
  const [filter, setFilter] = useState<ModelFilter>({ query: '', code: false, tools: false, ctx32k: false });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<unknown>(null);
  const [manual, setManual] = useState('');
  const [justRefreshed, setJustRefreshed] = useState(false);

  const models = useMemo(() => q.data?.models ?? [], [q.data]);
  const rows = useMemo(() => filterModels(models, filter), [models, filter]);

  const refresh = async () => {
    if (!profileId) return;
    setRefreshing(true);
    setRefreshError(null);
    setJustRefreshed(false);
    try {
      const data = await aiApi.models(profileId, true);
      qc.setQueryData(aiq.models(profileId), data);
      setJustRefreshed(true);
    } catch (e) {
      setRefreshError(e);
    } finally {
      setRefreshing(false);
      void qc.invalidateQueries({ queryKey: aiq.logs });
    }
  };

  const error = refreshError ?? q.error;
  const status = error ? modelErrorStatus(error) : null;

  if (!profileId) {
    return (
      <div className="ai-form" data-testid="aicm-tab-models">
        <Note>{tr('models.saveFirst')}</Note>
        <ManualInput value={manual} onChange={setManual} onUse={() => manual.trim() && onSelect(manual.trim())} />
      </div>
    );
  }

  return (
    <div className="ai-form" data-testid="aicm-tab-models">
      <p className="ai-small ai-muted">{tr(`models.intro.${provider === 'ollama' ? 'ollama' : provider === 'openrouter' ? 'openrouter' : 'generic'}`)}</p>
      <div className="ai-row ai-row--wrap">
        <div className="ai-grow">
          <Input search size="sm" placeholder={tr('models.search')} aria-label={tr('models.search')} value={filter.query} onChange={(e) => setFilter({ ...filter, query: e.target.value })} data-testid="models-search" />
        </div>
        <Chip on={filter.code} onClick={() => setFilter({ ...filter, code: !filter.code })}>
          {tr('models.f.code')}
        </Chip>
        <Chip on={filter.tools} onClick={() => setFilter({ ...filter, tools: !filter.tools })}>
          tools
        </Chip>
        <Chip on={filter.ctx32k} onClick={() => setFilter({ ...filter, ctx32k: !filter.ctx32k })}>
          ≥ 32K
        </Chip>
        <Button size="sm" icon={RefreshCw} onClick={() => void refresh()} loading={refreshing} data-testid="models-refresh">
          {tr('models.refresh')}
        </Button>
      </div>

      {status && (
        <Banner kind={status === 'rate_limited' || status === 'timeout' ? 'warn' : 'err'} title={tr(`status.title.${status}`)}>
          {error instanceof ApiError ? error.message : null}
          {status === 'unreachable' && provider === 'ollama' && <span className="ai-block">{tr('test.hint.ollama')}</span>}
        </Banner>
      )}
      {q.data?.state === 'partial' && !refreshing && (
        <Note tone="warn">
          <span data-testid="models-partial">{tr('models.partial')}</span>
        </Note>
      )}
      {justRefreshed && !refreshing && (
        <p className="ai-small ai-ok" role="status">
          ✓ {tr('models.refreshed', { n: models.length })}
        </p>
      )}

      {refreshing || (q.isLoading && !q.data) ? (
        <div data-testid="models-skeleton" aria-busy="true">
          <p className="ai-small ai-muted">{tr('models.loading')}</p>
          <SkeletonRows rows={6} height={24} />
        </div>
      ) : (
        <ModelTable rows={rows} selected={selected} onSelect={onSelect} />
      )}

      {!refreshing && q.data && (
        <p className="ai-small ai-muted" data-testid="models-count">
          {tr('models.shown', { n: rows.length, total: models.length })} · {tr('models.dash')}
          {q.data.cached ? ` · ${tr('models.cached')}` : ''}
        </p>
      )}
      {!refreshing && q.data && rows.length === 0 && <Note>{tr('models.empty')}</Note>}
      <ManualInput value={manual} onChange={setManual} onUse={() => manual.trim() && onSelect(manual.trim())} />
    </div>
  );
}

function ModelTable({ rows, selected, onSelect }: { rows: ModelInfo[]; selected: string; onSelect: (id: string) => void }) {
  const tr = useAiT();
  if (rows.length === 0) return null;
  return (
    <div className="bc-table-wrap ai-models">
      <table className="bc-table" aria-label={tr('models.table')} data-testid="models-table">
        <thead>
          <tr>
            <th scope="col">{tr('models.col.model')}</th>
            <th scope="col" style={{ textAlign: 'right' }}>{tr('models.col.ctx')}</th>
            <th scope="col">{tr('models.col.caps')}</th>
            <th scope="col" style={{ textAlign: 'right' }}>{tr('models.col.price')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr
              key={m.id}
              tabIndex={0}
              aria-selected={m.id === selected}
              onClick={() => onSelect(m.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(m.id);
                }
              }}
              data-testid={`model-row-${m.id}`}
            >
              <td className="ai-mono" title={m.description ?? m.name ?? m.id}>
                {m.id === selected ? '● ' : ''}
                {m.id}
                {m.installed ? <span className="ai-small ai-ok"> · {tr('models.installed')}</span> : null}
              </td>
              <td className="ai-mono" style={{ textAlign: 'right' }}>{formatContext(m.context_length)}</td>
              <td className="ai-small">{formatCaps(m)}</td>
              <td className="ai-mono" style={{ textAlign: 'right' }}>{formatPricing(m.pricing)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ManualInput({ value, onChange, onUse }: { value: string; onChange: (v: string) => void; onUse: () => void }) {
  const tr = useAiT();
  return (
    <div className="ai-row ai-row--end">
      <div className="ai-grow">
        <Input
          label={tr('models.manual')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={tr('models.manualPh')}
          onKeyDown={(e) => e.key === 'Enter' && onUse()}
          data-testid="models-manual"
        />
      </div>
      <Button size="md" onClick={onUse} disabled={!value.trim()}>
        {tr('models.use')}
      </Button>
    </div>
  );
}
