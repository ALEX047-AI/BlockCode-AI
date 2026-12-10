import type { LucideIcon } from 'lucide-react';

export type { LucideIcon };

export interface IconProps {
  icon: LucideIcon;
  /** 16 или 20 px по COMPONENTS.md. */
  size?: 16 | 20 | 14 | 12;
  className?: string;
  label?: string;
}

/** Контурная иконка lucide: линия 1.4, скруглённые концы. Декоративная, если нет label. */
export function Icon({ icon: Cmp, size = 16, className, label }: IconProps) {
  return (
    <Cmp
      size={size}
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      focusable="false"
    />
  );
}
