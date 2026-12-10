import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Cpu, Globe, Server, X } from 'lucide-react';
import { Icon } from './Icon';
import type { ConnectionKind } from '../api/types';

export type StatusTone = 'ok' | 'acc' | 'warn' | 'err' | 'fg3';

/* ------------------------------------------------------------- StatusDot */

export interface StatusDotProps {
  status: StatusTone;
  /** Текст обязателен: статус никогда не передаётся только цветом. */
  children: ReactNode;
}

export function StatusDot({ status, children }: StatusDotProps) {
  return (
    <span className="bc-status">
      <span className={`bc-dot bc-dot--${status}`} aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ Chip */

export interface ChipProps {
  children: ReactNode;
  on?: boolean;
  /** Статус-точка перед текстом. */
  dot?: StatusTone;
  /** Рамка --ai: чипы контекста AI. */
  ai?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  title?: string;
}

export function Chip({ children, on, dot, ai, onClick, onRemove, removeLabel, title }: ChipProps) {
  const { t } = useTranslation();
  const className = `bc-chip${on ? ' bc-chip--on' : ''}${ai ? ' bc-chip--ai' : ''}`;
  const content = (
    <>
      {dot && <span className={`bc-dot bc-dot--${dot}`} aria-hidden="true" />}
      <span className="bc-ellipsis">{children}</span>
    </>
  );
  if (onClick && !onRemove) {
    return (
      <button type="button" className={className} aria-pressed={on} onClick={onClick} title={title}>
        {content}
      </button>
    );
  }
  return (
    <span className={className} title={title}>
      {content}
      {onRemove && (
        <button type="button" className="bc-chip__remove" aria-label={removeLabel ?? t('ds.remove')} onClick={onRemove}>
          <Icon icon={X} size={12} />
        </button>
      )}
    </span>
  );
}

/* --------------------------------------------------------------- AiBadge */

/** Метка происхождения AI. */
export function AiBadge({ title }: { title?: string }) {
  const { t } = useTranslation();
  return (
    <span className="bc-aibadge" title={title ?? t('ds.aiOrigin')} aria-label={title ?? t('ds.aiOrigin')}>
      AI
    </span>
  );
}

/* --------------------------------------------------------- ConnKindBadge */

const KIND_ICON = { local: Cpu, custom_server: Server, external: Globe } as const;

export function ConnKindBadge({ kind }: { kind: ConnectionKind }) {
  const { t } = useTranslation();
  return (
    <span className={`bc-connkind bc-connkind--${kind}`}>
      <Icon icon={KIND_ICON[kind]} size={12} />
      {t(`ds.connKind.${kind}`)}
    </span>
  );
}

/* ------------------------------------------------------------------- Kbd */

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="bc-kbd">{children}</kbd>;
}
