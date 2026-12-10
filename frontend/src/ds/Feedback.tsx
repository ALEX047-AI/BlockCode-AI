import type { CSSProperties, ReactNode } from 'react';
import { CircleCheck, CircleExclamationPoint, Info, LoaderCircle, TriangleExclamationPoint } from 'lucide-react';
import { Icon, type LucideIcon } from './Icon';

/* --------------------------------------------------------------- Spinner */

export function Spinner({ size = 16, label }: { size?: 12 | 14 | 16 | 20; label?: string }) {
  return (
    <span className="bc-spinner" role={label ? 'status' : undefined} aria-label={label}>
      <Icon icon={LoaderCircle} size={size === 20 ? 20 : size === 12 ? 12 : size === 14 ? 14 : 16} />
    </span>
  );
}

/* --------------------------------------------------------------- Banner */

export type BannerKind = 'info' | 'warn' | 'err' | 'ok';

const BANNER_ICON: Record<BannerKind, LucideIcon> = {
  info: Info,
  warn: TriangleExclamationPoint,
  err: CircleExclamationPoint,
  ok: CircleCheck,
};

export interface BannerProps {
  kind?: BannerKind;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  /** Без скругления и боковых рамок — для полосы под TopBar. */
  flush?: boolean;
  icon?: LucideIcon;
}

export function Banner({ kind = 'info', title, children, actions, flush, icon }: BannerProps) {
  return (
    <div
      className={`bc-banner bc-banner--${kind}${flush ? ' bc-banner--flush' : ''}`}
      role={kind === 'err' ? 'alert' : 'status'}
    >
      <span className="bc-banner__icon">
        <Icon icon={icon ?? BANNER_ICON[kind]} />
      </span>
      <div className="bc-banner__text">
        {title && <span className="bc-banner__title">{title}</span>}
        {title && children ? ' ' : null}
        {children}
      </div>
      {actions && <div className="bc-banner__actions">{actions}</div>}
    </div>
  );
}

/* ----------------------------------------------------------------- Note */

export function Note({ children, tone }: { children: ReactNode; tone?: 'ai' | 'warn' | 'acc' }) {
  return <div className={`bc-note${tone ? ` bc-note--${tone}` : ''}`}>{children}</div>;
}

/* ------------------------------------------------------------ EmptyState */

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}

export function EmptyState({ icon, title, description, actions, children }: EmptyStateProps) {
  return (
    <div className="bc-empty">
      {icon && (
        <span className="bc-empty__icon">
          <Icon icon={icon} size={20} />
        </span>
      )}
      <h2 className="bc-empty__title">{title}</h2>
      {description && <p className="bc-empty__desc">{description}</p>}
      {children}
      {actions && <div className="bc-empty__actions">{actions}</div>}
    </div>
  );
}

/* -------------------------------------------------------------- Skeleton */

export function Skeleton({ width = '100%', height = 12, style }: { width?: number | string; height?: number | string; style?: CSSProperties }) {
  return <span className="bc-skeleton" aria-hidden="true" style={{ width, height, ...style }} />;
}

/** Несколько строк-скелетов (загрузка списков и таблиц). */
export function SkeletonRows({ rows = 5, height = 20 }: { rows?: number; height?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 8 }} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={height} width={`${92 - ((i * 13) % 30)}%`} />
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- Progress */

export interface ProgressProps {
  /** 0..1; undefined — неопределённый прогресс. */
  value?: number;
  label?: ReactNode;
  error?: boolean;
}

export function Progress({ value, label, error }: ProgressProps) {
  const pct = value === undefined ? undefined : Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className={`bc-progress${error ? ' bc-progress--err' : ''}`}>
      {label && (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span>{label}</span>
          {pct !== undefined && <span className="bc-mono">{pct} %</span>}
        </div>
      )}
      <div
        className="bc-progress__track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={typeof label === 'string' ? label : undefined}
      >
        <div
          className={`bc-progress__bar${pct === undefined ? ' bc-progress__bar--indeterminate' : ''}`}
          style={pct === undefined ? undefined : { width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
