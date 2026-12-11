/**
 * Mob-4 / Mob-6: исполнение на телефоне. RunControlGrid — конфигурация (точка входа, аргументы stdin),
 * запуск с записью (POST /runs), шаг назад/вперёд по трассе, к началу/к ошибке. Трасса —
 * вертикальная лента событий, ошибка подсвечена; переменные текущего шага; переход к строке кода.
 * Пауза недоступна в записанном запуске — кнопка приглушена с причиной.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronFirst, ChevronLeft, ChevronRight, CircleAlert, Code, Pause, Play, Square } from 'lucide-react';
import { Banner, Button, EmptyState, Input, Select, SkeletonRows, StatusDot } from '../../ds';
import { api } from '../../api/api';
import { useFiles, useProject } from '../../api/hooks';
import type { ExecEvent, RunResult } from '../../api/types';
import { toast } from '../../state/notifications';
import { mk, useRun, useRuns } from '../data';
import { useMt } from '../i18n';
import { AppBar, ListRow, SectionTitle, errText } from '../ui';
import { runTone } from './Projects';

export default function ExecScreen({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const runId = params.get('run');
  const project = useProject(pid);
  const files = useFiles(pid);
  const runs = useRuns(pid);
  const run = useRun(pid, runId);
  const defaultEntry = project.data?.settings.execution.entry ?? 'main.py';
  const [entry, setEntry] = useState<string | null>(null);
  const [args, setArgs] = useState('');
  const start = useMutation({
    mutationFn: () =>
      api.runProject(pid, { entry: entry ?? defaultEntry, stdin: args ? args.split('\n') : undefined, label: 'mobile' }),
    onSuccess: (res) => {
      qc.setQueryData(mk.run(pid, res.run_id), res);
      void qc.invalidateQueries({ queryKey: mk.runs(pid) });
      void qc.invalidateQueries({ queryKey: ['inbox'] });
      const next = new URLSearchParams(params);
      next.set('run', res.run_id);
      setParams(next);
      if (res.status === 'ok') toast.ok(mt('exec.done'), { message: `${res.run_id} · ${mt('run.steps', { count: res.steps })}` });
      else toast.warn(mt('exec.failed'), { message: res.error ? `${res.error.type}: ${res.error.message}` : mt(`run.status.${res.status}`) });
    },
  });
  const pyFiles = (files.data ?? []).filter((f) => f.path.endsWith('.py'));

  return (
    <div className="bc-m-screen" data-testid="m-exec">
      <AppBar title={runId ? runId : mt('exec.title')} subtitle={runId ? run.data?.entry : pid} onBack={() => (runId ? setParams(new URLSearchParams()) : navigate(`/?p=${encodeURIComponent(pid)}`))} />
      <div className="bc-m-scroll" data-m-scroll>
        {!runId && (
          <>
            <div className="bc-m-pad bc-m-stack">
              <Select
                label={mt('exec.entry')}
                value={entry ?? defaultEntry}
                options={(pyFiles.length ? pyFiles.map((f) => f.path) : [defaultEntry]).map((p) => ({ value: p, label: p }))}
                onChange={setEntry}
              />
              <label className="bc-m-field">
                <span className="bc-label">{mt('exec.stdin')}</span>
                <Input className="bc-m-input" value={args} placeholder={'2 * (3 + 4)'} onChange={(e) => setArgs(e.target.value)} data-testid="m-run-stdin" />
              </label>
              <p className="bc-faint bc-m-para">{mt('exec.recordHint')}</p>
            </div>
            {start.error && <div className="bc-m-pad"><Banner kind="err" title={mt('exec.startFailed')}>{errText(start.error)}</Banner></div>}
            <RunControlGrid running={start.isPending} onRun={() => start.mutate()} />
            <SectionTitle>{mt('exec.history')}</SectionTitle>
            {runs.isLoading && <div className="bc-m-pad"><SkeletonRows rows={4} height={32} /></div>}
            {!runs.isLoading && (runs.data ?? []).length === 0 && <p className="bc-m-pad bc-faint">{mt('exec.noRuns')}</p>}
            {(runs.data ?? []).map((r) => (
              <ListRow
                key={r.run_id}
                data-testid={`m-run-${r.run_id}`}
                title={<StatusDot status={runTone(r.status)}>{`${r.run_id} · ${mt(`run.status.${r.status}`)}`}</StatusDot>}
                subtitle={`${r.entry} · ${mt('run.steps', { count: r.steps })} · ${Math.round(r.duration_ms)} ${mt('exec.ms')}`}
                chevron
                onTap={() => setParams(new URLSearchParams({ run: r.run_id }))}
              />
            ))}
          </>
        )}
        {runId && run.isLoading && <div className="bc-m-pad"><SkeletonRows rows={10} /></div>}
        {runId && run.error && <div className="bc-m-pad"><Banner kind="err" title={mt('exec.loadFailed')}>{errText(run.error)}</Banner></div>}
        {runId && run.data && <TraceView pid={pid} run={run.data} onRerun={() => start.mutate()} rerunning={start.isPending} />}
      </div>
    </div>
  );
}

export interface RunControlGridProps {
  running: boolean;
  onRun: () => void;
  /** Управление шагами по записанной трассе; без него шаги недоступны. */
  step?: { index: number; total: number; onPrev: () => void; onNext: () => void; onFirst: () => void; onError?: () => void };
}

/** Сетка управления исполнением: крупные цели касания, недоступное — приглушено с причиной. */
export function RunControlGrid({ running, onRun, step }: RunControlGridProps) {
  const mt = useMt();
  return (
    <div className="bc-m-rungrid" role="toolbar" aria-label={mt('exec.controls')} data-testid="m-run-grid">
      <Button size="lg" variant="primary" icon={Play} loading={running} onClick={onRun} data-testid="m-run-start">
        {step ? mt('exec.rerun') : mt('exec.run')}
      </Button>
      <Button size="lg" icon={ChevronLeft} disabledReason={!step ? mt('exec.noTrace') : step.index <= 0 ? mt('exec.atStart') : undefined} onClick={() => step?.onPrev()} data-testid="m-step-prev">
        {mt('exec.stepBack')}
      </Button>
      <Button size="lg" icon={ChevronRight} disabledReason={!step ? mt('exec.noTrace') : step.index >= step.total - 1 ? mt('exec.atEnd') : undefined} onClick={() => step?.onNext()} data-testid="m-step-next">
        {mt('exec.step')}
      </Button>
      <Button size="lg" icon={Pause} disabledReason={mt('exec.pauseUnavailable')}>
        {mt('exec.pause')}
      </Button>
      <Button size="lg" icon={ChevronFirst} disabledReason={!step ? mt('exec.noTrace') : step.index <= 0 ? mt('exec.atStart') : undefined} onClick={() => step?.onFirst()}>
        {mt('exec.toStart')}
      </Button>
      <Button size="lg" icon={step?.onError ? CircleAlert : Square} disabledReason={!step?.onError ? (step ? mt('exec.noError') : mt('exec.stopUnavailable')) : undefined} onClick={() => step?.onError?.()}>
        {step ? mt('exec.toError') : mt('exec.stop')}
      </Button>
    </div>
  );
}

/** Значимые для ленты события (line без изменений переменных не показываются отдельно). */
export function traceEvents(run: RunResult): ExecEvent[] {
  return run.events.filter((e) => e.kind !== 'line' || !!e.text);
}

function eventLabel(e: ExecEvent): string {
  switch (e.kind) {
    case 'call':
      return `${e.func}(…)`;
    case 'return':
      return `← ${e.func}${e.text ? ` → ${e.text}` : ''}`;
    case 'assign':
      return e.text ?? Object.entries(e.vars).map(([k, v]) => `${k} = ${v}`).slice(0, 2).join(', ');
    case 'stdout':
      return `stdout: ${(e.text ?? '').trim()}`;
    case 'exception':
    case 'except':
      return e.text ?? e.kind;
    default:
      return e.text ?? `${e.kind} · ${e.func}`;
  }
}

function TraceView({ pid, run, onRerun, rerunning }: { pid: string; run: RunResult; onRerun: () => void; rerunning: boolean }) {
  const mt = useMt();
  const navigate = useNavigate();
  const events = useMemo(() => traceEvents(run), [run]);
  const errorIdx = events.findIndex((e) => e.kind === 'exception');
  // Пока пользователь не листал трассу, текущий шаг — ошибка или последний шаг; он пересчитывается,
  // когда события запуска догружаются после монтирования (иначе шаг «застревал» на 0).
  const defaultIdx = errorIdx >= 0 ? errorIdx : Math.max(0, events.length - 1);
  const [picked, setPicked] = useState<number | null>(null);
  const idx = picked === null ? defaultIdx : Math.min(picked, Math.max(0, events.length - 1));
  const setIdx = (fn: (i: number) => number) => setPicked(fn(idx));
  const listRef = useRef<HTMLDivElement>(null);
  const cur = events[idx];
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-ev="${idx}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [idx]);
  const goLine = (e: ExecEvent | undefined) => {
    if (!e?.file) return;
    navigate(`/p/${encodeURIComponent(pid)}/code?f=${encodeURIComponent(e.file)}&line=${e.line}`);
  };
  return (
    <div data-testid="m-trace">
      <div className="bc-m-pad bc-m-stack">
        <StatusDot status={runTone(run.status)}>{`${mt(`run.status.${run.status}`)} · ${run.mode === 'recorded' ? mt('exec.recorded') : mt('exec.live')}`}</StatusDot>
        <span className="bc-faint">{mt('exec.stepOf', { step: events.length ? idx + 1 : 0, total: events.length })}{run.events_truncated ? ` · ${mt('exec.truncated')}` : ''}</span>
        {run.error && (
          <Banner kind="err" title={`${run.error.type}: ${run.error.message}`} actions={<Button size="sm" icon={Code} onClick={() => navigate(`/p/${encodeURIComponent(pid)}/code?f=${encodeURIComponent(run.error!.file)}&line=${run.error!.line}`)}>{`${run.error.file}:${run.error.line}`}</Button>}>
            {mt('exec.errorAt')}
          </Banner>
        )}
        {run.unsupported.length > 0 && <Banner kind="warn">{mt('exec.unsupported', { count: run.unsupported.length })}</Banner>}
      </div>
      <RunControlGrid
        running={rerunning}
        onRun={onRerun}
        step={{
          index: idx,
          total: events.length,
          onPrev: () => setIdx((i) => Math.max(0, i - 1)),
          onNext: () => setIdx((i) => Math.min(events.length - 1, i + 1)),
          onFirst: () => setIdx(() => 0),
          onError: errorIdx >= 0 ? () => setIdx(() => errorIdx) : undefined,
        }}
      />
      {cur && (
        <>
          <SectionTitle action={cur.file ? <Button size="sm" icon={Code} onClick={() => goLine(cur)} data-testid="m-goto-line">{`${cur.file}:${cur.line}`}</Button> : undefined}>
            {mt('exec.vars', { func: cur.func })}
          </SectionTitle>
          <div className="bc-m-vars" data-testid="m-vars">
            {Object.keys(cur.vars).length === 0 && <span className="bc-faint">{mt('exec.noVars')}</span>}
            {Object.entries(cur.vars).map(([k, v]) => (
              <div key={k} className="bc-m-var">
                <span className="bc-mono">{k}</span>
                <span className="bc-mono bc-m-var__v">{v}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <SectionTitle>{mt('exec.trace', { count: events.length })}</SectionTitle>
      {events.length === 0 && <EmptyState title={mt('exec.noEvents')} />}
      <div ref={listRef} role="list" className="bc-m-trace">
        {events.map((e, i) => (
          <button
            key={e.seq}
            type="button"
            role="listitem"
            data-ev={i}
            className={`bc-m-ev${i === idx ? ' bc-m-ev--cur' : ''}${e.kind === 'exception' ? ' bc-m-ev--err' : ''}`}
            onClick={() => setIdx(() => i)}
            aria-current={i === idx || undefined}
          >
            <span className="bc-m-ev__seq bc-mono">#{e.seq}</span>
            <span className="bc-m-ev__text bc-mono">{eventLabel(e)}</span>
            <span className="bc-m-ev__loc bc-faint">{`${e.file.split('/').pop()}:${e.line}`}</span>
          </button>
        ))}
      </div>
      {run.stdout && (
        <>
          <SectionTitle>{mt('exec.stdout')}</SectionTitle>
          <pre className="bc-m-pyview bc-mono bc-m-pyview--short">{run.stdout}</pre>
        </>
      )}
    </div>
  );
}
