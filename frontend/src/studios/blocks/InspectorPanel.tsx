/**
 * Инспектор блока (правая панель Block Studio): тип и категория, исполняемость (executable:false с
 * причиной), read-only код-блок, строки Python, upg_id и «Показать в…» (код, карта, трасса).
 */
import { useTranslation } from 'react-i18next';
import { Blocks, Code2, Map as MapIcon, Activity, Sparkles } from 'lucide-react';
import { Banner, Button, Chip, EmptyState, StatusDot } from '../../ds';
import type { DockPanelProps } from '../../shell/dockRegistry';
import { availability, reveal, useProjectGraph } from '../../upg';
import { askAi } from '../../shell/events';
import { specOf } from './vocabulary';
import { categoryName } from './blockly/toolbox';
import { useBlocksStudio, getBlockMenuHandlers } from './store';

export function BlockInspectorPanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const sel = useBlocksStudio((s) => s.selected);
  const graph = useProjectGraph(pid).data?.graph ?? null;
  if (!sel) return <EmptyState icon={Blocks} title={t('bcBlocks:inspector.empty')} description={t('bcBlocks:inspector.emptyDesc')} />;
  const spec = specOf(sel.type);
  const target = sel.upgId ?? sel.blockNodeId;
  const av = (p: 'code' | 'map' | 'exec') => availability(p, target, graph);
  const reason = (a: true | string) => (a === true ? undefined : t(a));
  return (
    <div className="bc-block-inspector" data-testid="block-inspector">
      <div className="bc-label">{t('bcBlocks:inspector.block')}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong className="bc-mono">{sel.type}</strong>
        {spec && <Chip>{categoryName(spec.category)}</Chip>}
      </div>
      <dl className="bc-kv">
        <dt>ID</dt>
        <dd className="bc-mono">#{sel.id}</dd>
        {spec?.title && (<><dt>{t('bcBlocks:inspector.title')}</dt><dd>{spec.title}</dd></>)}
        <dt>Python</dt>
        <dd className="bc-mono">{sel.line ? `${sel.path}:${sel.line}${sel.endLine && sel.endLine !== sel.line ? `–${sel.endLine}` : ''}` : t('bcBlocks:inspector.notGenerated')}</dd>
        {spec && (<><dt>{t('bcBlocks:inspector.template')}</dt><dd className="bc-mono" style={{ whiteSpace: 'pre-wrap' }}>{spec.python}</dd></>)}
        <dt>UPG</dt>
        <dd className="bc-mono" style={{ overflowWrap: 'anywhere' }}>{sel.upgId ?? t('bcBlocks:inspector.noUpg')}</dd>
      </dl>
      {spec && (
        <StatusDot status={spec.executable ? 'ok' : 'warn'}>
          {spec.executable ? t('bcBlocks:inspector.executable') : t('bcBlocks:inspector.notExecutable')}
        </StatusDot>
      )}
      {spec && <div className="bc-faint" style={{ fontSize: 12 }}>{spec.executable_reason}</div>}
      {spec?.read_only && <Banner kind="warn" title={t('bcBlocks:inspector.readOnly')}>{t('bcBlocks:inspector.readOnlyDesc')}</Banner>}
      {sel.disabled && <Banner kind="info">{t('bcBlocks:inspector.disabled')}</Banner>}
      {sel.comment && (<><div className="bc-label">{t('bcBlocks:inspector.comment')}</div><div style={{ whiteSpace: 'pre-wrap' }}>{sel.comment}</div></>)}
      <div className="bc-label">{t('reveal.showIn')}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Button size="sm" variant="ghost" icon={Code2} style={{ justifyContent: 'flex-start' }} disabledReason={reason(av('code'))} onClick={() => getBlockMenuHandlers()?.showIn(sel.id, 'code')}>
          {t('bcBlocks:menu.showCode')}
        </Button>
        <Button size="sm" variant="ghost" icon={MapIcon} style={{ justifyContent: 'flex-start' }} disabledReason={reason(av('map'))} onClick={() => void reveal(target, 'map', { pid })}>
          {t('bcBlocks:menu.showMap')}
        </Button>
        <Button size="sm" variant="ghost" icon={Activity} style={{ justifyContent: 'flex-start' }} disabledReason={reason(av('exec'))} onClick={() => void reveal(target, 'exec', { pid })}>
          {t('bcBlocks:menu.showTrace')}
        </Button>
        <Button size="sm" variant="ai" icon={Sparkles} style={{ justifyContent: 'flex-start' }} onClick={() => askAi(t('bcBlocks:menu.explainQuestion', { type: sel.type, path: sel.path, line: sel.line ?? '?' }), target)}>
          {t('bcBlocks:menu.explain')}
        </Button>
      </div>
    </div>
  );
}
