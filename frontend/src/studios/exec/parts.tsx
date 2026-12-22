/**
 * Компоненты Live Execution: метки режима, RunControls, Timeline, EventList, VarsTable, CallStack,
 * EventInspector, Output, RunHistory, SourceView.
 */
import './i18n';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Activity, Blocks, ChevronFirst, ChevronLast, Code, Download, Map as MapIcon, Pause, Play, RefreshCw, SkipBack, SkipForward, Square, TriangleAlert } from 'lucide-react';
import { api } from '../../api/api';
import { useFileContent, useFiles, useProject } from '../../api/hooks';
import { isApiError } from '../../api/errors';
import type { ExecEvent, ExecEventKind, RunSummary } from '../../api/types';
import { Banner, Button, Chip, EmptyState, IconButton, Input, Select, SkeletonRows, StatusDot, TextArea, Tooltip } from '../../ds';
import { downloadBlob } from '../../graph';
import { toast } from '../../state/notifications';
import { useProjectStore } from '../../state/project';
import { setRevealHint } from '../../sync';
import { reveal, useProjectGraph } from '../../upg';
import { EVENT_KINDS, callStackAt, entityForEvent, errorIndex, eventSummary, filterEvents, runFromResult, stepIndex, traceJson, type RunState } from './model';
import { cancelRun, isRunning, pauseRun, resumeRun, startRun } from './runner';
import { useExecStore } from './store';

/* ------------------------------------------------------------ метки */

export function LiveBadge({ runId }: { runId?: string | null }) {
  const { t: tr } = useTranslation();
  return (
    <span className="bc-exec-badge bc-exec-badge--live" title={tr('exec.badge.liveTitle')} data-testid="badge-live">
      ● {tr('exec.badge.live')}{runId ? ` · ${runId}` : ''}
    </span>
  );
}

export function ReplayBadge({ runId }: { runId?: string | null }) {
  const { t: tr } = useTranslation();
  return (
    <span className="bc-exec-badge bc-exec-badge--rec" title={tr('exec.badge.recordedTitle')} data-testid="badge-recorded">
      ◉ {tr('exec.badge.recorded')}{runId ? ` · ${runId}` : ''}
    </span>
  );
}

export function VersionBadge({ files }: { files: string[] }) {
  const { t: tr } = useTranslation();
  if (!files.length) return null;
  return (
    <span className="bc-exec-badge bc-exec-badge--ver" title={`${tr('exec.badge.versionTitle')}: ${files.join(', ')}`} data-testid="badge-version">
      ◎ {tr('exec.badge.version')}
    </span>
  );
}

export function RunBadge({ run }: { run: RunState }) {
  if (run.phase === 'idle') return null;
  return run.mode === 'live' ? <LiveBadge runId={run.runId} /> : <ReplayBadge runId={run.runId} />;
}

export function statusTone(status: string | null | undefined): 'ok' | 'err' | 'warn' | 'acc' {
  if (status === 'ok') return 'ok';
  if (status === 'error' || status === 'syntax_error' || status === 'failed') return 'err';
  if (!status) return 'acc';
  return 'warn';
}

export function RunStatusLine({ run }: { run: RunState }) {
  const { t: tr } = useTranslation();
  if (run.phase === 'idle') return <span className="bc-faint">{tr('exec.status.idle')}</span>;
  if (run.phase === 'starting') return <span className="bc-faint">{tr('exec.status.starting')}</span>;
  if (run.phase === 'running' && run.control === 'paused' && run.pausedAt)
    return <StatusDot status="warn">{tr('exec.status.paused', { file: run.pausedAt.file, line: run.pausedAt.line, count: run.events.length })}</StatusDot>;
  if (run.phase === 'running') return <StatusDot status="ok">{tr('exec.status.running', { count: run.events.length })}</StatusDot>;
  if (run.phase === 'failed') return <StatusDot status="err">{tr('exec.status.failed')}{run.failure ? ` · ${run.failure}` : ''}</StatusDot>;
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      <StatusDot status={statusTone(run.status)}>{tr(`exec.status.${run.status ?? 'idle'}`)}{run.error ? ` · ${run.error.type}` : ''}</StatusDot>
      <span className="bc-faint bc-mono">{tr('exec.status.summary', { steps: run.steps, ms: Math.round(run.durationMs ?? 0) })}</span>
      {run.pausedMs > 0 && <span className="bc-faint bc-mono">{tr('exec.status.pausedTotal', { ms: Math.round(run.pausedMs) })}</span>}
      {run.eventsTruncated && <Chip dot="warn">{tr('exec.status.truncated')}</Chip>}
    </span>
  );
}

/* ------------------------------------------------------ RunControls */

export function RunControls({ pid, hideRun = false }: { pid: string; hideRun?: boolean }) {
  const { t: tr } = useTranslation();
  const project = useProject(pid);
  const files = useFiles(pid);
  const s = useExecStore();
  const running = s.run.phase === 'running' || s.run.phase === 'starting';
  const defaultEntry = project.data?.settings?.execution?.entry ?? 'main.py';
  const pyFiles = (files.data ?? []).filter((f) => f.path.endsWith('.py'));
  const entry = s.entry ?? defaultEntry;
  const run = () =>
    void startRun(pid, {
      mode: s.modeChoice,
      entry,
      stdin: s.stdin ? s.stdin.split('\n') : [],
    });
  const [showStdin, setShowStdin] = useState(false);
  return (
    <div className="bc-exec-controls">
      <div className="bc-exec-controls__row">
        <div className="bc-exec-seg" role="radiogroup" aria-label={tr('exec.mode.label')}>
          {(['live', 'recorded'] as const).map((m) => (
            <Tooltip key={m} content={tr(m === 'live' ? 'exec.mode.liveHint' : 'exec.mode.recordedHint')}>
              <button type="button" role="radio" aria-checked={s.modeChoice === m} className={`bc-exec-seg__opt${s.modeChoice === m ? ' is-on' : ''}`} onClick={() => s.setModeChoice(m)} disabled={running} data-testid={`mode-${m}`}>
                {m === 'live' ? '● ' : '◉ '}
                {tr(`exec.mode.${m}`)}
              </button>
            </Tooltip>
          ))}
        </div>
        <div style={{ width: 210 }}>
          <Select
            aria-label={tr('exec.controls.entry')}
            value={entry}
            onChange={(v) => s.setEntry(v === defaultEntry ? null : v)}
            options={(pyFiles.length ? pyFiles.map((f) => f.path) : [defaultEntry]).map((p) => ({ value: p, label: p === defaultEntry ? tr('exec.controls.entryDefault', { entry: p }) : p }))}
            disabled={running}
          />
        </div>
        <Button size="sm" variant={showStdin || s.stdin ? 'secondary' : 'ghost'} onClick={() => setShowStdin((v) => !v)} pressed={showStdin}>
          {tr('exec.controls.input')}{s.stdin ? ` · ${s.stdin.split('\n').length}` : ''}
        </Button>
        {running ? (
          <Button size="sm" variant="danger" icon={Square} onClick={() => void cancelRun()} data-testid="run-cancel">
            {tr('exec.controls.cancel')}
          </Button>
        ) : hideRun ? null : (
          <Button size="sm" variant="primary" icon={Play} onClick={run} data-testid="run-start">
            {tr('exec.controls.run')}
          </Button>
        )}
        {running && s.run.mode !== 'live' && (
          <Button size="sm" icon={Pause} disabledReason={tr('exec.controls.pauseRecordedReason')} data-testid="live-pause">
            {tr('exec.controls.pause')}
          </Button>
        )}
        {s.run.mode === 'live' && running && (s.run.control === 'paused' || s.run.control === 'resuming') && (
          <Button size="sm" variant="primary" icon={Play} onClick={() => void resumeRun()} disabledReason={s.run.control === 'resuming' ? tr('exec.controls.resuming') : undefined} data-testid="live-resume">
            {tr('exec.controls.resume')}
          </Button>
        )}
        {s.run.mode === 'live' && running && s.run.control !== 'paused' && s.run.control !== 'resuming' && (
          <Tooltip content={tr('exec.controls.pauseHint')}>
            <Button size="sm" icon={Pause} onClick={() => void pauseRun()} disabledReason={!s.run.runId ? tr('exec.status.starting') : s.run.control === 'pausing' ? tr('exec.controls.pausing') : undefined} data-testid="live-pause">
              {tr('exec.controls.pause')}
            </Button>
          </Tooltip>
        )}
      </div>
      {showStdin && (
        <TextArea
          aria-label={tr('exec.controls.stdin')}
          placeholder={tr('exec.controls.stdinPlaceholder')}
          rows={3}
          value={s.stdin}
          onChange={(e) => s.setStdin(e.target.value)}
          disabled={running}
        />
      )}
    </div>
  );
}

/* --------------------------------------------------------- Timeline */

export function useVisibleEvents() {
  const run = useExecStore((s) => s.run);
  const hidden = useExecStore((s) => s.hiddenKinds);
  const query = useExecStore((s) => s.query);
  return useMemo(() => filterEvents(run.events, hidden, query), [run.events, hidden, query]);
}

/** Воспроизведение записи (НЕ отладка): шаг вперёд по таймеру. */
export function usePlayback(visible: number[]) {
  const playing = useExecStore((s) => s.playing);
  const speed = useExecStore((s) => s.speed);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const st = useExecStore.getState();
      const next = stepIndex(visible, st.cursor, 1);
      if (next === null || next === st.cursor) {
        st.setPlaying(false);
        return;
      }
      st.select(next);
    }, 420 / speed);
    return () => clearInterval(id);
  }, [playing, speed, visible]);
}

export function Timeline({ compact = false }: { compact?: boolean }) {
  const { t: tr } = useTranslation();
  const s = useExecStore();
  const visible = useVisibleEvents();
  usePlayback(visible);
  const events = s.run.events;
  const live = s.run.phase === 'running' || s.run.phase === 'starting';
  const total = events.length;
  const errIdx = errorIndex(events);
  const pos = s.cursor !== null ? visible.indexOf(s.cursor) : -1;
  const markers = useMemo(
    () => events.map((e, i) => ({ e, i })).filter(({ e }) => e.kind === 'call' || e.kind === 'exception' || e.kind === 'stdout' || e.kind === 'except'),
    [events],
  );
  const go = (i: number | null) => i !== null && s.select(i);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') go(stepIndex(visible, s.cursor, 1));
    else if (e.key === 'ArrowLeft') go(stepIndex(visible, s.cursor, -1));
    else if (e.key === 'Home') go(visible[0] ?? null);
    else if (e.key === 'End') go(visible[visible.length - 1] ?? null);
    else return;
    e.preventDefault();
  };
  if (live) return <div className="bc-exec-timeline bc-faint" style={{ padding: '6px 10px' }}>{tr('exec.replay.liveNoTimeline')}</div>;
  if (total === 0) return null;
  const x = (i: number) => (total <= 1 ? 0 : (i / (total - 1)) * 100);
  return (
    <div className={`bc-exec-timeline${compact ? ' is-compact' : ''}`}>
      <div className="bc-exec-timeline__bar">
        <IconButton size="sm" icon={ChevronFirst} label={tr('exec.replay.first')} onClick={() => go(visible[0] ?? null)} />
        <IconButton size="sm" icon={SkipBack} label={tr('exec.replay.prev')} onClick={() => go(stepIndex(visible, s.cursor, -1))} data-testid="step-prev" />
        <Button size="sm" variant={s.playing ? 'secondary' : 'primary'} icon={s.playing ? Pause : Play} onClick={() => s.setPlaying(!s.playing)} data-testid="replay-play">
          {s.playing ? tr('exec.replay.stop') : tr('exec.replay.play')}
        </Button>
        <IconButton size="sm" icon={SkipForward} label={tr('exec.replay.next')} onClick={() => go(stepIndex(visible, s.cursor, 1))} data-testid="step-next" />
        <IconButton size="sm" icon={ChevronLast} label={tr('exec.replay.last')} onClick={() => go(visible[visible.length - 1] ?? null)} />
        <Button size="sm" icon={TriangleAlert} disabledReason={errIdx < 0 ? tr('exec.replay.noError') : undefined} onClick={() => go(errIdx)} data-testid="to-error">
          {tr('exec.replay.toError')}
        </Button>
        <button type="button" className="bc-exec-speed" onClick={() => s.setSpeed(s.speed === 1 ? 2 : s.speed === 2 ? 4 : 1)} aria-label={tr('exec.replay.speed')}>
          {s.speed}×
        </button>
        <span className="bc-faint bc-mono" data-testid="replay-step">
          {tr('exec.replay.step', { cur: pos >= 0 ? pos + 1 : 0, total: visible.length })} · {tr('exec.replay.readonly')}
        </span>
        {!compact && <span className="bc-faint bc-exec-timeline__note">{tr('exec.replay.label')}: {tr('exec.replay.note')}</span>}
      </div>
      <div
        className="bc-exec-timeline__track"
        role="slider"
        tabIndex={0}
        aria-label={tr('exec.replay.timeline')}
        aria-valuemin={1}
        aria-valuemax={Math.max(1, visible.length)}
        aria-valuenow={pos + 1}
        onKeyDown={onKey}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const target = Math.round(((e.clientX - r.left) / r.width) * (total - 1));
          const nearest = visible.reduce((best, i) => (Math.abs(i - target) < Math.abs(best - target) ? i : best), visible[0] ?? 0);
          go(nearest);
        }}
      >
        <div className="bc-exec-timeline__line" />
        {s.cursor !== null && <div className="bc-exec-timeline__fill" style={{ width: `${x(s.cursor)}%` }} />}
        {markers.map(({ e, i }) => (
          <span key={i} className={`bc-exec-timeline__mark is-${e.kind}`} style={{ left: `${x(i)}%` }} />
        ))}
        {s.cursor !== null && (
          <span className="bc-exec-timeline__cursor" style={{ left: `${x(s.cursor)}%` }}>
            <span className="bc-mono">#{events[s.cursor]?.seq}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------- EventList */

const ROW = 22;

export function KindFilter() {
  const { t: tr } = useTranslation();
  const s = useExecStore();
  const counts = useMemo(() => {
    const c: Partial<Record<ExecEventKind, number>> = {};
    for (const e of s.run.events) c[e.kind] = (c[e.kind] ?? 0) + 1;
    return c;
  }, [s.run.events]);
  return (
    <div className="bc-exec-kinds" role="group" aria-label={tr('exec.events.filter')}>
      {EVENT_KINDS.filter((k) => counts[k]).map((k) => (
        <button key={k} type="button" className={`bc-exec-kind${s.hiddenKinds.includes(k) ? '' : ' is-on'}`} aria-pressed={!s.hiddenKinds.includes(k)} onClick={() => s.toggleKind(k)} data-kind={k}>
          <span className={`bc-exec-dot is-${k}`} aria-hidden />
          {tr(`exec.events.kinds.${k}`)} <span className="bc-faint">{counts[k]}</span>
        </button>
      ))}
    </div>
  );
}

export function EventList({ dense = false }: { dense?: boolean }) {
  const { t: tr } = useTranslation();
  const run = useExecStore((s) => s.run);
  const cursor = useExecStore((s) => s.cursor);
  const select = useExecStore((s) => s.select);
  const query = useExecStore((s) => s.query);
  const setQuery = useExecStore((s) => s.setQuery);
  const visible = useVisibleEvents();
  const host = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(400);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => setHeight(el.clientHeight || 400)) : null;
    ro?.observe(el);
    setHeight(el.clientHeight || 400);
    return () => ro?.disconnect();
  }, []);
  // Прокрутка к выбранному событию.
  useEffect(() => {
    const el = host.current;
    if (!el || cursor === null) return;
    const pos = visible.indexOf(cursor);
    if (pos < 0) return;
    const top = pos * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
  }, [cursor, visible]);
  const first = Math.max(0, Math.floor(scroll / ROW) - 10);
  const last = Math.min(visible.length, Math.ceil((scroll + height) / ROW) + 10);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const n = stepIndex(visible, cursor, e.key === 'ArrowDown' ? 1 : -1);
    if (n !== null) select(n);
  };
  return (
    <div className="bc-exec-events">
      {!dense && (
        <div className="bc-exec-events__tools">
          <Input size="sm" search sans aria-label={tr('exec.events.search')} placeholder={tr('exec.events.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
          <KindFilter />
        </div>
      )}
      {run.events.length === 0 ? (
        <div className="bc-faint" style={{ padding: 10 }}>{tr('exec.events.empty')}</div>
      ) : visible.length === 0 ? (
        <div className="bc-faint" style={{ padding: 10 }}>{tr('exec.events.filteredEmpty')}</div>
      ) : (
        <div
          ref={host}
          className="bc-exec-events__list"
          role="listbox"
          aria-label={tr('exec.events.title')}
          aria-activedescendant={cursor !== null ? `ev-${cursor}` : undefined}
          tabIndex={0}
          onKeyDown={onKey}
          onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
          data-testid="event-list"
        >
          <div style={{ height: visible.length * ROW, position: 'relative' }}>
            {visible.slice(first, last).map((i, k) => {
              const e = run.events[i];
              return (
                <div
                  key={i}
                  id={`ev-${i}`}
                  role="option"
                  aria-selected={cursor === i}
                  className={`bc-exec-ev${cursor === i ? ' is-on' : ''}${e.kind === 'exception' ? ' is-exc' : ''}`}
                  style={{ top: (first + k) * ROW }}
                  onClick={() => select(i)}
                  data-seq={e.seq}
                  data-kind={e.kind}
                >
                  <span className="bc-faint bc-exec-ev__seq">#{e.seq}</span>
                  <span className={`bc-exec-dot is-${e.kind}`} aria-hidden />
                  <span className="bc-exec-ev__text">{eventSummary(e)}</span>
                  <span className="bc-faint bc-exec-ev__loc">{e.file.split('/').pop()}:{e.line}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------ Vars / Stack */

export function VarsTable() {
  const { t: tr } = useTranslation();
  const run = useExecStore((s) => s.run);
  const cursor = useExecStore((s) => s.cursor);
  const ev = cursor !== null ? run.events[cursor] : undefined;
  const vars = ev ? ev.vars : run.finalVars;
  const entries = Object.entries(vars ?? {});
  return (
    <div className="bc-exec-vars" data-testid="vars">
      {!ev && entries.length > 0 && <div className="bc-label" style={{ padding: '6px 10px 0' }}>{tr('exec.vars.final')}</div>}
      {entries.length === 0 ? (
        <div className="bc-faint" style={{ padding: 10 }}>{tr('exec.vars.empty')}</div>
      ) : (
        <table className="bc-exec-table">
          <thead>
            <tr>
              <th>{tr('exec.vars.name')}</th>
              <th>{tr('exec.vars.value')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map(([k, v]) => (
              <tr key={k}>
                <td className="bc-mono">{k}</td>
                <td className="bc-mono bc-exec-table__val" title={v}>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function CallStack() {
  const { t: tr } = useTranslation();
  const run = useExecStore((s) => s.run);
  const cursor = useExecStore((s) => s.cursor);
  const frames = useMemo(() => (cursor !== null ? callStackAt(run, cursor) : []), [run, cursor]);
  if (frames.length === 0) return <div className="bc-faint" style={{ padding: 10 }}>{tr('exec.stack.empty')}</div>;
  return (
    <ul className="bc-exec-stack" data-testid="call-stack">
      {frames.map((f, i) => (
        <li key={i} className={i === 0 ? 'is-top' : undefined}>
          <button type="button" onClick={() => f.file && openCodeAt(run.projectId, f.file, f.line ?? 1, null)} disabled={!f.file}>
            <span className="bc-mono">{f.func}</span>
            {f.file && <span className="bc-faint bc-mono">{f.file.split('/').pop()}:{f.line}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/* --------------------------------------------- переходы в студии */

export function openCodeAt(pid: string | null, file: string, line: number, entityId: string | null): void {
  const ps = useProjectStore.getState();
  ps.openFile(file, { preview: false });
  ps.setCursor({ line, col: 1 });
  const id = entityId ?? (pid ? `file:${pid}:${file}` : null);
  // Переход к строке события, а не к началу функции/файла (диапазону сущности UPG).
  if (id) setRevealHint(id, { path: file, line, exact: true });
  if (id) void reveal(id, 'code');
}

/* ------------------------------------------------ EventInspector */

export function EventInspector({ pid, currentLine }: { pid: string; currentLine?: number | null }) {
  const { t: tr } = useTranslation();
  const run = useExecStore((s) => s.run);
  const cursor = useExecStore((s) => s.cursor);
  const graphQ = useProjectGraph(pid);
  const ev: ExecEvent | undefined = cursor !== null ? run.events[cursor] : undefined;
  const entity = ev ? entityForEvent(graphQ.data?.graph ?? null, ev) : null;
  const blocksQ = useQuery({
    queryKey: ['project', pid, 'blocks', ev?.file ?? ''],
    queryFn: ({ signal }) => api.getBlocks(pid, ev!.file, signal),
    enabled: !!ev && ev.file.endsWith('.py'),
    staleTime: 30_000,
  });
  if (!ev) return <div className="bc-faint" style={{ padding: 10 }}>{tr('exec.inspector.empty')}</div>;
  const line = currentLine ?? ev.line;
  const block = blocksQ.data?.source_map.find((m) => ev.line >= m.line && ev.line <= (m.end_line ?? m.line));
  const blockTarget = block?.upg_id ?? (block ? entity?.id : null) ?? null;
  return (
    <div className="bc-exec-insp" data-testid="event-inspector">
      <div className={`bc-exec-insp__title${ev.kind === 'exception' ? ' is-exc' : ''}`}>
        #{ev.seq} · {tr(`exec.events.kinds.${ev.kind}`)}
      </div>
      {ev.text && <div className="bc-mono bc-exec-insp__text">{ev.text}</div>}
      <div className="bc-exec-insp__grid">
        <span className="bc-faint">{tr('exec.inspector.place')}</span>
        <span className="bc-mono">{ev.file}:{ev.line}</span>
        {currentLine && currentLine !== ev.line && (
          <>
            <span className="bc-faint">◎</span>
            <span className="bc-mono">{tr('exec.inspector.mapped', { file: ev.file, line: currentLine })}</span>
          </>
        )}
        <span className="bc-faint">{tr('exec.inspector.func')}</span>
        <span className="bc-mono">{ev.func}</span>
        <span className="bc-faint">{tr('exec.inspector.time')}</span>
        <span className="bc-mono">{ev.t_ms.toFixed(2)} ms · {ev.stack.length}</span>
        <span className="bc-faint">{tr('exec.inspector.upg')}</span>
        <span className="bc-mono" style={{ overflowWrap: 'anywhere' }}>{entity ? entity.qualname || entity.name : tr('exec.inspector.noUpg')}</span>
      </div>
      <div className="bc-exec-insp__actions">
        <Button size="sm" icon={Code} onClick={() => openCodeAt(pid, ev.file, line, entity?.id ?? null)} data-testid="event-to-code">
          {tr('exec.inspector.code')}
        </Button>
        <Button size="sm" icon={Blocks} disabledReason={blockTarget ? undefined : tr('exec.inspector.noBlocks')} onClick={() => blockTarget && void reveal(blockTarget, 'blocks')}>
          {tr('exec.inspector.blocks')}
        </Button>
        <Button size="sm" icon={MapIcon} disabledReason={entity ? undefined : tr('exec.inspector.noEntity')} onClick={() => entity && void reveal(entity.id, 'map')}>
          {tr('exec.inspector.map')}
        </Button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- Output */

export function OutputView({ upToCursor = true }: { upToCursor?: boolean }) {
  const { t: tr } = useTranslation();
  const run = useExecStore((s) => s.run);
  const cursor = useExecStore((s) => s.cursor);
  const select = useExecStore((s) => s.select);
  const live = run.phase === 'running' || run.phase === 'starting';
  // В воспроизведении — вывод до текущего шага (как было на этот момент).
  const text = useMemo(() => {
    if (!upToCursor || live || cursor === null) return run.stdout;
    let out = '';
    for (let i = 0; i <= cursor && i < run.events.length; i++) if (run.events[i].kind === 'stdout') out += run.events[i].text ?? '';
    return out;
  }, [run, cursor, upToCursor, live]);
  const atEnd = cursor === null || cursor >= run.events.length - 1 || cursor >= errorIndex(run.events);
  return (
    <div className="bc-exec-output" data-testid="output">
      <pre className="bc-exec-output__pre">
        {run.phase !== 'idle' && <span className="bc-faint"># {run.runId ?? '…'} · python {run.entry}{'\n'}</span>}
        {text || (live ? <span className="bc-faint">{tr('exec.output.waiting')}</span> : run.phase === 'done' ? <span className="bc-faint">{tr('exec.output.empty')}</span> : null)}
      </pre>
      {run.error && atEnd && (
        <div className="bc-exec-tb" data-testid="traceback">
          <div className="bc-faint">{tr('exec.output.traceback')}</div>
          {run.error.traceback.map((f, i) => (
            <button
              key={i}
              type="button"
              className="bc-exec-tb__frame"
              onClick={() => {
                const idx = run.events.findIndex((e) => e.file === f.file && e.line === f.line);
                if (idx >= 0) select(idx);
                openCodeAt(run.projectId, f.file, f.line, null);
              }}
            >
              {tr('exec.output.frame', { file: f.file, line: f.line, func: f.func })}
            </button>
          ))}
          <div className="bc-exec-tb__err">
            {run.error.type}: {run.error.message}
          </div>
        </div>
      )}
      {run.unsupported.length > 0 && (
        <div className="bc-exec-tb">
          <div className="bc-faint">{tr('exec.output.unsupported')}</div>
          {run.unsupported.map((u, i) => (
            <div key={i} className="bc-mono">
              {u.file}:{u.line} · {u.construct} — {u.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------ RunHistory */

type RunRow = RunSummary & { error_type?: string | null; events_count?: number };

/** Сохранённые запуски проекта (общий кэш с историей): пустое состояние отличает «запусков нет» от «запуск не выбран». */
export function useRunList(pid: string | null | undefined) {
  return useQuery({
    queryKey: ['project', pid, 'runs'],
    queryFn: ({ signal }) => api.listRuns(pid as string, signal) as Promise<RunRow[]>,
    enabled: !!pid,
  });
}

export function RunHistory({ pid }: { pid: string }) {
  const { t: tr } = useTranslation();
  const runs = useRunList(pid);
  const current = useExecStore((s) => s.run.runId);
  const [loading, setLoading] = useState<string | null>(null);
  const open = async (id: string) => {
    if (isRunning()) return;
    setLoading(id);
    try {
      const r = await api.getRun(pid, id);
      useExecStore.getState().setRun(runFromResult(r));
    } catch (e) {
      toast.err(tr('exec.history.loadFailed'), { message: isApiError(e) ? e.message : String(e) });
    } finally {
      setLoading(null);
    }
  };
  if (runs.isLoading) return <SkeletonRows rows={4} />;
  if (runs.error) {
    return (
      <Banner kind="err" title={tr('exec.history.loadFailed')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void runs.refetch()}>{tr('common.retry')}</Button>}>
        {isApiError(runs.error) ? runs.error.message : ''}
      </Banner>
    );
  }
  const list = runs.data ?? [];
  if (list.length === 0) return <div className="bc-faint" style={{ padding: 10 }}>{tr('exec.history.empty')}</div>;
  return (
    <ul className="bc-exec-history" data-testid="run-history">
      {list.map((r) => (
        <li key={r.run_id}>
          <button type="button" className={`bc-exec-history__item${current === r.run_id ? ' is-on' : ''}`} onClick={() => void open(r.run_id)} aria-busy={loading === r.run_id || undefined} title={tr('exec.history.load')}>
            <span className="bc-exec-history__head">
              <StatusDot status={statusTone(r.status)}>
                <span className="bc-mono">{r.run_id.replace(/^run_/, '').slice(0, 8)}</span>
              </StatusDot>
              <span className="bc-faint bc-mono">{new Date(r.started_at).toLocaleTimeString()}</span>
            </span>
            <span className="bc-faint bc-mono bc-ellipsis">
              {r.entry} · {r.mode === 'live' ? 'LIVE' : '◉'} · {r.error_type ?? r.status}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------ экспорт */

export async function exportTrace(pid: string, run: RunState, failedLabel: string, localLabel: string): Promise<void> {
  if (!run.runId) return;
  try {
    if (run.saved || run.phase === 'done') {
      await api.exportRun(pid, run.runId);
      return;
    }
  } catch {
    /* запуск не сохранён — экспорт из памяти ниже */
  }
  try {
    downloadBlob(new Blob([traceJson(run)], { type: 'application/json' }), `${run.runId}.trace.json`);
    toast.info(localLabel);
  } catch (e) {
    toast.err(failedLabel, { message: String(e) });
  }
}

export function ExportButton({ pid }: { pid: string }) {
  const { t: tr } = useTranslation();
  const run = useExecStore((s) => s.run);
  return (
    <IconButton
      size="sm"
      icon={Download}
      label={tr('exec.export.label')}
      disabledReason={!run.runId ? tr('exec.status.idle') : undefined}
      onClick={() => void exportTrace(pid, run, tr('exec.export.failed'), tr('exec.export.local'))}
    />
  );
}

/* ------------------------------------------------------ SourceView */

export function SourceView({ pid, file, line, errorLine, live, banner }: { pid: string; file: string | null; line: number | null; errorLine?: number | null; live: boolean; banner?: ReactNode }) {
  const { t: tr } = useTranslation();
  const content = useFileContent(pid, file);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!line || !host.current) return;
    const el = host.current.querySelector<HTMLElement>(`[data-line="${line}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' });
  }, [line, file, content.data]);
  if (!file) return <EmptyState icon={Activity} title={tr('exec.source.empty')} />;
  const lines = content.data?.content.split('\n') ?? [];
  return (
    <div className="bc-exec-src">
      <div className="bc-exec-src__tab bc-mono">{tr('exec.source.current', { file })}</div>
      {banner}
      {content.isLoading ? (
        <div className="bc-faint" style={{ padding: 10 }}>{tr('exec.source.loading')}</div>
      ) : (
        <div ref={host} className="bc-exec-src__code" data-testid="source-view">
          {lines.map((l, i) => {
            const n = i + 1;
            const active = n === line;
            const err = n === errorLine;
            return (
              <div key={n} data-line={n} className={`bc-exec-src__line${active ? (live ? ' is-live' : ' is-active') : ''}${err ? ' is-err' : ''}`}>
                <span className="bc-exec-src__mark">{err ? '✕' : active ? '▶' : ''}</span>
                <span className="bc-exec-src__ln">{n}</span>
                <span className="bc-exec-src__text">{l || ' '}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
