import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

/* -------------------------------------------------------------- Checkbox */

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
}

export function Checkbox({ checked, onChange, label, disabled, ...rest }: CheckboxProps) {
  return (
    <label className={`bc-check${disabled ? ' bc-check--disabled' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} {...rest} />
      <span>{label}</span>
    </label>
  );
}

/* ----------------------------------------------------------------- Radio */

export interface RadioOption<V extends string> {
  value: V;
  label: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<V extends string> {
  value: V;
  options: RadioOption<V>[];
  onChange: (v: V) => void;
  name?: string;
  label?: string;
  direction?: 'row' | 'column';
}

export function RadioGroup<V extends string>({ value, options, onChange, name, label, direction = 'column' }: RadioGroupProps<V>) {
  const auto = useId();
  const groupName = name ?? auto;
  return (
    <div role="radiogroup" aria-label={label} style={{ display: 'flex', flexDirection: direction, gap: direction === 'row' ? 16 : 6, flexWrap: 'wrap' }}>
      {options.map((o) => (
        <Radio key={o.value} name={groupName} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} label={o.label} />
      ))}
    </div>
  );
}

export function Radio({ checked, onChange, label, name, disabled }: { checked: boolean; onChange: () => void; label: ReactNode; name: string; disabled?: boolean }) {
  return (
    <label className={`bc-check${disabled ? ' bc-check--disabled' : ''}`}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

/* ---------------------------------------------------------------- Switch */

export interface SwitchProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  /** Скрытая подпись, если видимой нет. */
  'aria-label'?: string;
  disabled?: boolean;
  id?: string;
}

export function Switch({ checked, onChange, label, disabled, id, 'aria-label': ariaLabel }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={ariaLabel}
      className="bc-switch"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="bc-switch__track" aria-hidden="true">
        <span className="bc-switch__thumb" />
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}

/* ---------------------------------------------------------------- Slider */

export interface SliderProps {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  label: string;
  format?: (v: number) => string;
  disabled?: boolean;
}

export function Slider({ value, onChange, min, max, step = 1, label, format, disabled }: SliderProps) {
  return (
    <div className="bc-slider">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={format ? format(value) : undefined}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="bc-slider__value">{format ? format(value) : value}</span>
    </div>
  );
}

/* ------------------------------------------------------ SegmentedControl */

export interface SegmentOption<V extends string> {
  value: V;
  label: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<V extends string> {
  value: V;
  options: SegmentOption<V>[];
  onChange: (v: V) => void;
  label: string;
}

/** Сегментированный переключатель (radiogroup, стрелки ←/→). */
export function SegmentedControl<V extends string>({ value, options, onChange, label }: SegmentedControlProps<V>) {
  const enabled = options.filter((o) => !o.disabled);
  const move = (dir: 1 | -1) => {
    const i = enabled.findIndex((o) => o.value === value);
    const next = enabled[(i + dir + enabled.length) % enabled.length];
    if (next) onChange(next.value);
  };
  return (
    <div
      className="bc-seg"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          move(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          move(-1);
        }
      }}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          className="bc-seg__item"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
