import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { Icon, type LucideIcon } from './Icon';
import { Spinner } from './Feedback';
import { Tooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'ai';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  loading?: boolean;
  /** Состояние ошибки (красная рамка), например после неудачного действия. */
  error?: boolean;
  /** Нажатое/включённое состояние для кнопок-переключателей. */
  pressed?: boolean;
  /**
   * Причина недоступности. Кнопка остаётся фокусируемой (aria-disabled),
   * чтобы подсказку можно было прочитать с клавиатуры.
   */
  disabledReason?: string;
  children?: ReactNode;
}

function cls(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconRight, loading, error, pressed, disabledReason, disabled, className, children, onClick, type, ...rest },
  ref,
) {
  const softDisabled = !!disabledReason && !disabled;
  const iconOnly = !children && !!icon;
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (softDisabled || loading) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  };
  const btn = (
    <button
      ref={ref}
      type={type ?? 'button'}
      className={cls(
        'bc-btn',
        `bc-btn--${variant}`,
        size !== 'md' && `bc-btn--${size}`,
        iconOnly && 'bc-btn--icon',
        error && 'bc-btn--error',
        pressed && 'bc-btn--pressed',
        className,
      )}
      disabled={disabled}
      aria-disabled={softDisabled || undefined}
      aria-busy={loading || undefined}
      aria-pressed={pressed === undefined ? undefined : pressed}
      aria-invalid={error || undefined}
      onClick={handleClick}
      {...rest}
    >
      {loading ? <Spinner size={size === 'lg' ? 16 : 14} /> : icon ? <Icon icon={icon} size={size === 'lg' ? 16 : 14} /> : null}
      {children}
      {iconRight && <Icon icon={iconRight} size={14} />}
    </button>
  );
  if (disabledReason) return <Tooltip content={disabledReason}>{btn}</Tooltip>;
  return btn;
});

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon'> {
  icon: LucideIcon;
  /** Обязательная доступная подпись (она же подсказка). */
  label: string;
  /** Показывать подсказку по наведению. */
  tooltip?: boolean;
}

/** Квадратная кнопка с иконкой; label — aria-label и подсказка. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = 'ghost', tooltip = true, disabledReason, ...rest },
  ref,
) {
  const btn = <Button ref={ref} variant={variant} icon={icon} aria-label={label} disabledReason={disabledReason} {...rest} />;
  if (tooltip && !disabledReason) return <Tooltip content={label}>{btn}</Tooltip>;
  return btn;
});
