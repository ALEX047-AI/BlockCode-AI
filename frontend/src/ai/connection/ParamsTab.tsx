/** Вкладка «Параметры»: значения по умолчанию профиля с проверкой по контексту модели. */
import { NumberInput, Note, Select, Slider } from '../../ds';
import type { AiParams } from '../../api/types';
import { useAiT } from '../i18n';
import { formatContext, type ParamErrors } from './model';

export interface ParamsTabProps {
  params: AiParams;
  onChange: (p: AiParams) => void;
  errors: ParamErrors;
  contextLength?: number | null;
  model: string;
}

export function ParamsTab({ params, onChange, errors, contextLength, model }: ParamsTabProps) {
  const tr = useAiT();
  const set = <K extends keyof AiParams>(k: K, v: AiParams[K] | null) => {
    if (v === null) return;
    onChange({ ...params, [k]: v });
  };
  const err = (k: keyof AiParams) => {
    const e = errors[k];
    return e ? tr(`params.err.${e.key}`, e.vars) : undefined;
  };
  return (
    <div className="ai-form" data-testid="aicm-tab-params">
      <Note>
        {contextLength
          ? tr('params.modelCtx', { model, ctx: formatContext(contextLength), n: contextLength })
          : tr('params.modelCtxUnknown', { model: model || '—' })}
      </Note>
      <div className="ai-grid2">
        <div>
          <Slider label={tr('params.temperature')} value={params.temperature} min={0} max={2} step={0.05} onChange={(v) => set('temperature', Math.round(v * 100) / 100)} format={(v) => v.toFixed(2)} />
          <p className="ai-small ai-muted">{tr('params.temperatureHint')}</p>
        </div>
        <div>
          <Slider label="Top-p" value={params.top_p} min={0} max={1} step={0.05} onChange={(v) => set('top_p', Math.round(v * 100) / 100)} format={(v) => v.toFixed(2)} />
        </div>
        <NumberInput id="aicm-field-max_tokens" label={tr('params.maxTokens')} value={params.max_tokens} min={1} max={1_000_000} onChange={(v) => set('max_tokens', v)} error={err('max_tokens')} data-testid="param-max-tokens" />
        <NumberInput id="aicm-field-context_limit" label={tr('params.contextLimit')} value={params.context_limit} min={256} max={2_000_000} step={1000} onChange={(v) => set('context_limit', v)} error={err('context_limit')} hint={tr('params.contextLimitHint')} data-testid="param-context-limit" />
        <NumberInput id="aicm-field-timeout_sec" label={tr('params.timeout')} value={params.timeout_sec} min={1} max={600} onChange={(v) => set('timeout_sec', v)} error={err('timeout_sec')} data-testid="param-timeout" />
        <NumberInput id="aicm-field-retries" label={tr('params.retries')} value={params.retries} min={0} max={5} onChange={(v) => set('retries', v)} error={err('retries')} hint={tr('params.retriesHint')} />
        <NumberInput id="aicm-field-parallel" label={tr('params.parallel')} value={params.parallel} min={1} max={8} onChange={(v) => set('parallel', v)} error={err('parallel')} />
        <Select<'on' | 'off'>
          label={tr('params.stream')}
          value={params.stream ? 'on' : 'off'}
          onChange={(v) => set('stream', v === 'on')}
          options={[
            { value: 'on', label: tr('params.streamOn') },
            { value: 'off', label: tr('params.streamOff') },
          ]}
        />
      </div>
      <p className="ai-small ai-muted">{tr('params.note')}</p>
    </div>
  );
}
