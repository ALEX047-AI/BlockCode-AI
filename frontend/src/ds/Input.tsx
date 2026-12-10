import {
  forwardRef,
  useId,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { useTranslation } from 'react-i18next';
import { CircleExclamationPoint, ClipboardPaste, Eye, EyeOff, Search } from 'lucide-react';
import { Icon } from './Icon';
import { IconButton } from './Button';

/* ----------------------------------------------------------------- Field */

export interface FieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}

/** Подпись + контрол + подсказка/ошибка. */
export function Field({ label, hint, error, htmlFor, children }: FieldProps) {
  return (
    <div className="bc-field">
      {label && (
        <label className="bc-field__label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      {children}
      {error ? (
        <span className="bc-field__error" role="alert">
          <Icon icon={CircleExclamationPoint} size={12} />
          {error}
        </span>
      ) : hint ? (
        <span className="bc-field__hint">{hint}</span>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------------- Input */

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Пропорциональный шрифт вместо моноширинного (для текстов, не значений). */
  sans?: boolean;
  size?: 'sm' | 'md';
  /** Иконка поиска слева. */
  search?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, sans, size = 'md', search, id, className, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  const input = (
    <input
      ref={ref}
      id={inputId}
      className={`bc-input${sans ? ' bc-input--sans' : ''}${size === 'sm' ? ' bc-input--sm' : ''}${className ? ` ${className}` : ''}`}
      aria-invalid={error ? true : undefined}
      {...rest}
    />
  );
  const control = search ? (
    <span className="bc-input-wrap bc-input-wrap--icon">
      <span className="bc-input-wrap__icon">
        <Icon icon={Search} size={14} />
      </span>
      {input}
    </span>
  ) : (
    input
  );
  if (!label && !hint && !error) return control;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={inputId}>
      {control}
    </Field>
  );
});

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, hint, error, id, ...rest },
  ref,
) {
  const auto = useId();
  const tid = id ?? auto;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={tid}>
      <textarea ref={ref} id={tid} className="bc-input bc-input--sans" aria-invalid={error ? true : undefined} {...rest} />
    </Field>
  );
});

/* ----------------------------------------------------------- NumberInput */

export interface NumberInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type'> {
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
}

/** Числовое поле: ограничение min/max при потере фокуса, пустое значение → null. */
export function NumberInput({ value, onChange, min, max, step = 1, onBlur, ...rest }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null || Number.isNaN(value) ? '' : String(value));
  const commit = (raw: string) => {
    if (raw.trim() === '') {
      onChange(null);
      return;
    }
    let n = Number(raw.replace(',', '.'));
    if (Number.isNaN(n)) return;
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    onChange(n);
  };
  return (
    <Input
      type="number"
      inputMode="decimal"
      value={shown}
      min={min}
      max={max}
      step={step}
      onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value)}
      onBlur={(e) => {
        if (draft !== null) commit(draft);
        setDraft(null);
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && draft !== null) {
          commit(draft);
          setDraft(null);
        }
      }}
      {...rest}
    />
  );
}

/* ----------------------------------------------------------- SecretInput */

export interface SecretInputProps extends Omit<InputProps, 'type' | 'value' | 'onChange'> {
  value: string;
  onChange: (v: string) => void;
  /** Разрешить вставку из буфера кнопкой. */
  allowPaste?: boolean;
}

/**
 * Поле секрета (ключ API): маска, показ/скрытие, вставка.
 * Значение никогда не логируется и не сохраняется компонентом; автозаполнение выключено.
 */
export function SecretInput({ value, onChange, allowPaste = true, label, hint, error, id, size: _size, sans: _sans, search: _search, ...rest }: SecretInputProps) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const auto = useId();
  const sid = id ?? auto;
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      onChange(text.trim());
    } catch {
      /* буфер недоступен — ничего не делаем и ничего не логируем */
    }
  };
  return (
    <Field label={label} hint={hint} error={error} htmlFor={sid}>
      <span className="bc-input-wrap">
        <input
          id={sid}
          className="bc-input"
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          data-secret="true"
          aria-invalid={error ? true : undefined}
          {...rest}
        />
        <span className="bc-input-wrap__actions">
          {allowPaste && typeof navigator !== 'undefined' && navigator.clipboard && (
            <IconButton icon={ClipboardPaste} size="sm" label={t('ds.paste')} onClick={() => void paste()} />
          )}
          <IconButton
            icon={shown ? EyeOff : Eye}
            size="sm"
            label={shown ? t('ds.hideSecret') : t('ds.showSecret')}
            pressed={shown}
            onClick={() => setShown((v) => !v)}
          />
        </span>
      </span>
    </Field>
  );
}
