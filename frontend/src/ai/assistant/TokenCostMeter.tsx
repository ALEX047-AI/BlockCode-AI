/** TokenCostMeter: «≈ N / лимит токенов · ≈ $X» по /ai/context-preview (до отправки). */
import { ConnKindBadge, Spinner } from '../../ds';
import { useAiT } from '../i18n';
import { previewCost, type ContextPreviewX } from '../aiApi';
import { formatTokens, formatUsd } from '../connection/model';

export function TokenCostMeter({ preview, loading, limit, error }: { preview: ContextPreviewX | null; loading: boolean; limit?: number | null; error?: string | null }) {
  const tr = useAiT();
  if (error) return <span className="ai-small ai-muted" data-testid="token-meter">{error}</span>;
  if (!preview) return <span className="ai-small ai-muted" data-testid="token-meter">{loading ? <Spinner size={12} /> : '—'}</span>;
  const cost = previewCost(preview);
  const tokens = `≈ ${formatTokens(preview.input_tokens)}${limit ? ` / ${formatTokens(limit)}` : ''} ${tr('meter.tokens')}`;
  let money: string;
  if (preview.kind === 'local') money = tr('cost.local');
  else if (cost.cost_usd == null) money = tr('cost.unavailable');
  else money = `≈ ${formatUsd(cost.cost_usd)}`;
  return (
    <span className="ai-meter ai-small" data-testid="token-meter" title={preview.tokens_note ?? cost.note}>
      <ConnKindBadge kind={preview.kind} />
      <span className="ai-mono">{tokens}</span>
      <span aria-hidden="true">·</span>
      <span className="ai-mono" data-testid="token-meter-cost">{money}</span>
      {loading && <Spinner size={12} />}
    </span>
  );
}
