/**
 * Расхождение блоков и кода (Block-Diverge): баннер над холстом и диалог с вариантами разрешения.
 * Пока расхождение не разрешено, генерация кода из блоков для файла приостановлена.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Blocks, Code2, RotateCcw, Sparkles } from 'lucide-react';
import { Banner, Button, Checkbox, Dialog, OptionCardGroup } from '../../ds';
import type { CheckResult, DivergenceAction } from '../../sync';
import { formatLineRanges } from '../../sync';
import { DiffView } from '../../editor/DiffView';

export interface DivergenceBannerProps {
  check: CheckResult;
  path: string;
  onResolve: () => void;
  onAi: () => void;
}

export function DivergenceBanner({ check, path, onResolve, onAi }: DivergenceBannerProps) {
  const { t } = useTranslation();
  const lines = formatLineRanges(check.manual_edit_lines);
  const unsupported = check.details.unsupported?.length ?? 0;
  return (
    <div data-testid="divergence-banner">
      <Banner
        kind={check.state === 'conflict' ? 'err' : 'warn'}
        title={t('bcBlocks:diverge.bannerTitle')}
        actions={
          <>
            <Button size="sm" onClick={onResolve}>{t('bcBlocks:diverge.resolve')}</Button>
            <Button size="sm" variant="ai" icon={Sparkles} onClick={onAi}>{t('bcBlocks:diverge.aiBlocks')}</Button>
          </>
        }
      >
        {t(`bcBlocks:diverge.state.${check.state}`, { path })}
        {lines ? ` ${t('bcBlocks:diverge.lines', { lines })}` : ''}
        {unsupported ? ` ${t('bcBlocks:diverge.unsupported', { count: unsupported })}` : ''}
        {' '}
        {t('bcBlocks:diverge.suspended')}
      </Banner>
    </div>
  );
}

export interface DivergenceDialogProps {
  open: boolean;
  check: CheckResult;
  path: string;
  /** Код из блоков и текущий код файла — для сравнения в диалоге. */
  generated: string;
  current: string;
  busy: DivergenceAction | null;
  alwaysImport: boolean;
  onAlwaysImport: (v: boolean) => void;
  onAction: (a: DivergenceAction) => void;
  onLater: () => void;
}

export function DivergenceDialog({ open, check, path, generated, current, busy, alwaysImport, onAlwaysImport, onAction, onLater }: DivergenceDialogProps) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<DivergenceAction>('import_to_blocks');
  const lines = formatLineRanges(check.manual_edit_lines) || '—';
  const unsupported = check.details.unsupported ?? [];
  return (
    <Dialog
      open={open}
      onClose={onLater}
      width={1040}
      dismissible={!busy}
      title={t('bcBlocks:diverge.title', { path })}
      description={t('bcBlocks:diverge.desc', { lines })}
      footer={
        <>
          <span className="bc-faint" style={{ flex: 1 }}>{t('bcBlocks:diverge.suspended')}</span>
          <Button onClick={onLater} disabledReason={busy ? t('bcBlocks:diverge.busy') : undefined}>{t('bcBlocks:diverge.later')}</Button>
          <Button variant={choice === 'ai_suggest_blocks' ? 'ai' : 'primary'} loading={busy === choice} onClick={() => onAction(choice)} data-testid="diverge-apply">
            {t(`bcBlocks:diverge.action.${choice}.button`)}
          </Button>
        </>
      }
    >
      <div className="bc-diverge">
        <div className="bc-diverge__diff">
          <DiffView original={generated} modified={current} language="python" originalLabel={t('bcBlocks:diverge.fromBlocks')} modifiedLabel={t('bcBlocks:diverge.currentCode')} height={360} />
          {unsupported.length > 0 && (
            <Banner kind="warn" title={t('bcBlocks:diverge.unsupportedTitle')}>
              {unsupported.map((u) => `${u.line}–${u.end_line}: ${u.message}`).join('; ')}
            </Banner>
          )}
        </div>
        <div className="bc-diverge__options">
          <div className="bc-label">{t('bcBlocks:diverge.how')}</div>
          <OptionCardGroup
            label={t('bcBlocks:diverge.how')}
            value={choice}
            onChange={setChoice}
            options={(['import_to_blocks', 'keep_code_block', 'revert_code', 'ai_suggest_blocks'] as DivergenceAction[]).map((a) => ({
              value: a,
              icon: a === 'import_to_blocks' ? Blocks : a === 'keep_code_block' ? Code2 : a === 'revert_code' ? RotateCcw : Sparkles,
              title: a === 'ai_suggest_blocks' ? <span className="bc-diverge__ai">{t(`bcBlocks:diverge.action.${a}.title`)}</span> : t(`bcBlocks:diverge.action.${a}.title`),
              description: t(`bcBlocks:diverge.action.${a}.desc`, { lines }),
            }))}
          />
          <Checkbox checked={alwaysImport} onChange={onAlwaysImport} label={t('bcBlocks:diverge.always')} />
        </div>
      </div>
    </Dialog>
  );
}
