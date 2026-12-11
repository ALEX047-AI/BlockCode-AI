/** Быстрый переключатель (щелчок по AiChip): активный профиль, модель, другие профили, вход в AICM. */
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Power, Settings } from 'lucide-react';
import { Button, Icon, Input, Kbd, useFocusTrap, useLayer } from '../../ds';
import { api } from '../../api/api';
import { useAiStatus } from '../../api/hooks';
import { toast } from '../../state/notifications';
import { useAiT } from '../i18n';
import { aiApi } from '../aiApi';
import { invalidateAi, useModels, useProfilesX, useProviders } from '../queries';
import { useAiUi } from '../store';
import { formatContext, formToInput, isCodeModel, profileToForm, providerTitle, statusTone } from './model';

export function QuickSwitch() {
  const open = useAiUi((s) => s.quickSwitchOpen);
  if (!open) return null;
  return <QuickSwitchPopover />;
}

function QuickSwitchPopover() {
  const tr = useAiT();
  const qc = useQueryClient();
  const setOpen = useAiUi((s) => s.setQuickSwitch);
  const openAicm = useAiUi((s) => s.openAicm);
  const status = useAiStatus().data;
  const profiles = useProfilesX().data ?? [];
  const providers = useProviders().data ?? [];
  const active = profiles.find((p) => p.id === status?.active_profile_id) ?? null;
  const modelsData = useModels(active?.id ?? null).data;
  const models = useMemo(() => modelsData?.models ?? [], [modelsData]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useLayer(true, close);
  useFocusTrap(ref, true);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = models.filter((m) => !q || m.id.toLowerCase().includes(q));
    // Сначала выбранная, затем модели для кода.
    return list.sort((a, b) => Number(b.id === active?.default_model) - Number(a.id === active?.default_model) || Number(isCodeModel(b)) - Number(isCodeModel(a))).slice(0, 8);
  }, [models, query, active?.default_model]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      invalidateAi(qc);
    } catch (e) {
      toast.err(tr('qs.failed'), { message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const pickModel = (id: string) =>
    run(async () => {
      if (!active) return;
      await aiApi.updateProfile(active.id, { ...formToInput(profileToForm(active)), default_model: id });
      close();
    });

  return createPortal(
    <div className="ai-qs-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={ref} className="ai-qs" role="dialog" aria-modal="true" aria-label={tr('qs.title')} data-testid="quickswitch">
        {!profiles.length ? (
          <div className="ai-form">
            <p className="ai-small">{tr('qs.none')}</p>
            <Button variant="ai" onClick={() => openAicm({ newProvider: 'openrouter' })} data-testid="qs-connect-openrouter">
              {tr('cta.openrouter')}
            </Button>
            <Button onClick={() => openAicm({ newProvider: 'ollama' })}>{tr('cta.ollama')}</Button>
          </div>
        ) : (
          <>
            {active && (
              <div className="ai-qs__active">
                <span className={`bc-dot bc-dot--${statusTone(status?.enabled ? status.status : 'disabled')}`} aria-hidden="true" />
                <span className="ai-grow">
                  <strong>{active.name}</strong> · {providerTitle(active.provider, providers)}
                  <span className="ai-small ai-muted ai-block">{tr(`status.short.${status?.enabled ? status.status : 'disabled'}`)}</span>
                </span>
                {active.latency_ms != null && <span className="ai-small ai-mono">{tr('common.ms', { n: active.latency_ms })}</span>}
              </div>
            )}
            {active && (
              <>
                <div className="ai-qs__label">{tr('qs.model')}</div>
                {models.length > 8 && <Input size="sm" search value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('models.search')} aria-label={tr('models.search')} />}
                <ul className="ai-list" data-testid="qs-models">
                  {shown.map((m) => (
                    <li key={m.id}>
                      <button type="button" className="ai-list__item" aria-current={m.id === active.default_model} onClick={() => void pickModel(m.id)} disabled={busy}>
                        <span className="ai-grow ai-mono bc-ellipsis">{m.id}</span>
                        <span className="ai-small ai-muted">{formatContext(m.context_length)}</span>
                      </button>
                    </li>
                  ))}
                  {!shown.length && <li className="ai-small ai-muted ai-pad">{active.default_model || tr('qs.noModels')}</li>}
                </ul>
              </>
            )}
            <div className="ai-qs__label">{tr('qs.profile')}</div>
            <ul className="ai-list" data-testid="qs-profiles">
              {profiles.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="ai-list__item"
                    aria-current={p.id === active?.id}
                    disabled={busy}
                    onClick={() => void run(async () => {
                      await aiApi.activateProfile(p.id);
                      close();
                    })}
                  >
                    <span className={`bc-dot bc-dot--${statusTone(p.status)}`} aria-hidden="true" />
                    <span className="ai-grow bc-ellipsis">{p.name} · {providerTitle(p.provider, providers)}</span>
                    <span className="ai-small ai-muted">{tr(`status.short.${p.status}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="ai-qs__foot">
          <button type="button" className="ai-list__item" onClick={() => openAicm({ profileId: active?.id })} data-testid="qs-open-aicm">
            <Icon icon={Settings} size={14} />
            <span className="ai-grow">{tr('qs.openAicm')}</span>
            <Kbd>Ctrl Alt A</Kbd>
          </button>
          {status && (
            <button type="button" className="ai-list__item" onClick={() => void run(() => (status.enabled ? api.aiDisable() : api.aiEnable()))} disabled={busy}>
              <Icon icon={Power} size={14} />
              <span className="ai-grow">{status.enabled ? tr('qs.disable') : tr('qs.enable')}</span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
