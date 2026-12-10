/** Общие мелкие редакторы App Builder: строки-списки, ключ-значение, JSON, проблемы. */
import { useEffect, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { Button, IconButton, Input, StatusDot, TextArea } from '../../ds';
import type { AppIssue } from './types';
import { usePT } from './i18n';

/** Список строк в textarea (по одной на строку). */
export function LinesField({ label, value, onChange, testId }: { label: string; value: string[]; onChange: (v: string[]) => void; testId?: string }) {
  const [text, setText] = useState(value.join('\n'));
  useEffect(() => setText(value.join('\n')), [value.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <TextArea
      label={label}
      rows={Math.min(8, Math.max(2, value.length + 1))}
      className="ab-mono"
      value={text}
      data-testid={testId}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value.split('\n').map((s) => s.trim()).filter(Boolean));
      }}
    />
  );
}

/** JSON-значение с проверкой разбора. */
export function JsonEdit({ label, value, onChange, rows = 4, testId }: { label: string; value: unknown; onChange: (v: unknown) => void; rows?: number; testId?: string }) {
  const serialized = value === undefined ? '' : JSON.stringify(value, null, 2);
  const [text, setText] = useState(serialized);
  const [err, setErr] = useState(false);
  useEffect(() => {
    setText(serialized);
    setErr(false);
  }, [serialized]);
  return (
    <TextArea
      label={label}
      rows={rows}
      className="ab-mono"
      value={text}
      error={err ? 'JSON' : undefined}
      data-testid={testId}
      onChange={(e) => {
        setText(e.target.value);
        if (!e.target.value.trim()) {
          setErr(false);
          onChange(undefined);
          return;
        }
        try {
          onChange(JSON.parse(e.target.value));
          setErr(false);
        } catch {
          setErr(true);
        }
      }}
    />
  );
}

/** Редактор пар «свойство: значение» (стили, адаптив). */
export function KeyValueEditor({ value, onChange, testId }: { value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void; testId?: string }) {
  const pt = usePT();
  const entries = Object.entries(value);
  const [k, setK] = useState('');
  const [v, setV] = useState('');
  return (
    <div className="ab-kv" data-testid={testId}>
      {entries.map(([key, val]) => (
        <div key={key} className="ab-kv__row">
          <span className="ab-mono ab-kv__key">{key}</span>
          <Input size="sm" className="ab-mono" value={String(val ?? '')} aria-label={key} onChange={(e) => onChange({ ...value, [key]: e.target.value })} />
          <IconButton
            size="sm"
            icon={X}
            label={pt('props.remove')}
            onClick={() => {
              const next = { ...value };
              delete next[key];
              onChange(next);
            }}
          />
        </div>
      ))}
      <div className="ab-kv__row">
        <Input size="sm" className="ab-mono" placeholder={pt('props.styleKey')} value={k} onChange={(e) => setK(e.target.value)} aria-label={pt('props.styleKey')} />
        <Input size="sm" className="ab-mono" placeholder={pt('props.styleValue')} value={v} onChange={(e) => setV(e.target.value)} aria-label={pt('props.styleValue')} />
        <Button
          size="sm"
          icon={Plus}
          disabled={!k.trim()}
          onClick={() => {
            onChange({ ...value, [k.trim().replace(/-/g, '_')]: v });
            setK('');
            setV('');
          }}
        >
          {pt('actions.add')}
        </Button>
      </div>
    </div>
  );
}

export function IssueList({ issues, empty, onSelect }: { issues: AppIssue[]; empty?: string; onSelect?: (i: AppIssue) => void }) {
  if (!issues.length) return empty ? <div className="ab-muted ab-pad">{empty}</div> : null;
  return (
    <ul className="ab-issues" data-testid="ab-issues">
      {issues.map((i, n) => (
        <li key={n}>
          <button type="button" className={`ab-issue ab-issue--${i.level}`} onClick={() => onSelect?.(i)} disabled={!onSelect}>
            <StatusDot status={i.level === 'error' ? 'err' : 'warn'}>{i.code}</StatusDot>
            <span className="ab-issue__msg">{i.message}</span>
            {i.ref && <span className="ab-muted ab-mono">{i.ref}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function PaneTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ab-pane-title">
      <span>{children}</span>
      {actions && <span className="ab-pane-title__actions">{actions}</span>}
    </div>
  );
}
