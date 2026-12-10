/** ContextChips + ContextPicker: что уйдёт в модель (✕ — убрать) и что исключено (neverSend, секреты). */
import { useState } from 'react';
import { Ban, Bug, FileCode, Network, Plus, SquareTerminal, TextSelect, Waypoints } from 'lucide-react';
import { Button, Chip, Icon, NumberInput, Select } from '../../ds';
import { api } from '../../api/api';
import { useFiles } from '../../api/hooks';
import { useSelection } from '../../upg';
import { useProjectStore } from '../../state/project';
import { useAiT } from '../i18n';
import type { ContextPreviewX, ExcludedItem } from '../aiApi';
import { ctxKey, useChatStore, type CtxItem } from './chatStore';

const ICONS = { file: FileCode, selection: TextSelect, entity: Waypoints, graph: Network, diagnostics: Bug, run: SquareTerminal } as const;

function label(c: CtxItem, tr: (k: string, v?: Record<string, unknown>) => string): string {
  switch (c.kind) {
    case 'file':
      return c.auto ? tr('ctx.currentFile', { path: c.path }) : c.path;
    case 'selection':
      return tr('ctx.selection', { path: c.path, a: c.start, b: c.end });
    case 'entity':
      return tr('ctx.entity', { id: c.id });
    case 'graph':
      return tr('ctx.graph');
    case 'diagnostics':
      return tr('ctx.diagnostics');
    case 'run':
      return tr('ctx.run', { id: c.runId });
  }
}

/** ref элемента так, как его называет backend в items/excluded. */
export function refOf(c: CtxItem): string {
  switch (c.kind) {
    case 'file':
      return c.path;
    case 'selection':
      return `${c.path}:${c.start}-${c.end}`;
    case 'entity':
      return c.id;
    case 'run':
      return c.runId;
    case 'graph':
      return 'upg';
    case 'diagnostics':
      return 'analyzer';
  }
}

function excludedFor(c: CtxItem, excluded: ExcludedItem[]): ExcludedItem | undefined {
  const ref = refOf(c);
  return excluded.find((e) => e.ref === ref || (c.kind === 'selection' && e.ref === c.path) || (c.kind === 'graph' && e.ref === 'graph'));
}

export function ContextChips({ pid, items, preview }: { pid: string; items: CtxItem[]; preview: ContextPreviewX | null }) {
  const tr = useAiT();
  const remove = useChatStore((s) => s.removeContext);
  const excluded: ExcludedItem[] = (preview?.excluded ?? []).filter((e) => !e.ref.startsWith('messages['));
  const matched = new Set<string>();
  return (
    <div className="ai-chips" aria-label={tr('ctx.title')} data-testid="ctx-chips">
      {items.map((c) => {
        const key = ctxKey(c);
        const ex = excludedFor(c, excluded);
        if (ex) {
          matched.add(ex.ref);
          return (
            <span key={key} className="bc-chip ai-chip--excluded" title={ex.reason} data-testid="ctx-excluded">
              <Icon icon={Ban} size={12} />
              <s className="bc-ellipsis">{label(c, tr)}</s>
              <span className="ai-small">{excludedReason(ex.reason, tr)}</span>
              <button type="button" className="bc-chip__remove" aria-label={tr('ctx.remove', { name: label(c, tr) })} onClick={() => remove(pid, key)}>
                ×
              </button>
            </span>
          );
        }
        const tokens = preview?.items.find((i) => i.ref === refOf(c))?.tokens ?? null;
        return (
          <Chip key={key} ai onRemove={() => remove(pid, key)} removeLabel={tr('ctx.remove', { name: label(c, tr) })} title={label(c, tr)}>
            <Icon icon={ICONS[c.kind]} size={12} /> {label(c, tr)}
            {tokens !== null && <span className="ai-muted"> · {tr('ctx.tokens', { n: tokens })}</span>}
          </Chip>
        );
      })}
      {excluded
        .filter((e) => !matched.has(e.ref))
        .map((e) => (
          <span key={`x-${e.ref}`} className="bc-chip ai-chip--excluded" title={e.reason} data-testid="ctx-excluded">
            <Icon icon={Ban} size={12} />
            <s className="bc-ellipsis">{e.ref}</s>
            <span className="ai-small">{excludedReason(e.reason, tr)}</span>
          </span>
        ))}
    </div>
  );
}

export function excludedReason(reason: string, tr: (k: string) => string): string {
  if (reason.startsWith('never_send')) return tr('ctx.excl.neverSend');
  if (reason.includes('секрет')) return tr('ctx.excl.secret');
  if (reason.includes('лимит')) return tr('ctx.excl.limit');
  return tr('ctx.excl.other');
}

type PickerMode = null | 'file' | 'selection';

export function ContextPicker({ pid }: { pid: string }) {
  const tr = useAiT();
  const add = useChatStore((s) => s.addContext);
  const files = useFiles(pid).data ?? [];
  const sel = useSelection();
  const activeFile = useProjectStore((s) => s.activeFile);
  const cursor = useProjectStore((s) => s.cursor);
  const [mode, setMode] = useState<PickerMode>(null);
  const [selPath, setSelPath] = useState<string | null>(activeFile);
  const [start, setStart] = useState<number | null>(cursor?.line ?? 1);
  const [end, setEnd] = useState<number | null>(cursor?.line ?? 1);
  const [runBusy, setRunBusy] = useState(false);
  const [runNote, setRunNote] = useState<string | null>(null);
  const fileOptions = files.map((f) => ({ value: f.path, label: f.path }));

  const addRun = async () => {
    setRunBusy(true);
    setRunNote(null);
    try {
      const runs = await api.listRuns(pid);
      const last = runs[0];
      if (last) add(pid, { kind: 'run', runId: last.run_id });
      else setRunNote(tr('ctx.noRuns'));
    } catch {
      setRunNote(tr('ctx.noRuns'));
    } finally {
      setRunBusy(false);
    }
  };

  return (
    <div className="ai-picker" data-testid="ctx-picker">
      <div className="ai-row ai-row--wrap">
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => setMode(mode === 'file' ? null : 'file')} data-testid="ctx-add-file">
          {tr('ctx.add.file')}
        </Button>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => setMode(mode === 'selection' ? null : 'selection')}>
          {tr('ctx.add.selection')}
        </Button>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => sel && add(pid, { kind: 'entity', id: sel.entityId })} disabledReason={sel ? undefined : tr('ctx.noEntity')}>
          {tr('ctx.add.entity')}
        </Button>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => add(pid, { kind: 'graph' })}>
          {tr('ctx.add.graph')}
        </Button>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => add(pid, { kind: 'diagnostics' })}>
          {tr('ctx.add.diagnostics')}
        </Button>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => void addRun()} loading={runBusy}>
          {tr('ctx.add.run')}
        </Button>
      </div>
      {runNote && <p className="ai-small ai-muted">{runNote}</p>}
      {mode === 'file' && (
        <Select
          aria-label={tr('ctx.add.file')}
          searchable
          value={null}
          placeholder={tr('ctx.pickFile')}
          options={fileOptions}
          onChange={(v) => {
            add(pid, { kind: 'file', path: v });
            setMode(null);
          }}
        />
      )}
      {mode === 'selection' && (
        <div className="ai-row ai-row--end ai-row--wrap">
          <div className="ai-grow">
            <Select aria-label={tr('ctx.pickFile')} value={selPath} placeholder={tr('ctx.pickFile')} options={fileOptions} onChange={setSelPath} searchable />
          </div>
          <div style={{ width: 80 }}>
            <NumberInput size="sm" aria-label={tr('ctx.from')} value={start} min={1} onChange={setStart} />
          </div>
          <div style={{ width: 80 }}>
            <NumberInput size="sm" aria-label={tr('ctx.to')} value={end} min={1} onChange={setEnd} />
          </div>
          <Button
            size="sm"
            onClick={() => {
              if (!selPath || !start || !end) return;
              add(pid, { kind: 'selection', path: selPath, start: Math.min(start, end), end: Math.max(start, end) });
              setMode(null);
            }}
            disabled={!selPath || !start || !end}
          >
            {tr('ctx.addSel')}
          </Button>
        </div>
      )}
    </div>
  );
}
