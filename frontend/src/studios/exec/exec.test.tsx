/** Live Execution: SSE → состояние, таймлайн/переход к ошибке, фильтры, стек, сопоставление старой ревизии, экспорт. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ExecEvent, RunResult, RunStreamEvent, UPGGraph, UPGNode } from '../../api/types';
import { jsonResponse, mockFetch } from '../../test-utils';
import { onExecLine as onEditorExecLine } from '../../editor/execLine';
import {
  callStackAt,
  changedFiles,
  deletedFiles,
  emptyRun,
  entityForEvent,
  errorIndex,
  filterEvents,
  mapLine,
  reduceStream,
  runFromResult,
  stepIndex,
  traceJson,
  type RunState,
} from './model';
import { cancelRun, installExecLineEmitter, onExecLine, pauseRun, startRun } from './runner';
import { useExecStore } from './store';
import { RunControls, Timeline, exportTrace } from './parts';

let seq = 0;
function ev(kind: ExecEvent['kind'], file: string, line: number, func: string, stack: string[], extra: Partial<ExecEvent> = {}): ExecEvent {
  return { seq: seq++, kind, file, line, func, stack, vars: {}, t_ms: seq, ...extra };
}

function trace(): ExecEvent[] {
  seq = 0;
  return [
    ev('start', 'main.py', 0, '<module>', [], { text: 'запуск main.py' }),
    ev('line', 'main.py', 17, '<module>', ['<module>']),
    ev('call', 'main.py', 9, 'main', ['<module>', 'main'], { text: 'main()' }),
    ev('line', 'main.py', 12, 'main', ['<module>', 'main'], { vars: { text: "'12 / (3 - 3)'" } }),
    ev('stdout', 'main.py', 12, 'main', ['<module>', 'main'], { text: '2 ^ 10 = 1024.0\n' }),
    ev('call', 'calculator/ops.py', 3, 'apply_op', ['<module>', 'main', 'apply_op'], { text: 'apply_op(…)' }),
    ev('line', 'calculator/ops.py', 9, 'apply_op', ['<module>', 'main', 'apply_op'], { vars: { op: "'/'", a: '12.0', b: '0.0' } }),
    ev('exception', 'calculator/ops.py', 9, 'apply_op', ['<module>', 'main', 'apply_op'], { text: "ZeroDivisionError: 'float division by zero'", vars: { op: "'/'", a: '12.0', b: '0.0' } }),
    ev('end', 'main.py', 0, '<module>', [], { text: 'статус: error' }),
  ];
}

function result(extra: Partial<RunResult> = {}): RunResult {
  return {
    run_id: 'run_1',
    project_id: 'calc',
    mode: 'recorded',
    status: 'error',
    entry: 'main.py',
    stdout: '2 ^ 10 = 1024.0\n',
    error: {
      type: 'ZeroDivisionError',
      message: 'float division by zero',
      file: 'calculator/ops.py',
      line: 9,
      traceback: [
        { file: 'main.py', line: 17, func: '<module>' },
        { file: 'main.py', line: 12, func: 'main' },
        { file: 'calculator/ops.py', line: 9, func: 'apply_op' },
      ],
    },
    events: trace(),
    events_truncated: false,
    steps: 9,
    duration_ms: 4.2,
    unsupported: [],
    file_versions: { 'main.py': 'v1', 'calculator/ops.py': 'ops-old' },
    revision: 1,
    calls: [],
    final_vars: { EXPRESSIONS: '[…]' },
    limits: {},
    started_at: '2026-12-10T10:00:00Z',
    ...extra,
  };
}

function sse(events: RunStreamEvent[]): Response {
  const body = events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

beforeEach(() => {
  useExecStore.setState({ run: emptyRun(), cursor: null, follow: true, hiddenKinds: [], query: '', playing: false, modeChoice: 'recorded', entry: null, stdin: '', pendingRequest: null });
});

describe('SSE-события исполнения → состояние', () => {
  it('start → event → stdout → end собирают живой запуск', () => {
    const t = trace();
    let s = emptyRun('live', 'main.py', 'calc');
    s = reduceStream(s, { event: 'start', data: { run_id: 'run_live', entry: 'main.py', mode: 'live', file_versions: { 'main.py': 'v1' }, revision: 1, project_id: 'calc' } });
    expect(s.phase).toBe('running');
    expect(s.runId).toBe('run_live');
    expect(s.fileVersions).toEqual({ 'main.py': 'v1' });
    s = reduceStream(s, { event: 'event', data: t[0] });
    s = reduceStream(s, { event: 'event', data: t[1] });
    s = reduceStream(s, { event: 'stdout', data: t[4] as unknown as { text: string } & Record<string, unknown> });
    expect(s.stdout).toBe('2 ^ 10 = 1024.0\n');
    expect(s.events.map((e) => e.seq)).toEqual([0, 1, 4]);
    // повтор и событие не по порядку
    s = reduceStream(s, { event: 'event', data: t[1] });
    s = reduceStream(s, { event: 'event', data: t[2] });
    expect(s.events.map((e) => e.seq)).toEqual([0, 1, 2, 4]);
    s = reduceStream(s, { event: 'end', data: result({ mode: 'live', run_id: 'run_live' }) });
    expect(s.phase).toBe('done');
    expect(s.mode).toBe('live');
    expect(s.status).toBe('error');
    expect(s.error?.type).toBe('ZeroDivisionError');
  });

  it('error в потоке — сбой исполнителя, накопленные события сохраняются', () => {
    let s = reduceStream(emptyRun('live'), { event: 'event', data: trace()[1] });
    s = reduceStream(s, { event: 'error', data: { code: 'internal_error', message: 'boom' } });
    expect(s.phase).toBe('failed');
    expect(s.failure).toBe('boom');
    expect(s.events).toHaveLength(1);
  });

  it('runFromResult — запись только для чтения с версиями файлов', () => {
    const r = runFromResult(result());
    expect(r.mode).toBe('recorded');
    expect(r.phase).toBe('done');
    expect(r.saved).toBe(true);
    expect(r.finalVars).toEqual({ EXPRESSIONS: '[…]' });
  });

  it('стор: живое исполнение следует за последним событием, по завершении — к ошибке', () => {
    const t = trace();
    useExecStore.getState().setRun({ ...emptyRun('live', 'main.py', 'calc'), phase: 'starting' }, null);
    useExecStore.getState().applyStream([{ event: 'start', data: { run_id: 'r', entry: 'main.py', mode: 'live' } }, { event: 'event', data: t[0] }, { event: 'event', data: t[1] }]);
    expect(useExecStore.getState().cursor).toBe(1);
    useExecStore.getState().applyStream([{ event: 'end', data: result() }]);
    expect(useExecStore.getState().cursor).toBe(7);
  });
});

describe('навигация по трассе и фильтры', () => {
  const events = trace();

  it('фильтр по видам и поиск', () => {
    expect(filterEvents(events, ['line'], '').map((i) => events[i].kind)).not.toContain('line');
    expect(filterEvents(events, [], 'apply_op')).toEqual([5, 6, 7]);
    expect(filterEvents(events, [], 'ZeroDivision')).toEqual([7]);
  });

  it('шаг вперёд/назад в пределах видимых событий', () => {
    const vis = filterEvents(events, ['line'], '');
    expect(stepIndex(vis, null, 1)).toBe(0);
    expect(stepIndex(vis, 2, 1)).toBe(4);
    expect(stepIndex(vis, 4, -1)).toBe(2);
    expect(stepIndex(vis, 0, -1)).toBe(0);
    expect(stepIndex([], 0, 1)).toBeNull();
  });

  it('переход к ошибке — последнее событие exception', () => {
    expect(errorIndex(events)).toBe(7);
    expect(errorIndex(events.filter((e) => e.kind !== 'exception'))).toBe(-1);
  });

  it('стек вызовов: верх — текущее место, ниже — место вызова', () => {
    const st = callStackAt({ events, error: null }, 7);
    expect(st[0]).toEqual({ func: 'apply_op', file: 'calculator/ops.py', line: 9 });
    expect(st[1]).toEqual({ func: 'main', file: 'main.py', line: 12 });
    expect(st[2]).toEqual({ func: '<module>', file: 'main.py', line: 17 });
  });
});

describe('версии файлов и сопоставление старой ревизии (BC-TC-076)', () => {
  const fn = (file: string, qual: string, line: number, end: number, kind: UPGNode['kind'] = 'Function'): UPGNode => ({
    id: `function:calc:${qual}`,
    kind,
    name: qual.split('.').pop()!,
    qualname: qual,
    project_id: 'calc',
    file,
    range: { file, line, col: 0, end_line: end },
    origin: 'static_analysis',
    confidence: 'confirmed',
    attrs: {},
  });
  const mod = (file: string, qual: string): UPGNode => ({ ...fn(file, qual, 1, 99, 'Module'), id: `module:calc:${qual}` });
  const graph = (nodes: UPGNode[]): UPGGraph => ({ schema_version: 'upg/1.1', project_id: 'calc', generated_at: '', file_versions: {}, nodes, edges: [] });
  const oldG = graph([mod('calculator/ops.py', 'calculator.ops'), fn('calculator/ops.py', 'calculator.ops.apply_op', 3, 10)]);
  const curG = graph([mod('calculator/ops.py', 'calculator.ops'), fn('calculator/ops.py', 'calculator.ops.apply_op', 6, 14)]);

  it('изменённые и удалённые файлы трассы', () => {
    const run = runFromResult(result());
    const files = [
      { path: 'main.py', version: 'v1', size: 1, language: 'python', updated_at: '', origin: '' },
      { path: 'calculator/ops.py', version: 'ops-new', size: 1, language: 'python', updated_at: '', origin: '' },
    ];
    expect(changedFiles(run, files)).toEqual(['calculator/ops.py']);
    expect(deletedFiles(run, files.slice(0, 1))).toEqual(['calculator/ops.py']);
  });

  it('строка старой версии → смещение внутри функции → строка текущей', () => {
    expect(mapLine(oldG, curG, 'calculator/ops.py', 'apply_op', 9)).toEqual({ line: 12, mapped: true, entityId: 'function:calc:calculator.ops.apply_op' });
  });

  it('смещение за концом функции прижимается к её концу; честные отказы', () => {
    const shorter = graph([mod('calculator/ops.py', 'calculator.ops'), fn('calculator/ops.py', 'calculator.ops.apply_op', 3, 5)]);
    expect(mapLine(oldG, shorter, 'calculator/ops.py', 'apply_op', 9)).toMatchObject({ line: 5, mapped: true });
    expect(mapLine(oldG, graph([mod('calculator/ops.py', 'calculator.ops')]), 'calculator/ops.py', 'apply_op', 9)).toEqual({ line: 9, mapped: false, reason: 'noFunction' });
    expect(mapLine(oldG, curG, 'calculator/ops.py', '<module>', 13)).toEqual({ line: 13, mapped: false, reason: 'module' });
    expect(mapLine(null, curG, 'calculator/ops.py', 'apply_op', 9)).toEqual({ line: 9, mapped: false, reason: 'noSnapshot' });
  });

  it('сущность UPG для события по (file, func)', () => {
    expect(entityForEvent(curG, { file: 'calculator/ops.py', func: 'apply_op' })?.qualname).toBe('calculator.ops.apply_op');
    expect(entityForEvent(curG, { file: 'calculator/ops.py', func: '<module>' })?.kind).toBe('Module');
  });
});

describe('запуск через API', () => {
  it('живое исполнение: SSE /runs/stream применяется к стору, статус и ошибка из end', async () => {
    const t = trace();
    mockFetch({
      'POST /api/v2/projects/calc/runs/stream': () =>
        sse([
          { event: 'start', data: { run_id: 'run_live', entry: 'main.py', mode: 'live', project_id: 'calc', file_versions: {} } },
          ...t.filter((e) => e.kind !== 'stdout').map((e) => ({ event: 'event' as const, data: e })),
          { event: 'stdout', data: t[4] as unknown as { text: string } & Record<string, unknown> },
          { event: 'end', data: result({ mode: 'live', run_id: 'run_live' }) },
        ]),
    });
    await startRun('calc', { mode: 'live', flushMs: 5 });
    const s = useExecStore.getState();
    expect(s.run.mode).toBe('live');
    expect(s.run.phase).toBe('done');
    expect(s.run.runId).toBe('run_live');
    expect(s.run.error?.file).toBe('calculator/ops.py');
    expect(s.cursor).toBe(7);
  });

  it('записанная трасса: POST /runs, курсор на ошибке; stdin уходит строками', async () => {
    const calls = mockFetch({ 'POST /api/v2/projects/calc/runs': () => jsonResponse(result()) });
    await startRun('calc', { mode: 'recorded', entry: 'main.py', stdin: ['1', '2'] });
    expect(calls[0].body).toEqual({ entry: 'main.py', stdin: ['1', '2'] });
    expect(useExecStore.getState().run.mode).toBe('recorded');
    expect(useExecStore.getState().cursor).toBe(7);
  });

  it('отмена — POST /runs/{id}/cancel', async () => {
    const calls = mockFetch({ 'POST /api/v2/runs/run_x/cancel': () => jsonResponse({ cancelled: true }) });
    useExecStore.setState({ run: { ...emptyRun('live', 'main.py', 'calc'), runId: 'run_x', phase: 'running' } });
    await cancelRun();
    expect(calls.map((c) => c.url)).toEqual(['/api/v2/runs/run_x/cancel']);
  });

  it("выбор события публикует 'exec:line' {pid, file, line, run_id} и bc:exec-line", () => {
    const off = installExecLineEmitter();
    const got: unknown[] = [];
    const got2: unknown[] = [];
    const u1 = onExecLine((d) => got.push(d));
    const u2 = onEditorExecLine((d) => got2.push(d));
    useExecStore.getState().setRun(runFromResult(result()), null);
    useExecStore.getState().select(6);
    expect(got.at(-1)).toMatchObject({ pid: 'calc', file: 'calculator/ops.py', line: 9, run_id: 'run_1', mode: 'replay' });
    expect(got2.at(-1)).toMatchObject({ projectId: 'calc', file: 'calculator/ops.py', line: 9, runId: 'run_1' });
    u1();
    u2();
    off();
  });
});

describe('компоненты исполнения', () => {
  const wrap = (ui: React.ReactNode) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it('Timeline: «К ошибке», шаг назад, подпись «воспроизведение записи, не отладка»', () => {
    useExecStore.getState().setRun(runFromResult(result()), 0);
    wrap(<Timeline />);
    expect(screen.getByText(/не отладка/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('to-error'));
    expect(useExecStore.getState().cursor).toBe(7);
    fireEvent.click(screen.getByTestId('step-prev'));
    expect(useExecStore.getState().cursor).toBe(6);
    expect(screen.getByTestId('replay-step').textContent).toContain('7 / 9');
  });

  it('пауза живого исполнения: POST …/pause, затем «Продолжить» после подтверждения control', async () => {
    const calls = mockFetch({
      'GET /api/v2/projects/calc': () => jsonResponse({ id: 'calc', settings: { execution: { entry: 'main.py' } }, files: [] }),
      'GET /api/v2/projects/calc/files': () => jsonResponse([]),
      'POST /api/v2/projects/calc/runs/r/pause': () => jsonResponse({ run_id: 'r', state: 'pausing', paused_ms: 0 }),
      'POST /api/v2/projects/calc/runs/r/resume': () => jsonResponse({ run_id: 'r', state: 'resuming', paused_ms: 900 }),
    });
    useExecStore.setState({ run: { ...emptyRun('live', 'main.py', 'calc'), phase: 'running', runId: 'r' } });
    wrap(<RunControls pid="calc" />);
    const pause = screen.getByTestId('live-pause');
    expect(pause).not.toHaveAttribute('aria-disabled', 'true');
    await act(async () => {
      fireEvent.click(pause);
    });
    expect(calls.some((c) => c.url === '/api/v2/projects/calc/runs/r/pause')).toBe(true);
    expect(useExecStore.getState().run.control).toBe('pausing');
    // Кнопка «Продолжить» появляется только после подтверждения исполнителем (не имитация)
    expect(screen.queryByTestId('live-resume')).toBeNull();
    act(() => {
      useExecStore.getState().applyStream([{ event: 'control', data: { state: 'paused', steps: 120, file: 'main.py', line: 3, events: 40, paused_ms: 0 } }]);
    });
    const resume = await screen.findByTestId('live-resume');
    await act(async () => {
      fireEvent.click(resume);
    });
    expect(calls.some((c) => c.url === '/api/v2/projects/calc/runs/r/resume')).toBe(true);
    expect(useExecStore.getState().run.control).toBe('resuming');
    act(() => {
      useExecStore.getState().applyStream([{ event: 'control', data: { state: 'running', steps: 120, file: 'main.py', line: 3, events: 40, paused_ms: 900 } }]);
    });
    expect(useExecStore.getState().run.control).toBe('running');
    expect(useExecStore.getState().run.pausedMs).toBe(900);
    expect(screen.getByTestId('live-pause')).toBeInTheDocument();
  });

  it('пауза недоступна для записанной трассы и объясняет причину', async () => {
    mockFetch({
      'GET /api/v2/projects/calc': () => jsonResponse({ id: 'calc', settings: { execution: { entry: 'main.py' } }, files: [] }),
      'GET /api/v2/projects/calc/files': () => jsonResponse([]),
    });
    useExecStore.setState({ run: { ...emptyRun('recorded', 'main.py', 'calc'), phase: 'running', runId: 'r' } });
    wrap(<RunControls pid="calc" />);
    expect(screen.getByTestId('live-pause')).toHaveAttribute('aria-disabled', 'true');
  });

  it('ошибка паузы (запуск уже завершён) возвращает состояние running', async () => {
    mockFetch({
      'POST /api/v2/projects/calc/runs/r/pause': () => jsonResponse({ error: { code: 'run_not_active', message: 'Запуск не выполняется' } }, 409),
    });
    useExecStore.setState({ run: { ...emptyRun('live', 'main.py', 'calc'), phase: 'running', runId: 'r' } });
    await pauseRun();
    expect(useExecStore.getState().run.control).toBe('running');
  });
});

describe('модель паузы', () => {
  it('control: paused/running; resume в пути не откатывается сообщением paused', () => {
    let s: RunState = { ...emptyRun('live', 'main.py', 'calc'), phase: 'running' };
    s = reduceStream(s, { event: 'control', data: { state: 'paused', steps: 5, file: 'a.py', line: 2, events: 3, paused_ms: 0 } });
    expect(s.control).toBe('paused');
    expect(s.pausedAt).toEqual({ file: 'a.py', line: 2, steps: 5 });
    s = { ...s, control: 'resuming' };
    s = reduceStream(s, { event: 'control', data: { state: 'paused', steps: 5, file: 'a.py', line: 2, events: 3, paused_ms: 0 } });
    expect(s.control).toBe('resuming');
    s = reduceStream(s, { event: 'control', data: { state: 'running', steps: 5, file: 'a.py', line: 2, events: 3, paused_ms: 10 } });
    expect(s.control).toBe('running');
    expect(runFromResult(result({ paused_ms: 1500, pauses: 1 })).pausedMs).toBe(1500);
  });
});

describe('экспорт трассы', () => {
  it('сохранённый запуск — GET /runs/{id}/export', async () => {
    const calls = mockFetch({ 'GET /api/v2/projects/calc/runs/run_1/export': () => new Response('{}', { status: 200, headers: { 'Content-Disposition': 'attachment; filename="run_1.trace.json"' } }) });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    await exportTrace('calc', runFromResult(result()), 'fail', 'local');
    expect(calls[0].url).toBe('/api/v2/projects/calc/runs/run_1/export');
  });

  it('несохранённый живой запуск — JSON из памяти со всеми событиями', async () => {
    const run = { ...runFromResult(result()), phase: 'failed' as const, saved: false };
    const json = JSON.parse(traceJson(run));
    expect(json.events).toHaveLength(9);
    expect(json.error.type).toBe('ZeroDivisionError');
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => {
      created.push(b);
      return 'blob:y';
    }) as unknown as typeof URL.createObjectURL;
    await exportTrace('calc', run, 'fail', 'local');
    await waitFor(() => expect(created).toHaveLength(1));
  });
});
