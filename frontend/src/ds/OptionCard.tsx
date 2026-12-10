/**
 * OptionCard: крупный выбор (онбординг, первый запуск Hub, темы).
 * С selected — role="radio" внутри группы (role="radiogroup" задаёт родитель), без — обычная кнопка.
 */
import type { ReactNode } from 'react';
import { Icon, type LucideIcon } from './Icon';

export interface OptionCardProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  /** Выбрана ли карточка; undefined — карточка-действие. */
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
  /** Дополнительное содержимое (превью темы и т. п.). */
  children?: ReactNode;
  'data-testid'?: string;
}

export function OptionCard({ title, description, icon, selected, disabled, onClick, children, 'data-testid': testId }: OptionCardProps) {
  const isRadio = selected !== undefined;
  return (
    <button
      type="button"
      className="bc-option-card"
      role={isRadio ? 'radio' : undefined}
      aria-checked={isRadio ? selected : undefined}
      tabIndex={isRadio && !selected ? -1 : undefined}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      {icon && (
        <span className="bc-option-card__icon">
          <Icon icon={icon} size={16} />
        </span>
      )}
      <span className="bc-option-card__text">
        <span className="bc-option-card__title">{title}</span>
        {description && <span className="bc-option-card__desc">{description}</span>}
        {children}
      </span>
    </button>
  );
}

/**
 * Группа карточек-радио: стрелки перемещают выбор (как у SegmentedControl).
 */
export function OptionCardGroup<V extends string>({
  value,
  options,
  onChange,
  label,
  columns = 1,
}: {
  value: V;
  options: { value: V; title: ReactNode; description?: ReactNode; icon?: LucideIcon; children?: ReactNode; disabled?: boolean }[];
  onChange: (v: V) => void;
  label: string;
  columns?: number;
}) {
  const enabled = options.filter((o) => !o.disabled);
  const move = (dir: 1 | -1) => {
    const i = enabled.findIndex((o) => o.value === value);
    const next = enabled[(i + dir + enabled.length) % enabled.length];
    if (next) {
      onChange(next.value);
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-option-value="${CSS.escape(next.value)}"] button`);
        el?.focus();
      });
    }
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="bc-option-grid"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
          e.preventDefault();
          move(1);
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
          e.preventDefault();
          move(-1);
        }
      }}
    >
      {options.map((o) => (
        <span key={o.value} data-option-value={o.value} className="bc-option-grid__cell">
          <OptionCard title={o.title} description={o.description} icon={o.icon} selected={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)}>
            {o.children}
          </OptionCard>
        </span>
      ))}
    </div>
  );
}
